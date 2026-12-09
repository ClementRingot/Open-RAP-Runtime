/**
 * The ABAP SQL schema of the application in its database (decision D155).
 *
 * The generated script (`db/schema.sql`) writes the views of the ABAP SQL of the behavior pools
 * (D26) in the schema `rapt_abap`, which it drops and creates again at each start. Several
 * applications on one database, each in a schema of its own (`search_path` of `DATABASE_URL`),
 * would drop the views of each other: the schema of the ABAP SQL is named after the schema of the
 * application instead, `rapt_abap` in `public` (as before), `<schema>_rapt_abap` elsewhere.
 */

import { ABAP_SQL_SCHEMA } from "@open-rap/model";
import { sql } from "kysely";
import type { Kysely } from "kysely";

let active = ABAP_SQL_SCHEMA;

/** The ABAP SQL schema of an application whose tables are in `schema` (its `current_schema()`). */
export function abapSqlSchemaFor(schema: string | null | undefined): string {
  return schema === null || schema === undefined || schema === "" || schema === "public" ? ABAP_SQL_SCHEMA : `${schema}_${ABAP_SQL_SCHEMA}`;
}

/** The ABAP SQL schema of the running application (`rapt_abap` until its database is opened). */
export function abapSqlSchema(): string {
  return active;
}

/** The ABAP SQL schema of the running application as a quoted identifier, as `abap.buildDbTableName` writes it. */
export function quotedAbapSqlSchema(): string {
  return quote(active);
}

/**
 * Reads the schema of the application in its database (`current_schema()`, the first schema of
 * its `search_path` that exists) and makes its ABAP SQL schema the one of the running application.
 */
export async function resolveAbapSqlSchema<DB>(db: Kysely<DB>): Promise<string> {
  const schema = (await sql<{ schema: string | null }>`SELECT current_schema() AS schema`.execute(db)).rows[0]?.schema;
  if (schema === null || schema === undefined) {
    throw new Error("the database has no current schema: create the schema of the search_path of DATABASE_URL first");
  }
  active = abapSqlSchemaFor(schema);
  return active;
}

/** The generated script with its ABAP SQL schema renamed (`"rapt_abap"` → the quoted name). */
export function withAbapSqlSchema(script: string, schema: string): string {
  return schema === ABAP_SQL_SCHEMA ? script : script.split(quote(ABAP_SQL_SCHEMA)).join(quote(schema));
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
