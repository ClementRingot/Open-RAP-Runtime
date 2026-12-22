/**
 * Backup and restore of the database of an application (D141): every table, the exact values,
 * a restore into the current schema, and the commands of server.mjs.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { runCommand } from "../src/command.js";
import { backupDatabase, restoreDatabase } from "../src/db/backup.js";
import { applySchema, createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { migrateRuntimeTables, RUNTIME_MIGRATIONS } from "../src/db/runtime-tables.js";
import { B1, B2, generatedFixture, generatedVariant, T1, T2 } from "./helpers.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function folder(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-backup-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function database(schema: string): Promise<Database> {
  const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  const db = createDatabase(new PGliteDialect({ pglite }));
  cleanups.push(() => db.destroy());
  await applySchema(db, schema);
  return db;
}

async function fill(db: Database): Promise<void> {
  await sql`INSERT INTO "zrt_travel" ("travel_uuid", "travel_id", "description", "total_price", "currency_code", "begin_date", "local_last_changed_at")
    VALUES (${T1}, '00000001', 'Trip ''one''; "quoted"', 12345678901234.56, 'EUR', '2026-03-01', '2026-03-01 10:11:12.123456+00'),
           (${T2}, '00000002', 'Ünïcödé ✈', 0.01, 'USD', NULL, NULL)`.execute(db);
  await sql`INSERT INTO "zrt_booking" ("booking_uuid", "parent_uuid", "booking_id", "flight_price") VALUES (${B1}, ${T1}, '0010', 99.99), (${B2}, ${T1}, '0020', 0)`.execute(db);
}

async function snapshot(db: Database, table: string): Promise<string[]> {
  return (await sql<{ row: string }>`SELECT row_to_json(t)::text AS row FROM ${sql.table(table)} AS t ORDER BY 1`.execute(db)).rows.map((r) => r.row);
}

describe("backup and restore", () => {
  it("restores every table with the exact values", async () => {
    const { schema } = await generatedFixture();
    const source = await database(schema);
    await fill(source);
    // many rows: more than one page
    const many = `CREATE TABLE "many" ("id" integer PRIMARY KEY, "value" bytea, "at" timestamptz(6))`;
    await sql.raw(many).execute(source);
    await sql`INSERT INTO "many" SELECT i, decode(lpad(to_hex(i), 8, '0'), 'hex'), timestamptz '2026-01-01 00:00:00.000001+00' + i * interval '1 second' FROM generate_series(1, 2500) AS i`.execute(source);
    const file = path.join(folder(), "backup.jsonl.gz");
    const backup = await backupDatabase(source, file, { service: "ZRT_UI_TRAVEL_O4" });
    expect(backup.tables.find((t) => t.name === "zrt_travel")?.rows).toBe(2);
    // the parents before their children (foreign keys)
    const names = backup.tables.map((t) => t.name);
    expect(names.indexOf("zrt_travel")).toBeLessThan(names.indexOf("zrt_booking"));

    expect(backup.tables.find((t) => t.name === "many")?.rows).toBe(2500);
    const target = await database(schema);
    await sql.raw(many).execute(target);
    await sql`INSERT INTO "zrt_travel" ("travel_uuid", "travel_id") VALUES ('00000000-0000-4000-8000-0000000000ff', '00000099')`.execute(target);
    const restored = await restoreDatabase(target, file);
    expect(restored.skipped).toEqual([]);
    for (const table of names) {
      expect(await snapshot(target, table)).toEqual(await snapshot(source, table));
    }
    const row = (await sql<{ total_price: string; local_last_changed_at: Date }>`SELECT "total_price", "local_last_changed_at" FROM "zrt_travel" WHERE "travel_uuid" = ${T1}`.execute(target)).rows[0]!;
    expect(row.total_price).toBe("12345678901234.56");
  }, 120_000);

  it("restores a backup of an earlier version into the tables of the current schema", async () => {
    const source = await database((await generatedFixture()).schema);
    await fill(source);
    const file = path.join(folder(), "old.jsonl.gz");
    await backupDatabase(source, file);
    const variant = await generatedVariant({
      "zrt_travel.tabl.xml": (content) =>
        content.replace(
          "    <DD03P>\n     <FIELDNAME>OVERALL_STATUS</FIELDNAME>",
          "    <DD03P>\n     <FIELDNAME>NOTE</FIELDNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <INTTYPE>C</INTTYPE>\n     <INTLEN>000040</INTLEN>\n     <DATATYPE>CHAR</DATATYPE>\n     <LENG>000020</LENG>\n     <MASK>  CHAR</MASK>\n    </DD03P>\n    <DD03P>\n     <FIELDNAME>OVERALL_STATUS</FIELDNAME>",
        ),
    });
    const target = await database(variant.schema);
    await restoreDatabase(target, file);
    const rows = await sql<{ travel_id: string; note: string }>`SELECT "travel_id", "note" FROM "zrt_travel" ORDER BY 1`.execute(target);
    expect(rows.rows).toEqual([
      { travel_id: "00000001", note: "" },
      { travel_id: "00000002", note: "" },
    ]);
  }, 120_000);

  it("restores the tables of the runtime into a new database and moves its sequences past the restored numbers", async () => {
    const { schema } = await generatedFixture();
    const changeDocuments = `CREATE SEQUENCE IF NOT EXISTS "rapt_change_number_seq";
      CREATE TABLE IF NOT EXISTS "rapt_change_document" ("objectclas" text NOT NULL, "objectid" text NOT NULL, "changenr" text NOT NULL, PRIMARY KEY ("objectclas", "objectid", "changenr"))`;
    const source = await database(`${schema}\n${changeDocuments};`);
    await migrateRuntimeTables(source);
    await sql`INSERT INTO rapt_abap_user (idp_id, abap_name) VALUES ('first.user@example.com', 'CB9980000001'), ('second.user@example.com', 'CB9980000002')`.execute(source);
    await sql`INSERT INTO rapt_identity_user (user_id, name) VALUES ('admin', 'Admin')`.execute(source);
    await sql`INSERT INTO rapt_change_document (objectclas, objectid, changenr) VALUES ('ZRT_TRAVEL_CD', 'T1', '0000000001'), ('ZRT_TRAVEL_CD', 'T1', '0000000002')`.execute(source);
    const file = path.join(folder(), "runtime.jsonl.gz");
    await backupDatabase(source, file);
    // a new database: the schema of the application only
    const target = await database(`${schema}\n${changeDocuments};`);
    const restored = await restoreDatabase(target, file);
    expect(restored.skipped).toEqual([]);
    expect((await sql<{ user_id: string }>`SELECT user_id FROM rapt_identity_user`.execute(target)).rows).toEqual([{ user_id: "admin" }]);
    expect((await sql<{ n: string }>`SELECT nextval('rapt_change_number_seq')::text AS n`.execute(target)).rows[0]?.n).toBe("3");
    expect((await sql<{ n: string }>`SELECT nextval('rapt_abap_user_seq')::text AS n`.execute(target)).rows[0]?.n).toBe("9980000003");
  }, 120_000);

  it("empties and reports a table outside the backup that refers to a restored table", async () => {
    const { schema } = await generatedFixture();
    const source = await database(schema);
    await fill(source);
    const file = path.join(folder(), "notes.jsonl.gz");
    await backupDatabase(source, file);
    const target = await database(schema);
    await fill(target);
    await sql.raw(`CREATE TABLE "booking_note" ("booking_uuid" uuid REFERENCES "zrt_booking" ("booking_uuid"), "note" text)`).execute(target);
    await sql.raw(`CREATE TABLE "other" ("id" integer)`).execute(target);
    await sql`INSERT INTO "booking_note" VALUES (${B1}, 'kept?')`.execute(target);
    await sql`INSERT INTO "other" VALUES (1)`.execute(target);
    const restored = await restoreDatabase(target, file);
    expect(restored.emptied).toEqual(["booking_note"]);
    expect(restored.untouched).toContain("other");
    expect(restored.untouched).not.toContain("booking_note");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM "other"`.execute(target)).rows[0]?.n).toBe(1);
  }, 120_000);

  it("refuses a backup of a later version and a damaged header, and changes nothing (D191)", async () => {
    const db = await database((await generatedFixture()).schema);
    await fill(db);
    const later = RUNTIME_MIGRATIONS.at(-1)!.version + 1;
    for (const [header, message] of [
      ['{"format":"rapt-backup","version":2,"tables":["zrt_travel"]}', "the backup has the format 2, this version of Open RAP Runtime reads the formats up to 1"],
      [`{"format":"rapt-backup","version":1,"runtimeTables":${later},"tables":["zrt_travel"]}`, `the backup has the version ${later} of the runtime tables`],
      ['{"format":"rapt-backup","version":1}', "the header of the backup is damaged"],
      ["travel;description", "not a backup of Open RAP Runtime"],
    ] as const) {
      const file = path.join(folder(), "refused.jsonl.gz");
      writeFileSync(file, gzipSync(`${header}\n{"$table":"zrt_travel","columns":[]}\n`));
      await expect(restoreDatabase(db, file)).rejects.toThrow(message);
    }
    expect(await snapshot(db, "zrt_travel")).toHaveLength(2);
  }, 120_000);

  it("names the columns of the backup the database does not have (D191)", async () => {
    const source = await database(`CREATE TABLE "t" ("id" text PRIMARY KEY, "old" text)`);
    await sql`INSERT INTO "t" VALUES ('A', 'x')`.execute(source);
    const file = path.join(folder(), "old.jsonl.gz");
    await backupDatabase(source, file);
    const target = await database(`CREATE TABLE "t" ("id" text PRIMARY KEY)`);
    expect((await restoreDatabase(target, file)).lostColumns).toEqual(["t.old"]);
  }, 120_000);

  it("refuses a file that is not a backup, and changes nothing", async () => {
    const db = await database((await generatedFixture()).schema);
    await fill(db);
    const file = path.join(folder(), "other.jsonl.gz");
    writeFileSync(file, gzipSync('{"hello":"world"}\n'));
    await expect(restoreDatabase(db, file)).rejects.toThrow("not a backup of Open RAP Runtime");
    expect(await snapshot(db, "zrt_travel")).toHaveLength(2);
  }, 120_000);

  it("backs up and restores with node server.mjs backup / restore", async () => {
    const fixture = await generatedFixture();
    const work = folder();
    const env = { PGLITE_DIR: path.join(work, "data") };
    const out: string[] = [];
    const err: string[] = [];
    const options = { dir: fixture.dir, env, out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
    expect(await runCommand(["restore"], options)).toBe(2);
    expect(err.join("\n")).toContain("usage: node server.mjs");

    // a database with data, then a backup of it
    const pglite = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    await applySchema(db, fixture.schema);
    await fill(db);
    await db.destroy();
    const file = path.join(work, "app.jsonl.gz");
    expect(await runCommand(["backup", file], options)).toBe(0);
    expect(out.at(-1)).toMatch(/^backup written to .*app\.jsonl\.gz: \d+ tables, 4 rows$/);

    // the data changed, then restored
    const again = createDatabase(new PGliteDialect({ pglite: await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS }) }));
    await sql`DELETE FROM "zrt_booking"`.execute(again);
    await again.destroy();
    expect(await runCommand(["restore", file], options)).toBe(0);
    expect(out.at(-1)).toMatch(/^backup restored: \d+ tables, 4 rows$/);
    const check = createDatabase(new PGliteDialect({ pglite: await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS }) }));
    expect(await snapshot(check, "zrt_booking")).toHaveLength(2);
    await check.destroy();

    // "-": the standard output and input (docker compose exec -T, cf ssh)
    const stdout = new PassThrough();
    const chunks: Buffer[] = [];
    stdout.on("data", (c: Buffer) => chunks.push(c));
    expect(await runCommand(["backup", "-"], { ...options, stdout })).toBe(0);
    expect(err.at(-1)).toMatch(/^backup written to the standard output: \d+ tables, 4 rows$/);
    expect(await runCommand(["restore", "-"], { ...options, stdin: Readable.from([Buffer.concat(chunks)]) })).toBe(0);
    expect(out.at(-1)).toMatch(/^backup restored: \d+ tables, 4 rows$/);
  }, 120_000);
});
