/**
 * RAP change documents (D119): `changedocuments master ( ZRT_TRAVEL_CD )` on Travel (default
 * logging options), `changedocuments dependent by _Travel` on Booking with
 * `changedocuments ( create : data, update : none, delete : data )`; Description and
 * OverallStatus (data elements with the change document flag) and BookingStatus are relevant.
 * The function changeDocs reads them back with cl_chdo_read_tools.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { B1, B4, edit, generatedVariant, SERVICE, T1, T2, writableApp, type TestApp } from "./helpers.js";

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

const dtel = (name: string, length: number, text: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DTEL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD04V>
    <ROLLNAME>${name}</ROLLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <HEADLEN>55</HEADLEN>
    <SCRLEN1>10</SCRLEN1>
    <SCRLEN2>20</SCRLEN2>
    <SCRLEN3>40</SCRLEN3>
    <DDTEXT>${text}</DDTEXT>
    <REPTEXT>${text}</REPTEXT>
    <SCRTEXT_S>${text}</SCRTEXT_S>
    <SCRTEXT_M>${text}</SCRTEXT_M>
    <SCRTEXT_L>${text}</SCRTEXT_L>
    <DTELMASTER>E</DTELMASTER>
    <DATATYPE>CHAR</DATATYPE>
    <LENG>${String(length).padStart(6, "0")}</LENG>
    <OUTPUTLEN>${String(length).padStart(6, "0")}</OUTPUTLEN>
    <LOGFLAG>X</LOGFLAG>
   </DD04V>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const CHDO = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_CHDO" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <CHDO>
    <OBJECTS>
     <TCDOBS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <TABNAME>ZRT_TRAVEL</TABNAME>
     </TCDOBS>
     <TCDOBS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <TABNAME>ZRT_BOOKING</TABNAME>
      <MULTCASE>X</MULTCASE>
     </TCDOBS>
    </OBJECTS>
    <OBJECTS_TEXT>
     <TCDOBTS>
      <SPRAS>E</SPRAS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <OBTEXT>Travel change documents</OBTEXT>
     </TCDOBTS>
    </OBJECTS_TEXT>
   </CHDO>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const rollname = (field: string, type: string, length: number, dataElement: string): [string, string] => [
  `<FIELDNAME>${field}</FIELDNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <INTTYPE>C</INTTYPE>\n     <INTLEN>${String(length * 2).padStart(6, "0")}</INTLEN>\n     <DATATYPE>${type}</DATATYPE>\n     <LENG>${String(length).padStart(6, "0")}</LENG>\n     <MASK>  ${type}</MASK>`,
  `<FIELDNAME>${field}</FIELDNAME>\n     <ROLLNAME>${dataElement}</ROLLNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <COMPTYPE>E</COMPTYPE>`,
];

const ABSTRACT = `@EndUserText.label: 'Item of a change document'
define abstract entity ZRT_A_ChangeDoc
{
  ChangeNumber    : abap.char(10);
  ObjectId        : abap.char(90);
  UserName        : abap.char(12);
  TableName       : abap.char(30);
  FieldName       : abap.char(30);
  ChangeIndicator : abap.char(1);
  OldValue        : abap.char(254);
  NewValue        : abap.char(254);
}
`;

export function changeDocumentsVariant(): Record<string, string | ((content: string) => string)> {
  return {
    "zrt_travel_cd.chdo.xml": CHDO,
    "zrt_cd_description.dtel.xml": dtel("ZRT_CD_DESCRIPTION", 256, "Description"),
    "zrt_cd_status.dtel.xml": dtel("ZRT_CD_STATUS", 1, "Status"),
    "zrt_a_changedoc.ddls.asddls": ABSTRACT,
    "zrt_a_changedoc.ddls.xml": `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DDLS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DDLS>
    <DDLNAME>ZRT_A_CHANGEDOC</DDLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <DDTEXT>Item of a change document</DDTEXT>
    <SOURCE_TYPE>A</SOURCE_TYPE>
   </DDLS>
  </asx:values>
 </asx:abap>
</abapGit>
`,
    "zrt_travel.tabl.xml": (c) => edit(c.replace(/\r\n/g, "\n"), [rollname("DESCRIPTION", "CHAR", 256, "ZRT_CD_DESCRIPTION"), rollname("OVERALL_STATUS", "CHAR", 1, "ZRT_CD_STATUS")]),
    "zrt_booking.tabl.xml": (c) => edit(c.replace(/\r\n/g, "\n"), [rollname("BOOKING_STATUS", "CHAR", 1, "ZRT_CD_STATUS")]),
    "zrt_r_travel.bdef.asbdef": (c) =>
      edit(c.replace(/\r\n/g, "\n"), [
        ["etag master LocalLastChangedAt\n{\n  create;", "etag master LocalLastChangedAt\nchangedocuments master ( ZRT_TRAVEL_CD )\n{\n  create;"],
        ["  internal action reCalcTotalPrice;", "  internal action reCalcTotalPrice;\n  function changeDocs result [0..*] ZRT_A_ChangeDoc;"],
        ["authorization dependent by _Travel\netag master LocalLastChangedAt\n{", "authorization dependent by _Travel\netag master LocalLastChangedAt\nchangedocuments dependent by _Travel\n{\n  changedocuments ( create : data, update : none, delete : data );"],
      ]),
    "zrt_c_travel.bdef.asbdef": (c) => edit(c.replace(/\r\n/g, "\n"), [["  use action copyTravel;", "  use action copyTravel;\n  use function changeDocs;"]]),
    "zbp_rt_r_travel.clas.locals_imp.abap": (c) =>
      edit(c.replace(/\r\n/g, "\n"), [
        [
          "    METHODS validateMandatory FOR VALIDATE ON SAVE\n      IMPORTING keys FOR Travel~validateMandatory.\nENDCLASS.",
          "    METHODS validateMandatory FOR VALIDATE ON SAVE\n      IMPORTING keys FOR Travel~validateMandatory.\n\n    METHODS changeDocs FOR READ\n      IMPORTING keys FOR FUNCTION Travel~changeDocs RESULT result.\nENDCLASS.",
        ],
        [
          "CLASS lhc_travel IMPLEMENTATION.\n",
          `CLASS lhc_travel IMPLEMENTATION.

  METHOD changeDocs.
    DATA objectids TYPE cl_chdo_read_tools=>tt_r_objectid.
    DATA documents TYPE cl_chdo_read_tools=>tt_cdredadd_tab.
    DATA later TYPE cl_chdo_read_tools=>tt_cdredadd_tab.
    DATA headers TYPE cl_chdo_read_tools=>tt_cdredadd_tab.
    LOOP AT keys INTO DATA(key).
      CLEAR objectids.
      APPEND VALUE #( sign = 'I' option = 'EQ' low = key-TravelUUID ) TO objectids.
      TRY.
          cl_chdo_read_tools=>changedocument_read( EXPORTING i_objectclass = 'ZRT_TRAVEL_CD'
                                                             it_objectid   = objectids
                                                   IMPORTING et_cdredadd_tab = documents ).
          " nothing changed after the end of the year 9999; the headers only, without their items
          cl_chdo_read_tools=>changedocument_read( EXPORTING i_objectclass    = 'ZRT_TRAVEL_CD'
                                                             it_objectid      = objectids
                                                             i_date_of_change = '99991231'
                                                   IMPORTING et_cdredadd_tab  = later ).
          cl_chdo_read_tools=>changedocument_read( EXPORTING i_objectclass   = 'ZRT_TRAVEL_CD'
                                                             it_objectid     = objectids
                                                             is_read_options = VALUE #( only_headers = abap_true )
                                                   IMPORTING et_cdredadd_tab = headers ).
        CATCH cx_chdo_read_error.
          CONTINUE.
      ENDTRY.
      LOOP AT documents INTO DATA(document).
        APPEND VALUE #( %tky   = key-%tky
                        %param = VALUE #( ChangeNumber    = document-changenr
                                          ObjectId        = document-objectid
                                          UserName        = document-username
                                          TableName       = document-tabname
                                          FieldName       = document-fname
                                          ChangeIndicator = document-chngind
                                          OldValue        = document-f_old
                                          NewValue        = document-f_new ) ) TO result.
      ENDLOOP.
      LOOP AT later INTO DATA(future).
        APPEND VALUE #( %tky = key-%tky %param = VALUE #( ChangeNumber = future-changenr TableName = 'LATER' ) ) TO result.
      ENDLOOP.
      LOOP AT headers INTO DATA(header).
        APPEND VALUE #( %tky   = key-%tky
                        %param = VALUE #( ChangeNumber = header-changenr TableName = 'HEADER' FieldName = header-fname ) ) TO result.
      ENDLOOP.
    ENDLOOP.
  ENDMETHOD.
`,
        ],
      ]),
  };
}

let t: TestApp;

beforeAll(async () => {
  t = await writableApp(generatedVariant(changeDocumentsVariant()));
}, 180_000);

afterAll(async () => {
  await t?.close();
});

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.app.inject({ method, url: `${SERVICE}${path}`, headers: { ...JSON_HEADERS, ...headers }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const etagOf = async (path: string): Promise<string> => String((await call("GET", path)).body["@odata.etag"]);
const hex = (uuid: string): string => uuid.replace(/-/g, "").toUpperCase();

interface Header {
  objectclas: string;
  objectid: string;
  changenr: string;
  username: string;
  change_ind: string;
}
interface Item {
  changenr: string;
  tabname: string;
  tabkey: string;
  fname: string;
  ftext: string;
  chngind: string;
  value_old: string;
  value_new: string;
}

async function documents(objectId: string): Promise<Array<Header & { items: Item[] }>> {
  const headers = (await t.pglite.query<Header>(`SELECT objectclas, objectid, changenr, username, change_ind FROM rapt_change_document WHERE objectid = '${objectId}' ORDER BY changenr`)).rows;
  const items = (await t.pglite.query<Item>(`SELECT changenr, tabname, tabkey, fname, ftext, chngind, value_old, value_new FROM rapt_change_document_item WHERE objectid = '${objectId}' ORDER BY changenr, item_number`)).rows;
  return headers.map((h) => ({ ...h, items: items.filter((i) => i.changenr === h.changenr) }));
}

describe("RAP change documents (D119)", () => {
  it("creates the tables of the change documents", async () => {
    const tables = (await t.pglite.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'rapt_change_document%' ORDER BY 1")).rows;
    expect(tables.map((r) => r.table_name)).toEqual(["rapt_change_document", "rapt_change_document_item"]);
    expect(t.model.behaviors.find((b) => b.name === "ZRT_R_TRAVEL")?.entities.map((e) => e.changeDocuments)).toEqual([
      { kind: "master", object: "ZRT_TRAVEL_CD", logging: { create: "key", update: "data", delete: "key" }, fields: ["Description", "OverallStatus"] },
      { kind: "dependent", by: "_Travel", logging: { create: "data", update: "none", delete: "data" }, fields: ["BookingStatus"] },
    ]);
  });

  it("logs the old and new values of the relevant fields of an update, not the others", async () => {
    const changed = await call("PATCH", `Travel(${T1})`, { Description: "Paris, Rome and Naples", BeginDate: "2026-06-02" }, { "if-match": await etagOf(`Travel(${T1})`) });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const [document, ...others] = await documents(hex(T1));
    expect(others).toEqual([]);
    expect(document).toMatchObject({ objectclas: "ZRT_TRAVEL_CD", objectid: hex(T1), username: "DEVELOPER", change_ind: "U" });
    expect(document?.changenr).toMatch(/^\d{10}$/);
    expect(document?.items).toEqual([
      { changenr: document?.changenr, tabname: "ZRT_R_TRAVEL", tabkey: hex(T1), fname: "DESCRIPTION", ftext: "Description", chngind: "U", value_old: "Paris and Rome", value_new: "Paris, Rome and Naples" },
    ]);
    const header = (await t.pglite.query<{ udate: string; utime: string; utc: boolean }>(`SELECT to_char(udate, 'YYYY-MM-DD') AS udate, to_char(utime, 'HH24:MI') AS utime, utc FROM rapt_change_document WHERE changenr = '${document?.changenr ?? ""}'`)).rows[0];
    expect(header?.udate).toBe(new Date().toISOString().slice(0, 10));
    expect(header?.utc).toBe(false);
  });

  it("logs a change made by an action, and nothing when no relevant field changes", async () => {
    const before = (await documents(hex(T2))).length;
    expect((await call("PATCH", `Travel(${T2})`, { BeginDate: "2026-07-02" }, { "if-match": await etagOf(`Travel(${T2})`) })).status).toBe(200);
    expect((await documents(hex(T2))).length).toBe(before);
    // a booking change is not logged (update : none)
    expect((await call("PATCH", `Booking(${B4})`, { BookingStatus: "X" }, { "if-match": await etagOf(`Booking(${B4})`) })).status).toBe(200);
    expect((await documents(hex(T2))).length).toBe(before);

    const ns = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
    const accepted = await call("POST", `Travel(${T1})/${ns}.acceptTravel`, {}, { "if-match": await etagOf(`Travel(${T1})`) });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const last = (await documents(hex(T1))).at(-1);
    expect(last?.items.map((i) => [i.fname, i.chngind, i.value_old, i.value_new])).toEqual([["OVERALLSTATUS", "U", "O", "A"]]);
  });

  it("logs a deep create: the key of the master (create : key), the data of the dependent (create : data)", async () => {
    const created = await call("POST", "Travel", {
      TravelID: "00000042",
      AgencyID: "070001",
      CustomerID: "000010",
      BeginDate: "2026-09-01",
      EndDate: "2026-09-10",
      CurrencyCode: "EUR",
      Description: "Lisbon",
      _Booking: [{ BookingID: "0001", CarrierID: "TP", ConnectionID: "0100", FlightDate: "2026-09-01", FlightPrice: "200.00", CurrencyCode: "EUR", BookingStatus: "N" }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const travel = String(created.body["TravelUUID"]);
    const booking = (await call("GET", `Travel(${travel})/_Booking`)).body["value"] as Array<Record<string, unknown>>;
    const [document, ...others] = await documents(hex(travel));
    expect(others).toEqual([]);
    expect(document?.change_ind).toBe("I");
    expect(document?.items.map((i) => [i.tabname, i.tabkey, i.fname, i.chngind, i.value_old, i.value_new])).toEqual([
      ["ZRT_R_TRAVEL", hex(travel), "KEY", "I", "", ""],
      ["ZRT_R_BOOKING", hex(String(booking[0]?.["BookingUUID"])), "KEY", "I", "", ""],
      ["ZRT_R_BOOKING", hex(String(booking[0]?.["BookingUUID"])), "BOOKINGSTATUS", "J", "", "N"],
    ]);
  });

  it("logs a cascading delete: the key of the master (delete : key), the data of the dependents (delete : data)", async () => {
    expect((await call("DELETE", `Travel(${T2})`, undefined, { "if-match": await etagOf(`Travel(${T2})`) })).status).toBe(204);
    const document = (await documents(hex(T2))).at(-1);
    expect(document?.change_ind).toBe("D");
    expect(document?.items.map((i) => [i.tabname, i.tabkey, i.fname, i.chngind, i.value_old, i.value_new])).toEqual([
      ["ZRT_R_TRAVEL", hex(T2), "KEY", "D", "", ""],
      ["ZRT_R_BOOKING", hex(B4), "KEY", "D", "", ""],
      ["ZRT_R_BOOKING", hex(B4), "BOOKINGSTATUS", "E", "X", ""],
    ]);
  });

  it("reads the change documents with cl_chdo_read_tools", async () => {
    const ns = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
    const read = await call("GET", `Travel(${T1})/${ns}.changeDocs()`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    const all = read.body["value"] as Array<Record<string, unknown>>;
    const rows = all.filter((r) => r["TableName"] !== "HEADER");
    expect(rows.map((r) => [r["TableName"], r["FieldName"], r["ChangeIndicator"], r["OldValue"], r["NewValue"]])).toEqual([
      ["ZRT_R_TRAVEL", "DESCRIPTION", "U", "Paris and Rome", "Paris, Rome and Naples"],
      ["ZRT_R_TRAVEL", "OVERALLSTATUS", "U", "O", "A"],
    ]);
    expect(rows.every((r) => r["ObjectId"] === hex(T1) && r["UserName"] === "DEVELOPER")).toBe(true);
    // the period and the headers only, filtered by the database: one header per change number
    const headers = all.filter((r) => r["TableName"] === "HEADER");
    expect(headers.map((r) => r["ChangeNumber"])).toEqual([...new Set(rows.map((r) => r["ChangeNumber"]))]);
    expect(headers.every((r) => r["FieldName"] === "")).toBe(true);
    // B1 is a booking of T1: its key is not an object id of the change document object
    expect((await documents(hex(B1))).length).toBe(0);
  });
});
