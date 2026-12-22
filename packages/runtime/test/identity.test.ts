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
import { PGliteDialect, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { identityEnvironment, registrationLimits } from "../src/identity/environment.js";
import { IdentityProvider } from "../src/identity/provider.js";
import { generatePassword, hashPassword, IdentityStore, MAX_FAILURES, MAX_PENDING_CLIENTS, passwordProblem, verifyPassword } from "../src/identity/store.js";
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
    expect(await page("client_id=rapt-app&redirect_uri=https://apps.example.test/auth/callback")).toContain("PKCE");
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

describe("MCP clients of the identity provider (D169)", () => {
  const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
  let agents: FastifyInstance;

  beforeAll(async () => {
    // the origins of IDENTITY_REDIRECT_ORIGINS: the callback of Claude
    const withOrigins = new IdentityProvider({ store, publicUrl: PUBLIC, redirectOrigins: [new URL(PUBLIC).origin, "https://claude.ai"] });
    agents = Fastify();
    agents.removeAllContentTypeParsers();
    agents.addContentTypeParser("*", { parseAs: "string" }, (_request, body, done) => done(null, body));
    withOrigins.register(agents);
    await agents.ready();
  });

  afterAll(async () => {
    await agents?.close();
  });

  const register = (body: unknown) => agents.inject({ method: "POST", url: "/identity/register", payload: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const token = (values: Record<string, string>) => agents.inject({ method: "POST", url: "/identity/token", ...form(values) });

  it("publish the metadata of the authorization server where RFC 8414 and the MCP clients look", async () => {
    const discovery = (await agents.inject({ url: "/identity/.well-known/openid-configuration" })).json<Record<string, unknown>>();
    expect(discovery).toMatchObject({ registration_endpoint: "http://localhost:80/identity/register", grant_types_supported: ["authorization_code", "client_credentials", "refresh_token"] });
    for (const path of ["/.well-known/oauth-authorization-server/identity", "/.well-known/openid-configuration/identity"]) {
      const response = await agents.inject({ url: path });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(discovery);
    }
  });

  it("register a public client with redirect URIs on the loopback or an allowed origin only", async () => {
    expect((await register({ redirect_uris: ["https://evil.example/cb"] })).json()).toMatchObject({ error: "invalid_redirect_uri" });
    expect((await register({ redirect_uris: [] })).json()).toMatchObject({ error: "invalid_redirect_uri" });
    expect((await register({ redirect_uris: ["https://localhost/cb"] })).json()).toMatchObject({ error: "invalid_redirect_uri" });
    expect((await register({ redirect_uris: [CLAUDE], token_endpoint_auth_method: "private_key_jwt" })).json()).toMatchObject({ error: "invalid_client_metadata" });
    expect((await register({ redirect_uris: [CLAUDE], grant_types: ["client_credentials"] })).json()).toMatchObject({ error: "invalid_client_metadata" });
    const created = await register({ redirect_uris: [CLAUDE, "http://localhost:33418/callback"], client_name: "Claude", grant_types: ["authorization_code", "refresh_token"] });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ client_id: expect.stringMatching(/^dyn-/), client_name: "Claude", redirect_uris: [CLAUDE, "http://localhost:33418/callback"], token_endpoint_auth_method: "none" });
  });

  it("sign a user in for an agent, give it a refresh token, rotate it and end it with the user", async () => {
    const clientId = (await register({ redirect_uris: [CLAUDE, "http://127.0.0.1:1/callback"], client_name: "Claude" })).json<{ client_id: string }>().client_id;
    await store.create("ada", "ada password 1", { roles: ["travel_manager"], mustChangePassword: false });
    const { verifier, challenge } = pkce();
    const query = (redirect: string, extra = "") => `/identity/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirect)}&code_challenge=${challenge}&state=s${extra}`;

    // its redirect URIs only; the loopback on any port (RFC 8252)
    expect((await agents.inject({ url: query("https://claude.ai/other") })).body).toContain("the redirect URI is not allowed");
    expect((await agents.inject({ url: query("http://127.0.0.1:52811/callback") })).statusCode).toBe(200);
    expect((await agents.inject({ url: query("http://127.0.0.1:52811/other") })).body).toContain("the redirect URI is not allowed");
    expect((await agents.inject({ url: query(CLAUDE, "&resource=https%3A%2F%2Fevil.example%2Fmcp") })).body).toContain("the resource is not one of this server");
    // the page says which agent asks, and lets the browser go on to its callback
    const page = await agents.inject({ url: query(CLAUDE, "&resource=https%3A%2F%2Fapps.example.test%2Fmcp") });
    expect(page.body).toContain("Claude (claude.ai) asks to act with your authorizations.");
    expect(page.headers["content-security-policy"]).toContain("form-action 'self' https://claude.ai;");

    const signIn = await agents.inject({
      method: "POST",
      url: "/identity/authorize",
      ...form({ client_id: clientId, redirect_uri: CLAUDE, code_challenge: challenge, scope: "openid", resource: "https://apps.example.test/mcp", username: "ada", password: "ada password 1" }),
    });
    expect(signIn.statusCode).toBe(303);
    const code = new URL(String(signIn.headers.location)).searchParams.get("code")!;
    const first = (await token({ grant_type: "authorization_code", client_id: clientId, redirect_uri: CLAUDE, code, code_verifier: verifier })).json<{ access_token: string; refresh_token: string }>();
    // the audience: the client and the resource it asked for (RFC 8707)
    expect(decodeJwt(first.access_token)).toMatchObject({ sub: "ada", roles: ["travel_manager"], aud: [clientId, "https://apps.example.test/mcp"] });
    expect(first.refresh_token).toMatch(/^[\w-]{43}$/);

    // a refresh token once: the answer carries the next one
    const second = (await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: first.refresh_token })).json<{ access_token: string; refresh_token: string }>();
    expect(decodeJwt(second.access_token)).toMatchObject({ sub: "ada", aud: [clientId, "https://apps.example.test/mcp"] });
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect((await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: first.refresh_token })).json()).toMatchObject({ error: "invalid_grant" });
    // another client, or the public client of the applications, cannot use it
    expect((await token({ grant_type: "refresh_token", client_id: "rapt-app", refresh_token: second.refresh_token })).json()).toMatchObject({ error: "invalid_grant" });

    // a locked user: no more tokens, even after the unlock
    await store.update("ada", { locked: true });
    await store.update("ada", { locked: false });
    expect((await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: second.refresh_token })).json()).toMatchObject({ error: "invalid_grant" });
  });

  it("register a confidential client with a secret of its own, which the token endpoint requires (D181)", async () => {
    const created = await register({ redirect_uris: [CLAUDE], client_name: "Claude", grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "client_secret_post" });
    expect(created.statusCode).toBe(201);
    const registered = created.json<{ client_id: string; client_secret: string; token_endpoint_auth_method: string; client_secret_expires_at: number }>();
    expect(registered).toMatchObject({ client_id: expect.stringMatching(/^dyn-/), token_endpoint_auth_method: "client_secret_post", client_secret: expect.stringMatching(/^[\w-]{43}$/), client_secret_expires_at: 0 });
    // the secret is given once: only its SHA-256 is kept
    const kept = await store.client(registered.client_id);
    expect(kept?.secretSha256).toBe(createHash("sha256").update(registered.client_secret).digest("base64url"));
    expect(JSON.stringify(kept)).not.toContain(registered.client_secret);

    await store.create("grace", "grace password 1", { roles: ["travel_manager"], mustChangePassword: false });
    const signInFor = async (): Promise<{ code: string; verifier: string }> => {
      const { verifier, challenge } = pkce();
      const signIn = await agents.inject({ method: "POST", url: "/identity/authorize", ...form({ client_id: registered.client_id, redirect_uri: CLAUDE, code_challenge: challenge, scope: "openid", username: "grace", password: "grace password 1" }) });
      expect(signIn.statusCode).toBe(303);
      return { code: new URL(String(signIn.headers.location)).searchParams.get("code")!, verifier };
    };

    // without its secret, or with another one: refused
    let { code, verifier } = await signInFor();
    const exchange = { grant_type: "authorization_code", client_id: registered.client_id, redirect_uri: CLAUDE, code, code_verifier: verifier };
    expect((await token(exchange)).statusCode).toBe(401);
    expect((await token({ ...exchange, client_secret: "wrong" })).json()).toMatchObject({ error: "invalid_client" });

    // in the body (client_secret_post)
    ({ code, verifier } = await signInFor());
    const first = (await token({ grant_type: "authorization_code", client_id: registered.client_id, client_secret: registered.client_secret, redirect_uri: CLAUDE, code, code_verifier: verifier })).json<{ access_token: string; refresh_token: string }>();
    expect(decodeJwt(first.access_token)).toMatchObject({ sub: "grace", client_id: registered.client_id });
    // in the Authorization header (client_secret_basic), and for the refresh token too
    const basic = `Basic ${Buffer.from(`${encodeURIComponent(registered.client_id)}:${encodeURIComponent(registered.client_secret)}`).toString("base64")}`;
    expect((await token({ grant_type: "refresh_token", client_id: registered.client_id, refresh_token: first.refresh_token })).statusCode).toBe(401);
    const second = await agents.inject({ method: "POST", url: "/identity/token", payload: new URLSearchParams({ grant_type: "refresh_token", refresh_token: first.refresh_token }).toString(), headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic } });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ refresh_token: expect.any(String) });
  });

  it("give no refresh token to the applications (rapt-app)", async () => {
    const { verifier, challenge } = pkce();
    const signedIn = await login("lena", "first password 1", challenge);
    const code = new URL(signedIn.location!).searchParams.get("code")!;
    const tokens = (await app.inject({ method: "POST", url: "/identity/token", ...form({ grant_type: "authorization_code", client_id: "rapt-app", redirect_uri: `${PUBLIC}auth/callback`, code, code_verifier: verifier }) })).json<Record<string, unknown>>();
    expect(tokens["access_token"]).toBeDefined();
    expect(tokens).not.toHaveProperty("refresh_token");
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

describe("the registered clients that never connect or no longer do (D183)", () => {
  const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
  let ownDb: Database;
  let ownStore: IdentityStore;
  let agents: FastifyInstance;

  beforeAll(async () => {
    ownDb = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
    ownStore = new IdentityStore(ownDb);
    const withOrigins = new IdentityProvider({ store: ownStore, publicUrl: PUBLIC, redirectOrigins: ["https://claude.ai"] });
    agents = Fastify();
    agents.removeAllContentTypeParsers();
    agents.addContentTypeParser("*", { parseAs: "string" }, (_request, body, done) => done(null, body));
    withOrigins.register(agents);
    await agents.ready();
  });

  afterAll(async () => {
    await agents?.close();
    await ownDb?.destroy();
  });

  const register = () => agents.inject({ method: "POST", url: "/identity/register", payload: JSON.stringify({ redirect_uris: [CLAUDE], client_name: "Claude" }), headers: { "content-type": "application/json" } });
  const clients = async (): Promise<string[]> => (await sql<{ client_id: string }>`SELECT client_id FROM rapt_identity_client ORDER BY client_id`.execute(ownDb)).rows.map((r) => r.client_id);

  it("bound the clients waiting for their first token, and remove the dead ones after an hour", async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_PENDING_CLIENTS; i++) {
      const created = await register();
      expect(created.statusCode).toBe(201);
      ids.push(created.json<{ client_id: string }>().client_id);
    }
    // registrations that never connect cannot fill the table: the next one waits
    const refused = await register();
    expect(refused.statusCode).toBe(503);
    // the end of the grace period of the oldest: an hour, less the seconds of the test
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(3500);
    expect(Number(refused.headers["retry-after"])).toBeLessThanOrEqual(3600);
    expect(refused.json()).toMatchObject({ error: "temporarily_unavailable" });

    // a client that got its token no longer waits: one more may register
    const connected = ids[0]!;
    await ownStore.createRefreshToken({ clientId: connected, user: "ada", scope: "openid" }, 30);
    expect((await register()).statusCode).toBe(201);
    expect((await register()).statusCode).toBe(503);

    // an hour later, the clients without a token are dead: the next registration removes them
    await sql`UPDATE rapt_identity_client SET created_at = now() - interval '2 hours'`.execute(ownDb);
    const after = await register();
    expect(after.statusCode).toBe(201);
    expect(await clients()).toEqual([connected, after.json<{ client_id: string }>().client_id].sort());

    // a connector unused for the lifetime of its refresh token is dead too
    await sql`UPDATE rapt_identity_refresh SET expires_at = now() - interval '1 second'`.execute(ownDb);
    await sql`UPDATE rapt_identity_client SET created_at = now() - interval '2 hours'`.execute(ownDb);
    expect(await ownStore.purgeClients()).toBe(2);
    expect(await ownStore.client(connected)).toBeUndefined();
  });

  it("say when the oldest client waiting is removed, and read the limits from the environment", async () => {
    const limitedDb = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
    try {
      const limited = new IdentityStore(limitedDb, registrationLimits({ IDENTITY_MAX_CLIENTS: "3", IDENTITY_MAX_PENDING_CLIENTS: "2", IDENTITY_CLIENT_GRACE_MINUTES: "10" }));
      const first = await limited.registerClient([CLAUDE]);
      await limited.registerClient([CLAUDE]);
      // the oldest waits since 4 minutes: 6 minutes are left
      await sql`UPDATE rapt_identity_client SET created_at = now() - interval '4 minutes' WHERE client_id = ${"clientId" in first ? first.clientId : ""}`.execute(limitedDb);
      const waiting = await limited.registerClient([CLAUDE]);
      expect(waiting).toMatchObject({ retryAfter: expect.any(Number) });
      expect("retryAfter" in waiting && waiting.retryAfter > 350 && waiting.retryAfter <= 360).toBe(true);

      // all the clients connected: the first token to expire frees the place
      const ids = (await sql<{ client_id: string }>`SELECT client_id FROM rapt_identity_client`.execute(limitedDb)).rows.map((r) => r.client_id);
      for (const id of ids) await limited.createRefreshToken({ clientId: id, user: "ada", scope: "openid" }, 30);
      expect("clientId" in (await limited.registerClient([CLAUDE]))).toBe(true);
      await limited.createRefreshToken({ clientId: (await sql<{ client_id: string }>`SELECT client_id FROM rapt_identity_client ORDER BY created_at DESC LIMIT 1`.execute(limitedDb)).rows[0]!.client_id, user: "ada", scope: "openid" }, 30);
      await sql`UPDATE rapt_identity_refresh SET expires_at = now() + interval '2 days' WHERE client_id = ${ids[0]!}`.execute(limitedDb);
      const full = await limited.registerClient([CLAUDE]);
      expect("retryAfter" in full && full.retryAfter > 2 * 86400 - 60 && full.retryAfter <= 2 * 86400).toBe(true);
    } finally {
      await limitedDb.destroy();
    }
    expect(registrationLimits({})).toEqual({});
    expect(() => registrationLimits({ IDENTITY_MAX_PENDING_CLIENTS: "0" })).toThrow("IDENTITY_MAX_PENDING_CLIENTS: a whole number of at least 1");
    expect(() => registrationLimits({ IDENTITY_CLIENT_GRACE_MINUTES: "1h" })).toThrow("IDENTITY_CLIENT_GRACE_MINUTES");
  });

  it("keep a client in its first hour, while the user signs in", async () => {
    const created = (await register()).json<{ client_id: string }>().client_id;
    expect(await ownStore.purgeClients()).toBe(0);
    expect(await ownStore.client(created)).toBeDefined();
  });
});

describe("the security review of the identity provider (D197)", () => {
  let ownDb: Database;
  let own: IdentityStore;

  beforeAll(async () => {
    ownDb = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
    own = new IdentityStore(ownDb);
    await own.create("ada", "ada password 1", { mustChangePassword: false });
  });

  afterAll(async () => {
    await ownDb?.destroy();
  });

  it("end every token of a login when one of them is used again", async () => {
    const client = await own.registerClient(["https://claude.ai/cb"]);
    const clientId = "clientId" in client ? client.clientId : "";
    const first = await own.createRefreshToken({ clientId, user: "ada", scope: "openid" }, 30);
    const otherLogin = await own.createRefreshToken({ clientId, user: "ada", scope: "openid" }, 30);
    expect(await own.useRefreshToken(first, "dyn-other")).toBeUndefined();
    const grant = (await own.useRefreshToken(first, clientId))!;
    expect(grant).toMatchObject({ clientId, user: "ada", scope: "openid" });
    const second = await own.createRefreshToken(grant, 30);
    // the client repeats its request, the answer was lost: refused, the access goes on
    expect(await own.useRefreshToken(first, clientId)).toBeUndefined();
    const third = await own.createRefreshToken((await own.useRefreshToken(second, clientId))!, 30);
    // the first token comes back later: it was copied
    await sql`UPDATE rapt_identity_refresh SET used_at = now() - interval '1 hour' WHERE used_at IS NOT NULL`.execute(ownDb);
    expect(await own.useRefreshToken(first, clientId)).toBeUndefined();
    expect(await own.useRefreshToken(third, clientId)).toBeUndefined();
    expect(await own.useRefreshToken(otherLogin, clientId)).toMatchObject({ user: "ada" });
    // a client whose tokens are all used has no access left
    await sql`UPDATE rapt_identity_client SET created_at = now() - interval '2 hours'`.execute(ownDb);
    expect(await own.purgeClients()).toBe(1);
  });

  it("lock a user whose password is guessed in parallel, and bound the passwords checked at once", async () => {
    await own.create("grace", "grace password 1", { mustChangePassword: false });
    // the right password arrives behind the wrong ones: the lock holds for it too
    const attempts = [...Array.from({ length: 10 }, (_, i) => `wrong password ${i}`), "grace password 1"];
    expect(await Promise.all(attempts.map((p) => own.authenticate("grace", p)))).toEqual(attempts.map(() => ({ error: "invalid" })));
    const flood = await Promise.all(Array.from({ length: 40 }, () => own.authenticate("nobody", "some password 1")));
    expect(flood.filter((r) => "error" in r && r.error === "busy").length).toBe(18);
    // then the others sign in again
    expect(await own.authenticate("ada", "ada password 1")).toHaveProperty("user");
  });

  it("refuse what is too large before a sign-in", async () => {
    expect(passwordProblem(`a1${"x".repeat(255)}`)).toContain("256 characters at most");
    expect(await own.authenticate("ada", "x".repeat(2000))).toEqual({ error: "invalid" });
    for (const path of ["authorize", "password", "token", "register"]) {
      expect((await app.inject({ method: "POST", url: `/identity/${path}`, ...form({ x: "x".repeat(70_000) }) })).statusCode, path).toBe(413);
    }
  });

  it("send the browser of an application to its callback only", async () => {
    const { challenge } = pkce();
    const page = (redirect: string) => app.inject({ url: `/identity/authorize?client_id=rapt-app&redirect_uri=${encodeURIComponent(redirect)}&code_challenge=${challenge}` });
    expect((await page(`${PUBLIC}auth/callback`)).statusCode).toBe(200);
    expect((await page(`${PUBLIC}ui/index.html`)).body).toContain("the redirect URI is not allowed");
  });
});
