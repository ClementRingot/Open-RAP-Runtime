/**
 * Early numbering in a draft (D206): the `FOR NUMBERING` handlers of a draft BO give the keys of a
 * new draft, of its children and of the children of a deep insert, with %is_draft on; the activation
 * calls them again with the keys of the draft, which are kept.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CHANGES, edit, generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const BDEF = "zrt_r_travel.bdef.asbdef";
const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";

// the pattern of the SAP documentation (Implementing Early Unmanaged Numbering): a row that has its
// key already keeps it. The first digit of a new key says whether the instance is a draft.
const DEFINITION = `
    METHODS earlynumbering_create FOR NUMBERING
      IMPORTING entities FOR CREATE Travel.

    METHODS earlynumbering_cba_booking FOR NUMBERING
      IMPORTING entities FOR CREATE Travel\\_Booking.
ENDCLASS.`;

const IMPLEMENTATION = `
  METHOD earlynumbering_create.
    LOOP AT entities INTO DATA(entity).
      IF entity-TravelUUID IS NOT INITIAL.
        APPEND CORRESPONDING #( entity ) TO mapped-travel.
        CONTINUE.
      ENDIF.
      IF entity-TravelID = '00000999'.
        APPEND VALUE #( %cid = entity-%cid %is_draft = entity-%is_draft ) TO failed-travel.
        APPEND VALUE #( %cid = entity-%cid
                        %is_draft = entity-%is_draft
                        %msg = new_message_with_text( text = 'The travel ID 999 is reserved' ) ) TO reported-travel.
        CONTINUE.
      ENDIF.
      DATA(kind) = COND string( WHEN entity-%is_draft = if_abap_behv=>mk-on THEN 'D' ELSE 'A' ).
      DATA(id) = CONV string( entity-TravelID ).
      IF entity-Description = 'Number range'.
        TRY.
            cl_numberrange_runtime=>number_get( EXPORTING nr_range_nr = '01' object = 'ZRT_TRAVEL' IMPORTING number = DATA(drawn) ).
            id = substring( val = |{ drawn }| off = strlen( |{ drawn }| ) - 8 len = 8 ).
          CATCH cx_number_ranges.
            APPEND VALUE #( %cid = entity-%cid %is_draft = entity-%is_draft ) TO failed-travel.
            CONTINUE.
        ENDTRY.
      ENDIF.
      APPEND VALUE #( %cid       = entity-%cid
                      %is_draft  = entity-%is_draft
                      TravelUUID = |{ kind }00000000000000000000000{ id }| ) TO mapped-travel.
    ENDLOOP.
  ENDMETHOD.

  METHOD earlynumbering_cba_booking.
    " the bookings of the travel are counted: of its draft for a draft
    READ ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel BY \\_Booking
        ALL FIELDS WITH VALUE #( FOR e IN entities ( %tky = e-%tky ) )
      RESULT DATA(bookings).

    LOOP AT entities INTO DATA(entity).
      DATA(number) = lines( bookings ).
      DATA(prefix) = substring( val = CONV string( entity-TravelUUID ) len = 23 ).
      LOOP AT entity-%target INTO DATA(target).
        IF target-BookingUUID IS NOT INITIAL.
          APPEND CORRESPONDING #( target ) TO mapped-booking.
          CONTINUE.
        ENDIF.
        number = number + 1.
        DATA(kind) = COND string( WHEN target-%is_draft = if_abap_behv=>mk-on THEN 'D' ELSE 'A' ).
        DATA(suffix) = CONV string( number ).
        APPEND VALUE #( %cid        = target-%cid
                        %is_draft   = target-%is_draft
                        BookingUUID = |{ kind }{ prefix }{ substring( val = |0000000{ condense( suffix ) }| off = strlen( condense( suffix ) ) - 1 len = 8 ) }| ) TO mapped-booking.
      ENDLOOP.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.

CLASS lhc_booking DEFINITION`;

let t: TestApp;

beforeAll(async () => {
  t = await writableApp(
    generatedVariant({
      ...DRAFT_CHANGES,
      "../rapt/number-ranges.json": JSON.stringify({ ZRT_TRAVEL: { "01": { from: "500", to: "599" } } }),
      [BDEF]: (c) =>
        edit((DRAFT_CHANGES[BDEF] as (content: string) => string)(c), [
          ["draft table zrt_d_travel\n", "draft table zrt_d_travel\nearly numbering\n"],
          ["draft table zrt_d_booking\n", "draft table zrt_d_booking\nearly numbering\n"],
          ["  field ( numbering : managed, readonly ) TravelUUID;", "  field ( readonly ) TravelUUID;"],
          ["  field ( numbering : managed, readonly ) BookingUUID;", "  field ( readonly ) BookingUUID;"],
        ]),
      "zbp_rt_r_travel.clas.locals_imp.abap": (c) => {
        const first = c.indexOf("ENDCLASS.");
        return edit(`${c.slice(0, first)}${DEFINITION.trimStart()}${c.slice(first + "ENDCLASS.".length)}`, [["ENDCLASS.\n\nCLASS lhc_booking DEFINITION", IMPLEMENTATION.trimStart()]]);
      },
    }),
  );
}, 180_000);

afterAll(async () => {
  await t?.close();
});

async function call(method: "GET" | "POST" | "PATCH", url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.app.inject({ method, url: `${SERVICE}${url}`, headers: { "content-type": "application/json", accept: "application/json", "if-match": "*" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const travel = (uuid: string, active: boolean): string => `Travel(TravelUUID=${uuid},IsActiveEntity=${active})`;
const NEW_TRAVEL = { AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", CurrencyCode: "EUR" };
const booking = (id: string): Record<string, unknown> => ({ BookingID: id, CarrierID: "LH", ConnectionID: "0400", FlightDate: "2027-05-03", FlightPrice: 10, CurrencyCode: "EUR" });
const uuids = async (path: string): Promise<unknown[]> => ((await call("GET", `${path}/_Booking?$orderby=BookingID`)).body["value"] as Array<Record<string, unknown>>).map((b) => b["BookingUUID"]);

describe("early numbering in a draft (D206)", () => {
  it("numbers a new draft and its children, and keeps the keys at the activation", async () => {
    const uuid = "d0000000-0000-0000-0000-000000000201";
    const created = await call("POST", "Travel", { ...NEW_TRAVEL, TravelID: "00000201" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ TravelUUID: uuid, IsActiveEntity: false });
    for (const [id, number] of [["0001", "1"], ["0002", "2"]] as const) {
      const child = await call("POST", `${travel(uuid, false)}/_Booking`, booking(id));
      expect(child.status, JSON.stringify(child.body)).toBe(201);
      expect(child.body).toMatchObject({ BookingUUID: `dd000000-0000-0000-0000-00000000000${number}`, TravelUUID: uuid, IsActiveEntity: false });
    }
    const activated = await call("POST", `${travel(uuid, false)}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(activated.body).toMatchObject({ TravelUUID: uuid, IsActiveEntity: true });
    expect(await uuids(travel(uuid, true))).toEqual(["dd000000-0000-0000-0000-000000000001", "dd000000-0000-0000-0000-000000000002"]);
  });

  it("numbers the children of a deep insert in one call", async () => {
    const created = await call("POST", "Travel", { ...NEW_TRAVEL, TravelID: "10000202", _Booking: [booking("0001"), booking("0002"), booking("0003")] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const uuid = String(created.body["TravelUUID"]);
    expect(uuid).toBe("d0000000-0000-0000-0000-000010000202");
    // the keys follow each other: the handler got the three bookings together
    expect((await uuids(travel(uuid, false))).map((u) => String(u).slice(-1))).toEqual(["1", "2", "3"]);
  });

  it("numbers a child added to the draft of an active instance", async () => {
    expect((await call("POST", `${travel(T1, true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    const before = await uuids(travel(T1, false));
    const child = await call("POST", `${travel(T1, false)}/_Booking`, booking("0099"));
    expect(child.status, JSON.stringify(child.body)).toBe(201);
    expect(String(child.body["BookingUUID"])).toMatch(new RegExp(`^d3f2504e-.*${before.length + 1}$`));
    expect((await call("POST", `${travel(T1, false)}/${NS}.Discard`, {})).status).toBe(204);
  });

  it("refuses the draft that the handler fails, with its message", async () => {
    const refused = await call("POST", "Travel", { ...NEW_TRAVEL, TravelID: "00000999" });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { message: "The travel ID 999 is reserved" } });
    expect((await call("GET", "Travel?$filter=IsActiveEntity eq false and TravelID eq '00000999'")).body["value"]).toEqual([]);
  });

  it("draws a number of a number range for each draft", async () => {
    for (const [id, number] of [["00000204", "500"], ["00000205", "501"]] as const) {
      const created = await call("POST", "Travel", { ...NEW_TRAVEL, TravelID: id, Description: "Number range" });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({ TravelUUID: `d0000000-0000-0000-0000-000000000${number}` });
    }
  });

  it("does not take a key from the consumer", async () => {
    const refused = await call("POST", "Travel", { ...NEW_TRAVEL, TravelID: "00000203", TravelUUID: T1 });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { message: "TravelUUID is read-only" } });
  });
});
