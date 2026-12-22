/**
 * The security review before 1.0 (D197): each finding with the request that showed it, on an
 * application and a launchpad with sign-in.
 */

import { createHmac } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMcpTools, Diagnostics } from "@open-rap/compiler";
import { authFromEnvironment, authWarnings } from "../src/auth/environment.js";
import { signSession } from "../src/auth/session.js";
import type { User } from "../src/auth/user.js";
import { targetUrl } from "../src/launchpad/proxy.js";
import { belowRoot, ownPath, registerSecurity } from "../src/security.js";
import { generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";
import { utilitiesVariant } from "./utilities/variant.js";

const ISSUER = "https://idp.example.test/realms/rapt";
const SECRET = "a-session-secret-of-at-least-32-chars";
const AUTHORIZATIONS = {
  apps: { ZRT_TRAVEL_DISPLAY: { description: "Display travels", services: ["ZRT_UI_TRAVEL_O4"], authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["03"], ZAGENCY: ["*"] } }] } },
  catalogs: { ZRT_BC_TRAVEL_DISPLAY: { description: "Travel display", apps: ["ZRT_TRAVEL_DISPLAY"] } },
  // the authorization object without the catalog: the entity would answer, the service must not
  roles: { travel_viewer: { catalogs: ["ZRT_BC_TRAVEL_DISPLAY"] }, outsider: { authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["03"], ZAGENCY: ["*"] } }] } },
};

let t: TestApp;
let idp: FastifyInstance;
let tokenOf: (roles: string[]) => Promise<string>;
const alice: User = { id: "alice", abapName: "ALICE", roles: ["travel_viewer"], authenticatedBy: "session" };

beforeAll(async () => {
  idp = Fastify();
  idp.get("/.well-known/openid-configuration", async () => ({ authorization_endpoint: "https://idp.example.test/authorize", token_endpoint: "https://idp.example.test/token", jwks_uri: "https://idp.example.test/jwks" }));
  const discoveryUrl = await idp.listen({ port: 0, host: "127.0.0.1" });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  tokenOf = (roles) => new SignJWT({ preferred_username: "user", realm_access: { roles } }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const fixture = await generatedVariant({ ...utilitiesVariant({}), "../rapt/authorizations.json": JSON.stringify(AUTHORIZATIONS) });
  t = await writableApp(Promise.resolve(fixture), {
    mcp: buildMcpTools(fixture.model, {}, new Diagnostics()),
    ui: { dir: `${fixture.dir}/ui` },
    auth: { mode: "oidc", issuer: ISSUER, discoveryUrl, jwks: createLocalJWKSet({ keys: [jwk] }), session: { clientId: "rapt-app", baseUrl: "https://app.example.test/", secret: SECRET } },
  });
}, 180_000);

afterAll(async () => {
  await t?.close();
  await idp?.close();
});

const get = (url: string, headers: Record<string, string> = {}) => t.app.inject({ method: "GET", url, headers });
const session = (user: User = alice): string => `rapt_session=${encodeURIComponent(signSession(user, SECRET))}`;

describe("the service", () => {
  const escaped = SERVICE.replace("/sap/", "/%73ap/");

  it("asks for the sign-in however the path is written", async () => {
    expect((await get(`${escaped}Travel`)).statusCode).toBe(401);
    expect((await get(`${escaped}$metadata`)).statusCode).toBe(401);
    expect((await get(`/%75i/index.html`)).statusCode).toBe(302);
    // and answers the same to a signed-in user
    const read = await get(`${escaped}Travel?$select=TravelID&$top=1`, { cookie: session() });
    expect(read.statusCode, read.body).toBe(200);
    expect((JSON.parse(read.body) as { value: unknown[] }).value).toHaveLength(1);
    expect(belowRoot(SERVICE.slice(0, -1), SERVICE)).toBe("");
    expect(belowRoot(`${SERVICE.slice(0, -1)}?a=1/2`, SERVICE)).toBe("?a=1/2");
    expect(belowRoot(`${SERVICE}Travel(1)/_Booking?$top=1`, SERVICE)).toBe("Travel(1)/_Booking?$top=1");
  });

  it("gives its tools to the users with a business catalog of the service only", async () => {
    const rpc = async (role: string, method: string, params: unknown): Promise<Record<string, unknown>> => {
      const response = await t.app.inject({ method: "POST", url: "/mcp", headers: { "content-type": "application/json", authorization: `Bearer ${await tokenOf([role])}` }, payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      return (JSON.parse(response.body) as { result: Record<string, unknown> }).result;
    };
    const call = { name: "Travel_get", arguments: { TravelUUID: T1 } };
    expect(await rpc("travel_viewer", "tools/call", call)).toMatchObject({ isError: false, structuredContent: { TravelID: "00000001" } });
    expect((await get(`${SERVICE}Travel(${T1})`, { authorization: `Bearer ${await tokenOf(["outsider"])}` })).statusCode).toBe(403);
    const refused = await rpc("outsider", "tools/call", call);
    expect(refused).toMatchObject({ isError: true });
    expect(JSON.stringify(refused)).toContain("no business catalog");
    expect(await rpc("outsider", "tools/list", {})).toEqual({ tools: [] });
  });

  it("refuses an MCP request without a token before it reads its body", async () => {
    const response = await t.app.inject({ method: "POST", url: "/mcp", headers: { "content-type": "application/json" }, payload: "not JSON" });
    expect(response.statusCode).toBe(401);
  });
});

describe("the browser session", () => {
  it("is not the state of a login, that everybody gets", async () => {
    const start = await get("/auth/login");
    const state = /^rapt_oidc=([^;]*)/.exec(String(start.headers["set-cookie"]))?.[1] ?? "";
    expect(state).not.toBe("");
    expect((await get("/auth/me", { cookie: `rapt_session=${state}` })).statusCode).toBe(401);
    // nor another value signed with the secret of the sessions
    const body = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
    const other = `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
    expect((await get("/auth/me", { cookie: `rapt_session=${other}` })).statusCode).toBe(401);
    expect((await get(`${SERVICE}Travel`, { cookie: `rapt_session=${other}` })).statusCode).toBe(401);
    expect((await get("/auth/me", { cookie: session() })).statusCode).toBe(200);
  });

  it("ignores the cookies of others it cannot read", async () => {
    expect((await get("/auth/me", { cookie: `theirs=%zz; ${session()}` })).statusCode).toBe(200);
    expect((await get("/auth/callback?code=1", { cookie: "theirs=%zz" })).statusCode).toBe(400);
  });

  it("comes back to a page of this server only", async () => {
    for (const elsewhere of ["https://evil.example/", "//evil.example/", "/\\evil.example/", "/\t/evil.example/", "/.//evil.example/", "javascript:alert(1)", undefined, ["/a"]]) {
      expect(ownPath(elsewhere), String(elsewhere)).toBe("/");
    }
    expect(ownPath("/ui/index.html?a=1#/Travel('x')")).toBe("/ui/index.html?a=1#/Travel('x')");
  });

  it("does not show the text of an error that answers no login", async () => {
    const response = await get("/auth/callback?error=x&error_description=Call%200800%20now");
    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain("0800");
  });
});

describe("the answers", () => {
  it("keep the pages in their own frames, and their types", async () => {
    const page = await get("/ui/index.html", { cookie: session() });
    expect(page.statusCode).toBe(200);
    expect(page.headers).toMatchObject({ "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN", "content-security-policy": "frame-ancestors 'self'" });
    expect((await get(`${SERVICE}Travel`)).headers["x-content-type-options"]).toBe("nosniff");
  });

  it("do not tell the details of an unexpected error", async () => {
    const app = Fastify();
    registerSecurity(app, { ownFrames: false });
    app.get("/fails", async () => {
      throw new Error("connect ECONNREFUSED 10.0.0.7:5432");
    });
    const response = await app.inject("/fails");
    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body)).toEqual({ statusCode: 500, message: "Internal Server Error" });
    await app.close();
  });
});

describe("the launchpad", () => {
  it("does not leave the URL of an application", () => {
    const base = new URL("http://internal:8080/travel/");
    expect(targetUrl(base, "/../../admin").href).toBe("http://internal:8080/travel/admin");
    expect(targetUrl(base, "/%2e%2e/admin?x=1").href).toBe("http://internal:8080/travel/admin?x=1");
    expect(targetUrl(base, "/ui/index.html").href).toBe("http://internal:8080/travel/ui/index.html");
  });
});

describe("the environment", () => {
  it("asks for the authentication of a public address", () => {
    expect(() => authFromEnvironment({}, "https://apps.example.test/", [])).toThrow("AUTH_MODE is not set");
    expect(authFromEnvironment({ AUTH_MODE: "none" }, "https://apps.example.test/", []).mode).toBe("none");
    expect(authFromEnvironment({}, "http://localhost:8080/", []).mode).toBe("none");
    // nor with the secret of the examples, that everybody knows
    const oidc = { AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: "rapt-app", SESSION_SECRET: "change-me-change-me-change-me-change-me" };
    expect(() => authFromEnvironment(oidc, "https://apps.example.test/", [])).toThrow("SESSION_SECRET is still the example");
    expect(authFromEnvironment(oidc, "http://localhost:8080/", []).mode).toBe("oidc");
  });

  it("warns of what it leaves open", () => {
    expect(authWarnings({ AUTH_MODE: "none" }, "https://apps.example.test/")).toEqual([expect.stringContaining("no sign-in")]);
    expect(authWarnings({ AUTH_MODE: "none" }, "http://localhost:8080/")).toEqual([]);
    expect(authWarnings({ AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER }, "https://apps.example.test/")).toEqual([expect.stringContaining("OIDC_AUDIENCE")]);
    expect(authWarnings({ AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: "app" }, "https://apps.example.test/")).toEqual([]);
    expect(authWarnings({ AUTH_MODE: "oidc", OIDC_ISSUER: "https://apps.example.test/identity" }, "https://apps.example.test/")).toEqual([]);
  });
});
