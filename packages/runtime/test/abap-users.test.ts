/**
 * The ABAP user names (D114): an identifier of the identity provider that fits in 12 characters
 * keeps its name, a longer one (or one whose name is taken) gets a generated name `CB…`, unique and
 * stable, instead of being cut: two people never share an ABAP user.
 */

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMcpTools, Diagnostics } from "@open-rap/compiler";
import { AbapUsers } from "../src/auth/abap-users.js";
import { generatedFixture, SERVICE, writableApp, type TestApp } from "./helpers.js";

const ISSUER = "https://idp.example.test/realms/rap";
let t: TestApp;
let sign: (username: string) => Promise<string>;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  sign = (username) =>
    new SignJWT({ preferred_username: username, realm_access: { roles: ["travel_manager"] } })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  const fixture = await generatedFixture();
  t = await writableApp(Promise.resolve(fixture), {
    auth: { mode: "oidc", issuer: ISSUER, jwks: createLocalJWKSet({ keys: [jwk] }) },
    mcp: buildMcpTools(fixture.model, {}, new Diagnostics()),
  });
}, 180_000);

afterAll(async () => {
  await t?.close();
});

async function abapName(username: string): Promise<string> {
  const response = await t.app.inject({ method: "GET", url: `${SERVICE}$permissions`, headers: { authorization: `Bearer ${await sign(username)}` } });
  expect(response.statusCode, response.body).toBe(200);
  return String((JSON.parse(response.body) as Record<string, unknown>)["$user"]);
}

describe("ABAP user names (D114)", () => {
  it("keeps an identifier of 12 characters or less, in upper case", async () => {
    expect(await abapName("alice")).toBe("ALICE");
    expect(await abapName("bob.12345678")).toBe("BOB.12345678");
  });

  it("gives two long identifiers with the same beginning two different generated names", async () => {
    const first = await abapName("jean.dupont@acme.example");
    const second = await abapName("jean.dupont@acme-consulting.example");
    expect(first).toMatch(/^CB\d{10}$/);
    expect(second).toMatch(/^CB\d{10}$/);
    expect(second).not.toBe(first);
    // the same name on the next requests
    expect(await abapName("jean.dupont@acme.example")).toBe(first);
  });

  it("does not give a name already taken to another identifier", async () => {
    // another account of the provider whose name in upper case is ALICE
    const other = await abapName("Alice");
    expect(other).toMatch(/^CB\d{10}$/);
    expect(await abapName("alice")).toBe("ALICE");
  });

  it("keeps the names in the database, for the other processes", async () => {
    const first = await abapName("jean.dupont@acme.example");
    const again = new AbapUsers(() => t.db);
    expect(await again.name("jean.dupont@acme.example")).toBe(first);
    expect(await again.name("alice")).toBe("ALICE");
    const rows = await t.pglite.query<{ n: number }>("SELECT count(*)::int AS n FROM rapt_abap_user WHERE abap_name = 'ALICE'");
    expect(rows.rows[0]?.n).toBe(1);
  });

  it("writes the generated name in the administrative fields, also through MCP", async () => {
    const token = await sign("marie-claire.long-name@example.test");
    const name = await abapName("marie-claire.long-name@example.test");
    const response = await t.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      payload: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "Travel_create", arguments: { TravelID: "00000071", AgencyID: "070001", CustomerID: "000001", Description: "D114", BeginDate: "2027-03-01", EndDate: "2027-03-02", BookingFee: 1, CurrencyCode: "EUR" } },
      }),
    });
    const result = (JSON.parse(response.body) as { result: { isError: boolean; structuredContent?: Record<string, unknown>; content: Array<{ text: string }> } }).result;
    expect(result.isError, result.content[0]?.text).toBe(false);
    expect(result.structuredContent).toMatchObject({ CreatedBy: name, LastChangedBy: name });
  });
});
