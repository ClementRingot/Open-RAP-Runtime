/**
 * The tables of the runtime outside the schema of the business objects (db/schema.sql): the ABAP
 * names of the users (D114), the users and keys of the built-in identity provider (D142), the UI
 * variants, the refresh tokens of the destinations (D123), and their versioned migrations (D190).
 *
 * The migrations run in order, each once per schema of the database; `rapt_schema_version` keeps
 * the ones that ran. They run at the start of an application, before its schema is adjusted
 * (D140), and at the first use of a table where no schema is applied (the identity provider of
 * the launchpad, `SCHEMA=skip`).
 *
 * To change a table: add a migration at the end, never change one that was released. A migration
 * may also prepare a framework table of db/schema.sql (`rapt_draft_*`, `rapt_event`…) for what the
 * adjustment cannot know (a renamed column, converted values); such a table exists only in the
 * applications that use it (`ALTER TABLE IF EXISTS`). A migration that renames a column or converts
 * its values does the same for the rows of an older backup (`runtimeTables` of its header, D191).
 */

import { sql, type Kysely } from "kysely";

const ABAP_USER_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_abap_user (idp_id text PRIMARY KEY, abap_name varchar(12) NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE SEQUENCE IF NOT EXISTS rapt_abap_user_seq START WITH 9980000001",
];

const IDENTITY_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_identity_user (user_id text PRIMARY KEY, password_hash text, name text, email text, roles text NOT NULL DEFAULT '[]', attributes text NOT NULL DEFAULT '{}', time_zone text, locked boolean NOT NULL DEFAULT false, must_change_password boolean NOT NULL DEFAULT false, failed_logins integer NOT NULL DEFAULT 0, locked_until timestamptz, last_login timestamptz, created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS rapt_identity_key (kid text PRIMARY KEY, private_jwk text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
  // D169: the clients that registered themselves (MCP clients), and the refresh tokens they hold
  "CREATE TABLE IF NOT EXISTS rapt_identity_client (client_id text PRIMARY KEY, client_name text, redirect_uris text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
  // D181: a registered client may be confidential (RFC 7591 client_secret_basic or _post): the SHA-256 of its secret
  "ALTER TABLE rapt_identity_client ADD COLUMN IF NOT EXISTS client_secret_sha256 text",
  "CREATE TABLE IF NOT EXISTS rapt_identity_refresh (token_sha256 text PRIMARY KEY, client_id text NOT NULL, user_id text NOT NULL, scope text NOT NULL, audience text, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
];

const UI_VARIANT_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_ui_variant (user_id text NOT NULL, page text NOT NULL, data text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, page))",
];

const REFRESH_TOKEN_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_oauth_refresh_token (destination text NOT NULL, initial_sha256 text NOT NULL, refresh_token text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (destination, initial_sha256))",
];

/** One step of the runtime tables: its number never changes once released. */
export interface RuntimeMigration {
  version: number;
  description: string;
  statements: string[];
}

export const RUNTIME_MIGRATIONS: readonly RuntimeMigration[] = [
  {
    version: 1,
    // idempotent: the databases written before D190 have these tables, in part or in full
    description: "ABAP user names, identity provider, UI variants, refresh tokens",
    statements: [...ABAP_USER_DDL, ...IDENTITY_DDL, ...UI_VARIANT_DDL, ...REFRESH_TOKEN_DDL],
  },
  {
    version: 2,
    // D197: a used refresh token is kept until it expires, with the login it comes from (a token
    // written before has none: it starts its own family)
    description: "used refresh tokens of the identity provider",
    statements: ["ALTER TABLE rapt_identity_refresh ADD COLUMN IF NOT EXISTS family text", "ALTER TABLE rapt_identity_refresh ADD COLUMN IF NOT EXISTS used_at timestamptz"],
  },
];

export const VERSION_TABLE = "rapt_schema_version";

/** The tables of this file, that db/schema.sql does not know. */
export const RUNTIME_TABLES: ReadonlySet<string> = new Set([
  VERSION_TABLE,
  ...RUNTIME_MIGRATIONS.flatMap((m) => m.statements.map((s) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(s)?.[1]).filter((t) => t !== undefined)),
]);

/** Thrown when a later version of Open RAP Runtime already migrated the database. */
export class NewerDatabaseError extends Error {
  public constructor(found: number, known: number) {
    super(
      `the runtime tables of the database have the version ${found} (${VERSION_TABLE}), this version of Open RAP Runtime knows ${known}: start the version that wrote the database or a later one, or restore a backup taken before the upgrade; SCHEMA=skip starts without this check`,
    );
    this.name = "NewerDatabaseError";
  }
}

export interface RuntimeMigrationOptions {
  /** Refuses a database that a later version migrated. */
  refuseNewer?: boolean;
  log?: (line: string) => void;
  migrations?: readonly RuntimeMigration[];
}

/** The version of the runtime tables in the current schema: 0 before the first migration. */
export async function runtimeTablesVersion<DB>(db: Kysely<DB>): Promise<number> {
  const found = await sql`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relname = ${VERSION_TABLE}`.execute(db);
  if (found.rows.length === 0) {
    return 0;
  }
  return (await sql<{ version: number }>`SELECT coalesce(max(version), 0)::int AS version FROM ${sql.id(VERSION_TABLE)}`.execute(db)).rows[0]?.version ?? 0;
}

/**
 * Runs the migrations the database does not have yet, all or none (in the given transaction, else
 * in one of its own). Applications that start together on one schema wait for each other.
 */
export async function migrateRuntimeTables<DB>(db: Kysely<DB>, options: RuntimeMigrationOptions = {}): Promise<void> {
  const migrations = options.migrations ?? RUNTIME_MIGRATIONS;
  const known = migrations.at(-1)?.version ?? 0;
  const found = await runtimeTablesVersion(db);
  if (found > known && options.refuseNewer === true) {
    throw new NewerDatabaseError(found, known);
  }
  // no statement on a database up to date: its user may have no right to create tables
  if (found >= known) {
    return;
  }
  const run = async (trx: Kysely<DB>): Promise<void> => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('rapt_schema_version'), hashtext(current_schema()))`.execute(trx);
    await sql.raw("CREATE TABLE IF NOT EXISTS rapt_schema_version (version integer PRIMARY KEY, description text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())").execute(trx);
    const from = await runtimeTablesVersion(trx);
    for (const migration of migrations.filter((m) => m.version > from)) {
      try {
        for (const statement of migration.statements) {
          await sql.raw(statement).execute(trx);
        }
      } catch (error) {
        throw new Error(`migration ${migration.version} of the runtime tables failed (${migration.description}): ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      await sql`INSERT INTO ${sql.id(VERSION_TABLE)} (version, description) VALUES (${migration.version}, ${migration.description})`.execute(trx);
      options.log?.(`runtime tables: version ${migration.version} (${migration.description})`);
    }
  };
  await (db.isTransaction ? run(db) : db.transaction().execute(run));
}
