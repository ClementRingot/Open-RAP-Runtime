/**
 * E-mails (cl_bcs_mail_message, decision D41): send( ) composes the mail (MIME, attachments) and
 * keeps it in the table rapt_mail of the LUW (state WAITING); once the LUW is committed, the mail
 * is sent through the SMTP server of MAIL_SMTP_URL (SENT, or ERROR with the reason). Without
 * MAIL_SMTP_URL the mail stays in rapt_mail (STORED), to be read in development. A rolled back
 * LUW sends nothing.
 *
 * D230: a mail left WAITING by an application that stopped is sent at its next start, and a sending
 * that failed for a reason that may pass is tried again after 1, 5, 15 and 60 minutes, then ends in ERROR.
 */

import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { createTransport } from "nodemailer";
import type { RapRuntime } from "../rap/runtime.js";
import { DELIVERY_ATTEMPTS, HANDOVER_SECONDS, registerOutbox, retryDelay, wakeOutbox } from "./outbox.js";
import { abapGlobal, abapString, rowsOf, type AbapData } from "./convert.js";
import { raise } from "./http.js";

type Input = Record<string, AbapData> | undefined;

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+$/;

/** Whether a sending that failed may work later: not when the server refuses the mail for good (5xx). */
function mayPass(error: unknown): boolean {
  const { responseCode, code } = (error ?? {}) as { responseCode?: number; code?: string };
  return !((responseCode ?? 0) >= 500 || code === "EENVELOPE" || code === "EMESSAGE" || code === "EAUTH");
}

/**
 * Sends a WAITING mail. The attempt is counted before the mail leaves, so that no other instance
 * sends it meanwhile; an application that stops in between sends it again a few minutes later.
 */
async function sendWaiting(runtime: RapRuntime, db: Kysely<unknown>, id: string): Promise<void> {
  const url = process.env["MAIL_SMTP_URL"];
  const { rows } = await sql<{ sender: string; recipients: string; subject: string; raw_message: string; attempts: number }>`UPDATE rapt_mail
    SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS})
    WHERE mail_id = ${id} AND state = 'WAITING' AND (attempts = 0 OR next_attempt_at <= now())
    RETURNING sender, recipients, subject, raw_message, attempts`.execute(db);
  const mail = rows[0];
  if (mail === undefined) {
    return;
  }
  let state = "SENT";
  let text = "";
  if (url === undefined || url === "") {
    state = "STORED";
    process.stdout.write(`open-rap-runtime: mail "${mail.subject}" to ${mail.recipients} kept in rapt_mail (MAIL_SMTP_URL is not set)\n`);
  } else {
    try {
      await createTransport(url).sendMail({ envelope: envelope(mail), raw: mail.raw_message });
    } catch (e) {
      text = (e as Error).message;
      process.stderr.write(`open-rap-runtime: the mail "${mail.subject}" was not sent: ${text}\n`);
      if (mayPass(e) && mail.attempts < DELIVERY_ATTEMPTS) {
        const delay = retryDelay(mail.attempts);
        await sql`UPDATE rapt_mail SET error_text = ${text}, next_attempt_at = now() + make_interval(secs => ${delay}) WHERE mail_id = ${id} AND state = 'WAITING'`.execute(db);
        wakeOutbox(runtime, db, delay);
        return;
      }
      state = "ERROR";
    }
  }
  await sql`UPDATE rapt_mail SET state = ${state}, error_text = ${text}, sent_at = now() WHERE mail_id = ${id}`.execute(db);
}

/** Seconds a sending may take before another instance believes that it stopped. */
const LEASE_SECONDS = 600;

const envelope = (mail: { sender: string; recipients: string }): { from: string; to: string[] } => ({ from: mail.sender, to: mail.recipients.split(",").map((r) => r.trim()).filter((r) => r !== "") });

registerOutbox(
  (runtime) => runtime.model.services?.mail === true,
  async (runtime, db) => {
    const { rows } = await sql<{ mail_id: string }>`SELECT mail_id FROM rapt_mail WHERE state = 'WAITING' AND next_attempt_at <= now() ORDER BY created_at`.execute(db);
    for (const { mail_id: id } of rows) {
      await sendWaiting(runtime, db, id);
    }
  },
);

export function installMail(kernel: AbapData, runtime: RapRuntime): void {
  const abap = abapGlobal();

  kernel.mail_send = async (input: Input): Promise<AbapData> => {
    const context = runtime.context();
    const env = process.env;
    const sender = abapString(input?.["sender"]) || env["MAIL_FROM"] || "";
    const recipients = rowsOf(input?.["recipients"]).map((row) => ({ address: abapString(row.get()["address"]), kind: abapString(row.get()["kind"]) || "T" }));
    if (recipients.length === 0) {
      return raise("cx_bcs_mail", "the mail has no recipient (add_recipient)");
    }
    for (const address of [sender, ...recipients.map((r) => r.address)]) {
      if (!ADDRESS.test(address)) {
        return raise("cx_bcs_mail", address === "" ? "the mail has no sender: set_sender, or MAIL_FROM" : `${address} is not a mail address`);
      }
    }
    const parts = rowsOf(input?.["parts"]).map((row) => {
      const c = row.get();
      const binary = abapString(c["is_binary"]) !== "";
      return {
        main: abapString(c["main"]) !== "",
        // D136: the plain text of a mail whose main part is HTML
        alternative: c["alternative"] !== undefined && abapString(c["alternative"]) !== "",
        contentType: abapString(c["content_type"]) || "text/plain",
        filename: abapString(c["filename"]),
        content: binary ? Buffer.from(String(c["binary"].get()), "hex") : String(c["text"].get()),
      };
    });
    const main = parts.find((p) => p.main);
    const alternative = parts.find((p) => p.alternative);
    const subject = abapString(input?.["subject"]);
    const replyTo = abapString(input?.["reply_to"]);
    const to = (kind: string): string[] => recipients.filter((r) => r.kind === kind).map((r) => r.address);
    // the MIME message, composed now (as it will be sent)
    const composed = await createTransport({ streamTransport: true, buffer: true })
      .sendMail({
        from: sender,
        to: to("T"),
        cc: to("C"),
        bcc: to("B"),
        subject,
        ...(replyTo === "" ? {} : { replyTo }),
        ...(main === undefined ? {} : /html/i.test(main.contentType) ? { html: main.content, ...(alternative === undefined ? {} : { text: alternative.content }) } : { text: main.content }),
        attachments: parts.filter((p) => !p.main && !p.alternative).map((p) => ({ content: p.content, contentType: p.contentType, ...(p.filename === "" ? {} : { filename: p.filename }) })),
      })
      // nodemailer refuses a sender or recipients it cannot read as addresses (EENVELOPE)
      .catch((e: unknown) => raise("cx_bcs_mail", (e as Error).message));
    const raw = Buffer.isBuffer(composed.message) ? composed.message : Buffer.from(String(composed.message));
    const id = randomUUID().replace(/-/g, "").toUpperCase();
    await sql`INSERT INTO rapt_mail (mail_id, sender, recipients, subject, raw_message, state, mail_user, created_at, next_attempt_at)
      VALUES (${id}, ${sender}, ${recipients.map((r) => r.address).join(", ")}, ${subject}, ${raw.toString("utf8")}, 'WAITING', ${context.user.abapName}, now(), now() + make_interval(secs => ${HANDOVER_SECONDS}))`.execute(context.tx.db);
    context.afterCommit.push(async (luw) => {
      await sendWaiting(runtime, luw.db, id);
    });
    return new abap.types.String().set(id);
  };
}

/**
 * Sends a kept mail again (the administration of the launchpad, D138): a mail STORED (no SMTP
 * server then), in ERROR or WAITING for its next attempt, through MAIL_SMTP_URL; its new state, or the reason it cannot be sent.
 */
export async function resendMail(db: Kysely<unknown>, id: string, env: NodeJS.ProcessEnv = process.env): Promise<{ state: string; error: string } | undefined> {
  const { rows } = await sql<{ sender: string; recipients: string; raw_message: string; state: string }>`SELECT sender, recipients, raw_message, state FROM rapt_mail WHERE mail_id = ${id}`.execute(db);
  const row = rows[0];
  if (row === undefined) {
    return undefined;
  }
  const url = env["MAIL_SMTP_URL"];
  if (url === undefined || url === "") {
    return { state: row.state, error: "MAIL_SMTP_URL is not set: no SMTP server to send the mail" };
  }
  let state = "SENT";
  let error = "";
  try {
    await createTransport(url).sendMail({ envelope: envelope(row), raw: row.raw_message });
  } catch (e) {
    state = "ERROR";
    error = (e as Error).message;
  }
  await sql`UPDATE rapt_mail SET state = ${state}, error_text = ${error}, sent_at = now() WHERE mail_id = ${id}`.execute(db);
  return { state, error };
}
