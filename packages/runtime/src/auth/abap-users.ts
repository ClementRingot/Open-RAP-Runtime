/**
 * The ABAP user names of the users of the identity provider (D114). ABAP knows a user by a name of
 * at most 12 characters (sy-uname, CreatedBy, `aspect user`); the identity provider by an
 * identifier of any length (an e-mail, a `sub`). A name cut to 12 characters could give two people
 * the same ABAP user: their documents, their access controls and the checks of the owner.
 *
 * As the business users of SAP BTP, each identifier gets its own ABAP name, kept in
 * `rapt_abap_user` (created at the first use, it is not part of the schema of the business
 * objects): the identifier itself in upper case when it fits in 12 characters and no one has
 * it, otherwise a generated name `CB` + 10 digits (`CB9980000001`), like the user IDs of SAP BTP.
 * A name, once given, never changes.
 */

import { sql } from "kysely";
import type { Database } from "../db/database.js";
import type { User } from "./user.js";

export const ABAP_USER_TABLE = "rapt_abap_user";

/** The names kept in memory, per process (a name never changes). */
const CACHE_SIZE = 10_000;

export class AbapUsers {
  private ready: Promise<void> | undefined;
  private readonly names = new Map<string, string>();

  public constructor(private readonly db: () => Database) {}

  private table(): Promise<void> {
    this.ready ??= (async () => {
      const db = this.db();
      await sql
        .raw(
          `CREATE TABLE IF NOT EXISTS ${ABAP_USER_TABLE} (idp_id text PRIMARY KEY, abap_name varchar(12) NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now())`,
        )
        .execute(db);
      await sql.raw(`CREATE SEQUENCE IF NOT EXISTS ${ABAP_USER_TABLE}_seq START WITH 9980000001`).execute(db);
    })().catch((error: unknown) => {
      this.ready = undefined;
      throw error;
    });
    return this.ready;
  }

  /** The ABAP name of an identifier of the identity provider, given at its first request. */
  public async name(id: string): Promise<string> {
    const cached = this.names.get(id);
    if (cached !== undefined) {
      return cached;
    }
    await this.table();
    const db = this.db();
    const find = async (): Promise<string | undefined> =>
      (await sql<{ abap_name: string }>`SELECT abap_name FROM rapt_abap_user WHERE idp_id = ${id}`.execute(db)).rows[0]?.abap_name;
    let name = await find();
    const upper = id.toUpperCase();
    // the identifier itself, then generated names; another process may give the same one first
    for (let attempt = 0; name === undefined && attempt < 5; attempt++) {
      const candidate =
        attempt === 0 && upper.length <= 12 && upper.trim() !== ""
          ? upper
          : `CB${String((await sql<{ n: string }>`SELECT nextval('rapt_abap_user_seq')::text AS n`.execute(db)).rows[0]?.n ?? "").padStart(10, "0")}`;
      const inserted = await sql<{ abap_name: string }>`INSERT INTO rapt_abap_user (idp_id, abap_name) VALUES (${id}, ${candidate})
        ON CONFLICT DO NOTHING RETURNING abap_name`.execute(db);
      name = inserted.rows[0]?.abap_name ?? (await find());
    }
    if (name === undefined) {
      throw new Error(`no ABAP user name could be given to ${id}`);
    }
    if (this.names.size >= CACHE_SIZE) {
      this.names.clear();
    }
    this.names.set(id, name);
    return name;
  }

  /** The user with their own ABAP name. */
  public async resolve(user: User): Promise<User> {
    const name = await this.name(user.id);
    return name === user.abapName ? user : { ...user, abapName: name };
  }
}
