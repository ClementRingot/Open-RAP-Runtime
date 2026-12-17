/**
 * The MCP server of the launchpad (D163): one `/mcp` with the tools of every application behind
 * the launchpad, named after their application, each call run by the application itself with the
 * token of the request.
 */

import { createServer } from "node:net";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import type { FastifyInstance } from "fastify";
import type { LaunchpadModel } from "@open-rap/model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMcpTools, Diagnostics } from "@open-rap/compiler";
import type { OidcAuthOptions } from "../src/auth/auth.js";
import { createLaunchpad } from "../src/launchpad/server.js";
import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect } from "kysely";
import { createDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import { IdentityProvider } from "../src/identity/provider.js";
import { IdentityStore } from "../src/identity/store.js";
import { fixtureApp, generatedFixture, testLaunchpad, writableApp, type TestApp } from "./helpers.js";

const ISSUER = "https://tenant.idp.example/";
const PUBLIC_URL = "https://launchpad.example.app/";
const RESOURCE = "https://launchpad.example.app/mcp";

let travel: TestApp;
let plain: TestApp;
let secured: TestApp;
let launchpad: FastifyInstance;
let oidcLaunchpad: FastifyInstance;
let withoutMcp: FastifyInstance;
let sign: (claims: Record<string, unknown>) => Promise<string>;

const listen = async (t: TestApp): Promise<string> => {
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  return `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}/`;
};

/** A port nothing listens on. */
const closedPort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  const fixture = await generatedFixture();
  const mcp = buildMcpTools(fixture.model, { server: { instructions: "Travel agency." }, tools: { Booking_delete: false } }, new Diagnostics());
  travel = await writableApp(Promise.resolve(fixture), { mcp });
  // an application without MCP server, and one that does not run
  plain = await fixtureApp();
  const travelUrl = await listen(travel);
  const plainUrl = await listen(plain);
  const down = `http://127.0.0.1:${await closedPort()}/`;
  const { config } = testLaunchpad(fixture.dir, travelUrl);
  const apps: LaunchpadModel["apps"] = [...config.apps, { id: "reports", title: "Reports", url: plainUrl, servicePaths: [] }, { id: "archive", title: "Archive", url: down, servicePaths: [] }];
  launchpad = await createLaunchpad({ config: { ...config, apps }, timeout: 5000 });
  withoutMcp = await createLaunchpad({ config, mcp: false });

  // OIDC: the launchpad and the application accept the tokens issued for the MCP server of the launchpad
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  sign = (claims) => new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setAudience(RESOURCE).setSubject("u-alice").setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const oidc: OidcAuthOptions = { mode: "oidc", issuer: ISSUER, audience: RESOURCE, publicUrl: PUBLIC_URL, attributeClaims: ["agency"], jwks: createLocalJWKSet({ keys: [jwk] }) };
  // read only: one RAP runtime per test file
  secured = await fixtureApp({ mcp, auth: oidc });
  const securedConfig = testLaunchpad(fixture.dir, await listen(secured)).config;
  oidcLaunchpad = await createLaunchpad({ config: securedConfig, auth: { ...oidc, session: { clientId: "rapt-launchpad", baseUrl: PUBLIC_URL, secret: "a-secret-shared-by-the-launchpad-and-its-apps" } } });
}, 180_000);

afterAll(async () => {
  await launchpad?.close();
  await withoutMcp?.close();
  await oidcLaunchpad?.close();
  await travel?.close();
  await plain?.close();
  await secured?.close();
});

let id = 0;
async function rpc(target: FastifyInstance, method: string, params?: unknown, authorization?: string): Promise<{ status: number; headers: Record<string, unknown>; body: Record<string, unknown> }> {
  const response = await target.inject({
    method: "POST",
    url: "/mcp",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(authorization === undefined ? {} : { authorization }) },
    payload: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, ...(params === undefined ? {} : { params }) }),
  });
  return { status: response.statusCode, headers: response.headers, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

async function tool(name: string, args: Record<string, unknown>, target: FastifyInstance = launchpad, authorization?: string): Promise<{ text: string; isError: boolean; structured?: Record<string, unknown> }> {
  const { body } = await rpc(target, "tools/call", { name, arguments: args }, authorization);
  const result = body["result"] as { content: Array<{ text: string }>; isError: boolean; structuredContent?: Record<string, unknown> };
  return { text: result.content[0]?.text ?? "", isError: result.isError, ...(result.structuredContent === undefined ? {} : { structured: result.structuredContent }) };
}

describe("MCP server of the launchpad (D163)", () => {
  it("initializes with the instructions of each application that has tools", async () => {
    const init = await rpc(launchpad, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body["result"]).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Travel Agency" } });
    const instructions = String((init.body["result"] as Record<string, unknown>)["instructions"]);
    expect(instructions).toContain("starts with the id of its application");
    expect(instructions).toMatch(/- travel \(.+\): Travel agency\./);
    expect(instructions).not.toContain("reports");
    expect(instructions).not.toContain("archive");
  });

  it("lists the tools of the applications, named and described after their application", async () => {
    const list = (await rpc(launchpad, "tools/list")).body["result"] as { tools: Array<{ name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, unknown> }> };
    const names = list.tools.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(["travel_Travel_list", "travel_Travel_get", "travel_Travel_acceptTravel", "travel_Booking_list"]));
    expect(names).not.toContain("travel_Booking_delete");
    expect(names.every((n) => n.startsWith("travel_"))).toBe(true);
    const get = list.tools.find((x) => x.name === "travel_Travel_get");
    const app = (await launchpad.inject({ method: "GET", url: "/launchpad/config" })).json() as { title: string };
    expect(app.title).toBe("Travel Agency");
    expect(get?.description).toMatch(/^.+: /);
    expect(get?.title).toBe(get?.annotations["title"]);
    expect(get?.inputSchema).toMatchObject({ required: ["TravelUUID"], properties: { TravelUUID: { type: "string", format: "uuid" } } });
    expect(list.tools.find((x) => x.name === "travel_Travel_delete")?.annotations).toMatchObject({ destructiveHint: true });
  });

  it("runs each call in its application, with the checks of the business object", async () => {
    const page = await tool("travel_Travel_list", { filter: "AgencyID eq '070001'", select: ["TravelID", "Description"] });
    expect(page.isError, page.text).toBe(false);
    expect(page.structured).toMatchObject({ "@odata.count": 1, value: [{ TravelID: "00000001", Description: "Paris and Rome" }] });
    const refused = await tool("travel_Travel_create", { TravelID: "00000070", AgencyID: "070001", CustomerID: "000001", Description: "MCP" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Begin date and end date are required");
    expect((await tool("travel_Travel_get", {})).isError).toBe(true);
  });

  it("answers an unknown tool as the MCP server of an application", async () => {
    expect((await rpc(launchpad, "tools/call", { name: "travel_Nothing", arguments: {} })).body["error"]).toMatchObject({ code: -32602, message: "unknown tool travel_Nothing" });
    expect((await rpc(launchpad, "tools/call", { name: "other_Travel_list", arguments: {} })).body["error"]).toMatchObject({ code: -32602 });
    expect((await rpc(launchpad, "tools/call", { name: "Travel_list", arguments: {} })).body["error"]).toMatchObject({ code: -32602 });
    expect((await tool("reports_Anything", {})).text).toBe("The application reports has no MCP server.");
    expect((await tool("archive_Anything", {})).text).toBe("The application archive is not reachable.");
    expect((await launchpad.inject({ method: "GET", url: "/mcp" })).statusCode).toBe(405);
  });

  it("is left out with MCP=off", async () => {
    expect((await rpc(withoutMcp, "tools/list")).status).toBe(404);
  });
});

describe("MCP server of the launchpad behind OAuth 2.0 (D163, D113)", () => {
  it("is a protected resource of its own, never reached with the session of the launchpad", async () => {
    const metadata = await oidcLaunchpad.inject({ method: "GET", url: "/.well-known/oauth-protected-resource/mcp" });
    expect(metadata.statusCode).toBe(200);
    expect(metadata.json()).toMatchObject({ resource: RESOURCE, authorization_servers: [ISSUER], resource_name: "Travel Agency" });
    const refused = await rpc(oidcLaunchpad, "tools/list");
    expect(refused.status).toBe(401);
    expect(String(refused.headers["www-authenticate"])).toContain(`resource_metadata="${PUBLIC_URL}.well-known/oauth-protected-resource/mcp"`);
  });

  it("serves the metadata of its identity provider where the MCP clients look, without a session (D169)", async () => {
    const db = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
    const identity = new IdentityProvider({ store: new IdentityStore(db), publicUrl: PUBLIC_URL });
    const host = await createLaunchpad({
      config: testLaunchpad((await generatedFixture()).dir, "http://127.0.0.1:1/").config,
      auth: { mode: "oidc", issuer: `${PUBLIC_URL}identity`, publicUrl: PUBLIC_URL, jwks: createLocalJWKSet({ keys: [] }), session: { clientId: "rapt-app", baseUrl: PUBLIC_URL, secret: "a-secret-of-the-launchpad-with-its-provider" } },
      identity,
    });
    try {
      for (const url of ["/.well-known/oauth-authorization-server/identity", "/.well-known/openid-configuration/identity"]) {
        const metadata = await host.inject({ method: "GET", url });
        expect(metadata.statusCode, url).toBe(200);
        expect(metadata.json()).toMatchObject({ issuer: `${PUBLIC_URL}identity`, registration_endpoint: expect.stringMatching(/\/identity\/register$/) });
      }
      // the other pages still ask for a login
      expect((await host.inject({ method: "GET", url: "/ui/index.html" })).statusCode).toBe(302);
    } finally {
      await host.close();
      await db.destroy();
    }
  });

  it("forwards the token to the application, which runs the tool as its user", async () => {
    const token = `Bearer ${await sign({ preferred_username: "alice", agency: "070001", realm_access: { roles: ["travel_agent"] } })}`;
    const list = (await rpc(oidcLaunchpad, "tools/list", undefined, token)).body["result"] as { tools: Array<{ name: string }> };
    expect(list.tools.map((x) => x.name)).toContain("travel_Travel_list");
    // the access control of the application: the travels of the agency of the user
    const page = await tool("travel_Travel_list", { select: ["TravelID", "AgencyID"] }, oidcLaunchpad, token);
    expect(page.isError, page.text).toBe(false);
    expect(page.structured).toMatchObject({ "@odata.count": 1, value: [{ TravelID: "00000001", AgencyID: "070001" }] });
  });
});
