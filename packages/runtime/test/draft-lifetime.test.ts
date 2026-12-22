/** The drafts nobody resumes (D200): discarded 28 days after their last change, never the active instances. */

import { PGlite } from "@electric-sql/pglite";
import type { FastifyInstance } from "fastify";
import { PGliteDialect, type Kysely } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Model } from "@open-rap/model";
import { createApp } from "../src/app.js";
import { createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { discardOldDrafts } from "../src/rap/old-drafts.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { DRAFT_CHANGES, generatedVariant, SEED, SERVICE, T1, T2, type GeneratedFixture } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const HEADERS = { "content-type": "application/json", accept: "application/json", "if-match": "*" };
let fixture: GeneratedFixture;
let pglite: PGlite;
let db: Database;
let rap: RapRuntime;
let app: FastifyInstance;

const start = (): Promise<FastifyInstance> => createApp({ model: fixture.model, metadata: fixture.metadata, db, rap, auth: { mode: "none", user: "ALICE" } });

beforeAll(async () => {
  fixture = await generatedVariant(DRAFT_CHANGES);
  pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  await pglite.exec("SET TIME ZONE 'UTC'");
  await pglite.exec(fixture.schema);
  await pglite.exec(SEED);
  db = createDatabase(new PGliteDialect({ pglite }));
  rap = await RapRuntime.load(fixture.model, fixture.abapDir);
  app = await start();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

const TABLES = ["zrt_d_travel", "zrt_d_booking", "rapt_draft_message", "rapt_draft_user", "rapt_draft_admin"];

/** A draft of the two travels, the one of T1 (with a message and a user) last changed `days` days ago. */
async function drafts(days: number): Promise<{ old: string; recent: string }> {
  for (const uuid of [T1, T2]) {
    const response = await app.inject({ method: "POST", url: `${SERVICE}Travel(TravelUUID=${uuid},IsActiveEntity=true)/${NS}.Edit`, headers: HEADERS, payload: "{}" });
    expect(response.statusCode, response.body).toBe(201);
  }
  const uuid = async (travel: string): Promise<string> => (await pglite.query<{ d: string }>(`SELECT "DraftUUID"::text AS d FROM zrt_d_travel WHERE "TravelUUID" = '${travel}'`)).rows[0]?.d ?? "";
  const old = await uuid(T1);
  await pglite.exec(`
    INSERT INTO rapt_draft_message ("DraftUUID", "Entity", "Instance", "StateArea", "Position", "Message") VALUES ('${old}', 'ZRT_R_Travel', 'x', '', 0, '{}');
    INSERT INTO rapt_draft_user ("DraftUUID", "UserID") VALUES ('${old}', 'ALICE') ON CONFLICT DO NOTHING;
    UPDATE rapt_draft_admin SET "LastChangeDateTime" = now() - interval '${days} days' WHERE "DraftUUID" = '${old}';`);
  return { old, recent: await uuid(T2) };
}

const count = async (table: string, draft: string): Promise<number> => (await pglite.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE "DraftUUID" = '${draft}'`)).rows[0]?.n ?? -1;
const active = async (): Promise<unknown> => (await pglite.query("SELECT * FROM zrt_travel ORDER BY travel_uuid")).rows;

describe("the drafts nobody resumes (D200)", () => {
  beforeEach(async () => {
    await pglite.exec(TABLES.map((t) => `DELETE FROM ${t};`).join("\n"));
  });

  it("discards a draft 28 days after its last change, with its children, messages and users", async () => {
    const before = await active();
    const { old, recent } = await drafts(28);
    for (const table of TABLES) expect(await count(table, old), table).toBeGreaterThan(0);
    expect(await discardOldDrafts(fixture.model, db as unknown as Kysely<unknown>)).toBe(1);
    for (const table of TABLES) expect(await count(table, old), table).toBe(0);
    // the draft of the other travel and the active instances stay
    expect(await count("zrt_d_travel", recent)).toBe(1);
    expect(await count("rapt_draft_admin", recent)).toBe(1);
    expect(await active()).toEqual(before);
    // the travel can be edited again
    const response = await app.inject({ method: "GET", url: `${SERVICE}Travel(TravelUUID=${T1},IsActiveEntity=true)?$select=HasDraftEntity`, headers: HEADERS });
    expect(JSON.parse(response.body)).toMatchObject({ HasDraftEntity: false });
    expect(await discardOldDrafts(fixture.model, db as unknown as Kysely<unknown>)).toBe(0);
  });

  it("keeps a younger draft", async () => {
    const { old } = await drafts(27);
    expect(await discardOldDrafts(fixture.model, db as unknown as Kysely<unknown>)).toBe(0);
    expect(await count("zrt_d_travel", old)).toBe(1);
  });

  it("leaves alone the drafts of a component and of an unknown business object", async () => {
    const { old, recent } = await drafts(40);
    const component: Model = { ...fixture.model, behaviors: fixture.model.behaviors.map((b) => ({ ...b, component: "core" })) };
    expect(await discardOldDrafts(component, db as unknown as Kysely<unknown>)).toBe(0);
    await pglite.exec(`UPDATE rapt_draft_admin SET "RootEntity" = 'ZOther', "LastChangeDateTime" = now() - interval '40 days' WHERE "DraftUUID" = '${recent}'`);
    expect(await discardOldDrafts(fixture.model, db as unknown as Kysely<unknown>)).toBe(1);
    expect(await count("zrt_d_travel", old)).toBe(0);
    expect(await count("rapt_draft_admin", recent)).toBe(1);
    expect(await count("zrt_d_travel", recent)).toBe(1);
  });

  it("runs at the start of the application, and has ended when it is closed", async () => {
    const { old, recent } = await drafts(29);
    const second = await start();
    await second.ready();
    await second.close();
    expect(await count("rapt_draft_admin", old)).toBe(0);
    expect(await count("rapt_draft_admin", recent)).toBe(1);
  });
});
