/**
 * The users of the built-in identity provider (D142), in the database of the host (the launchpad
 * or an application): their password (scrypt), business roles, claims (`agency`…), and the key
 * that signs the tokens, kept so that the tokens and sessions survive a restart.
 */

import { randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { exportJWK, generateKeyPair, importJWK, type JWK, type SignJWT } from "jose";

const scrypt = (password: string, salt: Buffer, length: number, options: ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) => scryptCallback(password, salt, length, options, (error, key) => (error === null ? resolve(key) : reject(error))));

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 32;

/** `scrypt$N$r$p$<salt>$<hash>` (base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LENGTH, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || salt === undefined || hash === undefined) {
    return false;
  }
  const expected = Buffer.from(hash, "base64url");
  const actual = await scrypt(password, Buffer.from(salt, "base64url"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, expected);
}

/** A password of 16 characters without the ones that look alike (temporary passwords). */
export function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  return Array.from({ length: 16 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

/** The rules of a new password. */
export function passwordProblem(password: string): string | undefined {
  if (password.length < 10) {
    return "the password needs 10 characters or more";
  }
  if (!/[a-zA-Z]/.test(password) || !/[^a-zA-Z]/.test(password)) {
    return "the password needs letters and other characters";
  }
  return undefined;
}

export interface IdentityUser {
  /** The user name (the login, `preferred_username`), in lower case. */
  id: string;
  name?: string;
  email?: string;
  /** The business roles (the roles of rapt/authorizations.json, D34, D139). */
  roles: string[];
  /** Claims of the user for the authorizations (`{claim:agency}`), as lists of values. */
  attributes: Record<string, string[]>;
  /** An IANA time zone (`zoneinfo`, D131). */
  timeZone?: string;
  locked: boolean;
  /** A temporary password: the next login asks for a new one. */
  mustChangePassword: boolean;
  lastLogin?: string;
  created: string;
}

export const USER_TABLE = "rapt_identity_user";
const KEY_TABLE = "rapt_identity_key";
/** Failed logins in a row before a lock of LOCK_SECONDS. */
export const MAX_FAILURES = 5;
const LOCK_SECONDS = 300;

interface UserRow {
  user_id: string;
  password_hash: string | null;
  name: string | null;
  email: string | null;
  roles: string;
  attributes: string;
  time_zone: string | null;
  locked: boolean;
  must_change_password: boolean;
  failed_logins: number;
  locked_until: Date | string | null;
  last_login: Date | string | null;
  created_at: Date | string;
}

const iso = (value: Date | string | null): string | undefined => (value === null ? undefined : new Date(value).toISOString());

function toUser(row: UserRow): IdentityUser {
  const user: IdentityUser = {
    id: row.user_id,
    roles: JSON.parse(row.roles) as string[],
    attributes: JSON.parse(row.attributes) as Record<string, string[]>,
    locked: row.locked,
    mustChangePassword: row.must_change_password,
    created: iso(row.created_at)!,
  };
  if (row.name !== null && row.name !== "") user.name = row.name;
  if (row.email !== null && row.email !== "") user.email = row.email;
  if (row.time_zone !== null && row.time_zone !== "") user.timeZone = row.time_zone;
  const lastLogin = iso(row.last_login);
  if (lastLogin !== undefined) user.lastLogin = lastLogin;
  return user;
}

export type UserChanges = Partial<Pick<IdentityUser, "name" | "email" | "roles" | "attributes" | "timeZone" | "locked">>;

export class IdentityStore {
  private ready: Promise<void> | undefined;

  public constructor(private readonly db: Kysely<any>) {}

  /** The tables, created at the first use. */
  public init(): Promise<void> {
    this.ready ??= (async () => {
      await sql
        .raw(
          `CREATE TABLE IF NOT EXISTS ${USER_TABLE} (user_id text PRIMARY KEY, password_hash text, name text, email text, roles text NOT NULL DEFAULT '[]', attributes text NOT NULL DEFAULT '{}', time_zone text, locked boolean NOT NULL DEFAULT false, must_change_password boolean NOT NULL DEFAULT false, failed_logins integer NOT NULL DEFAULT 0, locked_until timestamptz, last_login timestamptz, created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now())`,
        )
        .execute(this.db);
      await sql.raw(`CREATE TABLE IF NOT EXISTS ${KEY_TABLE} (kid text PRIMARY KEY, private_jwk text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`).execute(this.db);
    })();
    this.ready.catch(() => (this.ready = undefined));
    return this.ready;
  }

  /** The key that signs the tokens: created once, then read. */
  public async signingKey(): Promise<{ kid: string; privateKey: Parameters<SignJWT["sign"]>[0]; publicJwk: JWK }> {
    await this.init();
    let row = (await sql<{ kid: string; private_jwk: string }>`SELECT kid, private_jwk FROM ${sql.table(KEY_TABLE)} ORDER BY created_at LIMIT 1`.execute(this.db)).rows[0];
    if (row === undefined) {
      const { privateKey } = await generateKeyPair("RS256", { extractable: true });
      const jwk = await exportJWK(privateKey);
      const kid = randomBytes(8).toString("hex");
      await sql`INSERT INTO ${sql.table(KEY_TABLE)} (kid, private_jwk) VALUES (${kid}, ${JSON.stringify(jwk)}) ON CONFLICT DO NOTHING`.execute(this.db);
      row = (await sql<{ kid: string; private_jwk: string }>`SELECT kid, private_jwk FROM ${sql.table(KEY_TABLE)} ORDER BY created_at LIMIT 1`.execute(this.db)).rows[0]!;
    }
    const jwk = JSON.parse(row.private_jwk) as JWK;
    const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, ...publicJwk } = jwk;
    const privateKey = (await importJWK(jwk, "RS256")) as Parameters<SignJWT["sign"]>[0];
    return { kid: row.kid, privateKey, publicJwk: { ...publicJwk, kid: row.kid, alg: "RS256", use: "sig" } };
  }

  public async count(): Promise<number> {
    await this.init();
    return Number((await sql<{ n: number | string }>`SELECT count(*) AS n FROM ${sql.table(USER_TABLE)}`.execute(this.db)).rows[0]?.n ?? 0);
  }

  public async list(): Promise<IdentityUser[]> {
    await this.init();
    return (await sql<UserRow>`SELECT * FROM ${sql.table(USER_TABLE)} ORDER BY user_id`.execute(this.db)).rows.map(toUser);
  }

  public async get(id: string): Promise<IdentityUser | undefined> {
    await this.init();
    const row = (await sql<UserRow>`SELECT * FROM ${sql.table(USER_TABLE)} WHERE user_id = ${id.toLowerCase()}`.execute(this.db)).rows[0];
    return row === undefined ? undefined : toUser(row);
  }

  /** Creates a user; false when the name is taken. */
  public async create(id: string, password: string, changes: UserChanges & { mustChangePassword?: boolean } = {}): Promise<boolean> {
    await this.init();
    const result = await sql`
      INSERT INTO ${sql.table(USER_TABLE)} (user_id, password_hash, name, email, roles, attributes, time_zone, locked, must_change_password)
      VALUES (${id.toLowerCase()}, ${await hashPassword(password)}, ${changes.name ?? null}, ${changes.email ?? null}, ${JSON.stringify(changes.roles ?? [])},
        ${JSON.stringify(changes.attributes ?? {})}, ${changes.timeZone ?? null}, ${changes.locked ?? false}, ${changes.mustChangePassword ?? true})
      ON CONFLICT (user_id) DO NOTHING`.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  public async update(id: string, changes: UserChanges): Promise<IdentityUser | undefined> {
    const user = await this.get(id);
    if (user === undefined) {
      return undefined;
    }
    const next = { ...user, ...changes };
    await sql`
      UPDATE ${sql.table(USER_TABLE)} SET name = ${next.name ?? null}, email = ${next.email ?? null}, roles = ${JSON.stringify(next.roles)},
        attributes = ${JSON.stringify(next.attributes)}, time_zone = ${next.timeZone ?? null}, locked = ${next.locked},
        failed_logins = CASE WHEN ${next.locked} THEN failed_logins ELSE 0 END, locked_until = CASE WHEN ${next.locked} THEN locked_until ELSE NULL END, changed_at = now()
      WHERE user_id = ${user.id}`.execute(this.db);
    return this.get(id);
  }

  public async setPassword(id: string, password: string, mustChange: boolean): Promise<boolean> {
    await this.init();
    const result = await sql`
      UPDATE ${sql.table(USER_TABLE)} SET password_hash = ${await hashPassword(password)}, must_change_password = ${mustChange}, failed_logins = 0, locked_until = NULL, changed_at = now()
      WHERE user_id = ${id.toLowerCase()}`.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  public async remove(id: string): Promise<boolean> {
    await this.init();
    const result = await sql`DELETE FROM ${sql.table(USER_TABLE)} WHERE user_id = ${id.toLowerCase()}`.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  /**
   * Checks a login: the user, or why not. After MAX_FAILURES failures in a row the user is locked
   * for a few minutes (the same answer as a wrong password, so that names cannot be guessed).
   */
  public async authenticate(id: string, password: string): Promise<{ user: IdentityUser } | { error: "invalid" | "locked" }> {
    await this.init();
    const row = (await sql<UserRow>`SELECT * FROM ${sql.table(USER_TABLE)} WHERE user_id = ${id.trim().toLowerCase()}`.execute(this.db)).rows[0];
    if (row === undefined || row.password_hash === null) {
      // the same work as a known user
      await verifyPassword(password, "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
      return { error: "invalid" };
    }
    if (row.locked) {
      return { error: "locked" };
    }
    if (row.locked_until !== null && new Date(row.locked_until).getTime() > Date.now()) {
      return { error: "invalid" };
    }
    if (!(await verifyPassword(password, row.password_hash))) {
      await sql`
        UPDATE ${sql.table(USER_TABLE)} SET failed_logins = failed_logins + 1,
          locked_until = CASE WHEN failed_logins + 1 >= ${MAX_FAILURES} THEN now() + make_interval(secs => ${LOCK_SECONDS}) ELSE locked_until END
        WHERE user_id = ${row.user_id}`.execute(this.db);
      return { error: "invalid" };
    }
    await sql`UPDATE ${sql.table(USER_TABLE)} SET failed_logins = 0, locked_until = NULL, last_login = now() WHERE user_id = ${row.user_id}`.execute(this.db);
    return { user: toUser({ ...row, last_login: new Date() }) };
  }
}
