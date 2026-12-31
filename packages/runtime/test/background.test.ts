/**
 * Background processing and e-mails in a behavior pool (D41): an action starts three bgPF
 * processes (a controlled operation whose EML changes are saved at its end, an uncontrolled one
 * that commits itself, one that fails) and another sends a mail, kept in rapt_mail without
 * MAIL_SMTP_URL, sent through an SMTP server with it. Both run after the commit of the request.
 */

import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatedVariant, SERVICE, T1, T2, writableApp, type TestApp } from "./helpers.js";
import type { RapRuntime } from "../src/rap/runtime.js";
import { runOutbox } from "../src/abap/outbox.js";
import { backgroundVariant } from "./background/variant.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

let app: TestApp;

beforeAll(async () => {
  app = await writableApp(generatedVariant(backgroundVariant()));
});
afterAll(async () => app.close());

async function action(travel: string, name: string): Promise<{ status: number; description: string; body: unknown }> {
  const response = await app.app.inject({ method: "POST", url: `${SERVICE}Travel(${travel})/${NS}.${name}`, headers: JSON_HEADERS, payload: "{}" });
  const body = response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>);
  return { status: response.statusCode, description: String(body["Description"] ?? ""), body };
}

async function description(travel: string): Promise<string> {
  const response = await app.app.inject({ method: "GET", url: `${SERVICE}Travel(${travel})?$select=Description`, headers: JSON_HEADERS });
  return String((JSON.parse(response.body) as Record<string, unknown>)["Description"]);
}

async function rows<T>(query: string): Promise<T[]> {
  return (await app.pglite.query<T>(query)).rows;
}

/** A minimal SMTP server: accepts every mail, keeps the DATA. */
function smtpServer(received: string[]): Promise<{ server: Server; port: number }> {
  const server = createServer((socket: Socket) => {
    let data = false;
    let message = "";
    let buffer = "";
    socket.write("220 test ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let index: number;
      while ((index = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (data) {
          if (line === ".") {
            data = false;
            received.push(message);
            message = "";
            socket.write("250 queued\r\n");
          } else {
            message += `${line}\r\n`;
          }
        } else if (/^(EHLO|HELO)/i.test(line)) {
          socket.write("250 test\r\n");
        } else if (/^DATA/i.test(line)) {
          data = true;
          socket.write("354 go on\r\n");
        } else if (/^QUIT/i.test(line)) {
          socket.end("221 bye\r\n");
        } else {
          socket.write("250 ok\r\n");
        }
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port })));
}

describe("background processing (bgPF)", () => {
  it("runs the processes after the commit, each in its own LUW", async () => {
    const result = await action(T1, "startJobs");
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    // the monitor, read in the LUW that saved the processes
    expect(result.description).toBe("NEW");
    await expect.poll(async () => (await rows<{ n: number }>("SELECT count(*)::int AS n FROM rapt_background_process WHERE state = 'NEW'"))[0]?.n, { timeout: 20_000 }).toBe(0);
    const processes = await rows<{ process_name: string; state: string; error_text: string }>("SELECT process_name, state, error_text FROM rapt_background_process ORDER BY process_name");
    expect(processes).toEqual([
      { process_name: "controlled", state: "SUCCESSFUL", error_text: "" },
      { process_name: "failing", state: "ERRONEOUS", error_text: "CX_BGMC_OPERATION: An exception was raised" },
      { process_name: "retried", state: "SUCCESSFUL", error_text: "" },
      { process_name: "uncontrolled", state: "SUCCESSFUL", error_text: "" },
    ]);
    expect(await description(T1)).toBe("set in the background (controlled)");
    const fee = await app.app.inject({ method: "GET", url: `${SERVICE}Travel(${T1})?$select=BookingFee,TotalPrice&$expand=_Booking($select=FlightPrice)`, headers: JSON_HEADERS });
    const travel = JSON.parse(fee.body) as { BookingFee: string; TotalPrice: string; _Booking: Array<{ FlightPrice: string }> };
    expect(travel.BookingFee).toBe("77.00");
    // the determination on modify calculateTotalPrice ran for the EML of the background operation (D185)
    expect(Number(travel.TotalPrice)).toBeCloseTo(77 + travel._Booking.reduce((sum, b) => sum + Number(b.FlightPrice), 0), 2);
  });

  it("runs an operation again when its exception asks for it (D230)", async () => {
    expect(await rows("SELECT attempts FROM rapt_background_process WHERE process_name = 'retried'")).toEqual([{ attempts: 1 }]);
    // up to three times
    await app.pglite.exec("UPDATE rapt_background_process SET state = 'NEW', attempts = 3, next_attempt_at = now() WHERE process_name = 'retried'");
    await app.pglite.exec("UPDATE zrt_travel SET description = 'other' WHERE travel_id = '00000001'");
    await runOutbox(app.rap as RapRuntime, app.db as never);
    expect(await rows("SELECT state, error_text, attempts FROM rapt_background_process WHERE process_name = 'retried'")).toEqual([{ state: "ERRONEOUS", error_text: "CX_BGMC_OPERATION: An exception was raised", attempts: 3 }]);
  });

  it("runs the processes an application that stopped left behind, once (D230)", async () => {
    // as if the application had stopped between the commit and the run
    await app.pglite.exec("UPDATE rapt_background_process SET state = 'NEW', finished_at = NULL, next_attempt_at = now() + interval '1 hour' WHERE process_name = 'controlled'");
    await runOutbox(app.rap as RapRuntime, app.db as never);
    // the application that saved it has time to begin
    expect(await description(T1)).toBe("other");
    await app.pglite.exec("UPDATE rapt_background_process SET next_attempt_at = now() WHERE process_name = 'controlled'");
    await Promise.all([runOutbox(app.rap as RapRuntime, app.db as never), runOutbox(app.rap as RapRuntime, app.db as never)]);
    expect(await description(T1)).toBe("set in the background (controlled)");
    expect(await rows("SELECT state FROM rapt_background_process WHERE process_name = 'controlled'")).toEqual([{ state: "SUCCESSFUL" }]);
  });

  it("says why an operation that cannot be kept did not run after a stop (D230)", async () => {
    await app.pglite.exec("UPDATE rapt_background_process SET state = 'NEW', operation = NULL, operation_error = 'a reference to a data object', next_attempt_at = now() WHERE process_name = 'uncontrolled'");
    await runOutbox(app.rap as RapRuntime, app.db as never);
    expect(await rows("SELECT state, error_text FROM rapt_background_process WHERE process_name = 'uncontrolled'")).toEqual([
      { state: "ERRONEOUS", error_text: "the application stopped before the process ran, and its operation holds a reference to a data object, which cannot be kept" },
    ]);
  });
});

describe("e-mail (cl_bcs_mail_message)", () => {
  it("keeps the mail in rapt_mail without an SMTP server", async () => {
    delete process.env["MAIL_SMTP_URL"];
    const result = await action(T2, "sendMail");
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.description).toBe("W 2 bob@example.com");
    await expect.poll(async () => (await rows<{ state: string }>("SELECT state FROM rapt_mail"))[0]?.state, { timeout: 20_000 }).toBe("STORED");
    const [mail] = await rows<{ sender: string; recipients: string; subject: string; raw_message: string }>("SELECT sender, recipients, subject, raw_message FROM rapt_mail");
    expect(mail).toMatchObject({ sender: "travel@example.com", recipients: "alice@example.com, bob@example.com", subject: "Travel 00000002" });
    expect(mail?.raw_message).toContain("Cc: bob@example.com");
    expect(mail?.raw_message).toContain("text/html");
    expect(mail?.raw_message).toContain('filename=notes.txt');
    expect(mail?.raw_message).toContain("yv66vg=="); // CAFEBABE in base64
  });

  it("sends the mail through the SMTP server of MAIL_SMTP_URL", async () => {
    const received: string[] = [];
    const { server, port } = await smtpServer(received);
    process.env["MAIL_SMTP_URL"] = `smtp://127.0.0.1:${port}`;
    try {
      await app.pglite.exec("DELETE FROM rapt_mail");
      expect((await action(T1, "sendMail")).status).toBe(200);
      await expect.poll(async () => (await rows<{ state: string; error_text: string }>("SELECT state, error_text FROM rapt_mail"))[0], { timeout: 20_000 }).toEqual({ state: "SENT", error_text: "" });
      expect(received).toHaveLength(1);
      expect(received[0]).toContain("Subject: Travel 00000001");
    } finally {
      delete process.env["MAIL_SMTP_URL"];
      server.close();
    }
  });

  it("tries again when the server does not answer, and sends what an application that stopped left (D230)", async () => {
    const received: string[] = [];
    const { server, port } = await smtpServer(received);
    try {
      await app.pglite.exec("DELETE FROM rapt_mail");
      // nobody listens there
      process.env["MAIL_SMTP_URL"] = "smtp://127.0.0.1:1";
      expect((await action(T1, "sendMail")).status).toBe(200);
      await expect.poll(async () => (await rows<{ error_text: string }>("SELECT error_text FROM rapt_mail"))[0]?.error_text, { timeout: 20_000 }).toContain("ECONNREFUSED");
      expect(await rows("SELECT state, attempts, next_attempt_at > now() + interval '50 seconds' AS later FROM rapt_mail")).toEqual([{ state: "WAITING", attempts: 1, later: true }]);
      process.env["MAIL_SMTP_URL"] = `smtp://127.0.0.1:${port}`;
      await runOutbox(app.rap as RapRuntime, app.db as never);
      expect(received).toHaveLength(0);
      await app.pglite.exec("UPDATE rapt_mail SET next_attempt_at = now()");
      await Promise.all([runOutbox(app.rap as RapRuntime, app.db as never), runOutbox(app.rap as RapRuntime, app.db as never)]);
      expect(await rows("SELECT state, error_text, attempts FROM rapt_mail")).toEqual([{ state: "SENT", error_text: "", attempts: 2 }]);
      expect(received).toHaveLength(1);
      // the last attempt
      process.env["MAIL_SMTP_URL"] = "smtp://127.0.0.1:1";
      await app.pglite.exec("UPDATE rapt_mail SET state = 'WAITING', attempts = 4, next_attempt_at = now()");
      await runOutbox(app.rap as RapRuntime, app.db as never);
      expect(await rows("SELECT state, attempts FROM rapt_mail")).toEqual([{ state: "ERROR", attempts: 5 }]);
    } finally {
      delete process.env["MAIL_SMTP_URL"];
      server.close();
    }
  });

  it("raises cx_bcs_mail for a sender the composer of the mail refuses", async () => {
    await app.pglite.exec("DELETE FROM rapt_mail");
    await app.pglite.exec("UPDATE zrt_travel SET description = 'BADSENDER' WHERE travel_id = '00000002'");
    const result = await action(T2, "sendMail");
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.description).toContain("Invalid sender");
    expect(await rows("SELECT * FROM rapt_mail")).toEqual([]);
  });

  it("sends nothing when the LUW is rolled back", async () => {
    await app.pglite.exec("DELETE FROM rapt_mail");
    // the validation of the dates fails on save: the request is rolled back
    await app.pglite.exec("UPDATE zrt_travel SET description = 'ROLLBACK' WHERE travel_id = '00000002'");
    const result = await action(T2, "sendMail");
    expect(result.status).toBe(400);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await rows("SELECT * FROM rapt_mail")).toEqual([]);
  });
});
