/**
 * The platforms Open RAP Runtime supports, and what it says at the start about the others and
 * about the settings that are going away (D192).
 *
 * The CI tests each version of the lists (`platforms` of .github/workflows/ci.yml): change them
 * together, with the table of the README.
 */

import { sql, type Kysely } from "kysely";

/** The LTS versions of Node.js in support. */
export const NODE_VERSIONS: readonly number[] = [22, 24, 26];

/** The major versions of PostgreSQL in support. */
export const POSTGRESQL_VERSIONS: readonly number[] = [15, 16, 17, 18, 19];

export interface DeprecatedVariable {
  name: string;
  /** The version that deprecated it. */
  since: string;
  /** What to do instead, in the imperative. */
  instead: string;
}

/** The environment variables that still work and go in the next major version (docs/PUBLIC_API.md). */
export const DEPRECATED_VARIABLES: readonly DeprecatedVariable[] = [];

/** The lines to log at the start: an untested platform, deprecated variables that are set. */
export function supportNotes(
  env: Record<string, string | undefined>,
  found: { node: string; postgresql?: number },
  deprecated: readonly DeprecatedVariable[] = DEPRECATED_VARIABLES,
): string[] {
  const notes: string[] = [];
  const node = Number(found.node.replace(/^v/, "").split(".")[0]);
  if (!NODE_VERSIONS.includes(node)) {
    notes.push(`support: Node.js ${node} is not tested with this version of Open RAP Runtime (tested: ${NODE_VERSIONS.join(", ")})`);
  }
  if (found.postgresql !== undefined && !POSTGRESQL_VERSIONS.includes(found.postgresql)) {
    notes.push(`support: PostgreSQL ${found.postgresql} is not tested with this version of Open RAP Runtime (tested: ${POSTGRESQL_VERSIONS.join(", ")})`);
  }
  for (const variable of deprecated) {
    if (env[variable.name] !== undefined) {
      notes.push(`deprecated: ${variable.name}, since ${variable.since}: ${variable.instead}. It goes in the next major version.`);
    }
  }
  return notes;
}

/** The major version of the PostgreSQL server (PGlite: of the PostgreSQL inside). */
export async function postgresqlVersion(db: Kysely<any>): Promise<number> {
  const { rows } = await sql<{ version: string }>`SELECT current_setting('server_version_num') AS version`.execute(db);
  return Math.floor(Number(rows[0]?.version) / 10_000);
}

/** Logs the notes of the start. */
export async function logSupport(env: Record<string, string | undefined>, db: Kysely<any> | undefined, log: (line: string) => void): Promise<void> {
  for (const line of supportNotes(env, { node: process.version, ...(db === undefined ? {} : { postgresql: await postgresqlVersion(db) }) })) {
    log(line);
  }
}
