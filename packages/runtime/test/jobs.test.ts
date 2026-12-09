/**
 * Application jobs (D135): a job catalog entry (SAJC) and a job template (SAJT); an action
 * schedules a periodic job with cl_apj_rt_api=>schedule_job; once its LUW is committed, the job
 * runs as the same user with the values of the template, overridden by those given, and saves
 * its EML changes; the next run of the chain is scheduled; a legacy job class
 * (IF_APJ_DT_EXEC_OBJECT, IF_APJ_RT_EXEC_OBJECT) that fails ends A with the reason; a job that has
 * not started is canceled.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Kysely } from "kysely";
import { abapGlobal } from "../src/abap/convert.js";
import { nextStart } from "../src/abap/jobs.js";
import { generatedVariant, SERVICE, variantChanges, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

/** The variant `jobs` of fixtures/variants.json (D135), also imported on the SAP BTP trial (round 3). */
export function jobsVariant(): Record<string, string | ((content: string) => string)> {
  return variantChanges("jobs");
}

let app: TestApp;

beforeAll(async () => {
  app = await writableApp(generatedVariant(jobsVariant()));
}, 180_000);

afterAll(async () => {
  await app?.close();
});

async function rows<T>(query: string): Promise<T[]> {
  return (await app.pglite.query<T>(query)).rows;
}

async function createTravel(id: string): Promise<string> {
  const created = await app.app.inject({
    method: "POST",
    url: `${SERVICE}Travel`,
    headers: JSON_HEADERS,
    payload: JSON.stringify({ TravelID: id, AgencyID: "070001", CustomerID: "000042", BeginDate: "2027-03-01", EndDate: "2027-03-10", BookingFee: "5.00", CurrencyCode: "EUR", Description: "Before" }),
  });
  expect(created.statusCode, created.body).toBe(201);
  return String((JSON.parse(created.body) as Record<string, unknown>)["TravelUUID"]);
}

async function description(uuid: string): Promise<unknown> {
  const read = await app.app.inject({ method: "GET", url: `${SERVICE}Travel(${uuid})?$select=Description`, headers: JSON_HEADERS });
  return (JSON.parse(read.body) as Record<string, unknown>)["Description"];
}

describe("the periodicity of application jobs (D135)", () => {
  it("adds minutes and hours to the moment, days, weeks and months to the time of the time zone", () => {
    const start = new Date("2027-03-27T03:00:00Z"); // 04:00 CET, the day before the summer time
    expect(nextStart(start, "MI", 15, "CET").toISOString()).toBe("2027-03-27T03:15:00.000Z");
    expect(nextStart(start, "H", 2, "CET").toISOString()).toBe("2027-03-27T05:00:00.000Z");
    // 04:00 CEST the next day
    expect(nextStart(start, "D", 1, "CET").toISOString()).toBe("2027-03-28T02:00:00.000Z");
    expect(nextStart(start, "W", 1, "UTC").toISOString()).toBe("2027-04-03T03:00:00.000Z");
    // the last day of the month when the day does not exist
    expect(nextStart(new Date("2027-01-31T10:00:00Z"), "M", 1, "UTC").toISOString()).toBe("2027-02-28T10:00:00.000Z");
  });
});

describe("application jobs (D135)", () => {
  it("are scheduled by cl_apj_rt_api, run after the commit with the values of the template, and chained", async () => {
    const inside = await createTravel("00000450");
    const outside = await createTravel("00000460");
    const accepted = await app.app.inject({ method: "POST", url: `${SERVICE}Travel(${inside})/${NS}.acceptTravel`, headers: JSON_HEADERS, payload: "{}" });
    expect(accepted.statusCode, accepted.body).toBe(200);

    await expect
      .poll(async () => rows<{ template_name: string; iteration: number; status: string; status_text: string }>("SELECT template_name, iteration, status, status_text FROM rapt_application_job ORDER BY template_name, iteration"), { timeout: 20_000 })
      .toEqual([
        { template_name: "ZRT_TRAVEL_JOB_T", iteration: 1, status: "F", status_text: "Finished" },
        { template_name: "ZRT_TRAVEL_JOB_T", iteration: 2, status: "S", status_text: "Scheduled" },
        { template_name: "ZRT_TRAVEL_LEGACY_T", iteration: 1, status: "A", status_text: "Failed" },
      ]);
    // P_TEXT given to schedule_job, S_ID of the template; the job ran as the user who scheduled it
    expect(await description(inside)).toMatch(/^Accepted ZRT_TRAVEL_JOB_T R \S+$/);
    expect(await description(outside)).toBe("Before");

    const [first, second] = await rows<{ job_name: string; job_text: string; start_at: Date; parameters: unknown }>(
      "SELECT job_name, job_text, start_at, parameters FROM rapt_application_job WHERE template_name = 'ZRT_TRAVEL_JOB_T' ORDER BY iteration",
    );
    expect(first?.job_text).toBe("Accepted travels");
    expect(second?.job_name).toBe(first?.job_name);
    expect(new Date(second?.start_at ?? 0).getTime() - new Date(first?.start_at ?? 0).getTime()).toBeGreaterThanOrEqual(60_000);
    expect(first?.parameters).toEqual([
      { name: "S_ID", sign: "I", option: "BT", low: "00000450", high: "00000459" },
      { name: "P_TEXT", sign: "I", option: "EQ", low: "Accepted", high: "" },
    ]);
    // the legacy job class: its default value P_FAIL = X, then cx_apj_rt_content
    const [legacy] = await rows<{ error_text: string }>("SELECT error_text FROM rapt_application_job WHERE template_name = 'ZRT_TRAVEL_LEGACY_T'");
    expect(legacy?.error_text).toMatch(/^CX_APJ_RT_CONTENT/);
  });

  it("cancel_job deletes the runs of a chain that have not started", async () => {
    const [scheduled] = await rows<{ job_name: string; job_count: string }>("SELECT job_name, job_count FROM rapt_application_job WHERE status = 'S'");
    expect(scheduled).toBeDefined();
    const abap = abapGlobal();
    const user = { id: "DEVELOPER", abapName: "DEVELOPER", roles: [], authenticatedBy: "development" as const };
    const call = async (method: string, name: string, count: string): Promise<string> => {
      try {
        await app.rap?.transaction(app.db as unknown as Kysely<unknown>, user, "E", async () => {
          await abap.Classes["CL_APJ_RT_API"][method]({ iv_jobname: new abap.types.Character(32).set(name), iv_jobcount: new abap.types.Character(8).set(count) });
        });
        return "";
      } catch (error) {
        return app.rap?.bridge.exceptionText(error) ?? String(error);
      }
    };
    expect(await call("cancel_job", scheduled?.job_name ?? "", scheduled?.job_count ?? "")).toBe("");
    expect(await rows("SELECT job_name FROM rapt_application_job WHERE status = 'S'")).toEqual([]);
    expect(await call("get_job_status", "NOTHING", "00000001")).toMatch(/the job NOTHING 00000001 does not exist/);
  });

  it("schedule nothing when the LUW is rolled back", async () => {
    const before = (await rows("SELECT job_name FROM rapt_application_job")).length;
    const uuid = await createTravel("00000451");
    // validateDates refuses the change of the dates in the same request: no save, no job
    const response = await app.app.inject({
      method: "POST",
      url: `${SERVICE}$batch`,
      headers: { "content-type": "multipart/mixed;boundary=b", accept: "multipart/mixed" },
      payload: [
        "--b",
        "Content-Type: multipart/mixed;boundary=c",
        "",
        "--c",
        "Content-Type:application/http",
        "Content-Transfer-Encoding:binary",
        "",
        `PATCH Travel(${uuid}) HTTP/1.1`,
        "Content-Type:application/json",
        "If-Match:*",
        "",
        JSON.stringify({ EndDate: "2027-02-01" }),
        "--c",
        "Content-Type:application/http",
        "Content-Transfer-Encoding:binary",
        "",
        `POST Travel(${uuid})/${NS}.acceptTravel HTTP/1.1`,
        "Content-Type:application/json",
        "If-Match:*",
        "",
        "{}",
        "--c--",
        "--b--",
        "",
      ].join("\r\n"),
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toMatch(/HTTP\/1\.1 200/);
    expect(await rows("SELECT job_name FROM rapt_application_job")).toHaveLength(before);
  });
});

describe("the administration of application jobs (D138)", () => {
  const admin = async (method: "GET" | "POST", body?: object): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await app.app.inject({ method, url: `${SERVICE}$admin/jobs`, headers: { "content-type": "application/json", accept: "application/json" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
    return { status: response.statusCode, body: JSON.parse(response.body) as Record<string, unknown> };
  };

  it("lists the jobs and the templates", async () => {
    const { status, body } = await admin("GET");
    expect(status).toBe(200);
    expect(body["templates"]).toEqual([
      { name: "ZRT_TRAVEL_JOB_T", text: "Travel job template", catalog: "ZRT_TRAVEL_JOB" },
      { name: "ZRT_TRAVEL_LEGACY_T", text: "Travel job template", catalog: "ZRT_TRAVEL_LEGACY" },
    ]);
    expect((body["value"] as Array<{ template: string; status: string }>).map((j) => `${j.template} ${j.status}`)).toContain("ZRT_TRAVEL_LEGACY_T A");
  });

  it("schedules a job from a template, and cancels it before it starts", async () => {
    const scheduled = await admin("POST", { operation: "schedule", template: "zrt_travel_job_t", text: "From the launchpad", startAt: "2099-01-01T08:00:00Z", periodUnit: "D", periodValue: 1 });
    expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(200);
    const { jobName, jobCount } = scheduled.body as { jobName: string; jobCount: string };
    const [row] = await rows<{ job_text: string; status: string; period_unit: string; parameters: unknown }>(`SELECT job_text, status, period_unit, parameters FROM rapt_application_job WHERE job_name = '${jobName}'`);
    expect(row).toMatchObject({ job_text: "From the launchpad", status: "S", period_unit: "D" });
    // the values of the template
    expect(row?.parameters).toEqual([
      { name: "P_TEXT", sign: "I", option: "EQ", low: "Template", high: "" },
      { name: "S_ID", sign: "I", option: "BT", low: "00000450", high: "00000459" },
    ]);
    expect((await admin("POST", { operation: "cancel", jobName, jobCount })).status).toBe(200);
    expect(await rows(`SELECT job_name FROM rapt_application_job WHERE job_name = '${jobName}'`)).toEqual([]);
    expect((await admin("POST", { operation: "cancel", jobName, jobCount })).status).toBe(409);
  });

  it("cancels a run that does not end (its application stopped during it): failed, and restartable", async () => {
    const scheduled = await admin("POST", { operation: "schedule", template: "ZRT_TRAVEL_JOB_T", startAt: "2099-01-01T08:00:00Z" });
    const { jobName, jobCount } = scheduled.body as { jobName: string; jobCount: string };
    await rows(`UPDATE rapt_application_job SET status = 'R', started_at = now() WHERE job_name = '${jobName}' RETURNING job_name`);
    expect((await admin("POST", { operation: "cancel", jobName, jobCount })).status).toBe(200);
    expect(await rows(`SELECT status, error_text FROM rapt_application_job WHERE job_name = '${jobName}'`)).toEqual([{ status: "A", error_text: "canceled during its run" }]);
    expect((await admin("POST", { operation: "cancel", jobName, jobCount })).status).toBe(409);
  });

  it("refuses an unknown template or periodicity", async () => {
    expect((await admin("POST", { operation: "schedule", template: "NOTHING" })).body).toEqual({ error: "the job template NOTHING does not exist" });
    expect((await admin("POST", { operation: "schedule", template: "ZRT_TRAVEL_JOB_T", periodUnit: "Y", periodValue: 1 })).status).toBe(400);
    expect((await admin("POST", { operation: "nothing" })).status).toBe(400);
  });

  it("restarts a job with its values, now", async () => {
    const [failed] = await rows<{ job_name: string; job_count: string }>("SELECT job_name, job_count FROM rapt_application_job WHERE template_name = 'ZRT_TRAVEL_LEGACY_T'");
    const restarted = await admin("POST", { operation: "restart", jobName: failed?.job_name, jobCount: failed?.job_count });
    expect(restarted.status, JSON.stringify(restarted.body)).toBe(200);
    await expect
      .poll(async () => rows<{ status: string }>("SELECT status FROM rapt_application_job WHERE template_name = 'ZRT_TRAVEL_LEGACY_T' ORDER BY created_at"), { timeout: 20_000 })
      .toEqual([{ status: "A" }, { status: "A" }]);
  });
});
