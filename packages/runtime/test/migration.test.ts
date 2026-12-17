/**
 * The adjustment of the database to a new schema (D140): new columns, changed types, removed
 * columns and keys, as the activation of a changed database table adjusts the database on SAP.
 */

import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { applySchema, createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { planMigration, SchemaConversionError } from "../src/db/migration.js";
import { generatedFixture, generatedVariant, T1 } from "./helpers.js";

const databases: Database[] = [];

async function database(): Promise<Database> {
  const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  const db = createDatabase(new PGliteDialect({ pglite }));
  databases.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.destroy()));
});

const V1 = `CREATE TABLE IF NOT EXISTS "t" (
  "id" varchar(4) NOT NULL,
  "num" varchar(4) NOT NULL DEFAULT '0000',
  "text" varchar(10) NOT NULL DEFAULT '',
  "amount" numeric(5,2) NOT NULL DEFAULT 0,
  "old" varchar(3) NOT NULL DEFAULT '',
  PRIMARY KEY ("id")
);
CREATE OR REPLACE VIEW "v" AS SELECT "id", "text" FROM "t";`;

describe("adjustment of the database to a new schema", () => {
  it("adds columns with their initial value and widens types, keeping the data and the views", async () => {
    const db = await database();
    await applySchema(db, V1);
    await sql`INSERT INTO "t" ("id", "num", "text", "amount", "old") VALUES ('A', '0042', 'hello', 123.45, 'x')`.execute(db);
    const v2 = V1.replace(`"num" varchar(4) NOT NULL DEFAULT '0000'`, `"num" varchar(6) NOT NULL DEFAULT '000000'`)
      .replace(`"text" varchar(10)`, `"text" varchar(20)`)
      .replace("numeric(5,2)", "numeric(9,3)")
      .replace(`  PRIMARY KEY`, `  "flag" boolean NOT NULL DEFAULT false,\n  "since" date,\n  PRIMARY KEY`);
    const lines: string[] = [];
    const migration = await applySchema(db, v2, { log: (l) => lines.push(l) });
    expect(migration.changes.map((c) => [c.kind, c.column, c.destructive])).toEqual([
      ["change-type", "num", false],
      ["change-type", "text", false],
      ["change-type", "amount", false],
      ["add-column", "flag", false],
      ["add-column", "since", false],
    ]);
    expect(migration.views).toEqual(["public.v"]);
    expect(lines).toContain("schema: t.num: character varying(4) → character varying(6)");
    const row = (await sql<Record<string, unknown>>`SELECT * FROM "t"`.execute(db)).rows[0];
    // NUMC: right-aligned digits with leading zeros
    expect(row).toMatchObject({ id: "A", num: "000042", text: "hello", amount: "123.450", flag: false, since: null });
    expect((await sql<{ text: string }>`SELECT "text" FROM "v"`.execute(db)).rows).toEqual([{ text: "hello" }]);
    // nothing left to do, and no scratch schema left
    expect((await planMigration(db, v2)).changes).toEqual([]);
    expect((await sql`SELECT 1 FROM pg_namespace WHERE nspname = 'rapt_schema_next'`.execute(db)).rows).toEqual([]);
  });

  it("refuses a loss of data without SCHEMA=convert, and converts with it", async () => {
    const db = await database();
    await applySchema(db, V1);
    await sql`INSERT INTO "t" ("id", "text", "old") VALUES ('A', 'long text', 'x')`.execute(db);
    const v2 = V1.replace(`"text" varchar(10)`, `"text" varchar(4)`).replace(`  "old" varchar(3) NOT NULL DEFAULT '',\n`, "");
    const refused = await applySchema(db, v2).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(SchemaConversionError);
    expect((refused as Error).message).toContain("t.text: character varying(10) → character varying(4)");
    expect((refused as Error).message).toContain("t.old: column dropped");
    // nothing changed: one transaction
    expect((await sql<{ text: string; old: string }>`SELECT "text", "old" FROM "t"`.execute(db)).rows).toEqual([{ text: "long text", old: "x" }]);

    await applySchema(db, v2, { convert: true });
    // a table conversion: the text is cut, the column is gone
    expect((await sql<Record<string, unknown>>`SELECT * FROM "t"`.execute(db)).rows).toEqual([{ id: "A", num: "0000", text: "long", amount: "0.00" }]);
  });

  it("rebuilds a changed primary key, with the initial value in a new key column", async () => {
    const db = await database();
    await applySchema(db, V1);
    await sql`INSERT INTO "t" ("id") VALUES ('A'), ('B')`.execute(db);
    const v2 = V1.replace(`PRIMARY KEY ("id")`, `"part" varchar(2) NOT NULL,\n  PRIMARY KEY ("id", "part")`);
    const migration = await applySchema(db, v2);
    expect(migration.changes.map((c) => c.kind)).toEqual(["change-key", "add-column", "change-key"]);
    await sql`INSERT INTO "t" ("id", "part") VALUES ('A', 'x')`.execute(db);
    expect((await sql<{ id: string; part: string }>`SELECT "id", "part" FROM "t" ORDER BY 1, 2`.execute(db)).rows).toEqual([
      { id: "A", part: "" },
      { id: "A", part: "x" },
      { id: "B", part: "" },
    ]);
  });

  it("adds again the foreign keys that a changed primary key drops, or refuses to lose them without SCHEMA=convert", async () => {
    const db = await database();
    await applySchema(db, V1.replace(`PRIMARY KEY ("id")`, `PRIMARY KEY ("id", "num")`));
    // a table of the project's own, outside the script, with a foreign key to the table
    await sql.raw(`CREATE TABLE "note" ("id" varchar(4), "num" varchar(4), FOREIGN KEY ("id", "num") REFERENCES "t" ("id", "num"))`).execute(db);
    await sql`INSERT INTO "t" ("id", "num") VALUES ('A', '0001')`.execute(db);
    await sql`INSERT INTO "note" ("id", "num") VALUES ('A', '0001')`.execute(db);
    const constraints = async () => (await sql<{ conname: string }>`SELECT conname FROM pg_constraint WHERE contype = 'f' AND conrelid = '"note"'::regclass`.execute(db)).rows.map((r) => r.conname);
    const before = await constraints();
    expect(before).toHaveLength(1);

    // the same columns in another order: the foreign key is added again
    const reordered = await applySchema(db, V1.replace(`PRIMARY KEY ("id")`, `PRIMARY KEY ("num", "id")`));
    expect(reordered.changes.map((c) => c.description)).toContain(`note: foreign key ${before[0]} to t added again`);
    expect(await constraints()).toEqual(before);
    await expect(sql`INSERT INTO "note" ("id", "num") VALUES ('Z', '0009')`.execute(db)).rejects.toThrow(/foreign key/);

    // a key without its columns: the foreign key would be lost, a conversion
    const v3 = V1.replace(`PRIMARY KEY ("id")`, `"part" varchar(2) NOT NULL,\n  PRIMARY KEY ("id", "num", "part")`);
    await expect(applySchema(db, v3)).rejects.toThrow(SchemaConversionError);
    expect(await constraints()).toEqual(before);
    await applySchema(db, v3, { convert: true });
    expect(await constraints()).toEqual([]);
  });

  it("adjusts the tables of a changed BO and recreates its views", async () => {
    const db = await database();
    await applySchema(db, (await generatedFixture()).schema);
    await sql`INSERT INTO "zrt_travel" ("travel_uuid", "travel_id", "description") VALUES (${T1}, '00000001', 'Trip')`.execute(db);
    const variant = await generatedVariant({
      "zrt_travel.tabl.xml": (content) =>
        content.replace("<LENG>000256</LENG>", "<LENG>000300</LENG>").replace(
          "    <DD03P>\n     <FIELDNAME>OVERALL_STATUS</FIELDNAME>",
          "    <DD03P>\n     <FIELDNAME>NOTE</FIELDNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <INTTYPE>C</INTTYPE>\n     <INTLEN>000040</INTLEN>\n     <DATATYPE>CHAR</DATATYPE>\n     <LENG>000020</LENG>\n     <MASK>  CHAR</MASK>\n    </DD03P>\n    <DD03P>\n     <FIELDNAME>OVERALL_STATUS</FIELDNAME>",
        ),
    });
    const migration = await applySchema(db, variant.schema);
    expect(migration.changes.map((c) => c.description)).toEqual(["zrt_travel.description: character varying(256) → character varying(300)", "zrt_travel.note: new column character varying(20)"]);
    expect(migration.views.length).toBeGreaterThan(0);
    const rows = await sql<{ description: string; note: string }>`SELECT "description", "note" FROM "rapt_abap"."zrt_travel"`.execute(db);
    expect(rows.rows).toEqual([{ description: "Trip", note: "" }]);
  }, 120_000);
});

/** Each statement alone (PGlite runs one statement per query). */
async function run(db: Database, ...statements: string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

describe("adjustment of a component read by another application (D157)", () => {
  it("keeps the views of a consumer the user of the component may not drop, as in production with a role per application", async () => {
    const db = await database();
    await run(db, `CREATE ROLE provider`, `CREATE ROLE consumer`, `CREATE SCHEMA prov AUTHORIZATION provider`, `CREATE SCHEMA cons AUTHORIZATION consumer`, `GRANT USAGE ON SCHEMA prov TO consumer`, `GRANT CREATE ON DATABASE postgres TO provider`);
    await run(db, `SET ROLE provider`, `SET search_path = prov`);
    await applySchema(db, V1);
    await sql`INSERT INTO "t" ("id", "text") VALUES ('A', 'hello')`.execute(db);
    await run(db, `GRANT SELECT ON ALL TABLES IN SCHEMA prov TO consumer`);
    // the consumer reads the table of the component from its own schema (D160)
    await run(db, `SET ROLE consumer`, `CREATE VIEW cons.proxy AS SELECT "id", "text" FROM prov.t`);
    await run(db, `SET ROLE provider`, `SET search_path = prov`);
    const v2 = V1.replace(`"old" varchar(3) NOT NULL DEFAULT '',`, `"old" varchar(3) NOT NULL DEFAULT '',\n  "extra" integer NOT NULL DEFAULT 0,`);
    expect(v2).not.toBe(V1);
    await run(db, `BEGIN`);
    const migration = await planMigration(db, v2);
    await run(db, `ROLLBACK`);
    expect(migration).toMatchObject({ views: ["prov.v"], kept: ["cons.proxy"] });
    // a new column leaves the view of the consumer valid: the start of the component succeeds
    await applySchema(db, v2);
    expect((await sql<{ extra: number }>`SELECT "extra" FROM "t"`.execute(db)).rows).toEqual([{ extra: 0 }]);
    await run(db, `SET ROLE consumer`);
    expect((await sql<{ text: string }>`SELECT "text" FROM cons.proxy`.execute(db)).rows).toEqual([{ text: "hello" }]);
    // a change of type the view of the consumer blocks names it
    await run(db, `SET ROLE provider`, `SET search_path = prov`);
    const v3 = v2.replace(`"text" varchar(10)`, `"text" varchar(20)`);
    const error = await applySchema(db, v3).then(
      () => "",
      (e: Error) => e.message,
    );
    expect(error).toContain("the views cons.proxy of other applications read the changed tables");
  });
});
