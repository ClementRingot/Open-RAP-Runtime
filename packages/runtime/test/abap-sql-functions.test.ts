/**
 * ABAP SQL (decisions D216 to D218), in the test classes `rapt test` runs: the errors of the
 * database as CX_SY_OPEN_SQL_DB, the SQL functions of ABAP SQL, the exact values of UPDATE … SET.
 */

import { describe, expect, it } from "vitest";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

const CLASS = `CLASS zrt_cl_sql DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_sql IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_SQL");

const TESTS = `CLASS ltc_sql DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    METHODS setup.
    METHODS strings FOR TESTING.
    METHODS division FOR TESTING.
    METHODS dates FOR TESTING.
    METHODS time_stamps FOR TESTING.
    METHODS in_a_condition FOR TESTING.
    METHODS duplicate_keys FOR TESTING.
    METHODS exact_update FOR TESTING.
    METHODS division_by_zero FOR TESTING.
    METHODS casts FOR TESTING.
    METHODS locate FOR TESTING.
    METHODS host_variables FOR TESTING.
    METHODS aggregates FOR TESTING.
    METHODS time_zones FOR TESTING.
    METHODS on_error FOR TESTING.
    METHODS negative_amount FOR TESTING.
    METHODS update_overflow FOR TESTING.
ENDCLASS.
CLASS ltc_sql IMPLEMENTATION.
  METHOD setup.
    DATA t TYPE zrt_travel.
    t-travel_uuid = 'F0000000000000000000000000000001'.
    t-travel_id = '99999921'.
    t-description = 'Hello world'.
    t-currency_code = 'EUR'.
    t-begin_date = '20260130'.
    t-end_date = '20260215'.
    t-booking_fee = '100.00'.
    t-total_price = '33.10'.
    t-created_at = '20260130120000.1234560'.
    INSERT zrt_travel FROM @t.
  ENDMETHOD.
  METHOD strings.
    DATA a TYPE string. DATA b TYPE string. DATA c TYPE string. DATA n TYPE i. DATA d TYPE string.
    SELECT SINGLE concat( currency_code, description ), concat_with_space( currency_code, description, 2 ), upper( description ), length( description ), lpad( currency_code, 5, '*' )
      FROM zrt_travel WHERE travel_id = '99999921' INTO ( @a, @b, @c, @n, @d ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b };{ c };{ n };{ d }| exp = 'EURHello world;EUR  Hello world;HELLO WORLD;11;**EUR' ).
    SELECT SINGLE instr( description, 'world' ), substring( description, 1, 5 ), left( description, 2 ), replace( description, 'l', 'L' ), initcap( description )
      FROM zrt_travel WHERE travel_id = '99999921' INTO ( @n, @a, @b, @c, @d ).
    cl_abap_unit_assert=>assert_equals( act = |{ n };{ a };{ b };{ c };{ d }| exp = '7;Hello;He;HeLLo worLd;Hello World' ).
  ENDMETHOD.
  METHOD division.
    DATA p TYPE p LENGTH 10 DECIMALS 3. DATA q TYPE i. DATA r TYPE i.
    SELECT SINGLE division( booking_fee, 3, 3 ), div( 7, 2 ), mod( 7, 2 ) FROM zrt_travel WHERE travel_id = '99999921' INTO ( @p, @q, @r ).
    cl_abap_unit_assert=>assert_equals( act = |{ p };{ q };{ r }| exp = '33.333;3;1' ).
  ENDMETHOD.
  METHOD dates.
    DATA n TYPE i. DATA d TYPE d. DATA e TYPE d. DATA v TYPE i.
    SELECT SINGLE dats_days_between( begin_date, end_date ), dats_add_days( begin_date, 3 ), dats_add_months( begin_date, 1 ), dats_is_valid( begin_date ) FROM zrt_travel WHERE travel_id = '99999921' INTO ( @n, @d, @e, @v ).
    cl_abap_unit_assert=>assert_equals( act = |{ n };{ d };{ e };{ v }| exp = '16;20260202;20260228;1' ).
  ENDMETHOD.
  METHOD time_stamps.
    DATA n TYPE i. DATA d TYPE timestamp.
    SELECT SINGLE tstmp_seconds_between( tstmp1 = CAST( '20260130120000' AS DEC( 15,0 ) ), tstmp2 = CAST( '20260130120100' AS DEC( 15,0 ) ) ) FROM zrt_travel WHERE travel_id = '99999921' INTO @n.
    cl_abap_unit_assert=>assert_equals( act = n exp = 60 ).
  ENDMETHOD.
  METHOD in_a_condition.
    SELECT travel_id FROM zrt_travel WHERE upper( description ) = 'HELLO WORLD' AND dats_days_between( begin_date, end_date ) > 10 INTO TABLE @DATA(t).
    cl_abap_unit_assert=>assert_equals( act = lines( t ) exp = 1 ).
  ENDMETHOD.
  METHOD duplicate_keys.
    DATA caught TYPE abap_bool.
    DATA t TYPE STANDARD TABLE OF zrt_travel.
    SELECT * FROM zrt_travel WHERE travel_id = '99999921' INTO TABLE @t.
    TRY.
        INSERT zrt_travel FROM TABLE @t.
      CATCH cx_sy_open_sql_db INTO DATA(x).
        caught = abap_true.
    ENDTRY.
    cl_abap_unit_assert=>assert_true( caught ).
  ENDMETHOD.
  METHOD exact_update.
    DATA a TYPE zrt_travel-created_at VALUE '20260130120000.1234560'.
    DATA b TYPE zrt_travel-created_at.
    UPDATE zrt_travel SET created_at = @a, description = 'x' WHERE travel_id = '99999921'.
    SELECT SINGLE created_at FROM zrt_travel WHERE travel_id = '99999921' INTO @b.
    cl_abap_unit_assert=>assert_equals( act = b exp = a ).
  ENDMETHOD.
  METHOD division_by_zero.
    DATA caught TYPE abap_bool. DATA p TYPE i.
    TRY.
        SELECT SINGLE div( 7, length( description ) - 11 ) FROM zrt_travel WHERE travel_id = '99999921' INTO @p.
      CATCH cx_sy_open_sql_db.
        caught = abap_true.
    ENDTRY.
    cl_abap_unit_assert=>assert_true( caught ).
  ENDMETHOD.
  METHOD casts.
    DATA s TYPE string.
    DATA: BEGIN OF r, n TYPE i, c TYPE c LENGTH 1, z TYPE string, END OF r.
    SELECT SINGLE CAST( travel_id AS INT4 ) AS n, CASE WHEN booking_fee > 50 THEN 'A' ELSE 'B' END AS c, coalesce( description, 'z' ) AS z FROM zrt_travel WHERE travel_id = '99999921' INTO @r.
    s = |{ r-n };{ r-c }|.
    cl_abap_unit_assert=>assert_equals( act = s exp = '99999921;A' ).
  ENDMETHOD.
  METHOD locate.
    DATA a TYPE i. DATA b TYPE i. DATA c TYPE i. DATA d TYPE i.
    SELECT SINGLE locate( description, 'l' ), locate( description, 'l', 5 ), locate( description, 'l', -1 ), locate( description, 'l', 1, 2 )
      FROM zrt_travel WHERE travel_id = '99999921' INTO ( @a, @b, @c, @d ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b };{ c };{ d }| exp = '3;10;10;4' ).
  ENDMETHOD.
  METHOD host_variables.
    DATA rate TYPE p LENGTH 5 DECIMALS 2 VALUE '-1.50'.
    DATA: BEGIN OF limit, high TYPE i VALUE 50, END OF limit.
    DATA quote TYPE string VALUE \`it's\`.
    DATA a TYPE p LENGTH 10 DECIMALS 2. DATA b TYPE string. DATA c TYPE string.
    SELECT SINGLE FROM zrt_travel FIELDS booking_fee * @rate, CASE WHEN booking_fee > @limit-high THEN 'high' ELSE 'low' END, concat( @quote, @( |{ limit-high }| ) )
      WHERE travel_id = '99999921' INTO ( @a, @b, @c ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b };{ c }| exp = \`-150.00;high;it's50\` ).
  ENDMETHOD.
  METHOD aggregates.
    DATA a TYPE zrt_travel-booking_fee. DATA b TYPE zrt_travel-total_price. DATA n TYPE i.
    SELECT FROM zrt_travel FIELDS MAX( booking_fee ), MAX( total_price ), COUNT( * ) WHERE travel_id = '99999921' INTO ( @a, @b, @n ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b };{ n }| exp = '100.00;33.10;1' ).
  ENDMETHOD.
  METHOD time_zones.
    DATA zone TYPE c LENGTH 6 VALUE 'CET'.
    DATA day TYPE d. DATA time TYPE t. DATA summer TYPE c LENGTH 1. DATA back TYPE timestamp.
    SELECT SINGLE tstmp_to_dats( tstmp = CAST( '20260701230000' AS DEC( 15,0 ) ), tzone = @zone ), tstmp_to_tims( tstmp = CAST( '20260701230000' AS DEC( 15,0 ) ), tzone = @zone ),
                  tstmp_to_dst( tstmp = CAST( '20260701230000' AS DEC( 15,0 ) ), tzone = @zone ), dats_tims_to_tstmp( date = begin_date, time = '010000', tzone = @zone )
      FROM zrt_travel WHERE travel_id = '99999921' INTO ( @day, @time, @summer, @back ).
    cl_abap_unit_assert=>assert_equals( act = |{ day };{ time };{ summer };{ back }| exp = '20260702;010000;X;20260130000000' ).
  ENDMETHOD.
  METHOD on_error.
    DATA n TYPE i VALUE 5.
    DATA text TYPE string.
    SELECT SINGLE tstmp_seconds_between( tstmp1 = CAST( '20261330120000' AS DEC( 15,0 ) ), tstmp2 = CAST( '20260130120100' AS DEC( 15,0 ) ), on_error = @sql_tstmp_seconds_between=>set_to_null )
      FROM zrt_travel WHERE travel_id = '99999921' INTO @n.
    cl_abap_unit_assert=>assert_equals( act = n exp = 0 ).
    TRY.
        SELECT SINGLE tstmp_seconds_between( tstmp1 = CAST( '20261330120000' AS DEC( 15,0 ) ), tstmp2 = CAST( '20260130120100' AS DEC( 15,0 ) ) )
          FROM zrt_travel WHERE travel_id = '99999921' INTO @n.
      CATCH cx_sy_sql_error INTO DATA(error).
        text = |{ error->sqlmsg };{ error->get_text( ) }|.
    ENDTRY.
    cl_abap_unit_assert=>assert_equals( act = text exp = 'TSTMP_SECONDS_BETWEEN: invalid time stamp;TSTMP_SECONDS_BETWEEN: invalid time stamp' ).
  ENDMETHOD.
  METHOD negative_amount.
    DATA: BEGIN OF row, fee TYPE zrt_travel-booking_fee VALUE '-12345678901234.56', END OF row.
    DATA fee TYPE zrt_travel-booking_fee.
    UPDATE zrt_travel SET booking_fee = @row-fee, description = @( |{ 'a' }b| ) WHERE travel_id = '99999921'.
    SELECT SINGLE booking_fee FROM zrt_travel WHERE travel_id = '99999921' INTO @fee.
    cl_abap_unit_assert=>assert_equals( act = fee exp = row-fee ).
  ENDMETHOD.
  METHOD update_overflow.
    DATA message TYPE string.
    DATA fee TYPE zrt_travel-booking_fee VALUE '99999999999999.99'.
    UPDATE zrt_travel SET booking_fee = @fee WHERE travel_id = '99999921'.
    TRY.
        UPDATE zrt_travel SET booking_fee = booking_fee + @fee WHERE travel_id = '99999921'.
      CATCH cx_sy_open_sql_db INTO DATA(error).
        message = error->sqlmsg.
    ENDTRY.
    cl_abap_unit_assert=>assert_not_initial( message ).
    " the LUW goes on
    SELECT SINGLE FROM zrt_travel FIELDS description WHERE travel_id = '99999921' INTO @DATA(description).
    cl_abap_unit_assert=>assert_equals( act = description exp = 'Hello world' ).
  ENDMETHOD.
ENDCLASS.
`;

describe("ABAP SQL", () => {
  it("raises the errors of the database, runs the SQL functions of ABAP SQL and writes exact values", async () => {
    const fixture = await generatedVariant({ "zrt_cl_sql.clas.abap": CLASS, "zrt_cl_sql.clas.xml": XML, "zrt_cl_sql.clas.testclasses.abap": TESTS }, { tests: true });
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests).toHaveLength(16);
  });
});
