/**
 * The refresh tokens of the destinations that the provider replaced (D123), kept in the database
 * of the application (table `rapt_oauth_refresh_token`, created at the first use, not part of the
 * schema of the business objects) so that they survive a restart and are shared by the instances.
 * The column `refresh_token` holds them encrypted (`sealRefreshToken` of http.ts).
 *
 * The provider invalidates the refresh token it replaced: the new one must be kept whatever
 * becomes of the LUW that asked for it. It is read in the transaction of the running LUW, and
 * written once that LUW has ended, committed or rolled back, on a connection of its own (PGlite
 * has a single connection: a write during the LUW would wait for its end). Until then, the memory
 * of the process is the reference.
 */

import { sql, type Kysely } from "kysely";
import { withSavepoint } from "../db/database.js";
import type { RapRuntime } from "../rap/runtime.js";
import { setRefreshTokenStore, type RefreshTokenStore } from "./http.js";

export const REFRESH_TOKEN_TABLE = "rapt_oauth_refresh_token";

const CREATE = `CREATE TABLE IF NOT EXISTS ${REFRESH_TOKEN_TABLE} (destination text NOT NULL, initial_sha256 text NOT NULL, refresh_token text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (destination, initial_sha256))`;

const runtimes = new Set<RapRuntime>();

/** The refresh tokens to write at the end of the LUW: the last one of each destination. */
const latest = new Map<string, { destination: string; initial: string; token: string }>();

function running(): RapRuntime | undefined {
  for (const runtime of runtimes) {
    if (runtime.inLuw()) {
      return runtime;
    }
  }
  return undefined;
}

async function write(db: Kysely<unknown>, key: string): Promise<void> {
  const entry = latest.get(key);
  if (entry === undefined) {
    return;
  }
  await sql.raw(CREATE).execute(db);
  await sql`INSERT INTO rapt_oauth_refresh_token (destination, initial_sha256, refresh_token, changed_at)
    VALUES (${entry.destination}, ${entry.initial}, ${entry.token}, now())
    ON CONFLICT (destination, initial_sha256) DO UPDATE SET refresh_token = EXCLUDED.refresh_token, changed_at = now()`.execute(db);
  if (latest.get(key) === entry) {
    latest.delete(key);
  }
}

const store: RefreshTokenStore = {
  async load(destination, initial) {
    const runtime = running();
    if (runtime === undefined) {
      return undefined;
    }
    const db = runtime.context().tx.db;
    return withSavepoint(db, async () => {
      await sql.raw(CREATE).execute(db);
      const { rows } = await sql<{ refresh_token: string }>`SELECT refresh_token FROM rapt_oauth_refresh_token
        WHERE destination = ${destination} AND initial_sha256 = ${initial}`.execute(db);
      return rows[0]?.refresh_token;
    });
  },
  async save(destination, initial, token) {
    const runtime = running();
    if (runtime === undefined) {
      throw new Error("no LUW is running");
    }
    const key = `${destination} ${initial}`;
    latest.set(key, { destination, initial, token });
    runtime.context().afterEnd.push(async ({ db }) => {
      try {
        await write(db, key);
      } catch (error) {
        process.stderr.write(`open-rap-runtime: the new refresh token of the destination ${destination} could not be kept, it is lost at the next restart: ${(error as Error).message}\n`);
      }
    });
  },
};

/** The refresh tokens of the destinations called by the ABAP code of this runtime are kept in its database. */
export function installRefreshTokenStore(runtime: RapRuntime): void {
  runtimes.add(runtime);
  setRefreshTokenStore(store);
}
