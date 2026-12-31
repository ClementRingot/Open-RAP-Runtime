/**
 * More of the CDS view entities: the functions of strings, dates and time stamps (D220), the
 * constants of an enumerated type and the CAST to it (D222), right outer and cross joins (D223), and
 * a table with an included structure (D221).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { edit, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const lf = (content: string): string => content.replace(/\r\n/g, "\n");

const FUNCTIONS = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Functions
  as select from zrt_travel
{
  key travel_uuid as TravelUUID,
      travel_id as TravelID,
      instr( description, 'Berlin' ) as Found,
      lpad( currency_code, 5, '*' ) as PaddedLeft,
      rpad( currency_code, 5, '*' ) as PaddedRight,
      dats_is_valid( begin_date ) as ValidDate,
      dats_add_months( begin_date, 1, 'NULL' ) as NextMonth,
      dats_add_months( cast( '20260131' as abap.dats ), 1, 'FAIL' ) as EndOfMonth,
      tstmp_is_valid( created_at ) as ValidStamp,
      tstmp_seconds_between( cast( '20260130120000' as abap.dec( 15, 0 ) ), cast( '20260130120100' as abap.dec( 15, 0 ) ), 'FAIL' ) as Seconds,
      tstmp_seconds_between( cast( '20261330120000' as abap.dec( 15, 0 ) ), cast( '20260130120100' as abap.dec( 15, 0 ) ), 'INITIAL' ) as NoSeconds,
      tstmp_to_dats( cast( '20260701230000' as abap.dec( 15, 0 ) ), cast( 'CET' as abap.char( 6 ) ), $session.client, 'NULL' ) as LocalDate,
      tstmp_to_tims( cast( '20260701230000' as abap.dec( 15, 0 ) ), cast( 'CET' as abap.char( 6 ) ), $session.client, 'NULL' ) as LocalTime,
      tstmp_to_dst( cast( '20260701230000' as abap.dec( 15, 0 ) ), cast( 'CET' as abap.char( 6 ) ), $session.client, 'NULL' ) as Summer,
      dats_tims_to_tstmp( cast( '20260130' as abap.dats ), cast( '010000' as abap.tims ), cast( 'CET' as abap.char( 6 ) ), $session.client, 'NULL' ) as Stamp,
      tstmp_add_seconds( cast( '20260130120000' as abap.dec( 15, 0 ) ), cast( 90 as abap.dec( 15, 0 ) ), 'NULL' ) as Later,
      tstmp_to_dats( tstmp_current_utctimestamp( ), abap_system_timezone( $session.client, 'NULL' ), $session.client, 'NULL' ) as Today,
      case when cast( overall_status as ZRT_STATE ) = ZRT_STATE.#ACCEPTED then ZRT_STATE.#OPEN else ZRT_STATE.#NONE end as Turned
}
`;

const RIGHT = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Right
  as select from zrt_travel as t
    right outer join zrt_booking as b on b.parent_uuid = t.travel_uuid and t.overall_status = 'A'
{
  key b.booking_uuid as BookingUUID,
      t.travel_id    as TravelID
}
`;

const CROSS = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Cross
  as select from zrt_travel as t
    cross join zrt_booking as b
{
  key t.travel_uuid  as TravelUUID,
  key b.booking_uuid as BookingUUID,
      b.booking_id   as BookingID
}
`;

const STATE = `@EndUserText.label: 'State'
define type ZRT_STATE : abap.char(1) enum
{
  NONE = initial;
  OPEN = 'O';
  ACCEPTED = 'A';
}
`;

const field = (name: string, type: string): string => `    <DD03P>\n     <FIELDNAME>${name}</FIELDNAME>\n     ${type}\n    </DD03P>\n`;
const tabl = (name: string, tableClass: string, fields: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_TABL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD02V><TABNAME>${name}</TABNAME><DDLANGUAGE>E</DDLANGUAGE><TABCLASS>${tableClass}</TABCLASS><DDTEXT>${name}</DDTEXT></DD02V>
   <DD03P_TABLE>
${fields}   </DD03P_TABLE>
  </asx:values>
 </asx:abap>
</abapGit>
`;
const CUKY = "<DATATYPE>CUKY</DATATYPE><LENG>000005</LENG>";
const AMOUNT = "<REFTABLE>ZRT_S_PRICE</REFTABLE><REFFIELD>CURRENCY</REFFIELD><DATATYPE>CURR</DATATYPE><LENG>000015</LENG><DECIMALS>000002</DECIMALS>";
const include = (suffix: string, structure: string): string => field(suffix === "" ? ".INCLUDE" : `.INCLU-${suffix}`, `<PRECFIELD>${structure}</PRECFIELD><COMPTYPE>S</COMPTYPE>`);

const TARIFF = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Tariff
  as select from zrt_tariff
{
  key tariff_id  as TariffID,
      @Semantics.amount.currencyCode: 'CurrencyLow'
      amount_low as AmountLow,
      currency_low as CurrencyLow,
      note as Note
}
`;

let test: TestApp;

const get = async (url: string): Promise<Array<Record<string, unknown>>> => {
  const response = await test.app.inject({ method: "GET", url: `${SERVICE}${url}` });
  expect(response.statusCode, response.body).toBe(200);
  return (JSON.parse(response.body) as { value: Array<Record<string, unknown>> }).value;
};

beforeAll(async () => {
  test = await writableApp(
    generatedVariant({
      "zrt_i_functions.ddls.asddls": FUNCTIONS,
      "zrt_i_right.ddls.asddls": RIGHT,
      "zrt_i_cross.ddls.asddls": CROSS,
      "zrt_state.drty.acds": STATE,
      "zrt_i_tariff.ddls.asddls": TARIFF,
      "zrt_s_price.tabl.xml": tabl("ZRT_S_PRICE", "INTTAB", field("AMOUNT", AMOUNT) + field("CURRENCY", CUKY)),
      "zrt_s_note.tabl.xml": tabl("ZRT_S_NOTE", "INTTAB", field("NOTE", "<DATATYPE>CHAR</DATATYPE><LENG>000010</LENG>")),
      "zrt_tariff.tabl.xml": tabl("ZRT_TARIFF", "TRANSP", field("CLIENT", "<KEYFLAG>X</KEYFLAG><DATATYPE>CLNT</DATATYPE><LENG>000003</LENG>") + field("TARIFF_ID", "<KEYFLAG>X</KEYFLAG><DATATYPE>NUMC</DATATYPE><LENG>000004</LENG>") + include("_LOW", "ZRT_S_PRICE") + include("_HIGH", "ZRT_S_PRICE") + include("", "ZRT_S_NOTE")),
      "zrt_ui_travel.srvd.srvdsrv": (c) =>
        edit(lf(c), [["  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Functions as Functions;\n  expose ZRT_I_Right as RightJoin;\n  expose ZRT_I_Cross as CrossJoin;\n  expose ZRT_I_Tariff as Tariff;"]]),
    }),
  );
}, 180_000);

afterAll(async () => {
  await test?.close();
});

describe("the SQL functions of a view entity (D220)", () => {
  it("computes strings, dates and time stamps as the ABAP documentation says", async () => {
    const [row] = await get("Functions?$filter=TravelID eq '00000002'");
    expect(row).toMatchObject({
      Found: 18, PaddedLeft: "**USD", PaddedRight: "USD**", ValidDate: 1, EndOfMonth: "2026-02-28", ValidStamp: 1, Seconds: 60, NoSeconds: 0,
      LocalDate: "2026-07-02", LocalTime: "01:00:00", Summer: "X", Stamp: 20260130000000, Later: 20260130120130, Today: new Date().toISOString().slice(0, 10),
    });
  });
});

describe("the enumerated types in a view entity (D222)", () => {
  it("casts to an enumerated type and reads its constants", async () => {
    const [accepted] = await get("Functions?$filter=TravelID eq '00000002'&$select=Turned");
    expect(accepted).toMatchObject({ Turned: "O" });
  });
});

describe("right outer and cross joins (D223)", () => {
  it("keeps the rows of the right source without a match", async () => {
    const bookings = await get("Booking?$select=BookingUUID");
    const rows = await get("RightJoin");
    expect(rows).toHaveLength(bookings.length);
    expect(new Set(rows.map((r) => r["TravelID"]))).toContain("00000000");
  });

  it("combines every row of a cross join", async () => {
    const [travels, bookings, rows] = [await get("Travel?$select=TravelUUID"), await get("Booking?$select=BookingUUID"), await get("CrossJoin")];
    expect(rows).toHaveLength(travels.length * bookings.length);
  });
});

describe("a table with included structures (D221)", () => {
  it("has the fields of the structures, with the suffix of the include, and their references", async () => {
    const table = test.model.tables.find((t) => t.name === "zrt_tariff");
    expect(table?.columns.map((c) => c.name)).toEqual(["client", "tariff_id", "amount_low", "currency_low", "amount_high", "currency_high", "note"]);
    expect(table?.columns[2]?.reference).toEqual({ table: "zrt_tariff", field: "currency_low" });
    expect(await get("Tariff")).toEqual([]);
  });
});
