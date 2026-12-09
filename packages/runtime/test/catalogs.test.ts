/**
 * Business catalogs (D139), as in the identity and access management of the ABAP environment: the
 * IAM apps of rapt/authorizations.json give access to the service binding with the authorizations
 * it needs, business catalogs bundle IAM apps, the roles of the token (business roles) get
 * catalogs. A user without a catalog of the service gets 403; the authorizations of the IAM apps
 * are those AUTHORITY-CHECK reads; the catalogs of the administration apps (D138) give the areas of
 * `$admin`, without the service.
 */

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authorizationsFromJson } from "../src/auth/authorizations.js";
import { generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";
import { utilitiesVariant } from "./utilities/variant.js";

const ISSUER = "https://idp.example.test/realms/rapt";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

export const CATALOG_AUTHORIZATIONS = {
  apps: {
    ZRT_TRAVEL_DISPLAY: { description: "Display travels", services: ["ZRT_UI_TRAVEL_O4"], authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["03"], ZAGENCY: ["07*"] } }] },
    ZRT_TRAVEL_MANAGE: { description: "Manage travels", services: ["ZRT_UI_TRAVEL_O4"], authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["01", "02", "03", "06"], ZAGENCY: ["*"] } }] },
  },
  catalogs: {
    ZRT_BC_TRAVEL_DISPLAY: { description: "Travel display", apps: ["ZRT_TRAVEL_DISPLAY"] },
    ZRT_BC_TRAVEL_MANAGE: { description: "Travel management", apps: ["ZRT_TRAVEL_MANAGE"] },
  },
  roles: {
    travel_viewer: { catalogs: ["ZRT_BC_TRAVEL_DISPLAY"] },
    travel_manager: { catalogs: ["ZRT_BC_TRAVEL_MANAGE"] },
    log_admin: { description: "Displays the application logs", catalogs: ["RAPT_BC_APPLICATION_LOGS"] },
    outsider: { authorizations: [] },
  },
};

let t: TestApp;
let tokenOf: (user: string, roles: string[]) => Promise<string>;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  tokenOf = (user, roles) => new SignJWT({ preferred_username: user, realm_access: { roles } }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const fixture = generatedVariant({ ...utilitiesVariant({}), "../rapt/authorizations.json": JSON.stringify(CATALOG_AUTHORIZATIONS, null, 2) });
  t = await writableApp(fixture, { auth: { mode: "oidc", issuer: ISSUER, jwks: createLocalJWKSet({ keys: [jwk] }) } });
}, 180_000);

afterAll(async () => {
  await t?.close();
});

async function as(roles: string[], method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const token = await tokenOf("user", roles);
  const response = await t.app.inject({ method, url: `${SERVICE}${path}`, headers: { ...JSON_HEADERS, authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const travel = { TravelID: "00000071", AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", BookingFee: "10.00", CurrencyCode: "EUR" };

describe("business catalogs (D139)", () => {
  it("give the roles the authorizations of their IAM apps", () => {
    expect(t.model.authorizations?.catalogs?.map((c) => c.name)).toEqual(["ZRT_BC_TRAVEL_DISPLAY", "ZRT_BC_TRAVEL_MANAGE"]);
    const viewer = t.model.authorizations?.roles.find((r) => r.name === "travel_viewer");
    expect(viewer?.catalogs).toEqual(["ZRT_BC_TRAVEL_DISPLAY"]);
    expect(viewer?.authorizations).toEqual([{ object: "ZAO_TRAVL", fields: { ACTVT: ["03"], ZAGENCY: ["07*"] } }]);
    // the same from an AUTHORIZATIONS_FILE
    expect(authorizationsFromJson(CATALOG_AUTHORIZATIONS).roles.find((r) => r.name === "travel_manager")?.authorizations[0]?.fields["ACTVT"]).toEqual(["01", "02", "03", "06"]);
  });

  it("give access to the service of their IAM apps, with the authorizations AUTHORITY-CHECK reads", async () => {
    const viewer = await as(["travel_viewer"], "GET", "Travel?$select=TravelID");
    expect(viewer.status).toBe(200);
    // the display catalog: no creation (global authorization, activity 01)
    expect((await as(["travel_viewer"], "POST", "Travel", travel)).status).toBe(403);
    expect((await as(["travel_manager"], "POST", "Travel", travel)).status).toBe(201);
  });

  it("refuse the service to a user without a catalog of its IAM apps", async () => {
    const outsider = await as(["outsider"], "GET", "Travel");
    expect(outsider.status).toBe(403);
    expect(JSON.stringify(outsider.body)).toContain("no business catalog of the user gives access to the service ZRT_UI_TRAVEL_O4");
    expect((await as([], "GET", "Travel")).status).toBe(403);
  });

  it("give the administration of the areas of their catalogs, without the service", async () => {
    expect((await as(["log_admin"], "GET", "Travel")).status).toBe(403);
    expect(await as(["log_admin"], "GET", "$admin")).toEqual({ status: 200, body: { areas: ["logs"] } });
    expect((await as(["log_admin"], "GET", "$admin/logs")).status).toBe(200);
    expect((await as(["travel_manager"], "GET", "$admin")).status).toBe(403);
    // the role of the administrators: every catalog of the administration apps
    expect((await as(["rapt_admin"], "GET", "$admin")).body).toEqual({ areas: ["logs"] });
  });
});
