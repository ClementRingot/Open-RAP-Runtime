/**
 * CURRENCY_CONVERSION and UNIT_CONVERSION in the ABAP SQL of the behavior pools (D236), on the same
 * reference data as in the CDS views (D232).
 */

import { describe, expect, it } from "vitest";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

const CLASS = `CLASS zrt_cl_conv DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_conv IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_CONV");

const TESTS = `CLASS ltc_conv DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    DATA today TYPE d VALUE '20260201'.
    METHODS setup.
    METHODS currencies FOR TESTING.
    METHODS no_rate FOR TESTING.
    METHODS condition FOR TESTING.
    METHODS units FOR TESTING.
    METHODS into_table FOR TESTING.
ENDCLASS.
CLASS ltc_conv IMPLEMENTATION.
  METHOD setup.
    DATA t TYPE zrt_travel.
    t-travel_uuid = 'F0000000000000000000000000000001'.
    t-travel_id = '99999921'.
    t-currency_code = 'USD'.
    t-begin_date = '20260130'.
    t-booking_fee = '100.15'.
    INSERT zrt_travel FROM @t.
  ENDMETHOD.
  METHOD currencies.
    DATA target TYPE zrt_travel-currency_code VALUE 'EUR'.
    DATA a TYPE zrt_travel-booking_fee. DATA b TYPE zrt_travel-booking_fee. DATA c TYPE zrt_travel-booking_fee.
    SELECT SINGLE FROM zrt_travel
      FIELDS currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = @target, exchange_rate_date = @today ) AS a,
             currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = 'JPY', exchange_rate_date = begin_date, exchange_rate_type = 'M', round = 'X',
                                  on_error = @sql_currency_conversion=>c_on_error-fail ) AS b,
             currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = 'JPY', exchange_rate_date = @( cl_abap_context_info=>get_system_date( ) ), round = ' ' ) AS c
      WHERE travel_id = '99999921' INTO ( @a, @b, @c ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b };{ c }| exp = '90.14;15578.00;15578.00' ).
  ENDMETHOD.
  METHOD no_rate.
    DATA message TYPE string.
    DATA fee TYPE zrt_travel-booking_fee VALUE '7.00'.
    TRY.
        SELECT SINGLE FROM zrt_travel FIELDS currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = 'CHF', exchange_rate_date = @today ) AS fee
          WHERE travel_id = '99999921' INTO @fee.
      CATCH cx_sy_open_sql_db INTO DATA(error).
        message = error->sqlmsg.
    ENDTRY.
    cl_abap_unit_assert=>assert_char_cp( act = message exp = '*no exchange rate*' ).
    SELECT SINGLE FROM zrt_travel FIELDS currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = 'CHF', exchange_rate_date = @today,
        on_error = @sql_currency_conversion=>c_on_error-set_to_null ) AS fee WHERE travel_id = '99999921' INTO @fee.
    cl_abap_unit_assert=>assert_initial( fee ).
  ENDMETHOD.
  METHOD condition.
    DATA id TYPE zrt_travel-travel_id.
    SELECT SINGLE FROM zrt_travel FIELDS travel_id
      WHERE travel_id = '99999921' AND currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = 'EUR', exchange_rate_date = begin_date ) < 95 INTO @id.
    cl_abap_unit_assert=>assert_equals( act = id exp = '99999921' ).
  ENDMETHOD.
  METHOD units.
    DATA unit TYPE c LENGTH 3 VALUE 'KG'.
    DATA a TYPE p LENGTH 10 DECIMALS 3. DATA b TYPE p LENGTH 10 DECIMALS 3.
    SELECT SINGLE FROM zrt_travel
      FIELDS unit_conversion( quantity = booking_fee, source_unit = 'G', target_unit = @unit ) AS a,
             unit_conversion( quantity = booking_fee, source_unit = 'M', target_unit = @unit, on_error = @sql_unit_conversion=>c_on_error-keep_unconverted ) AS b
      WHERE travel_id = '99999921' INTO ( @a, @b ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b }| exp = '0.100;100.150' ).
  ENDMETHOD.
  METHOD into_table.
    TYPES: BEGIN OF ty_row, travel_id TYPE zrt_travel-travel_id, euro TYPE zrt_travel-booking_fee, END OF ty_row.
    DATA rows TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    SELECT FROM zrt_travel
      FIELDS travel_id, currency_conversion( amount = booking_fee, source_currency = currency_code, target_currency = 'EUR', exchange_rate_date = @today ) AS euro
      WHERE travel_id = '99999921' INTO TABLE @rows.
    cl_abap_unit_assert=>assert_equals( act = |{ rows[ 1 ]-euro }| exp = '90.14' ).
  ENDMETHOD.
ENDCLASS.
`;

const RATES = `INSERT INTO rapt_exchrate (kurst, fcurr, tcurr, gdatu, ukurs, ffact, tfact) VALUES
  ('M', 'USD', 'EUR', '2020-01-01', 0.90, 1, 1), ('M', 'USD', 'JPY', '2020-01-01', 155.55, 1, 1) ON CONFLICT DO NOTHING;
`;

describe("the conversions of ABAP SQL (D236)", () => {
  it("converts currencies and units in the select list and in a condition", async () => {
    const fixture = await generatedVariant({ "zrt_cl_conv.clas.abap": CLASS, "zrt_cl_conv.clas.xml": XML, "zrt_cl_conv.clas.testclasses.abap": TESTS, "../rapt/seed.sql": RATES }, { tests: true });
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests).toHaveLength(5);
  });
});
