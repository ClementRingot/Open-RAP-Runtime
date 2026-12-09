/**
 * D150: the ALPHA conversion exit of a domain, applied at the OData boundary as on SAP. AgencyID
 * becomes a CHAR(6) with a domain with CONVEXIT ALPHA: stored with leading zeros (070001),
 * exchanged without (70001) in the payloads, the keys and the $filter literals. The variant `alpha`
 * of fixtures/variants.json, also imported on the SAP BTP trial (round 3).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatedVariant, SERVICE, T1, variantChanges, writableApp, type TestApp } from "./helpers.js";

let t: TestApp;

beforeAll(async () => {
  t = await writableApp(generatedVariant(variantChanges("alpha")));
}, 180_000);

afterAll(async () => {
  await t?.close();
});

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

async function call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.app.inject({ method, url: `${SERVICE}${path}`, headers: JSON_HEADERS, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

describe("ALPHA conversion exit (D150)", () => {
  it("carries the exit from the domain to the type of the field", () => {
    const travel = t.model.entities.find((e) => e.name === "ZRT_R_Travel");
    const field = travel?.fields.find((f) => f.name === "AgencyID");
    expect(field?.type).toMatchObject({ kind: "char", length: 6, conversionExit: "ALPHA" });
  });

  it("writes the values without their leading zeros", async () => {
    const read = await call("GET", `Travel(${T1})?$select=AgencyID`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(read.body["AgencyID"]).toBe("70001");
  });

  it("reads a $filter literal in its external format", async () => {
    const external = await call("GET", "Travel?$filter=AgencyID eq '70002'&$select=TravelID");
    expect(external.status, JSON.stringify(external.body)).toBe(200);
    expect(external.body["value"]).toEqual([expect.objectContaining({ TravelID: "00000002" })]);
    const internal = await call("GET", "Travel?$filter=AgencyID eq '070002'&$select=TravelID");
    expect(internal.body["value"]).toEqual([expect.objectContaining({ TravelID: "00000002" })]);
  });

  it("stores a value of the payload in its internal format, and keeps a value that is not a number", async () => {
    const patched = await call("PATCH", `Travel(${T1})`, { AgencyID: "42" });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body["AgencyID"]).toBe("42");
    expect((await t.pglite.query(`SELECT agency_id FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows).toEqual([{ agency_id: "000042" }]);
    expect((await call("PATCH", `Travel(${T1})`, { AgencyID: "AB12" })).status).toBe(200);
    expect((await t.pglite.query(`SELECT agency_id FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows).toEqual([{ agency_id: "AB12" }]);
  });
});
