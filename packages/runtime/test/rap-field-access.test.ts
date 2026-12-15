/**
 * D161: the field characteristics `readonly : create` and `mandatory : update` (ABAP 9.19, SAP
 * BAIP 2605), on the Travel fixture with the variant `fieldaccess` (also imported on the trial,
 * round 3): `readonly : create` on BookingFee, `mandatory : update` on Description. A value of a
 * `readonly : create` field is not taken on create (ignored without draft, refused in a new
 * draft) and is taken on update; `mandatory : update` is a hint in `standard` mode and is checked
 * on save for a changed instance in `enhanced` mode (D45), like `mandatory`.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CHANGES, generatedVariant, SERVICE, T1, T2, variantChanges, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const BDEF = "zrt_r_travel.bdef.asbdef";
const FIELD_ACCESS = variantChanges("fieldaccess");
const fieldAccess = FIELD_ACCESS[BDEF] as (content: string) => string;

const NEW_TRAVEL = { TravelID: "00000161", AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", CurrencyCode: "EUR", Description: "Field access" };

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

async function call(t: TestApp, method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.app.inject({ method, url: `${SERVICE}${path}`, headers: { ...JSON_HEADERS, "if-match": "*" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

/** The annotations of a property of the Travel entity type in the `$metadata`. */
async function annotationsOf(t: TestApp, property: string): Promise<string> {
  const metadata = (await t.app.inject({ method: "GET", url: `${SERVICE}$metadata` })).body;
  const match = new RegExp(`<Annotations Target="[^"]*\\.TravelType/${property}">([\\s\\S]*?)</Annotations>`).exec(metadata);
  return match?.[1] ?? "";
}

describe("readonly : create and mandatory : update in standard mode (D161)", () => {
  let standard: TestApp;

  beforeAll(async () => {
    standard = await writableApp(generatedVariant(FIELD_ACCESS));
  }, 180_000);

  afterAll(async () => {
    await standard?.close();
  });

  it("describes the fields in the $metadata: neither computed nor immutable, mandatory : update as Mandatory", async () => {
    const bookingFee = await annotationsOf(standard, "BookingFee");
    expect(bookingFee).not.toContain("Core.Computed");
    expect(bookingFee).not.toContain("Core.Immutable");
    expect(await annotationsOf(standard, "Description")).toContain("Common.FieldControlType/Mandatory");
  });

  it("ignores a readonly : create field on create, takes it on update", async () => {
    const created = await call(standard, "POST", "Travel", { ...NEW_TRAVEL, BookingFee: "40.00" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body["BookingFee"]).toBe("0.00");
    const uuid = String(created.body["TravelUUID"]);
    const updated = await call(standard, "PATCH", `Travel(${uuid})`, { BookingFee: "25.00" });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body["BookingFee"]).toBe("25.00");
  });

  it("does not check mandatory : update at runtime in standard mode, as mandatory (D20)", async () => {
    const updated = await call(standard, "PATCH", `Travel(${T1})`, { Description: "" });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
  });
});

describe("mandatory : update in enhanced mode (D161)", () => {
  let enhanced: TestApp;

  beforeAll(async () => {
    enhanced = await writableApp(generatedVariant({ ...FIELD_ACCESS, "../rapt/config.json": JSON.stringify({ mode: "enhanced" }) }));
  }, 180_000);

  afterAll(async () => {
    await enhanced?.close();
  });

  it("checks mandatory : update on save of a changed instance, not on create", async () => {
    const updated = await call(enhanced, "PATCH", `Travel(${T1})`, { Description: "" });
    expect(updated.status).toBe(400);
    expect(JSON.stringify(updated.body)).toContain("Description is mandatory");
    const created = await call(enhanced, "POST", "Travel", { ...NEW_TRAVEL, TravelID: "00000162", Description: "" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
  });
});

describe("readonly : create in a draft BO (D161)", () => {
  let draft: TestApp;

  beforeAll(async () => {
    draft = await writableApp(generatedVariant({ ...DRAFT_CHANGES, [BDEF]: (c) => fieldAccess((DRAFT_CHANGES[BDEF] as (content: string) => string)(c)) }));
  }, 180_000);

  afterAll(async () => {
    await draft?.close();
  });

  it("refuses a readonly : create field in a new draft, takes it in the draft of an active instance", async () => {
    const created = await call(draft, "POST", "Travel", { ...NEW_TRAVEL, TravelID: "00000163", BookingFee: "40.00" });
    expect(created.status).toBe(400);
    expect(JSON.stringify(created.body)).toContain("BookingFee is read-only");
    const fresh = await call(draft, "POST", "Travel", { ...NEW_TRAVEL, TravelID: "00000163" });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
    const freshDraft = `Travel(TravelUUID=${String(fresh.body["TravelUUID"])},IsActiveEntity=false)`;
    expect((await call(draft, "PATCH", freshDraft, { BookingFee: "40.00" })).status).toBe(400);
    const edited = await call(draft, "POST", `Travel(TravelUUID=${T2},IsActiveEntity=true)/${NS}.Edit`, { PreserveChanges: true });
    expect(edited.status, JSON.stringify(edited.body)).toBe(201);
    const patched = await call(draft, "PATCH", `Travel(TravelUUID=${T2},IsActiveEntity=false)`, { BookingFee: "25.00" });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    const activated = await call(draft, "POST", `Travel(TravelUUID=${T2},IsActiveEntity=false)/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(activated.body["BookingFee"]).toBe("25.00");
  });
});
