/**
 * Database access: Kysely over node-postgres, or over PGlite (tests, local development).
 * Dates, time stamps, numerics and INT8 are read as strings so that no precision is lost
 * (decision D16); the session time zone is UTC.
 */

import { Kysely, PGliteDialect, PostgresDialect, sql, type Dialect } from "kysely";
import pg from "pg";
import { resolveAbapSqlSchema, withAbapSqlSchema } from "./abap-schema.js";
import { resolveComponentSchemas, withComponentSchemas } from "./component-schema.js";
import { migrateRuntimeTables } from "./runtime-tables.js";
import { applyMigration, planMigration, type SchemaMigration } from "./migration.js";

export type Database = Kysely<Record<string, Record<string, unknown>>>;

const DATE = 1082;
const TIME = 1083;
const TIMESTAMP = 1114;
const TIMESTAMPTZ = 1184;
const NUMERIC = 1700;
const INT8 = 20;

const asString = (value: string): string => value;

/** PGlite parsers keeping the PostgreSQL text form (pass as `parsers` to `new PGlite`). */
export const PGLITE_PARSERS: Record<number, (value: string) => unknown> = {
  [DATE]: asString,
  [TIME]: asString,
  [TIMESTAMP]: asString,
  [TIMESTAMPTZ]: asString,
  [NUMERIC]: asString,
  [INT8]: asString,
};

/**
 * The connection string and the options of the session: UTC, with the options of the URL (its
 * `search_path`, D157). pg reads the options of the URL instead of those of the pool: they are
 * taken out of the URL and given with UTC.
 */
export function sessionOptions(connectionString: string): { connectionString: string; options: string } {
  const utc = "-c TimeZone=UTC";
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return { connectionString, options: utc };
  }
  const fromUrl = url.searchParams.get("options");
  if (fromUrl === null || fromUrl.trim() === "") {
    return { connectionString, options: utc };
  }
  url.searchParams.delete("options");
  return { connectionString: url.toString(), options: `${fromUrl.trim()} ${utc}` };
}

export function createPostgresDatabase(url: string, options: { max?: number; ca?: string } = {}): Database {
  const session = sessionOptions(url);
  const pool = new pg.Pool({
    connectionString: session.connectionString,
    // the certificate of the database server (DATABASE_CA, a bound service on Cloud Foundry, D50)
    ...(options.ca === undefined || options.ca === "" ? {} : { ssl: { ca: options.ca, rejectUnauthorized: true } }),
    max: options.max ?? 10,
    options: session.options,
    types: {
      getTypeParser: ((oid: number, format?: "text" | "binary") => {
        if (oid === DATE || oid === TIME || oid === TIMESTAMP || oid === TIMESTAMPTZ || oid === NUMERIC || oid === INT8) {
          return asString;
        }
        return format === undefined ? pg.types.getTypeParser(oid) : pg.types.getTypeParser(oid, format);
      }) as typeof pg.types.getTypeParser,
    },
  });
  // D209: PostgreSQL closes a connection (restart, failover, idle limit of a pooler). Without a
  // listener, the error of a connection that runs no statement ends the process. The pool drops
  // the connection and opens another; a transaction that was open fails at its next statement.
  pool.on("connect", (client) => {
    client.on("error", (error: Error) => {
      if (!pool.ending) {
        process.stderr.write(`open-rap-runtime: database connection lost: ${error.message}\n`);
      }
    });
  });
  pool.on("error", () => undefined);
  return new Kysely({ dialect: new PostgresDialect({ pool }) });
}

/**
 * D159: in development (`rapt launchpad dev`, `DEV_CREATE_SCHEMA=on`), the first schema of the
 * search_path is created when the database has none of them; a deployment creates its schemas
 * itself (D157).
 */
export async function createSearchPathSchema(db: Database): Promise<string | undefined> {
  const session = (await sql<{ schema: string | null; path: string }>`SELECT current_schema() AS schema, current_setting('search_path') AS path`.execute(db)).rows[0];
  if (session === undefined || session.schema !== null) {
    return undefined;
  }
  const first = session.path
    .split(",")
    .map((s) => s.trim().replace(/^"(.*)"$/, "$1"))
    .find((s) => s !== "" && s !== "$user");
  if (first === undefined) {
    return undefined;
  }
  await sql`CREATE SCHEMA IF NOT EXISTS ${sql.id(first)}`.execute(db);
  return first;
}

export function createDatabase(dialect: Dialect): Database {
  return new Kysely({ dialect });
}

/** Embedded PostgreSQL (PGlite) for development, an optional dependency: in a folder, or in memory without one. */
export async function embeddedDatabase(dir?: string): Promise<Database> {
  const { PGlite } = (await import("@electric-sql/pglite" as string)) as { PGlite: { create(options: unknown): Promise<unknown> } };
  const pglite = await PGlite.create({ ...(dir === undefined ? {} : { dataDir: dir }), parsers: PGLITE_PARSERS });
  const db = createDatabase(new PGliteDialect({ pglite: pglite as ConstructorParameters<typeof PGliteDialect>[0]["pglite"] }));
  await sql.raw("SET TIME ZONE 'UTC'").execute(db);
  return db;
}

let savepoints = 0;

/**
 * Runs `fn` in a savepoint of the transaction `db`: when it fails (a lock that is not available,
 * a SELECT of the ABAP code), PostgreSQL would otherwise refuse every further statement of the
 * transaction. Rolled back to the savepoint, the transaction goes on.
 */
export async function withSavepoint<T, DB>(db: Kysely<DB>, fn: () => Promise<T>): Promise<T> {
  const name = `rapt_${++savepoints}`;
  await sql.raw(`SAVEPOINT ${name}`).execute(db);
  let result: T;
  try {
    result = await fn();
  } catch (error) {
    await sql.raw(`ROLLBACK TO SAVEPOINT ${name}`).execute(db);
    throw error;
  }
  await sql.raw(`RELEASE SAVEPOINT ${name}`).execute(db);
  return result;
}

/**
 * The statements of an SQL script: split at the semicolons outside literals, quoted identifiers,
 * dollar-quoted bodies (PL/pgSQL functions) and comments.
 */
export function splitStatements(script: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let i = 0;
  const push = (end: number): void => {
    const text = script.slice(start, end).trim();
    if (text.replace(/--[^\n]*/g, "").trim() !== "") {
      statements.push(text);
    }
  };
  while (i < script.length) {
    const c = script[i];
    if (c === "'" || c === '"') {
      // a literal or a quoted identifier: a doubled quote stays inside
      i++;
      while (i < script.length && !(script[i] === c && script[i + 1] !== c)) {
        i += script[i] === c ? 2 : 1;
      }
      i++;
    } else if (c === "-" && script[i + 1] === "-") {
      const end = script.indexOf("\n", i);
      i = end < 0 ? script.length : end + 1;
    } else if (c === "/" && script[i + 1] === "*") {
      const end = script.indexOf("*/", i + 2);
      i = end < 0 ? script.length : end + 2;
    } else if (c === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(script.slice(i))?.[0];
      if (tag === undefined) {
        i++;
      } else {
        const end = script.indexOf(tag, i + tag.length);
        i = end < 0 ? script.length : end + tag.length;
      }
    } else if (c === ";") {
      push(i);
      i++;
      start = i;
    } else {
      i++;
    }
  }
  push(script.length);
  return statements;
}

/**
 * Applies the generated schema (idempotent) in one transaction, one statement at a time: the
 * extended protocol of PGlite (and of prepared statements) takes one command per query. The tables
 * that exist are adjusted first (D140): new columns, changed types, removed columns, keys; a change
 * that may lose data needs `convert`.
 */
export async function applySchema(db: Database, script: string, options: { convert?: boolean; log?: (line: string) => void } = {}): Promise<SchemaMigration> {
  return db.transaction().execute(async (trx) => {
    await sql.raw("SET LOCAL TIME ZONE 'UTC'").execute(trx);
    // D157: the ABAP SQL schema is named after the schema of the application (search_path)
    // D159: the views of the components the application reads are in the schemas of the components
    const schema = withComponentSchemas(withAbapSqlSchema(script, await resolveAbapSqlSchema(trx)), await resolveComponentSchemas(trx, script));
    // D190: the numbered migrations first: they prepare what the adjustment cannot know
    await migrateRuntimeTables(trx, { refuseNewer: true });
    const migration = await planMigration(trx, schema);
    await applyMigration(trx, migration, options.convert === undefined ? {} : { convert: options.convert });
    for (const change of migration.changes) {
      options.log?.(`schema: ${change.description}`);
    }
    for (const statement of splitStatements(schema)) {
      await sql.raw(statement).execute(trx);
    }
    return migration;
  });
}
