/**
 * RAP business events (D134): `event` in the BDEF, RAISE ENTITY EVENT in save_modified (with
 * additional save), local consumption by a RAP event handler class (FOR EVENTS OF) after the
 * commit, in a LUW of its own whose EML changes are saved; an event binding (EVTB) sends the
 * instances as CloudEvents to EVENTS_URL; RAISE ENTITY EVENT outside the late save phase is the
 * runtime error BEHAVIOR_ILLEGAL_STATEMENT.
 */

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runOutbox } from "../src/abap/outbox.js";
import type { RapRuntime } from "../src/rap/runtime.js";
import { generatedVariant, SERVICE, variantChanges, writableApp, type TestApp } from "./helpers.js";

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

/** The variant `events` of fixtures/variants.json (D134), also imported on the SAP BTP trial (round 3). */
export function eventsVariant(): Record<string, string | ((content: string) => string)> {
  return variantChanges("events");
}

let app: TestApp;
let server: Server;
const received: Array<{ contentType: string; body: Record<string, unknown> }> = [];

beforeAll(async () => {
  server = createServer((request: IncomingMessage, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      received.push({ contentType: String(request.headers["content-type"]), body: JSON.parse(body) as Record<string, unknown> });
      response.writeHead(202).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env["EVENTS_URL"] = `http://127.0.0.1:${(server.address() as AddressInfo).port}/events`;
  app = await writableApp(generatedVariant(eventsVariant()));
}, 180_000);

afterAll(async () => {
  delete process.env["EVENTS_URL"];
  await app?.close();
  await new Promise((resolve) => server.close(resolve));
});

async function rows<T>(query: string): Promise<T[]> {
  return (await app.pglite.query<T>(query)).rows;
}

describe("RAP business events (D134)", () => {
  it("are raised in save_modified, consumed after the commit and sent as CloudEvents", async () => {
    const created = await app.app.inject({
      method: "POST",
      url: `${SERVICE}Travel`,
      headers: JSON_HEADERS,
      payload: JSON.stringify({ TravelID: "00000400", AgencyID: "070001", CustomerID: "000042", BeginDate: "2027-03-01", EndDate: "2027-03-10", BookingFee: "5.00", CurrencyCode: "EUR" }),
    });
    expect(created.statusCode, created.body).toBe(201);
    const uuid = String((JSON.parse(created.body) as Record<string, unknown>)["TravelUUID"]);

    // TravelCreated: consumed by the handler (its EML change is saved), sent to EVENTS_URL
    await expect
      .poll(async () => rows<{ state: string; delivery: string; error_text: string }>("SELECT state, delivery, error_text FROM rapt_event WHERE event = 'TravelCreated'"), { timeout: 20_000 })
      .toEqual([{ state: "PROCESSED", delivery: "SENT", error_text: "" }]);
    const read = await app.app.inject({ method: "GET", url: `${SERVICE}Travel(${uuid})?$select=Description`, headers: JSON_HEADERS });
    expect((JSON.parse(read.body) as Record<string, unknown>)["Description"]).toMatch(/^Consumed by \S+/);
    expect(received).toHaveLength(1);
    expect(received[0]?.contentType).toBe("application/cloudevents+json");
    expect(received[0]?.body).toMatchObject({ specversion: "1.0", type: "z.rap.Travel.Created.v1", source: "/default/open-rap-runtime", datacontenttype: "application/json", data: { TravelUUID: uuid } });

    // the change of the description by the handler raises DescriptionChanged (with its payload),
    // whose handler raises an event outside the late save phase
    await expect
      .poll(async () => rows<{ state: string; delivery: string }>("SELECT state, delivery FROM rapt_event WHERE event = 'DescriptionChanged'"), { timeout: 20_000 })
      .toEqual([{ state: "ERROR", delivery: "" }]);
    const [changed] = await rows<{ event_key: Record<string, unknown>; payload: Record<string, unknown>; error_text: string }>("SELECT event_key, payload, error_text FROM rapt_event WHERE event = 'DescriptionChanged'");
    expect(changed?.event_key).toEqual({ TravelUUID: uuid });
    expect(changed?.payload).toEqual({ DiscountPercent: 10 });
    expect(changed?.error_text).toMatch(/^ZCL_RT_TRAVEL_EVENTS=>LCL_TRAVEL_EVENTS->on_changed: .*BEHAVIOR_ILLEGAL_STATEMENT/);
    // the second TravelCreated was not raised
    expect(await rows("SELECT event_id FROM rapt_event WHERE event = 'TravelCreated'")).toHaveLength(1);
  });

  it("are processed after a stop of the application, each handler once, and delivered again (D230)", async () => {
    const [{ uuid } = { uuid: "" }] = await rows<{ uuid: string }>("SELECT event_key->>'TravelUUID' AS uuid FROM rapt_event WHERE event = 'TravelCreated'");
    const description = async (): Promise<unknown> => (JSON.parse((await app.app.inject({ method: "GET", url: `${SERVICE}Travel(${uuid})?$select=Description`, headers: JSON_HEADERS })).body) as Record<string, unknown>)["Description"];
    const url = process.env["EVENTS_URL"] ?? "";
    const sent = received.length;
    try {
      // the application stopped before the handler ran; the broker does not answer
      await app.pglite.exec("UPDATE rapt_event SET state = 'NEW', delivery = '', consumed = '[]', attempts = 0, next_attempt_at = now() WHERE event = 'TravelCreated'");
      await app.pglite.exec("UPDATE zrt_travel SET description = 'before' WHERE travel_id = '00000400'");
      process.env["EVENTS_URL"] = "http://127.0.0.1:1/events";
      await runOutbox(app.rap as RapRuntime, app.db as never);
      expect(await description()).toMatch(/^Consumed by/);
      expect(await rows("SELECT state, delivery, attempts, error_text LIKE 'delivery: %' AS reason FROM rapt_event WHERE event = 'TravelCreated'")).toEqual([{ state: "NEW", delivery: "WAITING", attempts: 1, reason: true }]);
      // the next attempt delivers, without calling the handler again
      await app.pglite.exec("UPDATE zrt_travel SET description = 'kept' WHERE travel_id = '00000400'");
      await app.pglite.exec("UPDATE rapt_event SET next_attempt_at = now() WHERE event = 'TravelCreated'");
      process.env["EVENTS_URL"] = url;
      await runOutbox(app.rap as RapRuntime, app.db as never);
      expect(await rows("SELECT state, delivery, error_text FROM rapt_event WHERE event = 'TravelCreated'")).toEqual([{ state: "PROCESSED", delivery: "SENT", error_text: "" }]);
      expect(received).toHaveLength(sent + 1);
      expect(received.at(-1)?.body["id"]).toBe(received[0]?.body["id"]);
      expect(await description()).toBe("kept");
    } finally {
      process.env["EVENTS_URL"] = url;
    }
  });

  it("raises nothing when the LUW is rolled back", async () => {
    const before = (await rows("SELECT event_id FROM rapt_event")).length;
    const refused = await app.app.inject({
      method: "POST",
      url: `${SERVICE}Travel`,
      headers: JSON_HEADERS,
      payload: JSON.stringify({ TravelID: "00000401", AgencyID: "070001", CustomerID: "000042", BeginDate: "2027-03-10", EndDate: "2027-03-01", BookingFee: "5.00", CurrencyCode: "EUR" }),
    });
    // validateDates refuses the dates: no save, no event
    expect(refused.statusCode).toBeGreaterThanOrEqual(400);
    expect(await rows("SELECT event_id FROM rapt_event")).toHaveLength(before);
  });
});

describe("the administration of business events (D138)", () => {
  it("lists the events with their state and delivery", async () => {
    const response = await app.app.inject({ method: "GET", url: `${SERVICE}$admin/events`, headers: { accept: "application/json" } });
    expect(response.statusCode).toBe(200);
    const events = (JSON.parse(response.body) as { value: Array<{ event: string; entity: string; state: string; delivery: string }> }).value;
    expect(events.find((e) => e.event === "TravelCreated")).toMatchObject({ entity: "Travel", state: "PROCESSED", delivery: "SENT" });
  });
});
