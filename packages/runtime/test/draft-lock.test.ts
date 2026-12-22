/**
 * The lock of a draft and its end (D188): 15 minutes after the last change of the draft, the
 * active instance can be changed again; a draft of an instance changed in the meantime (its total
 * ETag) cannot be resumed any more, only discarded.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { FastifyInstance } from "fastify";
import { PGliteDialect, sql } from "kysely";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Model } from "@open-rap/model";
import { createApp } from "../src/app.js";
import { applySchema, createDatabase, createPostgresDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { B1, DRAFT_CHANGES, generatedVariant, POSTGRES_AVAILABLE, postgresDatabase, SEED, SERVICE, T1, variantChanges, type GeneratedFixture } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const API = "/sap/opu/odata4/sap/zrt_api_travel_o4/srvd/sap/zrt_ui_travel/0001/";
let fixture: GeneratedFixture;
let pglite: PGlite;
let db: Database;
let alice: FastifyInstance;
let bob: FastifyInstance;

beforeAll(async () => {
  fixture = await generatedVariant({ ...DRAFT_CHANGES, ...variantChanges("webapi") });
  const folder = path.join(fixture.dir, "apis", "zrt_api_travel_o4");
  const apis = [{ model: JSON.parse(readFileSync(path.join(folder, "model.json"), "utf8")) as Model, metadata: readFileSync(path.join(folder, "metadata.xml"), "utf8") }];
  pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  await pglite.exec("SET TIME ZONE 'UTC'");
  await pglite.exec(fixture.schema);
  await pglite.exec(SEED);
  db = createDatabase(new PGliteDialect({ pglite }));
  const rap = await RapRuntime.load(fixture.model, fixture.abapDir);
  alice = await createApp({ model: fixture.model, metadata: fixture.metadata, apis, db, rap, auth: { mode: "none", user: "ALICE" } });
  bob = await createApp({ model: fixture.model, metadata: fixture.metadata, apis, db, rap, auth: { mode: "none", user: "BOB" } });
}, 180_000);

afterAll(async () => {
  await alice?.close();
  await bob?.close();
  await db?.destroy();
});

afterEach(async () => {
  await pglite.exec("DELETE FROM zrt_d_travel; DELETE FROM zrt_d_booking; DELETE FROM rapt_draft_admin");
});

const HEADERS = { "content-type": "application/json", accept: "application/json", "if-match": "*" };
type Response = { status: number; body: Record<string, unknown> };

async function call(app: FastifyInstance, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<Response> {
  const response = await app.inject({ method, url: url.startsWith("/") ? url : `${SERVICE}${url}`, headers: HEADERS, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const travel = (active: boolean): string => `Travel(TravelUUID=${T1},IsActiveEntity=${active})`;
const draft = (app: FastifyInstance, action: string, body: unknown = {}): Promise<Response> => call(app, "POST", `${travel(action === "Edit")}/${NS}.${action}`, body);
/** The draft was changed for the last time `minutes` ago. */
const age = async (minutes: number): Promise<void> => {
  await pglite.exec(`UPDATE rapt_draft_admin SET "LastChangeDateTime" = now() - interval '${minutes} minutes'`);
};
const outdated = { status: 409, body: { error: { code: "DRAFT_OUTDATED" } } };

describe("the lock of a draft (D188)", () => {
  it("keeps the total ETag of the behavior definition in the model", () => {
    expect(fixture.model.behaviors.find((b) => b.name === "ZRT_R_TRAVEL")?.entities[0]?.totalEtag).toBe("LastChangedAt");
  });

  it("locks the active instance for 15 minutes after the last change of the draft", async () => {
    expect((await draft(alice, "Edit")).status).toBe(201);
    await age(14);
    expect((await call(bob, "PATCH", `${API}Travel(${T1})`, { Description: "Too early" })).status).toBe(409);
    expect((await call(bob, "PATCH", travel(true), { Description: "Too early" })).status).toBe(409);
    await age(16);
    expect((await call(bob, "PATCH", `${API}Travel(${T1})`, { Description: "By the Web API" })).status).toBe(200);
    expect((await call(bob, "PATCH", travel(true), { Description: "By the UI service" })).status).toBe(200);
    expect((await call(bob, "POST", `${travel(true)}/${NS}.acceptTravel`, {})).status).toBeLessThan(300);
  });

  it("resumes a draft whose active instance did not change, and locks it again", async () => {
    expect((await draft(alice, "Edit")).status).toBe(201);
    expect((await call(alice, "PATCH", travel(false), { Description: "Before the pause" })).status).toBe(200);
    await age(60);
    // the change of the draft resumes it
    expect((await call(alice, "PATCH", travel(false), { BookingFee: 21 })).status).toBe(200);
    expect((await call(bob, "PATCH", `${API}Travel(${T1})`, { Description: "Too late" })).status).toBe(409);
    await age(60);
    expect((await draft(alice, "Resume")).status).toBe(204);
    expect((await call(bob, "PATCH", `${API}Travel(${T1})`, { Description: "Too late" })).status).toBe(409);
    await age(60);
    // Edit without PreserveChanges gives the draft back, resumed
    expect((await draft(alice, "Edit", { PreserveChanges: false })).body).toMatchObject({ Description: "Before the pause" });
    await age(60);
    expect((await draft(alice, "Activate")).body).toMatchObject({ Description: "Before the pause", IsActiveEntity: true });
  });

  it("refuses to go on with a draft whose active instance changed, which can be discarded", async () => {
    expect((await draft(alice, "Edit")).status).toBe(201);
    expect((await call(alice, "PATCH", travel(false), { Description: "Of the draft" })).status).toBe(200);
    await age(16);
    expect((await call(bob, "PATCH", `${API}Travel(${T1})`, { Description: "Of the other user" })).status).toBe(200);
    expect(await draft(alice, "Resume")).toMatchObject(outdated);
    expect(await call(alice, "PATCH", travel(false), { Description: "Again" })).toMatchObject(outdated);
    expect(await call(alice, "POST", `${travel(false)}/${NS}.acceptTravel`, {})).toMatchObject(outdated);
    expect(await draft(alice, "Prepare")).toMatchObject(outdated);
    expect(await draft(alice, "Activate")).toMatchObject(outdated);
    expect((await call(alice, "GET", travel(true))).body).toMatchObject({ Description: "Of the other user" });
    expect((await draft(alice, "Discard")).status).toBe(204);
    // a new draft starts from the active instance
    expect((await draft(alice, "Edit")).body).toMatchObject({ Description: "Of the other user" });
    expect((await call(alice, "PATCH", travel(false), { Description: "Of the second draft" })).status).toBe(200);
    expect((await draft(alice, "Activate")).status).toBe(201);
  });

  it("replaces an outdated draft at the next Edit, except with PreserveChanges", async () => {
    expect((await draft(alice, "Edit")).status).toBe(201);
    expect((await call(alice, "PATCH", travel(false), { Description: "Lost" })).status).toBe(200);
    await age(16);
    expect((await call(bob, "PATCH", `${API}Travel(${T1})`, { Description: "Kept" })).status).toBe(200);
    expect(await draft(alice, "Edit", { PreserveChanges: true })).toMatchObject({ status: 409, body: { error: { code: "DRAFT_EXISTS" } } });
    expect((await draft(alice, "Edit", { PreserveChanges: false })).body).toMatchObject({ Description: "Kept" });
    expect((await draft(alice, "Activate")).status).toBe(201);
  });

  it("changes the total ETag of the root with a child", async () => {
    const changedAt = async (): Promise<unknown> => (await call(alice, "GET", travel(true))).body["LastChangedAt"];
    expect((await draft(alice, "Edit")).status).toBe(201);
    await age(16);
    const before = await changedAt();
    const booking = await call(bob, "PATCH", `${API}Booking(${B1})`, { CarrierID: "LH" });
    expect(booking.status, JSON.stringify(booking.body)).toBe(200);
    expect(await changedAt()).not.toEqual(before);
    expect(await draft(alice, "Activate")).toMatchObject(outdated);
  });

  it("refuses the draft of a deleted instance", async () => {
    const created = await call(alice, "POST", "Travel", { TravelID: "00000999", AgencyID: "070001", CustomerID: "000100", BeginDate: "2027-04-01", EndDate: "2027-04-05", CurrencyCode: "EUR", IsActiveEntity: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const other = (active: boolean): string => `Travel(TravelUUID=${String(created.body["TravelUUID"])},IsActiveEntity=${active})`;
    expect((await call(alice, "POST", `${other(true)}/${NS}.Edit`, {})).status).toBe(201);
    await age(16);
    expect((await call(bob, "DELETE", other(true))).status).toBe(204);
    expect(await call(alice, "POST", `${other(false)}/${NS}.Activate`, {})).toMatchObject(outdated);
    expect((await call(alice, "POST", `${other(false)}/${NS}.Discard`, {})).status).toBe(204);
  });

  it("goes on with a new draft after its lock expired", async () => {
    const created = await call(alice, "POST", "Travel", { TravelID: "00000998", AgencyID: "070001", CustomerID: "000100", BeginDate: "2027-04-01", EndDate: "2027-04-05", CurrencyCode: "EUR" });
    const url = `Travel(TravelUUID=${String(created.body["TravelUUID"])},IsActiveEntity=false)`;
    await age(3000);
    expect((await call(alice, "PATCH", url, { Description: "Two days later" })).status).toBe(200);
    expect((await call(alice, "POST", `${url}/${NS}.Activate`, {})).status).toBe(201);
  });

  it("tells a lock from unsaved changes: InProcessByUser is empty once the lock expired", async () => {
    expect((await draft(alice, "Edit")).status).toBe(201);
    const list = (state: "eq" | "ne"): string => `Travel?$filter=IsActiveEntity eq true and HasDraftEntity eq true and SiblingEntity/IsActiveEntity eq null and DraftAdministrativeData/InProcessByUser ${state} ''&$select=TravelID&$expand=DraftAdministrativeData($select=InProcessByUser,LastChangedByUser)`;
    expect((await call(bob, "GET", list("ne"))).body["value"]).toEqual([expect.objectContaining({ DraftAdministrativeData: expect.objectContaining({ InProcessByUser: "ALICE" }) })]);
    expect((await call(bob, "GET", list("eq"))).body["value"]).toEqual([]);
    await age(16);
    expect((await call(bob, "GET", list("ne"))).body["value"]).toEqual([]);
    expect((await call(bob, "GET", list("eq"))).body["value"]).toEqual([expect.objectContaining({ DraftAdministrativeData: expect.objectContaining({ InProcessByUser: "", LastChangedByUser: "ALICE" }) })]);
    // the other user may take the instance over
    expect((await draft(bob, "Edit")).status).toBe(201);
    expect((await call(alice, "GET", travel(false))).status).toBe(404);
  });
});

describe.skipIf(!POSTGRES_AVAILABLE)("the lock of a draft on PostgreSQL (D188)", () => {
  it("does not edit nor resume an instance another transaction is changing", async () => {
    const database = await postgresDatabase("draft_lock");
    if (database === undefined) return;
    const holder = new pg.Client({ connectionString: database.url });
    const postgres = createPostgresDatabase(database.url, { max: 4 });
    let app: FastifyInstance | undefined;
    try {
      await applySchema(postgres, fixture.schema);
      await sql.raw(SEED).execute(postgres);
      app = await createApp({ model: fixture.model, metadata: fixture.metadata, db: postgres, rap: await RapRuntime.load(fixture.model, fixture.abapDir), auth: { mode: "none", user: "ALICE" } });
      await holder.connect();
      const change = async (): Promise<void> => {
        await holder.query("BEGIN");
        await holder.query("UPDATE zrt_travel SET description = 'under way', last_changed_at = now() WHERE travel_uuid = $1", [T1]);
      };
      await change();
      expect(await draft(app, "Edit")).toMatchObject({ status: 409, body: { error: { code: "LOCKED" } } });
      await holder.query("COMMIT");
      expect((await draft(app, "Edit")).body).toMatchObject({ Description: "under way" });
      await holder.query(`UPDATE rapt_draft_admin SET "LastChangeDateTime" = now() - interval '16 minutes'`);
      await change();
      expect(await draft(app, "Resume")).toMatchObject({ status: 409, body: { error: { code: "LOCKED" } } });
      await holder.query("COMMIT");
      expect(await draft(app, "Resume")).toMatchObject(outdated);
    } finally {
      await holder.end().catch(() => undefined);
      await app?.close();
      await postgres.destroy();
      await database.close();
    }
  }, 120_000);
});
