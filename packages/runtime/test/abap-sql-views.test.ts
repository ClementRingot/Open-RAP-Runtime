/**
 * ABAP SQL on the CDS views of the project: a view only ABAP reads (D225), the actual parameters
 * of a parameterized view and OFFSET (D224).
 */

import { describe, expect, it } from "vitest";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

const CLASS = `CLASS zrt_cl_views DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_views IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_VIEWS");

const INTERNAL = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Internal
  as select from zrt_travel
{
  key travel_uuid as TravelUUID,
      travel_id as TravelID,
      upper( description ) as Text
}
`;

const BY_STATUS = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_ByStatus
  with parameters
    p_status : abap.char(1),
    p_from   : abap.dats,
    @Environment.systemField: #SYSTEM_DATE
    p_today  : abap.dats
  as select from zrt_travel
{
  key travel_uuid as TravelUUID,
      travel_id as TravelID,
      $parameters.p_today as Today
}
where overall_status = $parameters.p_status and begin_date >= $parameters.p_from
`;

/** A parameterized view that reads another one with its own parameter. */
const NESTED = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Nested
  with parameters
    p_state : abap.char(1)
  as select from ZRT_I_ByStatus( p_status: $parameters.p_state, p_from: '20260101' )
{
  key TravelUUID,
      TravelID
}
`;

const TESTS = `CLASS ltc_views DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    METHODS setup.
    METHODS internal_view FOR TESTING.
    METHODS parameters FOR TESTING.
    METHODS nested_parameters FOR TESTING.
    METHODS joined_parameters FOR TESTING.
    METHODS offset FOR TESTING.
ENDCLASS.
CLASS ltc_views IMPLEMENTATION.
  METHOD setup.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    travels = VALUE #( currency_code = 'EUR'
      ( travel_uuid = 'F0000000000000000000000000000001' travel_id = '99999921' description = 'one' overall_status = 'O' begin_date = '20260130' )
      ( travel_uuid = 'F0000000000000000000000000000002' travel_id = '99999922' description = 'two' overall_status = 'A' begin_date = '20260130' )
      ( travel_uuid = 'F0000000000000000000000000000003' travel_id = '99999923' description = 'three' overall_status = 'A' begin_date = '20250130' ) ).
    INSERT zrt_travel FROM TABLE @travels.
  ENDMETHOD.
  METHOD internal_view.
    DATA rows TYPE STANDARD TABLE OF zrt_i_internal WITH EMPTY KEY.
    SELECT * FROM zrt_i_internal WHERE TravelID = '99999922' INTO TABLE @rows.
    cl_abap_unit_assert=>assert_equals( act = rows[ 1 ]-text exp = 'TWO' ).
  ENDMETHOD.
  METHOD parameters.
    DATA status TYPE zrt_travel-overall_status VALUE 'A'.
    DATA(today) = cl_abap_context_info=>get_system_date( ).
    SELECT FROM zrt_i_bystatus( p_status = @status, p_from = '20260101' ) AS v FIELDS v~TravelID, v~Today INTO TABLE @DATA(rows).
    cl_abap_unit_assert=>assert_equals( act = lines( rows ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = rows[ 1 ]-travelid exp = '99999922' ).
    cl_abap_unit_assert=>assert_equals( act = rows[ 1 ]-today exp = today ).
    SELECT TravelID FROM zrt_i_bystatus( p_status = 'A', p_from = '20250101', p_today = '20260704' ) ORDER BY TravelID INTO TABLE @DATA(more).
    cl_abap_unit_assert=>assert_equals( act = lines( more ) exp = 2 ).
  ENDMETHOD.
  METHOD nested_parameters.
    SELECT TravelID FROM zrt_i_nested( p_state = 'O' ) INTO TABLE @DATA(rows).
    cl_abap_unit_assert=>assert_equals( act = lines( rows ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = rows[ 1 ]-travelid exp = '99999921' ).
  ENDMETHOD.
  METHOD joined_parameters.
    SELECT t~travel_id FROM zrt_travel AS t INNER JOIN zrt_i_bystatus( p_status = 'A', p_from = '20250101' ) AS v ON v~TravelUUID = t~travel_uuid
      WHERE t~description = 'three' INTO TABLE @DATA(rows).
    cl_abap_unit_assert=>assert_equals( act = lines( rows ) exp = 1 ).
  ENDMETHOD.
  METHOD offset.
    DATA skip TYPE int8 VALUE 1.
    SELECT travel_id FROM zrt_travel WHERE travel_id LIKE '999999%' ORDER BY travel_id INTO TABLE @DATA(page) UP TO 1 ROWS OFFSET @skip.
    cl_abap_unit_assert=>assert_equals( act = page[ 1 ]-travel_id exp = '99999922' ).
    " for this statement only
    SELECT travel_id FROM zrt_travel WHERE travel_id LIKE '999999%' ORDER BY travel_id INTO TABLE @DATA(all).
    cl_abap_unit_assert=>assert_equals( act = lines( all ) exp = 3 ).
    SELECT travel_id FROM zrt_travel WHERE travel_id LIKE '999999%' ORDER BY travel_id INTO TABLE @DATA(rest) OFFSET 2 .
    cl_abap_unit_assert=>assert_equals( act = lines( rest ) exp = 1 ).
  ENDMETHOD.
ENDCLASS.
`;

describe("ABAP SQL on CDS views", () => {
  it("reads views the service does not expose, parameterized views and a part of the rows", async () => {
    const views = Object.fromEntries(Object.entries({ zrt_i_internal: INTERNAL, zrt_i_bystatus: BY_STATUS, zrt_i_nested: NESTED }).map(([name, source]) => [`${name}.ddls.asddls`, source]));
    const fixture = await generatedVariant({ ...views, "zrt_cl_views.clas.abap": CLASS, "zrt_cl_views.clas.xml": XML, "zrt_cl_views.clas.testclasses.abap": TESTS }, { tests: true });
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests).toHaveLength(5);
  });
});
