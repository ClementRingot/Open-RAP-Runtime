/**
 * The tables the runtime creates at their first use, outside the schema of the business objects
 * (db/schema.sql): the ABAP names of the users (D114), the users and keys of the built-in
 * identity provider (D142), the UI variants, the refresh tokens of the destinations (D123). A
 * restore creates them before it fills them (D141): restored into a new database, a backup keeps
 * them.
 */

import { sql, type Kysely } from "kysely";

export const ABAP_USER_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_abap_user (idp_id text PRIMARY KEY, abap_name varchar(12) NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE SEQUENCE IF NOT EXISTS rapt_abap_user_seq START WITH 9980000001",
];

export const IDENTITY_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_identity_user (user_id text PRIMARY KEY, password_hash text, name text, email text, roles text NOT NULL DEFAULT '[]', attributes text NOT NULL DEFAULT '{}', time_zone text, locked boolean NOT NULL DEFAULT false, must_change_password boolean NOT NULL DEFAULT false, failed_logins integer NOT NULL DEFAULT 0, locked_until timestamptz, last_login timestamptz, created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS rapt_identity_key (kid text PRIMARY KEY, private_jwk text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
  // D169: the clients that registered themselves (MCP clients), and the refresh tokens they hold
  "CREATE TABLE IF NOT EXISTS rapt_identity_client (client_id text PRIMARY KEY, client_name text, redirect_uris text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
  // D181: a registered client may be confidential (RFC 7591 client_secret_basic or _post): the SHA-256 of its secret
  "ALTER TABLE rapt_identity_client ADD COLUMN IF NOT EXISTS client_secret_sha256 text",
  "CREATE TABLE IF NOT EXISTS rapt_identity_refresh (token_sha256 text PRIMARY KEY, client_id text NOT NULL, user_id text NOT NULL, scope text NOT NULL, audience text, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
];

export const UI_VARIANT_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_ui_variant (user_id text NOT NULL, page text NOT NULL, data text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, page))",
];

export const REFRESH_TOKEN_DDL = [
  "CREATE TABLE IF NOT EXISTS rapt_oauth_refresh_token (destination text NOT NULL, initial_sha256 text NOT NULL, refresh_token text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (destination, initial_sha256))",
];

/** Runs the statements, in order. */
export async function createRuntimeTables(db: Kysely<any>, statements: string[] = [...ABAP_USER_DDL, ...IDENTITY_DDL, ...UI_VARIANT_DDL, ...REFRESH_TOKEN_DDL]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}
