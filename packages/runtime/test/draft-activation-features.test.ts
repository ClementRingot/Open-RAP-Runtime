/**
 * D182: the activation of a draft applies the draft to the active instance without the instance
 * feature control of the active instance. A change of the draft that made a field editable (D173)
 * is activated, even though the field is read-only on the active instance until then.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CHANGES, generatedVariant, SERVICE, T2, variantChanges, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
// the variant of round 3 (fixtures/variants.json): Description read-only while the booking fee is under 50
const FEATURES = variantChanges("featuresdraft");

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

let t: TestApp;

async function call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.app.inject({ method, url: `${SERVICE}${path}`, headers: { ...JSON_HEADERS, "if-match": "*" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const control = async (path: string): Promise<unknown> => (await call("GET", `${path}?$select=BookingFee,__FieldControl`)).body["__FieldControl"];

beforeAll(async () => {
  const changes: Record<string, string | ((content: string) => string)> = { ...DRAFT_CHANGES };
  for (const [file, change] of Object.entries(FEATURES)) {
    const before = changes[file];
    changes[file] = typeof before === "function" && typeof change === "function" ? (c: string) => change(before(c)) : change;
  }
  t = await writableApp(generatedVariant(changes));
}, 180_000);

afterAll(async () => {
  await t?.close();
});

describe("activation of a draft and the instance feature control (D182)", () => {
  it("activates a field that the draft made editable, read-only on the active instance", async () => {
    const active = `Travel(TravelUUID=${T2},IsActiveEntity=true)`;
    const draft = `Travel(TravelUUID=${T2},IsActiveEntity=false)`;
    expect(await control(active)).toEqual({ Description: 1 });
    expect((await call("POST", `${active}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    // read-only in the draft too, until the draft raises the fee
    expect((await call("PATCH", draft, { Description: "Too early" })).status).toBe(400);
    expect((await call("PATCH", draft, { BookingFee: "60.00" })).status).toBe(200);
    expect(await control(draft)).toEqual({ Description: 3 });
    expect((await call("PATCH", draft, { Description: "Changed with the fee" })).status).toBe(200);
    // the active instance keeps its control until the activation
    expect(await control(active)).toEqual({ Description: 1 });
    const activated = await call("POST", `${draft}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(activated.body).toMatchObject({ Description: "Changed with the fee", BookingFee: "60.00", IsActiveEntity: true });
    expect(await control(active)).toEqual({ Description: 3 });
  });

  it("still refuses the change of a read-only field on the active instance outside an activation", async () => {
    // an EML or Web API update of the active instance keeps the feature control (D36)
    const edited = await call("POST", `Travel(TravelUUID=${T2},IsActiveEntity=true)/${NS}.Edit`, { PreserveChanges: true });
    expect(edited.status).toBe(201);
    const draft = `Travel(TravelUUID=${T2},IsActiveEntity=false)`;
    expect((await call("PATCH", draft, { BookingFee: "10.00" })).status).toBe(200);
    expect((await call("PATCH", draft, { Description: "Locked again" })).status).toBe(400);
  });
});
