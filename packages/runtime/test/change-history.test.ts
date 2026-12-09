/**
 * The change history of the object page (D146, enhanced mode): `$changes/<EntitySet>(<key>)` gives
 * the change documents (D119) of an instance of a change documents master the user may read,
 * newest first, with readable values; not served in standard mode.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { changeValue, changeValueType } from "../src/rap/change-history.js";
import { changeDocumentsVariant } from "./change-documents-variant.js";
import { B1, generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

let t: TestApp;
let standard: TestApp;

beforeAll(async () => {
  const fixture = await generatedVariant({ ...changeDocumentsVariant(), "../rapt/config.json": JSON.stringify({ mode: "enhanced" }) });
  t = await writableApp(Promise.resolve(fixture));
  // the same application in standard mode (one ABAP runtime per process: the same one)
  const app = await createApp({ model: { ...fixture.model, mode: "standard" }, metadata: fixture.metadata, db: t.db, ...(t.rap === undefined ? {} : { rap: t.rap }) });
  await app.ready();
  standard = { ...t, app, close: () => app.close() };
}, 240_000);

afterAll(async () => {
  await standard?.close();
  await t?.close();
});

async function call(app: TestApp, method: "GET" | "PATCH" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.app.inject({ method, url: `${SERVICE}${path}`, headers: { ...JSON_HEADERS, ...headers }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

interface Document {
  changeNumber: string;
  user: string;
  changedAt: string;
  indicator: string;
  items: Array<Record<string, unknown>>;
}

describe("change history of the object page (D146)", () => {
  it("gives the change documents of an instance, newest first, with readable values", async () => {
    expect((await call(t, "GET", `$changes/Travel(${T1})`)).body).toEqual({ value: [] });
    const etag = String((await call(t, "GET", `Travel(${T1})`)).body["@odata.etag"]);
    expect((await call(t, "PATCH", `Travel(${T1})`, { Description: "Paris, Rome and Naples" }, { "if-match": etag })).status).toBe(200);
    const etag2 = String((await call(t, "GET", `Travel(${T1})`)).body["@odata.etag"]);
    expect((await call(t, "PATCH", `Travel(${T1})`, { Description: "Paris and Naples" }, { "if-match": etag2 })).status).toBe(200);

    const read = await call(t, "GET", `$changes/Travel(${T1})`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    const documents = read.body["value"] as Document[];
    expect(documents.map((d) => d.indicator)).toEqual(["U", "U"]);
    expect(Number(documents[0]?.changeNumber)).toBeGreaterThan(Number(documents[1]?.changeNumber));
    expect(documents[0]?.user).toBe("DEVELOPER");
    expect(documents[0]?.changedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Math.abs(Date.parse(documents[0]?.changedAt ?? "") - Date.now())).toBeLessThan(120_000);
    expect(documents[0]?.items).toEqual([
      { object: "Travel", instance: T1.replace(/-/g, "").toUpperCase(), property: "Description", field: "DESCRIPTION", label: "Description", change: "U", type: "text", oldValue: "Paris, Rome and Naples", newValue: "Paris and Naples" },
    ]);
    expect(documents[1]?.items.map((i) => [i["field"], i["oldValue"], i["newValue"]])).toEqual([["DESCRIPTION", "Paris and Rome", "Paris, Rome and Naples"]]);
  });

  it("gives the items of the dependents in the documents of their master", async () => {
    const etag = String((await call(t, "GET", `Travel(${T1})`)).body["@odata.etag"]);
    const booking = await call(t, "POST", `Travel(${T1})/_Booking`, { BookingID: "0042", CarrierID: "TP", ConnectionID: "0100", FlightDate: "2026-09-01", FlightPrice: "200.00", CurrencyCode: "EUR", BookingStatus: "N" }, { "if-match": etag });
    expect(booking.status, JSON.stringify(booking.body)).toBe(201);
    const uuid = String(booking.body["BookingUUID"]).replace(/-/g, "").toUpperCase();
    const [last] = (await call(t, "GET", `$changes/Travel(${T1})`)).body["value"] as Document[];
    expect(last?.indicator).toBe("U");
    expect(last?.items.map((i) => [i["object"], i["instance"], i["field"], i["change"], i["oldValue"], i["newValue"]])).toEqual([
      ["Booking", uuid, "KEY", "I", "", ""],
      ["Booking", uuid, "BOOKINGSTATUS", "J", "", "N"],
    ]);
  });

  it("is read with the rights of the user: an instance that cannot be read has none", async () => {
    const missing = await call(t, "GET", "$changes/Travel(00000000-0000-4000-8000-000000000999)");
    expect(missing.status).toBe(404);
    // a dependent entity, or no entity set of the service: no change documents of its own
    expect((await call(t, "GET", `$changes/Booking(${B1})`)).status).toBe(404);
    expect((await call(t, "GET", "$changes/Nothing(1)")).status).toBe(404);
  });

  it("is not served in standard mode", async () => {
    const read = await call(standard, "GET", `$changes/Travel(${T1})`);
    expect(read.status).not.toBe(200);
  });

  it("turns the values of CDPOS into the values of their type", () => {
    expect(changeValue({ kind: "dats" }, "20261207")).toBe("2026-12-07");
    expect(changeValue({ kind: "dats" }, "00000000")).toBe("");
    expect(changeValue({ kind: "tims" }, "134500")).toBe("13:45:00");
    expect(changeValue({ kind: "timestamp" }, "20261207134500")).toBe("2026-12-07T13:45:00Z");
    expect(changeValue({ kind: "timestampl" }, "20261207134500.1200000")).toBe("2026-12-07T13:45:00.12Z");
    expect(changeValue({ kind: "bool" }, "X")).toBe("true");
    expect(changeValue({ kind: "bool" }, "")).toBe("false");
    expect(changeValue({ kind: "raw", length: 16 }, "3F2504E04F8911D39A0C0305E82C3301")).toBe("3f2504e0-4f89-11d3-9a0c-0305e82c3301");
    expect(changeValue({ kind: "char", length: 10 }, "Rome   ")).toBe("Rome");
    expect([changeValueType({ kind: "dats" }), changeValueType({ kind: "timestampl" }), changeValueType({ kind: "bool" }), changeValueType({ kind: "dec", length: 15, decimals: 2 })]).toEqual(["date", "dateTime", "boolean", "text"]);
  });
});
