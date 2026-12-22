/**
 * The users of the built-in identity provider (D142), in the database of the host (the launchpad
 * or an application): their password (scrypt), business roles, claims (`agency`…), and the key
 * that signs the tokens, kept so that the tokens and sessions survive a restart; the clients that
 * registered themselves and their refresh tokens (D169).
 */

import { createHash, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { migrateRuntimeTables } from "../db/runtime-tables.js";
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
  if (password.length > MAX_PASSWORD) {
    return `the password has ${MAX_PASSWORD} characters at most`;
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
const CLIENT_TABLE = "rapt_identity_client";
const REFRESH_TABLE = "rapt_identity_refresh";
/** D169: the clients that may register themselves; the registration endpoint refuses more (`IDENTITY_MAX_CLIENTS`, D183). */
export const MAX_REGISTERED_CLIENTS = 500;
/**
 * D183: a registered client that has no valid refresh token this many minutes after its
 * registration is dead (an abandoned or failed connection, or a connector unused for the lifetime
 * of its refresh token): it is removed (`IDENTITY_CLIENT_GRACE_MINUTES`).
 */
export const REGISTERED_CLIENT_GRACE_MINUTES = 60;
/**
 * D183: the registered clients still in their grace period (no token yet); the registration
 * endpoint refuses more (`IDENTITY_MAX_PENDING_CLIENTS`).
 */
export const MAX_PENDING_CLIENTS = 20;

/** D183: the limits of the registration of clients (RFC 7591). */
export interface RegistrationLimits {
  /** All the registered clients. */
  maxClients: number;
  /** The registered clients that have no valid refresh token yet. */
  maxPendingClients: number;
  /** The minutes a registered client has to get its first token. */
  graceMinutes: number;
}

/** D183: a registration refused: the seconds until a client is removed, at the latest. */
export interface RegistrationRefused {
  retryAfter: number;
}

/**
 * A client that registered itself (RFC 7591, D169): PKCE, its redirect URIs only; public, or
 * confidential with a secret of its own (D181), of which only the SHA-256 is kept.
 */
export interface RegisteredClient {
  clientId: string;
  name?: string;
  redirectUris: string[];
  created: string;
  /** D181: the SHA-256 (base64url) of the secret of a confidential client. */
  secretSha256?: string;
}

/** D181: is this the secret of the registered client (compared in constant time)? */
export function registeredSecretMatches(client: RegisteredClient, secret: string | undefined): boolean {
  if (client.secretSha256 === undefined) {
    return true;
  }
  if (secret === undefined) {
    return false;
  }
  const expected = Buffer.from(client.secretSha256, "base64url");
  const actual = createHash("sha256").update(secret).digest();
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/** A refresh token, as kept: its SHA-256 only. */
export interface RefreshGrant {
  clientId: string;
  user: string;
  scope: string;
  audience?: string;
  /** D197: the login the token comes from, the same for the tokens that replace each other. */
  family?: string;
}

const sha256 = (value: string): string => createHash("sha256").update(value).digest("base64url");
/** Failed logins in a row before a lock of LOCK_SECONDS. */
export const MAX_FAILURES = 5;
const LOCK_SECONDS = 300;
/**
 * D197: a refresh token used again this long after its use was copied: the access of its login
 * ends. Sooner, it is only refused: a client that repeats a request whose answer was lost.
 */
const REUSE_SECONDS = 30;
/** The longest password: scrypt reads all of it, before anybody is signed in. */
const MAX_PASSWORD = 256;
/** The passwords checked at the same time, each with 16 MB and some 50 ms of a processor… */
const PASSWORD_CHECKS = 2;
/** …and the ones that wait; the others are asked to come back. */
const PASSWORD_QUEUE = 20;

/** At most `parallel` tasks at the same time and `waiting` behind them; `run` gives undefined beyond. */
class Limiter {
  private running = 0;
  private readonly queue: Array<() => void> = [];

  public constructor(
    private readonly parallel: number,
    private readonly waiting: number,
  ) {}

  public async run<T>(task: () => Promise<T>): Promise<T | undefined> {
    if (this.running >= this.parallel) {
      if (this.queue.length >= this.waiting) {
        return undefined;
      }
      // the task that ends gives its place
      await new Promise<void>((resolve) => this.queue.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await task();
    } finally {
      const next = this.queue.shift();
      if (next === undefined) {
        this.running--;
      } else {
        next();
      }
    }
  }
}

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
  private readonly limits: RegistrationLimits;
  private readonly checks = new Limiter(PASSWORD_CHECKS, PASSWORD_QUEUE);

  public constructor(
    private readonly db: Kysely<any>,
    limits: Partial<RegistrationLimits> = {},
  ) {
    this.limits = { maxClients: MAX_REGISTERED_CLIENTS, maxPendingClients: MAX_PENDING_CLIENTS, graceMinutes: REGISTERED_CLIENT_GRACE_MINUTES, ...limits };
  }

  /** The tables, created at the first use. */
  public init(): Promise<void> {
    this.ready ??= (async () => {
      await migrateRuntimeTables(this.db);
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
    if (next.locked) {
      // D169: a locked user keeps no access through the refresh tokens of the agents
      await this.revokeRefreshTokens(user.id);
    }
    return this.get(id);
  }

  public async setPassword(id: string, password: string, mustChange: boolean): Promise<boolean> {
    await this.init();
    const result = await sql`
      UPDATE ${sql.table(USER_TABLE)} SET password_hash = ${await hashPassword(password)}, must_change_password = ${mustChange}, failed_logins = 0, locked_until = NULL, changed_at = now()
      WHERE user_id = ${id.toLowerCase()}`.execute(this.db);
    // D169: a new password ends the access given before it
    await this.revokeRefreshTokens(id);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  public async remove(id: string): Promise<boolean> {
    await this.init();
    const result = await sql`DELETE FROM ${sql.table(USER_TABLE)} WHERE user_id = ${id.toLowerCase()}`.execute(this.db);
    await this.revokeRefreshTokens(id);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  /**
   * D169: registers a client (RFC 7591); refused when the limits of D183 are reached (all the
   * clients, or the clients waiting for their first token, after the dead ones are removed). D181:
   * with `secret`, a confidential client, of which the SHA-256 of the secret is kept.
   */
  public async registerClient(redirectUris: string[], name?: string, secret?: string): Promise<RegisteredClient | RegistrationRefused> {
    await this.init();
    await this.purgeClients();
    const counts = (
      await sql<{ n: number | string; pending: number | string }>`
        SELECT count(*) AS n, count(*) FILTER (WHERE NOT EXISTS (
          SELECT 1 FROM ${sql.table(REFRESH_TABLE)} r WHERE r.client_id = c.client_id AND r.used_at IS NULL AND r.expires_at > now())) AS pending
        FROM ${sql.table(CLIENT_TABLE)} c`.execute(this.db)
    ).rows[0];
    // D183: the clients waiting for their first token are bounded too, so that registrations
    // without a connection cannot fill the table
    if (Number(counts?.n ?? 0) >= this.limits.maxClients || Number(counts?.pending ?? 0) >= this.limits.maxPendingClients) {
      return { retryAfter: await this.nextRemoval() };
    }
    const clientId = `dyn-${randomBytes(16).toString("base64url")}`;
    await sql`INSERT INTO ${sql.table(CLIENT_TABLE)} (client_id, client_name, redirect_uris, client_secret_sha256)
      VALUES (${clientId}, ${name ?? null}, ${JSON.stringify(redirectUris)}, ${secret === undefined ? null : sha256(secret)})`.execute(this.db);
    return (await this.client(clientId))!;
  }

  /**
   * D183: the seconds until the next client is dead, at the latest: the end of the grace period of
   * a client waiting for its token, or the expiry of the last token of a connected one (at least 1).
   */
  private async nextRemoval(): Promise<number> {
    const row = (
      await sql<{ seconds: number | string | null }>`
        SELECT min(extract(epoch FROM greatest(
          c.created_at + make_interval(mins => ${this.limits.graceMinutes}),
          coalesce((SELECT max(r.expires_at) FROM ${sql.table(REFRESH_TABLE)} r WHERE r.client_id = c.client_id AND r.used_at IS NULL), c.created_at)) - now())) AS seconds
        FROM ${sql.table(CLIENT_TABLE)} c`.execute(this.db)
    ).rows[0];
    return Math.max(1, Math.ceil(Number(row?.seconds ?? 1)));
  }

  public async client(clientId: string): Promise<RegisteredClient | undefined> {
    await this.init();
    const row = (await sql<{ client_id: string; client_name: string | null; redirect_uris: string; created_at: Date | string; client_secret_sha256: string | null }>`
      SELECT client_id, client_name, redirect_uris, created_at, client_secret_sha256 FROM ${sql.table(CLIENT_TABLE)} WHERE client_id = ${clientId}`.execute(this.db)).rows[0];
    if (row === undefined) {
      return undefined;
    }
    const client: RegisteredClient = { clientId: row.client_id, redirectUris: JSON.parse(row.redirect_uris) as string[], created: iso(row.created_at)! };
    if (row.client_name !== null && row.client_name !== "") client.name = row.client_name;
    if (row.client_secret_sha256 !== null) client.secretSha256 = row.client_secret_sha256;
    return client;
  }

  /** D169: a new refresh token for a user and a client, valid `days` days; the token (only its hash is kept). */
  public async createRefreshToken(grant: RefreshGrant, days: number): Promise<string> {
    await this.init();
    const token = randomBytes(32).toString("base64url");
    await sql`
      INSERT INTO ${sql.table(REFRESH_TABLE)} (token_sha256, client_id, user_id, scope, audience, family, expires_at)
      VALUES (${sha256(token)}, ${grant.clientId}, ${grant.user.toLowerCase()}, ${grant.scope}, ${grant.audience ?? null}, ${grant.family ?? randomBytes(16).toString("base64url")}, now() + make_interval(days => ${days}))`.execute(this.db);
    // the expired ones go, and the clients left without a token (D183)
    await sql`DELETE FROM ${sql.table(REFRESH_TABLE)} WHERE expires_at < now()`.execute(this.db);
    await this.purgeClients();
    return token;
  }

  /**
   * D183: removes the registered clients that have no valid refresh token
   * the minutes of their grace period after their registration; the number removed.
   */
  public async purgeClients(): Promise<number> {
    await this.init();
    const result = await sql`
      DELETE FROM ${sql.table(CLIENT_TABLE)} c
      WHERE c.created_at < now() - make_interval(mins => ${this.limits.graceMinutes})
        AND NOT EXISTS (SELECT 1 FROM ${sql.table(REFRESH_TABLE)} r WHERE r.client_id = c.client_id AND r.used_at IS NULL AND r.expires_at > now())`.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /**
   * D169: uses a refresh token of a client once (rotation): its grant, or undefined when unknown,
   * used, expired or of another client. D197: a token used again was copied, by the client or by
   * someone else: every token of its login ends, and the user signs in again (RFC 9700 §4.14.2).
   */
  public async useRefreshToken(token: string, clientId: string): Promise<RefreshGrant | undefined> {
    await this.init();
    const hash = sha256(token);
    const row = (await sql<{ client_id: string; user_id: string; scope: string; audience: string | null; family: string }>`
      UPDATE ${sql.table(REFRESH_TABLE)} SET used_at = now(), family = coalesce(family, token_sha256)
      WHERE token_sha256 = ${hash} AND client_id = ${clientId} AND used_at IS NULL AND expires_at > now()
      RETURNING client_id, user_id, scope, audience, family`.execute(this.db)).rows[0];
    if (row === undefined) {
      await sql`DELETE FROM ${sql.table(REFRESH_TABLE)} WHERE family IN (
        SELECT family FROM ${sql.table(REFRESH_TABLE)} WHERE token_sha256 = ${hash} AND used_at < now() - make_interval(secs => ${REUSE_SECONDS}))`.execute(this.db);
      return undefined;
    }
    const grant: RefreshGrant = { clientId: row.client_id, user: row.user_id, scope: row.scope, family: row.family };
    if (row.audience !== null) grant.audience = row.audience;
    return grant;
  }

  public async revokeRefreshTokens(user: string): Promise<void> {
    await this.init();
    await sql`DELETE FROM ${sql.table(REFRESH_TABLE)} WHERE user_id = ${user.toLowerCase()}`.execute(this.db);
  }

  /**
   * Checks a login: the user, or why not. After MAX_FAILURES failures in a row the user is locked
   * for a few minutes (the same answer as a wrong password, so that names cannot be guessed).
   * `busy`: too many logins at the same time (D197).
   */
  public async authenticate(id: string, password: string): Promise<{ user: IdentityUser } | { error: "invalid" | "locked" | "busy" }> {
    await this.init();
    if (password.length > MAX_PASSWORD * 4) {
      // no password is that long (the passwords set before the limit are still checked)
      return { error: "invalid" };
    }
    return (await this.checks.run(() => this.check(id, password))) ?? { error: "busy" };
  }

  private async check(id: string, password: string): Promise<{ user: IdentityUser } | { error: "invalid" | "locked" }> {
    const row = (await sql<UserRow>`SELECT * FROM ${sql.table(USER_TABLE)} WHERE user_id = ${id.trim().toLowerCase()}`.execute(this.db)).rows[0];
    if (row === undefined || row.password_hash === null) {
      // the same work as a known user
      await verifyPassword(password, "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
      return { error: "invalid" };
    }
    // the password is always checked (the same work for every name): a locked user is told so only
    // with the right password, else the name of a locked user could be found
    const valid = await verifyPassword(password, row.password_hash);
    if (row.locked) {
      return { error: valid ? "locked" : "invalid" };
    }
    if (row.locked_until !== null && new Date(row.locked_until).getTime() > Date.now()) {
      return { error: "invalid" };
    }
    if (!valid) {
      await sql`
        UPDATE ${sql.table(USER_TABLE)} SET failed_logins = failed_logins + 1,
          locked_until = CASE WHEN failed_logins + 1 >= ${MAX_FAILURES} THEN now() + make_interval(secs => ${LOCK_SECONDS}) ELSE locked_until END
        WHERE user_id = ${row.user_id}`.execute(this.db);
      return { error: "invalid" };
    }
    // the failures of the logins checked meanwhile count: a lock they set holds for this one too
    const signedIn = await sql`UPDATE ${sql.table(USER_TABLE)} SET failed_logins = 0, locked_until = NULL, last_login = now()
      WHERE user_id = ${row.user_id} AND NOT locked AND (locked_until IS NULL OR locked_until <= now())`.execute(this.db);
    if (Number(signedIn.numAffectedRows ?? 0) === 0) {
      return { error: "invalid" };
    }
    return { user: toUser({ ...row, last_login: new Date() }) };
  }
}
