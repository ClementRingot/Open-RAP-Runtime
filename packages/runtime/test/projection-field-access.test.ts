/**
 * The field characteristics a projection BDEF adds (D207): `readonly`, `readonly : update` and
 * `mandatory : create` hold for the writes of the consumers of the projection, as the ones of the
 * base BDEF, on the active instances and in the drafts; the logic of the BO is not concerned.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CHANGES, edit, generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const PROJECTION = "zrt_c_travel.bdef.asbdef";
const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";

const access = (c: string): string =>
  edit(c, [
    ["  use action acceptTravel;", "  field ( readonly ) BookingFee;\n  field ( mandatory : create, readonly : update ) Description;\n\n  use action acceptTravel;"],
    ["  use association _Travel", "  field ( readonly ) FlightPrice;\n\n  use association _Travel"],
  ]);

type Answer = { status: number; body: Record<string, unknown> };

async function call(t: TestApp, method: "GET" | "POST" | "PATCH" | "PUT", url: string, body?: unknown): Promise<Answer> {
  const response = await t.app.inject({ method, url: `${SERVICE}${url}`, headers: { "content-type": "application/json", accept: "application/json", "if-match": "*" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const NEW_TRAVEL = { TravelID: "00000301", AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", CurrencyCode: "EUR", Description: "Projection" };
const BOOKING = { BookingID: "0001", CarrierID: "LH", ConnectionID: "0400", FlightDate: "2027-05-03", CurrencyCode: "EUR" };

describe("field characteristics of a projection BDEF (D207)", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await writableApp(generatedVariant({ [PROJECTION]: access }));
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it("ignores a read-only field in a creation, deep insert included", async () => {
    const created = await call(t, "POST", "Travel?$expand=_Booking", { ...NEW_TRAVEL, BookingFee: 40, _Booking: [{ ...BOOKING, FlightPrice: 99 }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ BookingFee: 0, Description: "Projection", _Booking: [expect.objectContaining({ FlightPrice: 0 })] });
    const child = await call(t, "POST", `Travel(${String(created.body["TravelUUID"])})/_Booking`, { ...BOOKING, BookingID: "0002", FlightPrice: 99 });
    expect(child.status, JSON.stringify(child.body)).toBe(201);
    expect(child.body).toMatchObject({ FlightPrice: 0 });
  });

  it("ignores read-only fields in a PATCH and in a PUT", async () => {
    const before = (await call(t, "GET", `Travel(${T1})`)).body;
    const patched = await call(t, "PATCH", `Travel(${T1})`, { BookingFee: 999, Description: "Changed", EndDate: "2026-06-20" });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body).toMatchObject({ BookingFee: before["BookingFee"], Description: before["Description"], EndDate: "2026-06-20" });
    const put = await call(t, "PUT", `Travel(${T1})`, { TravelID: before["TravelID"], AgencyID: before["AgencyID"], CustomerID: before["CustomerID"], BeginDate: before["BeginDate"], EndDate: "2026-06-21", CurrencyCode: "EUR" });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body).toMatchObject({ BookingFee: before["BookingFee"], Description: before["Description"], EndDate: "2026-06-21" });
  });

  it("lets the logic of the BO change them (deductDiscount changes the booking fee)", async () => {
    const before = Number((await call(t, "GET", `Travel(${T1})`)).body["BookingFee"]);
    const action = await call(t, "POST", `Travel(${T1})/${NS}.deductDiscount`, { DiscountPercent: 50 });
    expect(action.status, JSON.stringify(action.body)).toBe(200);
    expect(Number((await call(t, "GET", `Travel(${T1})`)).body["BookingFee"])).toBeCloseTo(before / 2, 2);
  });

  it("needs a mandatory : create field in a creation", async () => {
    const { Description: _left, ...without } = NEW_TRAVEL;
    const refused = await call(t, "POST", "Travel", { ...without, TravelID: "00000302" });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { message: "Description is required" } });
  });
});

describe("field characteristics of a projection BDEF in a draft (D207)", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await writableApp(generatedVariant({ ...DRAFT_CHANGES, [PROJECTION]: (c) => access((DRAFT_CHANGES[PROJECTION] as (content: string) => string)(c)) }));
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  const travel = (uuid: string, active: boolean): string => `Travel(TravelUUID=${uuid},IsActiveEntity=${active})`;

  it("refuses a read-only field in a new draft and in the draft of an active instance", async () => {
    const refused = await call(t, "POST", "Travel", { ...NEW_TRAVEL, BookingFee: 40 });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { message: "BookingFee is read-only" } });
    expect((await call(t, "POST", `${travel(T1, true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    for (const [body, field] of [[{ BookingFee: 40 }, "BookingFee"], [{ Description: "x" }, "Description"]] as const) {
      expect(await call(t, "PATCH", travel(T1, false), body)).toMatchObject({ status: 400, body: { error: { message: `${field} is read-only` } } });
    }
    expect((await call(t, "PATCH", travel(T1, false), { EndDate: "2026-06-20" })).status).toBe(200);
    expect((await call(t, "PATCH", travel(T1, true), { BookingFee: 40 })).status).toBe(409);
    expect((await call(t, "POST", `${travel(T1, false)}/${NS}.Discard`, {})).status).toBe(204);
  });

  it("checks mandatory : create when a new draft is activated; readonly : update leaves it editable until then", async () => {
    const { Description: _left, ...without } = NEW_TRAVEL;
    const created = await call(t, "POST", "Travel", without);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const uuid = String(created.body["TravelUUID"]);
    const refused = await call(t, "POST", `${travel(uuid, false)}/${NS}.Activate`, {});
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { message: "Description is required" } });
    expect((await call(t, "PATCH", travel(uuid, false), { Description: "Given" })).status).toBe(200);
    const activated = await call(t, "POST", `${travel(uuid, false)}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(activated.body).toMatchObject({ Description: "Given", IsActiveEntity: true });
  });
});
