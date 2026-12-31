/** The dynamic forms of EML (D239), by ABAP Unit tests on the travel business object. */

import { describe, expect, it } from "vitest";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

const CLASS = `CLASS zrt_cl_dynamic DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_dynamic IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;
const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_DYNAMIC");

const TESTS = `CLASS ltc_dynamic DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    DATA travel TYPE sysuuid_x16.
    METHODS setup.
    METHODS modify FOR TESTING.
    METHODS modify_fails FOR TESTING.
    METHODS read FOR TESTING.
    METHODS permissions_and_locks FOR TESTING.
    METHODS commit_responses FOR TESTING.
ENDCLASS.
CLASS ltc_dynamic IMPLEMENTATION.
  METHOD setup.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode Description ) WITH VALUE #(
          ( %cid = 'O' TravelID = '99999951' AgencyID = '070001' CustomerID = '000001' BeginDate = '20300105' EndDate = '20300109' CurrencyCode = 'EUR' Description = 'one' ) )
        CREATE BY \\_Booking FIELDS ( BookingID CarrierID ConnectionID FlightDate ) WITH VALUE #( ( %cid_ref = 'O'
          %target = VALUE #( ( %cid = 'B' BookingID = '0007' CarrierID = 'LH' ConnectionID = '0400' FlightDate = '20300106' ) ) ) )
      MAPPED DATA(mapped) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    travel = mapped-travel[ 1 ]-TravelUUID.
  ENDMETHOD.

  METHOD modify.
    DATA operations TYPE abp_behv_changes_tab.
    DATA creations TYPE TABLE FOR CREATE zrt_r_travel.
    DATA updates TYPE TABLE FOR UPDATE zrt_r_travel.
    DATA bookings TYPE TABLE FOR CREATE zrt_r_travel\\_Booking.
    DATA actions TYPE TABLE FOR ACTION IMPORT zrt_r_travel~acceptTravel.
    DATA action_result TYPE TABLE FOR ACTION RESULT zrt_r_travel~acceptTravel.
    FIELD-SYMBOLS <entries> TYPE ANY TABLE.
    creations = VALUE #( ( %cid = 'N' TravelID = '99999952' AgencyID = '070001' CustomerID = '000001' BeginDate = '20300105' EndDate = '20300109' CurrencyCode = 'EUR'
      %control = VALUE #( TravelID = if_abap_behv=>mk-on AgencyID = if_abap_behv=>mk-on CustomerID = if_abap_behv=>mk-on BeginDate = if_abap_behv=>mk-on EndDate = if_abap_behv=>mk-on CurrencyCode = if_abap_behv=>mk-on ) ) ).
    updates = VALUE #( ( TravelUUID = travel Description = 'two' BookingFee = 5 %control-Description = if_abap_behv=>mk-on ) ).
    bookings = VALUE #( ( %cid_ref = 'N' %target = VALUE #( ( %cid = 'NB' BookingID = '0001' CarrierID = 'LH' ConnectionID = '0400' FlightDate = '20300106'
      %control = VALUE #( BookingID = if_abap_behv=>mk-on CarrierID = if_abap_behv=>mk-on ConnectionID = if_abap_behv=>mk-on FlightDate = if_abap_behv=>mk-on ) ) ) ) ).
    actions = VALUE #( ( TravelUUID = travel ) ).
    operations = VALUE #(
      ( op = if_abap_behv=>op-m-create entity_name = 'ZRT_R_TRAVEL' instances = REF #( creations ) )
      ( op = if_abap_behv=>op-m-update entity_name = 'ZRT_R_TRAVEL' instances = REF #( updates ) )
      ( op = if_abap_behv=>op-m-create_ba entity_name = 'ZRT_R_TRAVEL' sub_name = '_BOOKING' instances = REF #( bookings ) )
      ( op = if_abap_behv=>op-m-action entity_name = 'ZRT_R_TRAVEL' sub_name = 'ACCEPTTRAVEL' instances = REF #( actions ) results = REF #( action_result ) ) ).
    MODIFY ENTITIES OPERATIONS operations FAILED DATA(failed) REPORTED DATA(reported) MAPPED DATA(mapped).
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_equals( act = lines( mapped ) exp = 2 ).
    DATA(booking) = mapped[ entity_name = 'ZRT_R_BOOKING' ].
    cl_abap_unit_assert=>assert_equals( act = booking-root_name exp = 'ZRT_R_TRAVEL' ).
    ASSIGN booking-entries->* TO <entries>.
    cl_abap_unit_assert=>assert_equals( act = lines( <entries> ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = action_result[ 1 ]-%param-OverallStatus exp = 'A' ).
    READ ENTITIES OF zrt_r_travel ENTITY Travel FIELDS ( Description BookingFee ) WITH VALUE #( ( TravelUUID = travel ) ) RESULT DATA(changed).
    " %control says what is given
    cl_abap_unit_assert=>assert_equals( act = |{ changed[ 1 ]-Description }{ changed[ 1 ]-BookingFee }| exp = 'two0.00' ).
  ENDMETHOD.

  METHOD modify_fails.
    DATA deletions TYPE TABLE FOR DELETE zrt_r_booking.
    deletions = VALUE #( ( BookingUUID = 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF' ) ).
    MODIFY ENTITIES OPERATIONS VALUE #( ( op = 'D' entity_name = 'ZRT_R_BOOKING' instances = REF #( deletions ) ) ) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    cl_abap_unit_assert=>assert_equals( act = |{ lines( failed ) }{ failed[ 1 ]-entity_name }| exp = '1ZRT_R_BOOKING' ).
    FIELD-SYMBOLS <entries> TYPE STANDARD TABLE.
    ASSIGN failed[ 1 ]-entries->* TO <entries>.
    ASSIGN COMPONENT '%fail' OF STRUCTURE <entries>[ 1 ] TO FIELD-SYMBOL(<fail>).
    ASSIGN COMPONENT 'cause' OF STRUCTURE <fail> TO FIELD-SYMBOL(<cause>).
    cl_abap_unit_assert=>assert_equals( act = <cause> exp = if_abap_behv=>cause-not_found ).
  ENDMETHOD.

  METHOD read.
    DATA operations TYPE abp_behv_retrievals_tab.
    DATA keys TYPE TABLE FOR READ IMPORT zrt_r_travel.
    DATA rows TYPE TABLE FOR READ RESULT zrt_r_travel.
    DATA by_keys TYPE TABLE FOR READ IMPORT zrt_r_travel\\_Booking.
    DATA by_rows TYPE TABLE FOR READ RESULT zrt_r_travel\\_Booking.
    DATA links TYPE TABLE FOR READ LINK zrt_r_travel\\_Booking.
    keys = VALUE #( ( TravelUUID = travel %control-Description = if_abap_behv=>mk-on ) ).
    by_keys = VALUE #( ( TravelUUID = travel %control-CarrierID = if_abap_behv=>mk-on ) ).
    operations = VALUE #(
      ( op = if_abap_behv=>op-r-read entity_name = 'ZRT_R_TRAVEL' instances = REF #( keys ) results = REF #( rows ) )
      ( op = if_abap_behv=>op-r-read_ba entity_name = 'ZRT_R_TRAVEL' sub_name = '_BOOKING' full = abap_true instances = REF #( by_keys ) results = REF #( by_rows ) links = REF #( links ) ) ).
    READ ENTITIES OPERATIONS operations FAILED FINAL(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_equals( act = |{ rows[ 1 ]-Description }{ rows[ 1 ]-CurrencyCode }| exp = 'one' ).
    cl_abap_unit_assert=>assert_equals( act = |{ by_rows[ 1 ]-CarrierID }{ lines( links ) }| exp = 'LH1' ).
  ENDMETHOD.

  METHOD permissions_and_locks.
    DATA keys TYPE TABLE FOR PERMISSIONS KEY zrt_r_travel.
    DATA request TYPE STRUCTURE FOR PERMISSIONS REQUEST zrt_r_travel.
    DATA result TYPE STRUCTURE FOR PERMISSIONS RESULT zrt_r_travel.
    DATA permissions TYPE abp_behv_permissions_tab.
    keys = VALUE #( ( TravelUUID = travel ) ).
    request = VALUE #( %update = if_abap_behv=>mk-on %field-TotalPrice = if_abap_behv=>mk-on ).
    permissions = VALUE #( ( entity_name = 'ZRT_R_TRAVEL' instances = REF #( keys ) request = REF #( request ) results = REF #( result ) ) ).
    GET PERMISSIONS OPERATIONS permissions FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_equals( act = result-global-%field-TotalPrice exp = if_abap_behv=>perm-f-read_only ).
    CLEAR result.
    GET PERMISSIONS ONLY INSTANCE AUTHORIZATION OPERATIONS permissions.
    cl_abap_unit_assert=>assert_initial( result-global ).

    DATA locked TYPE TABLE FOR KEY OF zrt_r_travel.
    locked = VALUE #( ( TravelUUID = travel ) ).
    FINAL(locks) = VALUE abp_behv_locks_tab( ( entity_name = 'ZRT_R_TRAVEL' instances = REF #( locked ) ) ).
    SET LOCKS locks FAILED FINAL(not_locked) REPORTED FINAL(messages).
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_initial( not_locked ).
    cl_abap_unit_assert=>assert_initial( messages ).
  ENDMETHOD.

  METHOD commit_responses.
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel
      UPDATE FIELDS ( EndDate ) WITH VALUE #( ( TravelUUID = travel EndDate = '20200101' ) ) FAILED DATA(early).
    cl_abap_unit_assert=>assert_initial( early ).
    FINAL(roots) = VALUE abp_entity_name_tab( ( 'ZRT_R_TRAVEL' ) ).
    COMMIT ENTITIES RESPONSES OF roots FAILED DATA(failed) REPORTED DATA(reported).
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    cl_abap_unit_assert=>assert_equals( act = failed[ 1 ]-root_name exp = 'ZRT_R_TRAVEL' ).
    cl_abap_unit_assert=>assert_not_initial( reported ).
    COMMIT ENTITIES RESPONSES FAILED failed.
    cl_abap_unit_assert=>assert_equals( act = lines( failed ) exp = 1 ).
    ROLLBACK ENTITIES.
  ENDMETHOD.
ENDCLASS.
`;

describe("the dynamic forms of EML (D239)", () => {
  it("runs MODIFY and READ ENTITIES OPERATIONS, GET PERMISSIONS OPERATIONS, SET LOCKS and COMMIT ENTITIES RESPONSES", async () => {
    const fixture = await generatedVariant({ "zrt_cl_dynamic.clas.abap": CLASS, "zrt_cl_dynamic.clas.xml": XML, "zrt_cl_dynamic.clas.testclasses.abap": TESTS }, { tests: true });
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests).toHaveLength(5);
  });
});
