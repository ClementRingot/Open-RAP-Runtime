/**
 * The administration of an application (decision D138), for the administration apps of the
 * launchpad: `<service path>$admin/<area>`, for the users with the role `ADMIN_ROLE` (`rapt_admin`
 * by default). Each area reads the tables of a service of the framework the code uses, as the apps
 * of SAP do: *Application Jobs* (schedule from a template, cancel, restart), *Display Application
 * Logs*, the sent e-mails (send again), the launchpad notifications (types and notifications of
 * every user) and the RAP business events. Nothing here changes the ABAP sources: the same in the
 * `standard` and `enhanced` modes.
 */

import { sql, type Kysely } from "kysely";
import { ADMIN_CATALOGS, adminAreas, administeredAreas, type AdminArea } from "@open-rap/model";
import type { Authorizations } from "./auth/authorizations.js";
import type { User } from "./auth/user.js";
import type { RapRuntime } from "./rap/runtime.js";
import { cancelJob, scheduleJob } from "./abap/jobs.js";
import { resendMail } from "./abap/mail.js";

export interface AdminAnswer {
  status: number;
  body?: unknown;
}

const LIMIT = 200;

const ok = (body: unknown): AdminAnswer => ({ status: 200, body });
const fail = (status: number, error: string): AdminAnswer => ({ status, body: { error } });

const iso = (value: unknown): string | null => (value === null || value === undefined ? null : new Date(value as string).toISOString());

/** The administration of an application: its areas, from the services its code uses. */
export class Administration {
  public readonly areas: AdminArea[];

  constructor(
    private readonly db: Kysely<unknown>,
    private readonly runtime: RapRuntime | undefined,
    private readonly adminRole: string,
    private readonly authorizations?: Authorizations,
  ) {
    this.areas = adminAreas(runtime?.model.services);
  }

  /** D139: the areas a user administers: those whose catalog its roles have (all of them with the role of the administrators). */
  public allowedAreas(user: User): AdminArea[] {
    return administeredAreas(this.areas, user.roles, this.authorizations?.catalogsByRole(), this.adminRole);
  }

  public allowed(user: User): boolean {
    return this.allowedAreas(user).length > 0;
  }

  /** A request of `$admin/<path>`: GET reads, POST runs an operation (`{ "operation": … }`). */
  public async handle(user: User, language: string, method: string, path: string, body: Record<string, unknown>): Promise<AdminAnswer> {
    const allowed = this.allowedAreas(user);
    if (allowed.length === 0) {
      return fail(403, `the administration needs the role ${this.adminRole} or a business catalog of an administration app`);
    }
    let segments: string[];
    try {
      segments = path.split("/").filter((s) => s !== "").map(decodeURIComponent);
    } catch {
      return fail(400, `malformed path: ${path}`);
    }
    const [area = "", id] = segments;
    if (area === "") {
      return ok({ areas: allowed });
    }
    if (!(this.areas as string[]).includes(area)) {
      return fail(404, `the application has no ${area} to administer`);
    }
    if (!(allowed as string[]).includes(area)) {
      return fail(403, `the administration of ${area} needs the business catalog ${ADMIN_CATALOGS[area as AdminArea].name}`);
    }
    switch (`${method} ${area}`) {
      case "GET jobs":
        return ok(await this.jobs());
      case "POST jobs":
        return this.jobOperation(user, language, body);
      case "GET logs":
        return id === undefined ? ok(await this.logs()) : this.logItems(id);
      case "GET mails":
        return id === undefined ? ok(await this.mails()) : this.mail(id);
      case "POST mails":
        return this.mailOperation(body);
      case "GET notifications":
        return ok(await this.notifications());
      case "POST notifications":
        return this.notificationOperation(body);
      case "GET events":
        return ok(await this.events());
      default:
        return fail(405, `${method} is not supported on ${area}`);
    }
  }

  // ------------------------------------------------------------------------------------- jobs

  private async jobs(): Promise<unknown> {
    const { rows } = await sql<Record<string, unknown>>`SELECT job_name, job_count, template_name, catalog_name, job_text, parameters, start_at, period_unit, period_value,
        iteration, status, status_text, error_text, job_user, created_at, started_at, finished_at
      FROM rapt_application_job ORDER BY start_at DESC, created_at DESC LIMIT ${LIMIT}`.execute(this.db);
    const model = this.runtime?.model.jobs;
    return {
      value: rows.map((r) => ({
        jobName: r["job_name"],
        jobCount: r["job_count"],
        template: r["template_name"],
        catalog: r["catalog_name"],
        text: r["job_text"],
        parameters: r["parameters"],
        startAt: iso(r["start_at"]),
        period: r["period_unit"] === "" ? "" : `${String(r["period_value"])} ${String(r["period_unit"])}`,
        iteration: r["iteration"],
        status: r["status"],
        statusText: r["status_text"],
        error: r["error_text"],
        user: r["job_user"],
        createdAt: iso(r["created_at"]),
        startedAt: iso(r["started_at"]),
        finishedAt: iso(r["finished_at"]),
      })),
      // D160: the templates of a component are scheduled and listed by the component
      templates: (model?.templates ?? []).filter((t) => t.component === undefined).map((t) => ({ name: t.name, text: t.text ?? t.name, catalog: t.catalog })),
    };
  }

  private async jobOperation(user: User, language: string, body: Record<string, unknown>): Promise<AdminAnswer> {
    const runtime = this.runtime;
    if (runtime === undefined) {
      return fail(409, "the application has no RAP runtime");
    }
    const text = (name: string): string => (typeof body[name] === "string" ? (body[name] as string) : "");
    switch (body["operation"]) {
      case "schedule": {
        const startAt = text("startAt") === "" ? undefined : new Date(text("startAt"));
        if (startAt !== undefined && Number.isNaN(startAt.getTime())) {
          return fail(400, `${text("startAt")} is not a date and time`);
        }
        const result = await scheduleJob(runtime, this.db, user, language, {
          template: text("template"),
          text: text("text"),
          ...(startAt === undefined ? {} : { startAt }),
          periodUnit: text("periodUnit"),
          periodValue: Number(body["periodValue"] ?? 0),
        });
        return "error" in result ? fail(400, result.error) : ok(result);
      }
      case "cancel": {
        const error = await cancelJob(this.db, text("jobName"), text("jobCount"));
        return error === undefined ? ok({}) : fail(409, error);
      }
      case "restart": {
        // the same template with the values of the job, now
        const { rows } = await sql<{ template_name: string; job_text: string; parameters: Parameters<typeof scheduleJob>[4]["values"] }>`SELECT template_name, job_text, parameters
          FROM rapt_application_job WHERE job_name = ${text("jobName")} AND job_count = ${text("jobCount")}`.execute(this.db);
        const job = rows[0];
        if (job === undefined) {
          return fail(404, `the job ${text("jobName")} ${text("jobCount")} does not exist`);
        }
        const result = await scheduleJob(runtime, this.db, user, language, { template: job.template_name, text: job.job_text, ...(job.parameters === undefined ? {} : { values: job.parameters }) });
        return "error" in result ? fail(400, result.error) : ok(result);
      }
      default:
        return fail(400, 'the operation is "schedule", "cancel" or "restart"');
    }
  }

  // ------------------------------------------------------------------------------ application logs

  private async logs(): Promise<unknown> {
    const { rows } = await sql<Record<string, unknown>>`SELECT l.log_handle, l.log_object, l.log_subobject, l.external_id, l.log_user, l.log_timestamp, l.expiry_date,
        count(i.item_number) AS items,
        coalesce(max(CASE i.severity WHEN 'A' THEN 4 WHEN 'E' THEN 3 WHEN 'W' THEN 2 WHEN 'S' THEN 1 WHEN 'I' THEN 1 ELSE 0 END), 0) AS level
      FROM rapt_application_log l LEFT JOIN rapt_application_log_item i ON i.log_handle = l.log_handle
      GROUP BY l.log_handle ORDER BY l.log_timestamp DESC LIMIT ${LIMIT}`.execute(this.db);
    const severities = ["", "S", "W", "E", "A"];
    return {
      value: rows.map((r) => ({
        handle: r["log_handle"],
        object: r["log_object"],
        subobject: r["log_subobject"],
        externalId: r["external_id"],
        user: r["log_user"],
        createdAt: iso(r["log_timestamp"]),
        expiry: r["expiry_date"] === null ? null : String(r["expiry_date"]).slice(0, 10),
        items: Number(r["items"]),
        severity: severities[Number(r["level"])] ?? "",
      })),
    };
  }

  private async logItems(handle: string): Promise<AdminAnswer> {
    const { rows } = await sql<Record<string, unknown>>`SELECT item_number, severity, category, message_text, msgid, msgno, msgv1, msgv2, msgv3, msgv4
      FROM rapt_application_log_item WHERE log_handle = ${handle} ORDER BY item_number`.execute(this.db);
    const { rows: logs } = await sql`SELECT 1 FROM rapt_application_log WHERE log_handle = ${handle}`.execute(this.db);
    if (logs.length === 0) {
      return fail(404, `no application log ${handle}`);
    }
    return ok({
      value: rows.map((r) => ({
        number: r["item_number"],
        severity: r["severity"],
        category: r["category"],
        text: r["message_text"],
        message: r["msgid"] === "" ? "" : `${String(r["msgid"])} ${String(r["msgno"])}`,
      })),
    });
  }

  // ---------------------------------------------------------------------------------------- mails

  private async mails(): Promise<unknown> {
    const { rows } = await sql<Record<string, unknown>>`SELECT mail_id, sender, recipients, subject, state, error_text, mail_user, created_at, sent_at
      FROM rapt_mail ORDER BY created_at DESC LIMIT ${LIMIT}`.execute(this.db);
    return {
      value: rows.map((r) => ({
        id: r["mail_id"],
        sender: r["sender"],
        recipients: r["recipients"],
        subject: r["subject"],
        state: r["state"],
        error: r["error_text"],
        user: r["mail_user"],
        createdAt: iso(r["created_at"]),
        sentAt: iso(r["sent_at"]),
      })),
    };
  }

  private async mail(id: string): Promise<AdminAnswer> {
    const { rows } = await sql<{ raw_message: string }>`SELECT raw_message FROM rapt_mail WHERE mail_id = ${id}`.execute(this.db);
    return rows[0] === undefined ? fail(404, `no mail ${id}`) : ok({ raw: rows[0].raw_message });
  }

  private async mailOperation(body: Record<string, unknown>): Promise<AdminAnswer> {
    if (body["operation"] !== "resend" || typeof body["id"] !== "string") {
      return fail(400, 'the operation is "resend", with the id of the mail');
    }
    const result = await resendMail(this.db, body["id"]);
    return result === undefined ? fail(404, `no mail ${body["id"]}`) : ok(result);
  }

  // ------------------------------------------------------------------------------- notifications

  private async notifications(): Promise<unknown> {
    const { rows: types } = await sql<Record<string, unknown>>`SELECT id, type_key, type_version, templates, actions FROM rapt_notification_type ORDER BY type_key, type_version`.execute(this.db);
    const { rows } = await sql<Record<string, unknown>>`SELECT id, notification_id, origin_id, type_key, type_version, priority, recipient, is_read, created_at
      FROM rapt_notification ORDER BY created_at DESC LIMIT ${LIMIT}`.execute(this.db);
    return {
      types: types.map((t) => ({
        id: t["id"],
        key: t["type_key"],
        version: t["type_version"],
        languages: [...new Set((t["templates"] as Array<{ Language: string }>).map((x) => x.Language.toUpperCase()))].join(", "),
        actions: [...new Set((t["actions"] as Array<{ ActionId: string }>).map((x) => x.ActionId))].join(", "),
      })),
      value: rows.map((r) => ({
        id: r["id"],
        notificationId: r["notification_id"],
        origin: r["origin_id"],
        type: `${String(r["type_key"])} ${String(r["type_version"])}`,
        priority: r["priority"],
        recipient: r["recipient"],
        isRead: r["is_read"],
        createdAt: iso(r["created_at"]),
      })),
    };
  }

  private async notificationOperation(body: Record<string, unknown>): Promise<AdminAnswer> {
    const id = typeof body["id"] === "string" ? body["id"] : "";
    if (body["operation"] === "deleteType") {
      const { rows } = await sql`DELETE FROM rapt_notification_type WHERE id::text = ${id} RETURNING id`.execute(this.db);
      return rows.length === 0 ? fail(404, `no notification type ${id}`) : ok({});
    }
    if (body["operation"] === "delete") {
      const { rows } = await sql`DELETE FROM rapt_notification WHERE id::text = ${id} RETURNING id`.execute(this.db);
      return rows.length === 0 ? fail(404, `no notification ${id}`) : ok({});
    }
    return fail(400, 'the operation is "delete" or "deleteType", with an id');
  }

  // --------------------------------------------------------------------------------------- events

  private async events(): Promise<unknown> {
    const { rows } = await sql<Record<string, unknown>>`SELECT event_id, entity, event, event_key, payload, state, delivery, error_text, event_user, created_at, processed_at
      FROM rapt_event ORDER BY created_at DESC LIMIT ${LIMIT}`.execute(this.db);
    return {
      value: rows.map((r) => ({
        id: r["event_id"],
        entity: r["entity"],
        event: r["event"],
        key: r["event_key"],
        payload: r["payload"],
        state: r["state"],
        delivery: r["delivery"],
        error: r["error_text"],
        user: r["event_user"],
        createdAt: iso(r["created_at"]),
        processedAt: iso(r["processed_at"]),
      })),
    };
  }
}
