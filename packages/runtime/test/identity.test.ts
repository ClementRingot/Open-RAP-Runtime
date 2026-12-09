/**
 * The built-in identity provider (D142): the users and their passwords, the OpenID Connect
 * endpoints, the administration of the users, and an application that signs its users in with
 * it (`IDENTITY=on`), from the login page to the service.
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import Fastify, { type FastifyInstance } from "fastify";
import { createLocalJWKSet, decodeJwt, jwtVerify } from "jose";
import { PGliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { identityEnvironment } from "../src/identity/environment.js";
import { IdentityProvider } from "../src/identity/provider.js";
import { generatePassword, hashPassword, IdentityStore, MAX_FAILURES, passwordProblem, verifyPassword } from "../src/identity/store.js";
import { start, type RunningServer } from "../src/server.js";
import type { User } from "../src/auth/user.js";
import { generatedFixture, SERVICE } from "./helpers.js";

const PUBLIC = "https://apps.example.test/";
const ADMIN: User = { id: "boss", abapName: "BOSS", roles: ["rapt_admin"], authenticatedBy: "session" };

let db: Database;
let store: IdentityStore;
let app: FastifyInstance;
let provider: IdentityProvider;
let administrator: User | undefined = ADMIN;

beforeAll(async () => {
  db = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
  store = new IdentityStore(db);
  provider = new IdentityProvider({ store, publicUrl: PUBLIC, clients: [{ clientId: "jobs", clientSecret: "s3cret", roles: ["job_runner"] }], administrator: async () => administrator, roles: () => ["travel_manager", "rapt_admin"] });
  app = Fastify();
  // as the hosts: bodies as text
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (_request, body, done) => done(null, body));
  provider.register(app);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

const form = (values: Record<string, string>): { payload: string; headers: Record<string, string> } => ({ payload: new URLSearchParams(values).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The login of a user through the form; the code of the redirection. */
async function login(user: string, password: string, challenge: string, extra: Record<string, string> = {}): Promise<{ status: number; body: string; location?: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/identity/authorize",
    ...form({ client_id: "rapt-app", redirect_uri: `${PUBLIC}auth/callback`, state: "st", nonce: "n1", scope: "openid", code_challenge: challenge, username: user, password, ...extra }),
  });
  return { status: response.statusCode, body: response.body, ...(response.headers.location === undefined ? {} : { location: String(response.headers.location) }) };
}

describe("users of the identity provider", () => {
  it("hash passwords with scrypt and check their rules", async () => {
    const hash = await hashPassword("correct horse 1");
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(await verifyPassword("correct horse 1", hash)).toBe(true);
    expect(await verifyPassword("correct horse 2", hash)).toBe(false);
    expect(passwordProblem("short1")).toContain("10 characters");
    expect(passwordProblem("onlyletterslong")).toContain("letters and other characters");
    expect(passwordProblem("letters and 1")).toBeUndefined();
    expect(generatePassword()).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
  });

  it("lock a user a while after failed logins", async () => {
    expect(await store.create("Lena", "first password 1", { roles: ["travel_manager"], mustChangePassword: false })).toBe(true);
    expect(await store.create("lena", "other password 1")).toBe(false);
    for (let i = 0; i < MAX_FAILURES; i++) {
      expect(await store.authenticate("lena", "wrong")).toEqual({ error: "invalid" });
    }
    // the right password, during the lock: the same answer
    expect(await store.authenticate("lena", "first password 1")).toEqual({ error: "invalid" });
    await store.update("lena", { locked: false });
    // locked by an administrator: said only to the one who knows the password
    await store.update("lena", { locked: true });
    expect(await store.authenticate("lena", "wrong")).toEqual({ error: "invalid" });
    expect(await store.authenticate("lena", "first password 1")).toEqual({ error: "locked" });
    await store.update("lena", { locked: false });
    expect("user" in (await store.authenticate(" LENA ", "first password 1"))).toBe(true);
    expect(await store.authenticate("nobody", "first password 1")).toEqual({ error: "invalid" });
  });
});

describe("OpenID Connect endpoints", () => {
  it("publish the discovery document and the keys", async () => {
    const discovery = (await app.inject({ url: "/identity/.well-known/openid-configuration", headers: { host: "launchpad:8090" } })).json<Record<string, unknown>>();
    expect(discovery).toMatchObject({ issuer: "https://apps.example.test/identity", authorization_endpoint: "https://apps.example.test/identity/authorize", end_session_endpoint: "https://apps.example.test/identity/logout" });
    // the back channel at the address the server was called with (an internal network)
    expect(discovery["token_endpoint"]).toBe("http://launchpad:8090/identity/token");
    expect(discovery["jwks_uri"]).toBe("http://launchpad:8090/identity/jwks");
    const keys = (await app.inject({ url: "/identity/jwks" })).json<{ keys: Array<Record<string, unknown>> }>().keys;
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toHaveProperty("d");
  });

  it("refuse an unknown client, a foreign redirect URI and a request without PKCE", async () => {
    const page = (query: string): Promise<string> => app.inject({ url: `/identity/authorize?${query}` }).then((r) => r.body);
    expect(await page("client_id=other&redirect_uri=https://apps.example.test/x&code_challenge=c")).toContain("unknown client other");
    expect(await page("client_id=rapt-app&redirect_uri=https://evil.example/x&code_challenge=c")).toContain("the redirect URI is not allowed");
    expect(await page("client_id=rapt-app&redirect_uri=https://apps.example.test/x")).toContain("PKCE");
    const ok = await app.inject({ url: "/identity/authorize?client_id=rapt-app&redirect_uri=https://apps.example.test/auth/callback&code_challenge=c&state=s" });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('id="signIn"');
    expect(ok.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  });

  it("sign a user in with a temporary password, a new one, then the code flow", async () => {
    await store.create("max", "temporary pass 1", { name: "Max Muster", email: "max@example.test", roles: ["travel_manager"], attributes: { agency: ["070001"] }, timeZone: "Europe/Berlin" });
    const { verifier, challenge } = pkce();
    const wrong = await login("max", "nope", challenge);
    expect(wrong.status).toBe(401);
    expect(wrong.body).toContain("Wrong user or password.");
    // the temporary password asks for a new one
    const first = await login("max", "temporary pass 1", challenge);
    expect(first.body).toContain("Choose a new password");
    const ticket = /name="ticket" value="([^"]+)"/.exec(first.body)![1]!;
    const weak = await app.inject({ method: "POST", url: "/identity/password", ...form({ ticket, password: "short", confirm: "short" }) });
    expect(weak.body).toContain("10 characters");
    const saved = await app.inject({ method: "POST", url: "/identity/password", ...form({ ticket, password: "a new password 2", confirm: "a new password 2" }) });
    expect(saved.statusCode).toBe(303);
    const location = new URL(String(saved.headers.location));
    expect(location.origin + location.pathname).toBe(`${PUBLIC}auth/callback`);
    expect(location.searchParams.get("state")).toBe("st");
    const code = location.searchParams.get("code")!;

    // the code, once, with its verifier
    const exchange = (values: Record<string, string>) => app.inject({ method: "POST", url: "/identity/token", ...form({ grant_type: "authorization_code", client_id: "rapt-app", redirect_uri: `${PUBLIC}auth/callback`, ...values }) });
    expect((await exchange({ code, code_verifier: "wrong" })).statusCode).toBe(400);
    const second = await login("max", "a new password 2", challenge);
    const code2 = new URL(second.location!).searchParams.get("code")!;
    const tokens = (await exchange({ code: code2, code_verifier: verifier })).json<{ id_token: string; access_token: string; token_type: string }>();
    expect(tokens.token_type).toBe("Bearer");
    expect((await exchange({ code: code2, code_verifier: verifier })).json()).toMatchObject({ error: "invalid_grant" });
    const keys = createLocalJWKSet((await app.inject({ url: "/identity/jwks" })).json());
    const { payload } = await jwtVerify(tokens.id_token, keys, { issuer: "https://apps.example.test/identity", audience: "rapt-app" });
    expect(payload).toMatchObject({ sub: "max", preferred_username: "max", name: "Max Muster", email: "max@example.test", roles: ["travel_manager"], agency: ["070001"], zoneinfo: "Europe/Berlin", nonce: "n1" });
    // userinfo with the access token
    expect((await app.inject({ url: "/identity/userinfo", headers: { authorization: `Bearer ${tokens.access_token}` } })).json()).toMatchObject({ sub: "max", roles: ["travel_manager"] });
  });

  it("give a technical client its token (client credentials)", async () => {
    const basic = `Basic ${Buffer.from("jobs:s3cret").toString("base64")}`;
    const token = await app.inject({ method: "POST", url: "/identity/token", payload: "grant_type=client_credentials", headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic } });
    expect(decodeJwt(token.json<{ access_token: string }>().access_token)).toMatchObject({ client_id: "jobs", roles: ["job_runner"] });
    const wrong = await app.inject({ method: "POST", url: "/identity/token", ...form({ grant_type: "client_credentials", client_id: "jobs", client_secret: "x" }) });
    expect(wrong.statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/identity/token", ...form({ grant_type: "client_credentials", client_id: "rapt-app" }) })).json()).toMatchObject({ error: "unauthorized_client" });
    // malformed credentials and bodies: an error of OAuth, never 500
    const malformed = `Basic ${Buffer.from("jobs%E0:s3cret").toString("base64")}`;
    expect((await app.inject({ method: "POST", url: "/identity/token", payload: "grant_type=client_credentials", headers: { "content-type": "application/x-www-form-urlencoded", authorization: malformed } })).statusCode).toBe(401);
    for (const payload of ["{", "null", "[]"]) {
      expect((await app.inject({ method: "POST", url: "/identity/token", payload, headers: { "content-type": "application/json" } })).statusCode).toBe(401);
    }
  });

  it("send the browser back after the logout, only to its own origin", async () => {
    expect((await app.inject({ url: "/identity/logout?post_logout_redirect_uri=https%3A%2F%2Fapps.example.test%2F" })).headers.location).toBe(PUBLIC);
    expect((await app.inject({ url: "/identity/logout?post_logout_redirect_uri=https%3A%2F%2Fevil.example%2F" })).body).toContain("You are signed out.");
  });
});

describe("administration of the users", () => {
  const json = { "content-type": "application/json" };

  it("creates, changes, resets and deletes users, for an administrator", async () => {
    const created = await app.inject({ method: "POST", url: "/identity/admin/users", headers: json, payload: JSON.stringify({ id: "Nora", name: "Nora", roles: ["travel_manager", " "], attributes: { agency: "070002" } }) });
    expect(created.statusCode).toBe(201);
    const { user, password } = created.json<{ user: { id: string; roles: string[]; attributes: unknown; mustChangePassword: boolean }; password: string }>();
    expect(user).toMatchObject({ id: "nora", roles: ["travel_manager"], attributes: { agency: ["070002"] }, mustChangePassword: true });
    expect((await store.authenticate("nora", password)).hasOwnProperty("user")).toBe(true);
    expect((await app.inject({ method: "POST", url: "/identity/admin/users", headers: json, payload: JSON.stringify({ id: "nora" }) })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/identity/admin/users", headers: json, payload: JSON.stringify({ id: "no spaces" }) })).statusCode).toBe(400);

    const list = (await app.inject({ url: "/identity/admin/users" })).json<{ users: Array<{ id: string }>; roles: string[]; me: string }>();
    expect(list.users.map((u) => u.id)).toContain("nora");
    expect(list.roles).toEqual(["travel_manager", "rapt_admin"]);
    expect(list.me).toBe("boss");

    const locked = await app.inject({ method: "PATCH", url: "/identity/admin/users/nora", headers: json, payload: JSON.stringify({ locked: true, roles: ["rapt_admin"] }) });
    expect(locked.json()).toMatchObject({ user: { locked: true, roles: ["rapt_admin"] } });
    expect(await store.authenticate("nora", password)).toEqual({ error: "locked" });
    const reset = (await app.inject({ method: "POST", url: "/identity/admin/users/nora/password", headers: json, payload: "{}" })).json<{ password: string }>();
    await app.inject({ method: "PATCH", url: "/identity/admin/users/nora", headers: json, payload: JSON.stringify({ locked: false }) });
    expect("user" in (await store.authenticate("nora", reset.password))).toBe(true);
    expect((await app.inject({ method: "DELETE", url: "/identity/admin/users/nora" })).statusCode).toBe(204);
    expect((await app.inject({ method: "DELETE", url: "/identity/admin/users/nora" })).statusCode).toBe(404);
  });

  it("refuses the others, forms of other sites, and an administrator removing themself", async () => {
    // a form cannot send JSON
    expect((await app.inject({ method: "POST", url: "/identity/admin/users", ...form({ id: "eve" }) })).statusCode).toBe(415);
    await store.create("boss", "boss password 1");
    expect((await app.inject({ method: "DELETE", url: "/identity/admin/users/boss" })).json()).toMatchObject({ error: { message: "you cannot delete yourself" } });
    expect((await app.inject({ method: "PATCH", url: "/identity/admin/users/boss", headers: { "content-type": "application/json" }, payload: '{"locked":true}' })).statusCode).toBe(400);
    // "*" is the development user's: no user of the provider gets it
    const star = await app.inject({ method: "POST", url: "/identity/admin/users", headers: { "content-type": "application/json" }, payload: JSON.stringify({ id: "eve", roles: ["*"] }) });
    expect(star.statusCode).toBe(400);
    expect(star.json()).toMatchObject({ error: { message: "roles: * is not a role" } });
    administrator = undefined;
    try {
      const response = await app.inject({ url: "/identity/admin/users" });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { message: expect.stringContaining("RAPT_BC_BUSINESS_USERS") } });
    } finally {
      administrator = ADMIN;
    }
  });
});

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
  });
}

describe("an application with IDENTITY=on", () => {
  it("signs in with its own identity provider", () => {
    expect(identityEnvironment({ IDENTITY: "on" }, "https://travel.example.test/", 8080)).toMatchObject({ AUTH_MODE: "oidc", OIDC_ISSUER: "https://travel.example.test/identity", OIDC_DISCOVERY_URL: "http://127.0.0.1:8080/identity", OIDC_CLIENT_ID: "rapt-app" });
    // an issuer of its own is kept
    expect(identityEnvironment({ IDENTITY: "on", OIDC_ISSUER: "https://idp.example.test" }, "https://travel.example.test/", 8080)["OIDC_ISSUER"]).toBe("https://idp.example.test");
    expect(identityEnvironment({}, "https://travel.example.test/", 8080)).toEqual({});
  });

  let server: RunningServer | undefined;
  afterAll(async () => {
    await server?.close();
  });

  it("from the login page to the service, with the first administrator", async () => {
    const fixture = await generatedFixture();
    const port = await freePort();
    const base = `http://localhost:${port}/`;
    const appDb = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
    server = await start({
      dir: fixture.dir,
      db: appDb,
      env: { PORT: String(port), HOST: "127.0.0.1", PUBLIC_URL: base, LOG_LEVEL: "warn", IDENTITY: "on", IDENTITY_ADMIN_PASSWORD: "first admin 1", SESSION_SECRET: "x".repeat(40), UI: "off" },
    });
    const cookies = new Map<string, string>();
    const go = async (url: string, init: RequestInit = {}): Promise<Response> => {
      const response = await fetch(new URL(url, base), { ...init, redirect: "manual", headers: { ...(init.headers as Record<string, string>), cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(";");
        const [name, value] = pair!.split("=");
        if (value === "") cookies.delete(name!);
        else cookies.set(name!, value!);
      }
      return response;
    };
    // the login of the application leads to its identity provider
    const start1 = await go("/auth/login?returnTo=%2F");
    const authorize = new URL(start1.headers.get("location")!);
    expect(authorize.href.startsWith(`${base}identity/authorize?`)).toBe(true);
    const params = Object.fromEntries(authorize.searchParams);
    const post = (path: string, values: Record<string, string>): Promise<Response> => go(path, { method: "POST", body: new URLSearchParams(values).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
    const page = await (await post("/identity/authorize", { ...params, username: "admin", password: "first admin 1" })).text();
    expect(page).toContain("Choose a new password");
    const ticket = /name="ticket" value="([^"]+)"/.exec(page)![1]!;
    const back = await post("/identity/password", { ticket, password: "second admin 2", confirm: "second admin 2" });
    const callback = await go(back.headers.get("location")!);
    expect(callback.status).toBe(302);
    expect(cookies.has("rapt_session")).toBe(true);
    // the session reads the service and the administration of the users
    const read = await go(`${SERVICE}Travel?$top=1`, { headers: { accept: "application/json" } });
    expect(read.status).toBe(200);
    const users = await go("/identity/admin/users");
    expect(((await users.json()) as { users: Array<{ id: string; roles: string[] }> }).users).toEqual([expect.objectContaining({ id: "admin", roles: ["rapt_admin"] })]);
  }, 180_000);
});
