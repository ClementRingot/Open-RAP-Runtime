/**
 * The current version on the database of an earlier one (D190): each dump of fixtures/databases,
 * written by a released version (scripts/database-snapshot.mjs), is loaded, the application of the
 * same sources starts on it without SCHEMA=convert, and works with its data. Its backup is restored
 * into a new database (D191).
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { applySchema, createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { restoreDatabase } from "../src/db/backup.js";
import { migrateRuntimeTables, NewerDatabaseError, RUNTIME_MIGRATIONS, runtimeTablesVersion } from "../src/db/runtime-tables.js";
import { IdentityStore } from "../src/identity/store.js";
import { start, type RunningServer } from "../src/server.js";
import { generatedVariant, variantChanges, type GeneratedFixture } from "./helpers.js";

const DUMPS = new URL("../../../fixtures/databases/", import.meta.url);
const VERSIONS = readdirSync(DUMPS)
  .filter((f) => f.endsWith(".sql"))
  .map((f) => f.slice(0, -4));
const LATEST = RUNTIME_MIGRATIONS.at(-1)!.version;

let server: RunningServer | undefined;
const databases: Database[] = [];

async function database(script = ""): Promise<Database> {
  const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  await pglite.exec(script);
  await pglite.exec("SET TIME ZONE 'UTC'; SET search_path TO public");
  const db = createDatabase(new PGliteDialect({ pglite }));
  databases.push(db);
  return db;
}

afterEach(async () => {
  await server?.close();
  server = undefined;
  await Promise.all(databases.splice(0).map((db) => db.destroy().catch(() => undefined)));
});

let built: Promise<GeneratedFixture> | undefined;

/** The application of the dumps: the variants of scripts/database-snapshot.mjs, in its order. */
function application(): Promise<GeneratedFixture> {
  const changes: Record<string, string | ((content: string) => string)> = {};
  for (const variant of ["draft", "events", "jobs", "changedocs"]) {
    for (const [file, change] of Object.entries(variantChanges(variant))) {
      const before = changes[file];
      changes[file] = typeof change === "string" || before === undefined ? change : typeof before === "string" ? change(before) : (content) => change(before(content));
    }
  }
  return (built ??= generatedVariant(changes));
}

describe("an upgrade from a released version", () => {
  it.each(VERSIONS)("starts on the database of %s and keeps its data", async (version) => {
    const { dir } = await application();
    const db = await database(readFileSync(new URL(`${version}.sql`, DUMPS), "utf8"));
    server = await start({
      dir,
      db,
      env: { PORT: "0", HOST: "127.0.0.1", AUTH_MODE: "none", DEV_USER: "first.user@example.com", DEV_ROLES: "travel_manager", IDENTITY: "on", UI5_CDN: "off", PUBLIC_URL: "http://localhost/" },
    });
    expect(await runtimeTablesVersion(db)).toBe(LATEST);

    const { app } = server;
    const base = "/sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001/";
    const ns = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
    const call = async (method: "GET" | "POST", url: string, payload?: object): Promise<any> => {
      const response = await app.inject({ method, url: `${base}${url}`, headers: { "content-type": "application/json", "if-match": "*" }, ...(payload === undefined ? {} : { payload }) });
      expect(response.statusCode, response.body).toBeLessThan(300);
      return response.json();
    };
    // the saved data, and the draft left open by its user
    const active = await call("GET", "Travel?$filter=IsActiveEntity eq true&$orderby=TravelID&$expand=_Booking");
    expect(active.value.map((t: any) => [t.TravelID, t.Description, t._Booking.length, t.CreatedBy])).toEqual([
      ["00000001", `Saved by ${version}`, 1, "CB9980000001"],
      // (changed by the consumer of its event, before the dump)
      ["00000002", "Consumed by CB9980000001", 1, "CB9980000001"],
    ]);
    const uuid = active.value[0].TravelUUID;
    expect((await call("GET", `Travel(TravelUUID=${uuid},IsActiveEntity=false)`)).Description).toBe(`Draft of ${version}`);
    await call("POST", `Travel(TravelUUID=${uuid},IsActiveEntity=false)/${ns}.Activate`, {});
    expect((await call("GET", `Travel(TravelUUID=${uuid},IsActiveEntity=true)`)).Description).toBe(`Draft of ${version}`);
    // the runtime tables: the views of the user, the administrator and its password, the client
    expect((await call("GET", "$variants?page=Travel")).items).toHaveLength(1);
    const store = new IdentityStore(db);
    expect(await store.authenticate("admin", "snapshot password")).toMatchObject({ user: { id: "admin" } });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM rapt_identity_client`.execute(db)).rows[0]?.n).toBe(1);
  }, 180_000);
});

describe("a backup of a released version", () => {
  it.each(VERSIONS)("written by %s is restored into a new database, in full", async (version) => {
    const { schema } = await application();
    const db = await database();
    await applySchema(db, schema);
    const restored = await restoreDatabase(db, fileURLToPath(new URL(`${version}.jsonl.gz`, DUMPS)));
    expect(restored).toMatchObject({ skipped: [], emptied: [], lostColumns: [] });
    // the same rows as the dump of the database it was taken from
    const dump = await database(readFileSync(new URL(`${version}.sql`, DUMPS), "utf8"));
    for (const { name, rows } of restored.tables) {
      expect({ name, rows }).toEqual({ name, rows: (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(name)}`.execute(dump)).rows[0]?.n });
    }
    expect((await sql<{ description: string }>`SELECT description FROM zrt_travel ORDER BY travel_id`.execute(db)).rows[0]?.description).toBe(`Saved by ${version}`);
    expect((await sql`SELECT "Description" AS text FROM zrt_d_travel`.execute(db)).rows).toEqual([{ text: `Draft of ${version}` }]);
  }, 180_000);
});

describe("the migrations of the runtime tables", () => {
  const next = [...RUNTIME_MIGRATIONS, { version: LATEST + 1, description: "a renamed column", statements: ["ALTER TABLE rapt_ui_variant RENAME COLUMN data TO content", "ALTER TABLE IF EXISTS rapt_missing RENAME COLUMN a TO b"] }];

  it("are numbered in order", () => {
    expect(RUNTIME_MIGRATIONS.map((m) => m.version)).toEqual(RUNTIME_MIGRATIONS.map((_, i) => i + 1));
  });

  it("run each once, and keep the data", async () => {
    const db = await database();
    await migrateRuntimeTables(db);
    await sql`INSERT INTO rapt_ui_variant (user_id, page, data) VALUES ('U', 'P', '{}')`.execute(db);
    const lines: string[] = [];
    await migrateRuntimeTables(db, { migrations: next, log: (l) => lines.push(l) });
    await migrateRuntimeTables(db, { migrations: next, log: (l) => lines.push(l) });
    expect(lines).toEqual([`runtime tables: version ${LATEST + 1} (a renamed column)`]);
    expect((await sql`SELECT content FROM rapt_ui_variant`.execute(db)).rows).toEqual([{ content: "{}" }]);
  });

  it("change nothing when one of them fails", async () => {
    const db = await database();
    const broken = [...next, { version: LATEST + 2, description: "a wrong statement", statements: ["ALTER TABLE rapt_ui_variant DROP COLUMN missing"] }];
    await expect(migrateRuntimeTables(db, { migrations: broken })).rejects.toThrow(`migration ${LATEST + 2} of the runtime tables failed (a wrong statement)`);
    expect(await runtimeTablesVersion(db)).toBe(0);
    expect((await sql`SELECT 1 FROM pg_class WHERE relname = 'rapt_ui_variant'`.execute(db)).rows).toEqual([]);
  });

  it("refuse the start on a database that a later version migrated", async () => {
    const db = await database();
    await migrateRuntimeTables(db, { migrations: next });
    await expect(applySchema(db, `CREATE TABLE IF NOT EXISTS "t" ("id" text PRIMARY KEY)`)).rejects.toThrow(NewerDatabaseError);
    // the first use of a table, where no schema is applied, does not
    await migrateRuntimeTables(db);
  });
});
