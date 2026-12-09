/**
 * Several applications on one database, each in a schema of its own (decision D155): the schema
 * of the ABAP SQL of each one is named after its schema, so that the start of one does not drop
 * the views of the others.
 */

import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { describe, expect, it } from "vitest";
import { translateSelect } from "../src/abap/sql.js";
import { abapSqlSchema, abapSqlSchemaFor, resolveAbapSqlSchema, withAbapSqlSchema } from "../src/db/abap-schema.js";
import { applySchema, createDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import { generatedFixture } from "./helpers.js";

describe("ABAP SQL schema of an application", () => {
  it("is rapt_abap in public, <schema>_rapt_abap in another schema", () => {
    expect(abapSqlSchemaFor("public")).toBe("rapt_abap");
    expect(abapSqlSchemaFor(undefined)).toBe("rapt_abap");
    expect(abapSqlSchemaFor("core")).toBe("core_rapt_abap");
    expect(withAbapSqlSchema(`SELECT "rapt_abap".to_date('x') FROM "rapt_abap"."t"`, "core_rapt_abap")).toBe(`SELECT "core_rapt_abap".to_date('x') FROM "core_rapt_abap"."t"`);
    expect(withAbapSqlSchema(`SELECT 1 FROM "rapt_abap"."t"`, "rapt_abap")).toBe(`SELECT 1 FROM "rapt_abap"."t"`);
  });

  it("keeps the views of two applications on one database apart", async () => {
    const fixture = await generatedFixture();
    const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    try {
      await sql.raw("CREATE SCHEMA core").execute(db);
      await sql.raw("CREATE SCHEMA stocks").execute(db);
      // one connection here: the search_path of DATABASE_URL is set on the session
      await sql.raw("SET search_path TO core").execute(db);
      await applySchema(db, fixture.schema);
      expect(abapSqlSchema()).toBe("core_rapt_abap");
      await sql.raw("SET search_path TO stocks").execute(db);
      await applySchema(db, fixture.schema);
      expect(abapSqlSchema()).toBe("stocks_rapt_abap");
      // the second start dropped and created its own ABAP SQL schema only
      await sql.raw("SET search_path TO core").execute(db);
      await applySchema(db, fixture.schema);
      const schemas = await sql<{ schema: string; views: number }>`
        SELECT table_schema AS schema, count(*)::int AS views FROM information_schema.views
        WHERE table_schema LIKE '%rapt_abap' GROUP BY 1 ORDER BY 1`.execute(db);
      expect(schemas.rows.map((r) => r.schema)).toEqual(["core_rapt_abap", "stocks_rapt_abap"]);
      expect(schemas.rows[0]?.views).toBeGreaterThan(0);
      expect(schemas.rows[0]?.views).toBe(schemas.rows[1]?.views);
      // no scratch schema of the adjustment is left, in either schema
      const scratch = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_namespace WHERE nspname LIKE '%rapt_schema_next'`.execute(db);
      expect(scratch.rows[0]?.n).toBe(0);
      // the ABAP SQL of the application reads its own schema only
      expect(translateSelect(`SELECT * FROM "core_rapt_abap"."zrt_travel"`)).toBe(`SELECT * FROM "core_rapt_abap"."zrt_travel"`);
      expect(() => translateSelect(`SELECT * FROM "rapt_abap"."zrt_travel"`)).toThrow("not a table or a CDS entity");
      expect(() => translateSelect(`SELECT * FROM "stocks_rapt_abap"."zrt_travel"`)).toThrow("not a table or a CDS entity");
      await sql.raw("SET search_path TO public").execute(db);
      expect(await resolveAbapSqlSchema(db)).toBe("rapt_abap");
    } finally {
      await db.destroy();
    }
  });
});
