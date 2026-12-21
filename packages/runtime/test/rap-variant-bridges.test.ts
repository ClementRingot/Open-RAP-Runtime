/**
 * The bridges of ABAP syntax abaplint does not know yet (decision D180), run in a behavior pool: an
 * action of a variant of the reference BO uses DELETE DUPLICATES (9.19), a data object as a
 * condition (9.19), Boolean value expressions (9.21) and the built-in functions of 9.15 and 9.16,
 * then writes what it computed in the description of the travel.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { edit, generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";

const DEFINITIONS = `
    METHODS inspect FOR MODIFY
      IMPORTING keys FOR ACTION Travel~inspect RESULT result.
ENDCLASS.`;

const IMPLEMENTATIONS = `
  METHOD inspect.
    TYPES: BEGIN OF ty_row,
             carrier TYPE c LENGTH 3,
             connid  TYPE n LENGTH 4,
             price   TYPE i,
           END OF ty_row.
    DATA rows TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA keyed TYPE STANDARD TABLE OF ty_row WITH NON-UNIQUE KEY carrier.
    DATA numbers TYPE STANDARD TABLE OF i WITH EMPTY KEY.
    DATA flag TYPE abap_boolean.
    DATA count TYPE i VALUE 3.
    DATA half TYPE f VALUE '0.5'.
    DATA rounded TYPE p LENGTH 8 DECIMALS 4.
    DATA out TYPE string.

    rows = VALUE #( ( carrier = 'LH' connid = '0400' price = 1 ) ( carrier = 'AA' connid = '0017' price = 2 )
                    ( carrier = 'LH' connid = '0400' price = 3 ) ( carrier = 'LH' connid = '0401' price = 4 ) ).
    keyed = rows.
    DELETE DUPLICATES FROM rows COMPARING carrier connid.
    out = |{ sy-subrc }:{ REDUCE string( INIT s = \`\` FOR r IN rows NEXT s = s && r-price ) }|.
    DELETE DUPLICATES FROM keyed.
    out = |{ out };{ REDUCE string( INIT s = \`\` FOR r IN keyed NEXT s = s && r-price ) }|.
    numbers = VALUE #( ( 3 ) ( 1 ) ( 3 ) ( 2 ) ( 1 ) ).
    DELETE DUPLICATES FROM numbers COMPARING table_line.
    out = |{ out };{ REDUCE string( INIT s = \`\` FOR n IN numbers NEXT s = s && n ) }|.
    DELETE DUPLICATES FROM numbers COMPARING ALL FIELDS.
    out = |{ out };{ sy-subrc }|.

    IF count AND flag IS INITIAL.
      out = |{ out };if|.
    ENDIF.
    flag = count > 2.
    out = |{ out };{ flag }|.
    flag = count > 5 OR rows IS INITIAL.
    out = |{ out };{ COND string( WHEN flag THEN \`t\` ELSE \`f\` ) }{ xsdbool( count ) }|.

    out = |{ out };{ CONV i( factorial( 5 ) ) };{ CONV i( binomial( n = 5 k = 2 ) ) };{ CONV i( gamma( 5 ) ) }|.
    rounded = erf( half ).
    out = |{ out };{ rounded }|.
    rounded = gamma_lower( arg = 2 limit = 1 ).
    out = |{ out };{ rounded }|.
    TRY.
        rounded = factorial( 171 ).
      CATCH cx_sy_arithmetic_overflow.
        out = |{ out };overflow|.
    ENDTRY.

    MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( FOR key IN keys ( %tky = key-%tky Description = out ) ).

    READ ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        ALL FIELDS WITH CORRESPONDING #( keys )
      RESULT DATA(travels).
    result = VALUE #( FOR t IN travels ( %tky = t-%tky %param = t ) ).
  ENDMETHOD.

ENDCLASS.

CLASS lhc_booking DEFINITION`;

let t: TestApp;

beforeAll(async () => {
  t = await writableApp(
    generatedVariant({
      "zrt_r_travel.bdef.asbdef": (c) => edit(c, [["  internal action reCalcTotalPrice;", "  internal action reCalcTotalPrice;\n  action inspect result [1] $self;"]]),
      "zrt_c_travel.bdef.asbdef": (c) => edit(c, [["  use action copyTravel;", "  use action copyTravel;\n  use action inspect;"]]),
      [ABP]: (c) => {
        const first = c.indexOf("ENDCLASS.");
        const withDefinitions = `${c.slice(0, first)}${DEFINITIONS.trimStart()}${c.slice(first + "ENDCLASS.".length)}`;
        return edit(withDefinitions, [["ENDCLASS.\n\nCLASS lhc_booking DEFINITION", IMPLEMENTATIONS.trimStart()]]);
      },
    }),
  );
}, 180_000);

afterAll(async () => {
  await t?.close();
});

describe("bridges of newer ABAP syntax in a behavior pool (D180)", () => {
  it("runs DELETE DUPLICATES, data objects as conditions, Boolean values and the built-in functions", async () => {
    const response = await t.app.inject({
      method: "POST",
      url: `${SERVICE}Travel(${T1})/${NS}.inspect`,
      headers: { "content-type": "application/json", accept: "application/json;odata.metadata=minimal", "if-match": "*" },
      payload: "{}",
    });
    expect(response.statusCode, response.body).toBe(200);
    const description = String((JSON.parse(response.body) as Record<string, unknown>)["Description"]);
    expect(description.split(";")).toEqual(["0:124", "12", "312", "4", "if", "X", "fX", "120", "10", "24", "0.5205", "0.2642", "overflow"]);
  });
});
