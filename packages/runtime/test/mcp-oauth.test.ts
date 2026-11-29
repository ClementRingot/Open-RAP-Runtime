/**
 * The MCP server as an OAuth 2.0 protected resource (D113): its metadata (RFC 9728) name the
 * identity provider, a refused request points to them, and a token of the provider calls the tools
 * as its user.
 */

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMcpTools, Diagnostics } from "@open-rap/compiler";
import { authFromEnvironment } from "../src/auth/environment.js";
import { mcpResourceMetadata } from "../src/mcp/server.js";
import { generatedFixture, writableApp, type TestApp } from "./helpers.js";

const ISSUER = "https://tenant.idp.example/";
const PUBLIC_URL = "https://helpdesk.example.app/";
const RESOURCE = "https://helpdesk.example.app/mcp";
const METADATA = "https://helpdesk.example.app/.well-known/oauth-protected-resource/mcp";

let t: TestApp;
let none: TestApp;
let sign: (claims: Record<string, unknown>, audience?: string) => Promise<string>;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  sign = (claims, audience = RESOURCE) => new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setAudience(audience).setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const fixture = await generatedFixture();
  const mcp = buildMcpTools(fixture.model, {}, new Diagnostics());
  t = await writableApp(Promise.resolve(fixture), {
    mcp,
    auth: { mode: "oidc", issuer: ISSUER, audience: RESOURCE, publicUrl: PUBLIC_URL, mcpScopes: ["openid", "profile", "email"], requiredRole: "travel_user", jwks: createLocalJWKSet({ keys: [jwk] }) },
  });
  none = await writableApp(Promise.resolve(fixture), { mcp });
}, 180_000);

afterAll(async () => {
  await t?.close();
  await none?.close();
});

const initialize = (authorization?: string) =>
  t.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { "content-type": "application/json", ...(authorization === undefined ? {} : { authorization }) },
    payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } }),
  });

describe("MCP server behind OAuth 2.0 (D113)", () => {
  it("publishes its protected resource metadata, without authentication", async () => {
    for (const url of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const response = await t.app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toContain("application/json");
      expect(JSON.parse(response.body)).toEqual({ resource: RESOURCE, authorization_servers: [ISSUER], bearer_methods_supported: ["header"], scopes_supported: ["openid", "profile", "email"], resource_name: "zrt_ui_travel" });
    }
  });

  it("points a request without a token to the metadata", async () => {
    const response = await initialize();
    expect(response.statusCode).toBe(401);
    const header = String(response.headers["www-authenticate"]);
    expect(header).toContain(`resource_metadata="${METADATA}"`);
    expect(header).toContain('scope="openid profile email"');
    expect(header).not.toContain("error=");
  });

  it("refuses a token of another audience or without the required role", async () => {
    const other = await initialize(`Bearer ${await sign({ preferred_username: "alice", realm_access: { roles: ["travel_user"] } }, "another-api")}`);
    expect(other.statusCode).toBe(401);
    expect(String(other.headers["www-authenticate"])).toContain('error="invalid_token"');
    const forbidden = await initialize(`Bearer ${await sign({ preferred_username: "bob", realm_access: { roles: ["other"] } })}`);
    expect(forbidden.statusCode).toBe(403);
    expect(String(forbidden.headers["www-authenticate"])).toContain('error="insufficient_scope"');
  });

  it("answers a token of the identity provider issued for the resource", async () => {
    const response = await initialize(`Bearer ${await sign({ preferred_username: "alice", realm_access: { roles: ["travel_user"] } })}`);
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({ result: { serverInfo: { name: "zrt_ui_travel" } } });
  });

  it("has no metadata in the development mode", async () => {
    expect((await none.app.inject({ method: "GET", url: "/.well-known/oauth-protected-resource/mcp" })).statusCode).toBe(404);
    expect(mcpResourceMetadata({ mode: "oidc", issuer: ISSUER }, "x")).toBeUndefined();
  });

  it("reads PUBLIC_URL and OIDC_MCP_SCOPES from the environment", () => {
    const auth = authFromEnvironment({ AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER, OIDC_MCP_SCOPES: "openid profile,email" }, PUBLIC_URL, []);
    expect(mcpResourceMetadata(auth, "helpdesk")).toMatchObject({ resource: RESOURCE, scopes_supported: ["openid", "profile", "email"] });
    expect(mcpResourceMetadata(authFromEnvironment({ AUTH_MODE: "oidc", OIDC_ISSUER: ISSUER }, "https://x.example/sub/", []), "x")).toMatchObject({ resource: "https://x.example/sub/mcp" });
  });
});
