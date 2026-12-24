/**
 * PostgreSQL closes a connection of the pool (D209): a restart of the server, a failover, the idle
 * limit of a pooler. The process goes on: the pool opens another connection, only a transaction
 * that was open fails.
 *
 * Needs RAPT_E2E_DATABASE_URL (a database is created for the test) or a PostgreSQL installation
 * the test can start; skipped otherwise. An error nobody handles fails the run of Vitest.
 */

import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createPostgresDatabase, type Database } from "../src/db/database.js";
import { POSTGRES_AVAILABLE, postgresDatabase } from "./helpers.js";

describe.skipIf(!POSTGRES_AVAILABLE)("a connection PostgreSQL closes (D209)", () => {
  let close: (() => Promise<void>) | undefined;
  let db: Database;
  let admin: Database;
  const written: string[] = [];

  beforeAll(async () => {
    const database = await postgresDatabase("connection_loss");
    if (database === undefined) {
      throw new Error("no PostgreSQL");
    }
    close = database.close;
    db = createPostgresDatabase(database.url, { max: 1 });
    admin = createPostgresDatabase(database.url, { max: 1 });
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
      written.push(String(text));
      return true;
    });
  }, 60_000);

  afterEach(() => {
    written.length = 0;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await db?.destroy();
    await admin?.destroy();
    await close?.();
  });

  const pidOf = async (of: Pick<Database, "getExecutor">): Promise<number> => Number((await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(of)).rows[0]?.pid);

  async function terminate(pid: number): Promise<void> {
    await sql`SELECT pg_terminate_backend(${pid})`.execute(admin);
    await vi.waitFor(() => expect(written.join("")).toContain("open-rap-runtime: database connection lost"), { timeout: 5_000 });
  }

  it("is replaced when it was idle", async () => {
    const pid = await pidOf(db);
    await terminate(pid);
    expect(await pidOf(db)).not.toBe(pid);
  });

  it("fails the transaction that was open, and only it", async () => {
    await expect(
      db.transaction().execute(async (trx) => {
        await terminate(await pidOf(trx));
        await pidOf(trx);
      }),
    ).rejects.toThrow();
    expect(await pidOf(db)).toBeGreaterThan(0);
  });
});
