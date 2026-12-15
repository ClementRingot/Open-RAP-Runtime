/**
 * Application jobs (decision D135). cl_apj_rt_api=>schedule_job keeps the job in the table
 * rapt_application_job, in the LUW of the caller (status S, scheduled): a rolled back LUW schedules
 * nothing. The scheduler of the application runs the jobs whose start has come: after the commit
 * that scheduled a job, and every JOBS_POLL_SECONDS seconds (30 by default; JOBS=off: never).
 *
 * A job runs as the user who scheduled it, with the roles that user had then, in a LUW of its own:
 * the class of the catalog entry gets the values of the template, overridden by those given to
 * schedule_job; its EML changes are saved by COMMIT ENTITIES or at its end, as a bgPF operation
 * that is not controlled (D41). The job ends F (finished) or A (failed, with the reason).
 *
 * A periodic job is a chain of runs with the same job name: when a run starts, the next one is
 * scheduled (minutes, hours, days, weeks or months, the last three in the time zone of the
 * scheduling), until the number of runs or the end date of is_end_info.
 */

import { randomInt, randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { componentRuntimeTable, ianaTimeZone, same, type JobCatalogModel, type JobTemplateModel } from "@open-rap/model";
import type { User } from "../auth/user.js";
import type { JobLuw, RapRuntime } from "../rap/runtime.js";
import { setSubrc } from "./bridge.js";
import { abapGlobal, abapString, appendRow, component, rowsOf, type AbapData } from "./convert.js";

type Input = Record<string, AbapData> | undefined;
type Value = JobLuw["values"][number];

const UNITS = new Set(["MI", "H", "D", "W", "M"]);

const STATUS_TEXT: Record<string, string> = { S: "Scheduled", R: "In Process", F: "Finished", A: "Failed" };

interface JobRow {
  job_name: string;
  job_count: string;
  template_name: string;
  catalog_name: string;
  class_name: string;
  job_text: string;
  parameters: Value[];
  start_at: Date;
  period_unit: string;
  period_value: number;
  time_zone: string;
  end_type: string;
  end_iterations: number;
  end_at: Date | null;
  iteration: number;
  job_identity: User;
  job_language: string;
}

/** A packed time stamp (YYYYMMDDhhmmss, UTC) as a date; undefined when initial. */
export function stampToDate(value: AbapData | undefined): Date | undefined {
  const digits = abapString(value).replace(/\D/g, "").split(".")[0] ?? "";
  if (digits === "" || /^0+$/.test(digits)) {
    return undefined;
  }
  const s = digits.padStart(14, "0");
  const date = new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)), Number(s.slice(8, 10)), Number(s.slice(10, 12)), Number(s.slice(12, 14))));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** The wall-clock parts of a moment in an IANA time zone. */
function wallClock(date: Date, iana: string): number[] {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: iana, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map((p) => [p.type, Number(p.value)]),
  );
  return [parts["year"] ?? 0, (parts["month"] ?? 1) - 1, parts["day"] ?? 1, parts["hour"] ?? 0, parts["minute"] ?? 0, parts["second"] ?? 0];
}

/** The moment of a wall-clock time in an IANA time zone. */
function fromWallClock(parts: number[], iana: string): Date {
  const [y = 0, m = 0, d = 1, h = 0, mi = 0, s = 0] = parts;
  const wanted = Date.UTC(y, m, d, h, mi, s);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const [gy = 0, gm = 0, gd = 1, gh = 0, gmi = 0, gs = 0] = wallClock(new Date(guess), iana);
    guess += wanted - Date.UTC(gy, gm, gd, gh, gmi, gs);
  }
  return new Date(guess);
}

/**
 * The next start of a periodic job: minutes and hours are added to the moment; days, weeks and
 * months to the wall-clock time of the time zone (SAP key), so that 04:00 stays 04:00 across a
 * change of the daylight saving time. A month keeps its day, or takes the last day of the month.
 */
export function nextStart(start: Date, unit: string, value: number, timeZone: string): Date {
  if (unit === "MI") {
    return new Date(start.getTime() + value * 60_000);
  }
  if (unit === "H") {
    return new Date(start.getTime() + value * 3_600_000);
  }
  const iana = ianaTimeZone(timeZone || "UTC") ?? "Etc/UTC";
  const [y = 0, m = 0, d = 1, h = 0, mi = 0, s = 0] = wallClock(start, iana);
  if (unit === "M") {
    const month = m + value;
    const last = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
    return fromWallClock([y, month, Math.min(d, last), h, mi, s], iana);
  }
  return fromWallClock([y, m, d + value * (unit === "W" ? 7 : 1), h, mi, s], iana);
}

const jobCount = (): string => String(randomInt(0, 100_000_000)).padStart(8, "0");
const jobName = (): string => randomUUID().replace(/-/g, "").toUpperCase();

/** The parameter values of a job: those of the template, each overridden by the values given for it. */
function jobValues(template: JobTemplateModel, given: Value[]): Value[] {
  const names = new Set(given.map((v) => v.name));
  const values: Value[] = [];
  for (const parameter of template.parameters) {
    if (!names.has(parameter.name)) {
      values.push(...parameter.ranges.map((r) => ({ name: parameter.name, ...r })));
    }
  }
  return [...values, ...given];
}

/** The scheduler of the application jobs of a runtime: one per database. */
class JobScheduler {
  private polling: Promise<void> | undefined;
  private again = false;
  private timer: NodeJS.Timeout | undefined;

  public constructor(
    private readonly runtime: RapRuntime,
    private readonly db: Kysely<unknown>,
  ) {}

  public start(seconds: number): void {
    if (this.timer === undefined && seconds > 0) {
      this.timer = setInterval(() => void this.poll(), seconds * 1000);
      this.timer.unref();
    }
  }

  public stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** Runs the jobs whose start has come, one after the other; a poll during a poll runs once more after it. */
  public poll(): Promise<void> {
    if (this.polling !== undefined) {
      this.again = true;
      return this.polling;
    }
    this.polling = (async () => {
      do {
        this.again = false;
        await this.runDue();
      } while (this.again);
    })()
      .catch((error: unknown) => {
        process.stderr.write(`open-rap-runtime: application jobs: ${(error as Error).stack ?? String(error)}\n`);
      })
      .finally(() => {
        this.polling = undefined;
      });
    return this.polling;
  }

  private async runDue(): Promise<void> {
    for (;;) {
      const { rows } = await sql<{ job_name: string; job_count: string }>`SELECT job_name, job_count FROM rapt_application_job
        WHERE status = 'S' AND start_at <= now() ORDER BY start_at, created_at LIMIT 1`.execute(this.db);
      const next = rows[0];
      if (next === undefined) {
        return;
      }
      // the claim: another instance of the application may have taken it
      const claimed = await sql<JobRow>`UPDATE rapt_application_job SET status = 'R', status_text = ${STATUS_TEXT["R"] ?? ""}, started_at = now()
        WHERE job_name = ${next.job_name} AND job_count = ${next.job_count} AND status = 'S' RETURNING *`.execute(this.db);
      const job = claimed.rows[0];
      if (job !== undefined) {
        try {
          await this.chain(job);
        } catch (error) {
          // the run still happens (and ends): only the next one of the chain is missing
          process.stderr.write(`open-rap-runtime: application job ${job.job_name}: the next run could not be scheduled: ${(error as Error).message}\n`);
        }
        await this.run(job);
      }
    }
  }

  /** Schedules the next run of a periodic job, unless the chain has ended. */
  private async chain(job: JobRow): Promise<void> {
    if (job.period_unit === "" || job.period_value <= 0) {
      return;
    }
    if (job.end_type === "NUM" && job.iteration >= job.end_iterations) {
      return;
    }
    let start = nextStart(new Date(job.start_at), job.period_unit, job.period_value, job.time_zone);
    // the runs missed while the application was stopped are not caught up
    while (start.getTime() <= Date.now()) {
      start = nextStart(start, job.period_unit, job.period_value, job.time_zone);
    }
    if (job.end_type === "DAT" && job.end_at !== null && start.getTime() > new Date(job.end_at).getTime()) {
      return;
    }
    await sql`INSERT INTO rapt_application_job (job_name, job_count, template_name, catalog_name, class_name, job_text, parameters, start_at,
        period_unit, period_value, time_zone, end_type, end_iterations, end_at, iteration, status, status_text, job_user, job_identity, job_language)
      VALUES (${job.job_name}, ${jobCount()}, ${job.template_name}, ${job.catalog_name}, ${job.class_name}, ${job.job_text}, ${JSON.stringify(job.parameters)}, ${start},
        ${job.period_unit}, ${job.period_value}, ${job.time_zone}, ${job.end_type}, ${job.end_iterations}, ${job.end_at}, ${job.iteration + 1}, 'S', ${STATUS_TEXT["S"] ?? ""},
        ${job.job_identity.abapName}, ${JSON.stringify(job.job_identity)}, ${job.job_language})`.execute(this.db);
  }

  private async run(job: JobRow): Promise<void> {
    const background = { controlled: false, committed: false, rolledBack: false };
    let status = "F";
    let error = "";
    try {
      await this.runtime.transaction(
        this.db,
        job.job_identity,
        job.job_language,
        async (tx) => {
          await abapGlobal().Classes["ZRAP_CL_APJ_RUNNER"].zrap_run({ class_name: new (abapGlobal().types.String)().set(job.class_name) });
          if (!background.committed && !background.rolledBack) {
            // the changes of the job's EML are saved at its end, as for a bgPF operation (D41)
            const responses = await tx.save();
            if (responses.hasFailed) {
              throw new Error(`the save sequence failed: ${responses.reported.map((r) => r.message.text).join("; ") || "failed instances"}`);
            }
          }
        },
        { background, job: { name: job.job_name, count: job.job_count, catalog: job.catalog_name, template: job.template_name, values: job.parameters } },
      );
    } catch (e) {
      status = "A";
      const name = (e as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
      error = name !== undefined ? `${name}: ${this.runtime.bridge.exceptionText(e)}` : e instanceof Error ? e.message : String(e);
      process.stderr.write(`open-rap-runtime: application job ${job.template_name} ${job.job_name} ${job.job_count} failed: ${error}\n`);
    }
    // a run canceled by an administrator meanwhile (stuck, D138) stays canceled
    await sql`UPDATE rapt_application_job SET status = ${status}, status_text = ${STATUS_TEXT[status] ?? ""}, error_text = ${error}, finished_at = now()
      WHERE job_name = ${job.job_name} AND job_count = ${job.job_count} AND status = 'R'`.execute(this.db);
  }
}

const schedulers = new WeakMap<RapRuntime, JobScheduler>();

function schedulerOf(runtime: RapRuntime, db: Kysely<unknown>): JobScheduler {
  let scheduler = schedulers.get(runtime);
  if (scheduler === undefined) {
    scheduler = new JobScheduler(runtime, db);
    schedulers.set(runtime, scheduler);
  }
  return scheduler;
}

/**
 * Starts the scheduler of the application jobs of an application (JOBS=off: none); the jobs whose
 * start has come run at once. Returns the function that stops it.
 */
export function startJobScheduler(runtime: RapRuntime, db: Kysely<unknown>, env: NodeJS.ProcessEnv = process.env): () => void {
  if (runtime.model.services?.jobs !== true || env["JOBS"] === "off") {
    return () => undefined;
  }
  const scheduler = schedulerOf(runtime, db);
  const seconds = Number(env["JOBS_POLL_SECONDS"] ?? "30");
  scheduler.start(Number.isFinite(seconds) && seconds > 0 ? seconds : 30);
  void scheduler.poll();
  return () => scheduler.stop();
}

/** Runs the application jobs whose start has come (tests). */
export async function runDueJobs(runtime: RapRuntime, db: Kysely<unknown>): Promise<void> {
  await schedulerOf(runtime, db).poll();
}

/** D160: the table of the jobs of a template: the table of its component, whose scheduler runs them. */
function jobTable(template: JobTemplateModel): string {
  return componentRuntimeTable("rapt_application_job", template.component);
}

/** D160: the tables the jobs the application schedules are in: its own, those of its components. */
function jobTables(model: RapRuntime["model"]): string[] {
  const components = new Set((model.jobs?.templates ?? []).flatMap((t) => (t.component === undefined ? [] : [t.component])));
  return [...(model.services?.jobs === true ? ["rapt_application_job"] : []), ...[...components].map((c) => componentRuntimeTable("rapt_application_job", c))];
}

/** D160: the table of a scheduled job, found in the tables of the application and of its components. */
async function tableOfJob(model: RapRuntime["model"], db: Kysely<unknown>, name: string, count: string): Promise<{ table: string; status: string; text: string } | undefined> {
  for (const table of jobTables(model)) {
    const { rows } = await sql<{ status: string; status_text: string }>`SELECT status, status_text FROM ${sql.table(table)} WHERE job_name = ${name} AND job_count = ${count}`.execute(db);
    if (rows[0] !== undefined) {
      return { table, status: rows[0].status, text: rows[0].status_text };
    }
  }
  return undefined;
}

export function installJobs(kernel: AbapData, runtime: RapRuntime): void {
  const model = runtime.model;
  const catalogOf = (template: JobTemplateModel): JobCatalogModel | undefined => (model.jobs?.catalogs ?? []).find((c) => c.name === template.catalog);

  kernel.apj_jobkey = async (input: Input): Promise<void> => {
    input?.["ev_jobname"]?.set(jobName());
    input?.["ev_jobcount"]?.set(jobCount());
  };

  kernel.apj_schedule = async (input: Input): Promise<void> => {
    const context = runtime.context();
    const fail = (text: string): void => {
      input?.["error"]?.set(text);
    };
    const name = abapString(input?.["template"]).toUpperCase();
    const template = (model.jobs?.templates ?? []).find((t) => t.name === name);
    const catalog = template === undefined ? undefined : catalogOf(template);
    if (template === undefined || catalog === undefined) {
      fail(`the job template ${name} does not exist`);
      return;
    }
    const given: Value[] = rowsOf(input?.["values"]).map((row) => ({
      name: abapString(component(row, "name")).toUpperCase(),
      sign: abapString(component(row, "sign")).trim() || "I",
      option: abapString(component(row, "option")).trim(),
      low: abapString(component(row, "low")).trimEnd(),
      high: abapString(component(row, "high")).trimEnd(),
    }));
    const unknown = given.find((v) => !catalog.parameters.some((p) => p.name === v.name));
    if (unknown !== undefined) {
      fail(`the job catalog entry ${catalog.name} has no parameter ${unknown.name}`);
      return;
    }
    // a parameter given without a value range is initial: the values of the template are not used
    const values = jobValues(template, given);
    const missing = catalog.parameters.find((p) => p.mandatory === true && !values.some((v) => v.name === p.name && v.option !== "" && (v.low !== "" || v.high !== "")));
    if (missing !== undefined) {
      fail(`the mandatory parameter ${missing.name} has no value`);
      return;
    }
    const immediately = abapString(input?.["start_immediately"]).trim() !== "";
    const at = stampToDate(input?.["start_at"]);
    if (!immediately && at === undefined) {
      fail("the start of the job is missing: is_start_info-start_immediately or is_start_info-timestamp");
      return;
    }
    const unit = abapString(input?.["period_unit"]).trim().toUpperCase();
    const period = Number(abapString(input?.["period_value"]) || "0");
    if (unit !== "" && (!UNITS.has(unit) || period <= 0)) {
      fail(`unknown periodicity ${unit} ${period}: periodic_granularity is MI, H, D, W or M, and periodic_value is positive`);
      return;
    }
    const endType = abapString(input?.["end_type"]).trim().toUpperCase();
    if (endType !== "" && endType !== "NUM" && endType !== "DAT") {
      fail(`unknown end of the periodicity ${endType}: NUM or DAT`);
      return;
    }
    const user = abapString(input?.["user"]).trim().toUpperCase();
    if (user !== "" && !same(user, context.user.abapName)) {
      fail(`iv_username: Open RAP Runtime schedules a job for the current user only (${context.user.abapName})`);
      return;
    }
    let jobname = abapString(input?.["jobname"]).trim();
    let jobcount = abapString(input?.["jobcount"]).trim();
    if ((jobname === "") !== (jobcount === "")) {
      fail("iv_jobname and iv_jobcount go together (cl_apj_rt_api=>generate_jobkey)");
      return;
    }
    if (jobname === "") {
      jobname = jobName();
      jobcount = jobCount();
    }
    const identity: User = { ...context.user };
    delete identity.session;
    const timeZone = abapString(input?.["time_zone"]).trim();
    const endAt = stampToDate(input?.["end_at"]);
    try {
      // D160: a job of a template of a component goes to its table: its scheduler runs it
      await sql`INSERT INTO ${sql.table(jobTable(template))} (job_name, job_count, template_name, catalog_name, class_name, job_text, parameters, start_at,
          period_unit, period_value, time_zone, end_type, end_iterations, end_at, iteration, status, status_text, job_user, job_identity, job_language)
        VALUES (${jobname}, ${jobcount}, ${template.name}, ${catalog.name}, ${catalog.className}, ${abapString(input?.["text"]).trim() || template.text || template.name},
          ${JSON.stringify(values)}, ${immediately ? new Date() : (at as Date)}, ${unit}, ${unit === "" ? 0 : period}, ${timeZone}, ${endType},
          ${Number(abapString(input?.["end_iterations"]) || "0")}, ${endAt ?? null}, 1, 'S', ${STATUS_TEXT["S"] ?? ""}, ${context.user.abapName}, ${JSON.stringify(identity)}, ${context.language})`.execute(context.tx.db);
    } catch (error) {
      fail(`the job ${jobname} ${jobcount} cannot be scheduled: ${(error as Error).message}`);
      return;
    }
    input?.["ev_jobname"]?.set(jobname);
    input?.["ev_jobcount"]?.set(jobcount);
    // the job runs once the LUW is committed, if its start has come (a job of a component, at the
    // next poll of the component)
    if (template.component === undefined) {
      context.afterCommit.push(async (luw) => {
        await schedulerOf(runtime, luw.db).poll();
      });
    }
  };

  kernel.apj_status = async (input: Input): Promise<void> => {
    const job = await tableOfJob(model, runtime.context().tx.db, abapString(input?.["jobname"]), abapString(input?.["jobcount"]));
    input?.["status"]?.set(job?.status ?? "");
    input?.["text"]?.set(job?.text ?? "");
  };

  kernel.apj_cancel = async (input: Input): Promise<void> => {
    const db = runtime.context().tx.db;
    const name = abapString(input?.["jobname"]);
    const count = abapString(input?.["jobcount"]);
    const job = await tableOfJob(model, db, name, count);
    if (job === undefined) {
      input?.["error"]?.set(`the job ${name} ${count} does not exist`);
      return;
    }
    if (job.status === "R") {
      input?.["error"]?.set(`the job ${name} ${count} is running: Open RAP Runtime cannot cancel a running job`);
      return;
    }
    // a job that has not started is deleted; a periodic job, with the runs of its chain to come
    await sql`DELETE FROM ${sql.table(job.table)} WHERE job_name = ${name} AND status = 'S'`.execute(db);
  };

  kernel.apj_runtime_info = async (input: Input): Promise<void> => {
    const job = runtime.context().job;
    input?.["ev_jobname"]?.set(job?.name ?? "");
    input?.["ev_jobcount"]?.set(job?.count ?? "");
    input?.["ev_catalog_name"]?.set(job?.catalog ?? "");
    input?.["ev_template_name"]?.set(job?.template ?? "");
  };

  kernel.apj_values = async (input: Input): Promise<void> => {
    const table = input?.["values"];
    for (const value of runtime.context().job?.values ?? []) {
      appendRow(table, (row) => {
        component(row, "name")?.set(value.name);
        component(row, "sign")?.set(value.sign);
        component(row, "option")?.set(value.option);
        component(row, "low")?.set(value.low);
        component(row, "high")?.set(value.high);
      });
    }
    setSubrc(0);
  };
}

// ------------------------------------------------------------------- administration (D138)

/** A job scheduled by the administration of the launchpad: a template, its values or those given. */
export interface AdminJobRequest {
  template: string;
  text?: string;
  /** Default: now. */
  startAt?: Date;
  periodUnit?: string;
  periodValue?: number;
  /** The values of the parameters (a restart: those of the job restarted); default: those of the template. */
  values?: Value[];
}

/**
 * Schedules a job for a user, outside of ABAP (the *Application Jobs* app of the launchpad, D138):
 * the checks of cl_apj_rt_api=>schedule_job; the job runs at once when its start has come.
 */
export async function scheduleJob(runtime: RapRuntime, db: Kysely<unknown>, user: User, language: string, request: AdminJobRequest): Promise<{ jobName: string; jobCount: string } | { error: string }> {
  const name = request.template.trim().toUpperCase();
  // D160: the jobs of the templates of a component are scheduled by the component, not by this application
  const template = (runtime.model.jobs?.templates ?? []).find((t) => t.name === name && t.component === undefined);
  const catalog = template === undefined ? undefined : (runtime.model.jobs?.catalogs ?? []).find((c) => c.name === template.catalog);
  if (template === undefined || catalog === undefined) {
    return { error: `the job template ${name} does not exist` };
  }
  const values = request.values ?? jobValues(template, []);
  const missing = catalog.parameters.find((p) => p.mandatory === true && !values.some((v) => v.name === p.name && v.option !== "" && (v.low !== "" || v.high !== "")));
  if (missing !== undefined) {
    return { error: `the mandatory parameter ${missing.name} has no value` };
  }
  const unit = (request.periodUnit ?? "").trim().toUpperCase();
  const period = request.periodValue ?? 0;
  if (unit !== "" && (!UNITS.has(unit) || !(period > 0))) {
    return { error: `unknown periodicity ${unit} ${period}: MI, H, D, W or M, and a positive value` };
  }
  const jobname = jobName();
  const jobcount = jobCount();
  const identity: User = { ...user };
  delete identity.session;
  await sql`INSERT INTO rapt_application_job (job_name, job_count, template_name, catalog_name, class_name, job_text, parameters, start_at,
      period_unit, period_value, time_zone, end_type, end_iterations, end_at, iteration, status, status_text, job_user, job_identity, job_language)
    VALUES (${jobname}, ${jobcount}, ${template.name}, ${catalog.name}, ${catalog.className}, ${request.text?.trim() || template.text || template.name},
      ${JSON.stringify(values)}, ${request.startAt ?? new Date()}, ${unit}, ${unit === "" ? 0 : period}, ${user.timeZone ?? ""}, '', 0, ${null}, 1, 'S', ${STATUS_TEXT["S"] ?? ""},
      ${user.abapName}, ${JSON.stringify(identity)}, ${language})`.execute(db);
  void schedulerOf(runtime, db).poll();
  return { jobName: jobname, jobCount: jobcount };
}

/** Cancels a job that has not started (with the runs of its chain to come); the reason when it cannot. */
export async function cancelJob(db: Kysely<unknown>, name: string, count: string): Promise<string | undefined> {
  const { rows } = await sql<{ status: string }>`SELECT status FROM rapt_application_job WHERE job_name = ${name} AND job_count = ${count}`.execute(db);
  const status = rows[0]?.status;
  if (status === undefined) {
    return `the job ${name} ${count} does not exist`;
  }
  if (status === "R") {
    // a run that does not end (its application stopped during it): failed, so that it can be restarted
    await sql`UPDATE rapt_application_job SET status = 'A', status_text = ${STATUS_TEXT["A"] ?? ""}, error_text = 'canceled during its run', finished_at = now()
      WHERE job_name = ${name} AND job_count = ${count} AND status = 'R'`.execute(db);
    return undefined;
  }
  if (status !== "S") {
    return `the job ${name} ${count} is ${STATUS_TEXT[status] ?? status}: only a scheduled job or a job in process can be canceled`;
  }
  await sql`DELETE FROM rapt_application_job WHERE job_name = ${name} AND status = 'S'`.execute(db);
  return undefined;
}
