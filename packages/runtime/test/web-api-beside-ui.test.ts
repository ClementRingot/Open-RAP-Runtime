/**
 * A service with a UI and a Web API binding (D156): both served by one application, as SAP
 * publishes both. The Travel fixture with draft: the UI binding with its drafts, the Web API on
 * the active instances, on one RAP runtime and one database.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { FastifyInstance } from "fastify";
import { PGliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Model } from "@open-rap/model";
import { createApp } from "../src/app.js";
import { createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { DRAFT_CHANGES, generatedVariant, SEED, SERVICE, T1, T2, variantChanges, type GeneratedFixture } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const API = "/sap/opu/odata4/sap/zrt_api_travel_o4/srvd/sap/zrt_ui_travel/0001/";
let fixture: GeneratedFixture;
let api: { model: Model; metadata: string };
let db: Database;
let alice: FastifyInstance;
let client: FastifyInstance;

beforeAll(async () => {
  // the variant of round 3 (fixtures/variants.json): the Web API binding beside the UI one
  fixture = await generatedVariant({ ...DRAFT_CHANGES, ...variantChanges("webapi") });
  const folder = path.join(fixture.dir, "apis", "zrt_api_travel_o4");
  api = { model: JSON.parse(readFileSync(path.join(folder, "model.json"), "utf8")) as Model, metadata: readFileSync(path.join(folder, "metadata.xml"), "utf8") };
  const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  await pglite.exec("SET TIME ZONE 'UTC'");
  await pglite.exec(fixture.schema);
  await pglite.exec(SEED);
  db = createDatabase(new PGliteDialect({ pglite }));
  const rap = await RapRuntime.load(fixture.model, fixture.abapDir);
  alice = await createApp({ model: fixture.model, metadata: fixture.metadata, apis: [api], db, rap, auth: { mode: "none", user: "ALICE" } });
  client = await createApp({ model: fixture.model, metadata: fixture.metadata, apis: [api], db, rap, auth: { mode: "none", user: "API_CLIENT" } });
}, 180_000);

afterAll(async () => {
  await alice?.close();
  await client?.close();
  await db?.destroy();
});

const HEADERS = { "content-type": "application/json", accept: "application/json", "if-match": "*" };
type Response = { status: number; body: Record<string, unknown> };

async function call(app: FastifyInstance, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<Response> {
  const response = await app.inject({ method, url, headers: HEADERS, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const draftTravel = (uuid: string, active: boolean): string => `${SERVICE}Travel(TravelUUID=${uuid},IsActiveEntity=${active})`;

describe("a UI and a Web API binding served together (D156)", () => {
  it("builds the UI service and, in apis/, the Web API with its own path and $metadata", () => {
    expect(fixture.model.service.binding).toBe("ZRT_UI_TRAVEL_O4");
    expect(fixture.model.service.webApis).toEqual([{ binding: "ZRT_API_TRAVEL_O4", path: API }]);
    expect(fixture.metadata).toContain("IsActiveEntity");
    expect(api.model.service).toMatchObject({ binding: "ZRT_API_TRAVEL_O4", path: API, webApi: true });
    expect(api.model.service.webApis).toBeUndefined();
    expect(api.metadata).not.toContain("IsActiveEntity");
    expect(api.metadata).not.toMatch(/Term="UI\./);
    expect(api.metadata).not.toContain("__OperationControl");
  });

  it("serves both: the UI with its drafts, the Web API on the active instances", async () => {
    expect((await alice.inject({ method: "GET", url: `${SERVICE}$metadata` })).statusCode).toBe(200);
    const metadata = await client.inject({ method: "GET", url: `${API}$metadata` });
    expect(metadata.statusCode).toBe(200);
    expect(metadata.body).not.toContain("IsActiveEntity");
    const list = await call(client, "GET", `${API}Travel?$select=TravelID&$orderby=TravelID`);
    expect(list.status).toBe(200);
    expect((list.body["value"] as unknown[]).length).toBeGreaterThan(0);
    expect(list.body["value"]).not.toContainEqual(expect.objectContaining({ IsActiveEntity: expect.anything() }));
  });

  it("writes through the Web API what the UI reads, with the checks of the BO", async () => {
    const changed = await call(client, "PATCH", `${API}Travel(${T2})`, { Description: "Changed by the API" });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body).toMatchObject({ Description: "Changed by the API", LastChangedBy: "API_CLIENT" });
    expect((await call(alice, "GET", draftTravel(T2, true))).body).toMatchObject({ Description: "Changed by the API" });
    // a validation of the BO refuses the same on both bindings
    const invalid = await call(client, "PATCH", `${API}Travel(${T2})`, { BeginDate: "2030-12-31", EndDate: "2030-01-01" });
    expect(invalid.status).toBeGreaterThanOrEqual(400);
  });

  it("respects the exclusive lock of a draft of the UI", async () => {
    const edit = await call(alice, "POST", `${draftTravel(T1, true)}/${NS}.Edit`, { PreserveChanges: true });
    expect(edit.status, JSON.stringify(edit.body)).toBe(201);
    const locked = await call(client, "PATCH", `${API}Travel(${T1})`, { Description: "While Alice edits" });
    expect(locked.status).toBe(409);
    expect((await call(alice, "POST", `${draftTravel(T1, false)}/${NS}.Discard`, {})).status).toBeLessThan(300);
    const unlocked = await call(client, "PATCH", `${API}Travel(${T1})`, { Description: "After the discard" });
    expect(unlocked.status, JSON.stringify(unlocked.body)).toBe(200);
  });

  it("serves the OData of the Web API only, not the endpoints of the UI", async () => {
    expect((await call(client, "GET", `${API}$permissions`)).status).toBe(400);
    expect((await call(alice, "GET", `${SERVICE}$permissions`)).status).toBe(200);
  });
});
