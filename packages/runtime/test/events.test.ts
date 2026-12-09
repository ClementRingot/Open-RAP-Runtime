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
import { edit, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

const SAVER = `
CLASS lsc_zrt_r_travel DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS save_modified REDEFINITION.
ENDCLASS.

CLASS lsc_zrt_r_travel IMPLEMENTATION.
  METHOD save_modified.
    IF create-travel IS NOT INITIAL.
      RAISE ENTITY EVENT zrt_r_travel~TravelCreated
        FROM VALUE #( FOR created IN create-travel ( %key-TravelUUID = created-TravelUUID ) ).
    ENDIF.
    DATA changes TYPE TABLE FOR EVENT zrt_r_travel~DescriptionChanged.
    LOOP AT update-travel INTO DATA(updated) WHERE %control-Description = if_abap_behv=>mk-on.
      APPEND VALUE #( %key-TravelUUID = updated-TravelUUID %param-DiscountPercent = 10 ) TO changes.
    ENDLOOP.
    IF changes IS NOT INITIAL.
      RAISE ENTITY EVENT zrt_r_travel~DescriptionChanged FROM changes.
    ENDIF.
  ENDMETHOD.
ENDCLASS.
`;

const HANDLER_CLASS = `CLASS zcl_rt_travel_events DEFINITION PUBLIC ABSTRACT FINAL FOR EVENTS OF zrt_r_travel.
  PUBLIC SECTION.
  PROTECTED SECTION.
  PRIVATE SECTION.
ENDCLASS.

CLASS zcl_rt_travel_events IMPLEMENTATION.
ENDCLASS.
`;

const HANDLER_LOCALS = `CLASS lcl_travel_events DEFINITION INHERITING FROM cl_abap_behavior_event_handler.
  PRIVATE SECTION.
    METHODS on_created FOR ENTITY EVENT created FOR Travel~TravelCreated.
    METHODS on_changed FOR ENTITY EVENT changed FOR Travel~DescriptionChanged.
ENDCLASS.

CLASS lcl_travel_events IMPLEMENTATION.
  METHOD on_created.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( FOR travel IN created ( TravelUUID = travel-TravelUUID Description = |Consumed by { sy-uname }| ) ).
  ENDMETHOD.

  METHOD on_changed.
    " not in the late save phase: BEHAVIOR_ILLEGAL_STATEMENT
    RAISE ENTITY EVENT zrt_r_travel~TravelCreated FROM VALUE #( FOR c IN changed ( %key-TravelUUID = c-%key-TravelUUID ) ).
  ENDMETHOD.
ENDCLASS.
`;

const CLASS_XML = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <VSEOCLASS>
    <CLSNAME>ZCL_RT_TRAVEL_EVENTS</CLSNAME>
    <LANGU>E</LANGU>
    <DESCRIPT>Event handler of ZRT_R_TRAVEL</DESCRIPT>
    <STATE>1</STATE>
    <CLSCCINCL>X</CLSCCINCL>
    <FIXPT>X</FIXPT>
    <UNICODE>X</UNICODE>
    <ABSTRACT>X</ABSTRACT>
   </VSEOCLASS>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const BINDING = JSON.stringify(
  {
    formatVersion: "1",
    header: { description: "Travel created", originalLanguage: "en" },
    producerNamespace: "z.rap",
    boName: "Travel",
    boOperation: "Created",
    events: [{ eventVersion: "0001", entityName: "ZRT_R_TRAVEL", entityEventName: "TRAVELCREATED" }],
  },
  null,
  2,
);

export function eventsVariant(): Record<string, string | ((content: string) => string)> {
  return {
    "zrt_r_travel.bdef.asbdef": (c) =>
      edit(c, [
        ["managed implementation in class zbp_rt_r_travel unique;", "managed with additional save implementation in class zbp_rt_r_travel unique;"],
        ["  internal action reCalcTotalPrice;", "  internal action reCalcTotalPrice;\n\n  event TravelCreated;\n  event DescriptionChanged parameter ZRT_A_Discount;"],
      ]),
    [ABP]: (c) => `${c.trimEnd()}\n${SAVER}`,
    "zcl_rt_travel_events.clas.abap": HANDLER_CLASS,
    "zcl_rt_travel_events.clas.locals_imp.abap": HANDLER_LOCALS,
    "zcl_rt_travel_events.clas.xml": CLASS_XML,
    "zrt_travel_created.evtb.json": BINDING,
  };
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
