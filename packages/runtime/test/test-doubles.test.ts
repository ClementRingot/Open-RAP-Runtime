/**
 * The test doubles of the database (decision D186): the test classes of the variant `doubles` (the
 * ones to run on a trial system, conformance/btp/round-3.md), and the cases around them.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { UnitTestResult } from "@open-rap/model";
import { runUnitTests } from "../src/unit.js";
import { DRAFT_CHANGES, generatedVariant, variantChanges } from "./helpers.js";

const VARIANT = variantChanges("doubles");

/** A view with a join and a path expression: two first-level data sources. */
const BOOKED_VIEW = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Booked travels'
define view entity ZRT_I_Booked
  as select from zrt_booking as booking
    inner join   ZRT_R_Travel as travel on travel.TravelUUID = booking.parent_uuid
  association [0..*] to ZRT_R_Booking as _Same on $projection.TravelUUID = _Same.TravelUUID
{
  key booking.booking_uuid as BookingUUID,
      travel.TravelUUID    as TravelUUID,
      travel.TravelID      as TravelID,
      booking.flight_price as FlightPrice,
      case booking.carrier_id when 'LH' then 'X' else '' end as IsLufthansa,
      _Same
}
`;
const ddls = (name: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DDLS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DDLS>
    <DDLNAME>${name}</DDLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <DDTEXT>Test doubles</DDTEXT>
    <SOURCE_TYPE>W</SOURCE_TYPE>
   </DDLS>
  </asx:values>
 </asx:abap>
</abapGit>
`;

/** A hierarchy on a table entity. */
const TABLE = `@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Nodes'
define table entity ZRT_NODE
{
  key NodeId   : abap.char(4);
      ParentId : abap.char(4);
      @EndUserText.label: 'Name'
      Name     : abap.char(40);
      Seq      : abap.int4;
}
`;

const NODE = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Node'
@OData.hierarchy.recursiveHierarchy: [{ entity.name: 'ZRT_I_NodeHier' }]
@Search.searchable: true
define view entity ZRT_I_Node
  as select from ZRT_NODE
  association of many to one ZRT_I_Node as _Parent on $projection.ParentId = _Parent.NodeId
{
  key NodeId,
      ParentId,
      @Search.defaultSearchElement: true
      Name,
      Seq,
      _Parent
}
`;

const HIERARCHY = `@EndUserText.label: 'Node hierarchy'
define hierarchy ZRT_I_NodeHier
  as parent child hierarchy(
    source ZRT_I_Node
    child to parent association _Parent
    start where ParentId is initial
    siblings order by Seq ascending
  )
{
  key NodeId,
      ParentId,
      Name,
      $node.hierarchy_level       as HierLevel,
      $node.hierarchy_rank        as HierRank,
      $node.hierarchy_tree_size   as TreeSize,
      $node.hierarchy_parent_rank as ParentRank,
      $node.node_id               as NodeKey,
      $node.parent_id             as ParentKey
}
`;

const CLASS = `CLASS zrt_cl_cases DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_cases IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const TESTS = `CLASS ltc_types DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    TYPES tt_travel TYPE STANDARD TABLE OF zrt_travel WITH EMPTY KEY.
    TYPES ty_line TYPE zrt_travel.
    CLASS-DATA environment TYPE REF TO if_osql_test_environment.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS travels RETURNING VALUE(result) TYPE i.
    METHODS local_table_type FOR TESTING.
    METHODS inline FOR TESTING.
    METHODS inline_select FOR TESTING.
    METHODS select_result FOR TESTING.
    METHODS alias_line_type FOR TESTING.
    METHODS sorted_table FOR TESTING.
    METHODS empty_table FOR TESTING.
    METHODS copy_of_the_data FOR TESTING.
ENDCLASS.
CLASS ltc_types IMPLEMENTATION.
  METHOD class_setup.
    DATA travel TYPE zrt_travel.
    travel-travel_uuid = 'F9000000000000000000000000000001'.
    INSERT zrt_travel FROM @travel.
    environment = cl_osql_test_environment=>create( VALUE #( ( 'zrt_travel ' ) ( 'ZRT_BOOKING' ) ( 'ZRT_TRAVEL' ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    environment->destroy( ).
    environment->destroy( ).
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 1 msg = 'the row of the table' ).
  ENDMETHOD.
  METHOD setup.
    environment->clear_doubles( ).
  ENDMETHOD.
  METHOD travels.
    SELECT COUNT( * ) FROM zrt_travel INTO @result.
  ENDMETHOD.
  METHOD local_table_type.
    DATA(travels) = VALUE tt_travel( ( travel_uuid = 'F1000000000000000000000000000001' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
  ENDMETHOD.
  METHOD inline.
    environment->insert_test_data( VALUE tt_travel( ( travel_uuid = 'F1000000000000000000000000000001' ) ) ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
  ENDMETHOD.
  METHOD inline_select.
    environment->insert_test_data( VALUE tt_travel( ( travel_uuid = 'F1000000000000000000000000000001' ) ) ).
    SELECT * FROM zrt_travel INTO TABLE @DATA(travels).
    travels[ 1 ]-travel_uuid = 'F1000000000000000000000000000002'.
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 2 ).
  ENDMETHOD.
  METHOD select_result.
    DATA travels TYPE TABLE OF zrt_travel.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' created_at = '20300101120000.1234560' total_price = '-1.50'
                         description = 'It''s' end_date = '20301231' ) ).
    environment->insert_test_data( travels ).
    SELECT * FROM zrt_travel INTO TABLE @DATA(read).
    cl_abap_unit_assert=>assert_equals( act = read exp = travels ).
  ENDMETHOD.
  METHOD alias_line_type.
    DATA travels TYPE STANDARD TABLE OF ty_line.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
  ENDMETHOD.
  METHOD sorted_table.
    DATA travels TYPE SORTED TABLE OF zrt_travel WITH UNIQUE KEY travel_uuid.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' ) ( travel_uuid = 'F1000000000000000000000000000002' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 2 ).
  ENDMETHOD.
  METHOD empty_table.
    environment->insert_test_data( VALUE tt_travel( ) ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 0 ).
  ENDMETHOD.
  METHOD copy_of_the_data.
    DATA(travels) = VALUE tt_travel( ( travel_uuid = 'F1000000000000000000000000000001' ) ).
    DATA(data) = cl_osql_test_data=>create( travels ).
    CLEAR travels.
    environment->get_double( 'zrt_travel' )->insert( data ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_writes DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_osql_test_environment.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS travels RETURNING VALUE(result) TYPE i.
    METHODS insert_update_delete FOR TESTING.
    METHODS rolled_back FOR TESTING.
    METHODS in_a_method FOR TESTING.
    METHODS after_a_method FOR TESTING.
    METHODS newest_first FOR TESTING.
ENDCLASS.
CLASS ltc_writes IMPLEMENTATION.
  METHOD class_setup.
    DATA booking TYPE zrt_booking.
    DATA travel TYPE zrt_travel.
    travel-travel_uuid = 'F9000000000000000000000000000001'.
    INSERT zrt_travel FROM @travel.
    booking-booking_uuid = 'F9000000000000000000000000000002'.
    booking-parent_uuid = travel-travel_uuid.
    INSERT zrt_booking FROM @booking.
    environment = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.
  METHOD travels.
    SELECT COUNT( * ) FROM zrt_travel INTO @result.
  ENDMETHOD.
  METHOD insert_update_delete.
    DATA travel TYPE zrt_travel.
    travel-travel_uuid = 'F1000000000000000000000000000001'.
    INSERT zrt_travel FROM @travel.
    cl_abap_unit_assert=>assert_subrc( ).
    INSERT zrt_travel FROM @travel.
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    UPDATE zrt_travel SET description = 'Double'.
    cl_abap_unit_assert=>assert_equals( act = sy-dbcnt exp = 1 ).
    travel-travel_uuid = 'F1000000000000000000000000000002'.
    MODIFY zrt_travel FROM @travel.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 2 ).
    DELETE FROM zrt_travel WHERE description = 'Double'.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
  ENDMETHOD.
  METHOD rolled_back.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    DATA travel TYPE zrt_travel.
    environment->clear_doubles( ).
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' ) ).
    environment->insert_test_data( travels ).
    travel-travel_uuid = 'F1000000000000000000000000000002'.
    INSERT zrt_travel FROM @travel.
    ROLLBACK WORK.
    " the test data stay, what the code wrote is undone
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
    ROLLBACK WORK.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
    COMMIT WORK.
    ROLLBACK WORK.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
    environment->clear_doubles( ).
    ROLLBACK WORK.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 0 ).
  ENDMETHOD.
  METHOD in_a_method.
    DATA(second) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_BOOKING' ) ) ).
    ROLLBACK WORK.
    SELECT COUNT( * ) FROM zrt_booking INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 0 ).
    second->destroy( ).
    ROLLBACK WORK.
    SELECT COUNT( * ) FROM zrt_booking INTO @number.
    cl_abap_unit_assert=>assert_differs( act = number exp = 0 ).
  ENDMETHOD.
  METHOD after_a_method.
    SELECT COUNT( * ) FROM zrt_booking INTO @DATA(number).
    cl_abap_unit_assert=>assert_differs( act = number exp = 0 ).
  ENDMETHOD.
  METHOD newest_first.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    environment->clear_doubles( ).
    DATA(second) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) ).
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' ) ).
    second->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
    second->destroy( ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 0 ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_views DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS first_level FOR TESTING.
    METHODS mixed_hierarchy FOR TESTING.
    METHODS association FOR TESTING.
    METHODS without_association FOR TESTING.
ENDCLASS.
CLASS ltc_views IMPLEMENTATION.
  METHOD first_level.
    DATA travels  TYPE STANDARD TABLE OF zrt_r_travel.
    DATA bookings TYPE STANDARD TABLE OF zrt_booking.
    DATA(environment) = cl_cds_test_environment=>create( i_for_entity = 'zrt_i_booked' ).
    travels = VALUE #( ( traveluuid = 'F1000000000000000000000000000001' travelid = '00000001' ) ).
    environment->insert_test_data( travels ).
    bookings = VALUE #( ( booking_uuid = 'F1000000000000000000000000000002' parent_uuid = 'F1000000000000000000000000000001' carrier_id = 'LH' flight_price = '10.00' )
                        ( booking_uuid = 'F1000000000000000000000000000003' parent_uuid = 'F1000000000000000000000000000001' carrier_id = 'AF' flight_price = '20.00' )
                        ( booking_uuid = 'F1000000000000000000000000000004' parent_uuid = 'F1000000000000000000000000000009' carrier_id = 'AF' ) ).
    environment->get_double( i_name = 'ZRT_BOOKING' )->insert( cl_cds_test_data=>create( i_data = bookings ) ).
    SELECT FROM zrt_i_booked FIELDS travelid, flightprice, islufthansa ORDER BY flightprice INTO TABLE @DATA(booked).
    cl_abap_unit_assert=>assert_equals( act = lines( booked ) exp = 2 ).
    cl_abap_unit_assert=>assert_equals( act = booked[ 1 ]-islufthansa exp = 'X' ).
    cl_abap_unit_assert=>assert_equals( act = booked[ 2 ]-travelid exp = '00000001' ).
    environment->destroy( ).
  ENDMETHOD.
  METHOD mixed_hierarchy.
    " ZRT_BOOKING is listed, the base table of ZRT_R_Travel comes with i_select_base_dependencies
    DATA travels  TYPE STANDARD TABLE OF zrt_travel.
    DATA bookings TYPE STANDARD TABLE OF zrt_booking.
    DATA(environment) = cl_cds_test_environment=>create( i_for_entity               = 'ZRT_I_Booked'
                                                         i_dependency_list          = VALUE #( ( name = 'ZRT_BOOKING' type = 'TABLE' ) )
                                                         i_select_base_dependencies = abap_true ).
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' travel_id = '00000001' ) ).
    environment->insert_test_data( travels ).
    bookings = VALUE #( ( booking_uuid = 'F1000000000000000000000000000002' parent_uuid = 'F1000000000000000000000000000001' ) ).
    environment->insert_test_data( bookings ).
    SELECT COUNT( * ) FROM zrt_i_booked INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 1 ).
    environment->destroy( ).
    SELECT COUNT( * ) FROM zrt_i_booked INTO @number. " the data of the application
    cl_abap_unit_assert=>assert_differs( act = number exp = 1 ).
  ENDMETHOD.
  METHOD association.
    DATA bookings TYPE STANDARD TABLE OF zrt_r_booking.
    DATA(environment) = cl_cds_test_environment=>create( i_for_entity = 'ZRT_I_Booked' test_associations = 'X' ).
    bookings = VALUE #( ( bookinguuid = 'F1000000000000000000000000000002' traveluuid = 'F1000000000000000000000000000001' ) ).
    environment->insert_test_data( bookings ).
    environment->destroy( ).
  ENDMETHOD.
  METHOD without_association.
    DATA bookings TYPE STANDARD TABLE OF zrt_r_booking.
    DATA(environment) = cl_cds_test_environment=>create( i_for_entity = 'ZRT_I_Booked' ).
    environment->insert_test_data( bookings ).
  ENDMETHOD.
ENDCLASS.


"! The template of the RAP tutorials of SAP: the entity of the business object, with redirection.
CLASS ltc_tutorial DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA cds_test_environment TYPE REF TO if_cds_test_environment.
    CLASS-DATA sql_test_environment TYPE REF TO if_osql_test_environment.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS teardown.
    METHODS create_and_accept FOR TESTING RAISING cx_static_check.
    METHODS deep_create FOR TESTING.
    METHODS validation FOR TESTING.
    METHODS delete FOR TESTING.
    METHODS create_draft FOR TESTING.
ENDCLASS.
CLASS ltc_tutorial IMPLEMENTATION.
  METHOD class_setup.
    cds_test_environment = cl_cds_test_environment=>create_for_multiple_cds(
                             i_for_entities = VALUE #( ( i_for_entity = 'ZRT_R_Travel' ) ( i_for_entity = 'ZRT_R_Booking' ) ) ).
    cds_test_environment->enable_double_redirection( ).
    sql_test_environment = cl_osql_test_environment=>create( i_dependency_list = VALUE #( ( 'ZRT_D_TRAVEL' ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    cds_test_environment->destroy( ).
    sql_test_environment->destroy( ).
  ENDMETHOD.
  METHOD setup.
    cds_test_environment->clear_doubles( ).
    sql_test_environment->clear_doubles( ).
  ENDMETHOD.
  METHOD teardown.
    ROLLBACK ENTITIES.
  ENDMETHOD.
  METHOD create_and_accept.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode )
        WITH VALUE #( ( %cid = 'ROOT1' TravelID = '00000001' AgencyID = '070001' CustomerID = '000001'
                        BeginDate = '20300101' EndDate = '20300110' CurrencyCode = 'EUR' ) )
      ENTITY Travel
        EXECUTE acceptTravel FROM VALUE #( ( %cid_ref = 'ROOT1' ) )
      MAPPED DATA(mapped) FAILED DATA(failed) REPORTED DATA(reported).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES RESPONSE OF zrt_r_travel FAILED DATA(commit_failed) REPORTED DATA(commit_reported).
    cl_abap_unit_assert=>assert_initial( commit_failed ).
    SELECT * FROM zrt_travel INTO TABLE @DATA(travels).
    cl_abap_unit_assert=>assert_equals( act = lines( travels ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-overall_status exp = 'A' ).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-travel_uuid exp = mapped-travel[ 1 ]-TravelUUID ).
  ENDMETHOD.
  METHOD deep_create.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode )
        WITH VALUE #( ( %cid = 'ROOT1' TravelID = '00000001' AgencyID = '070001' CustomerID = '000001'
                        BeginDate = '20300101' EndDate = '20300110' CurrencyCode = 'EUR' ) )
        CREATE BY \\_Booking FIELDS ( BookingID CarrierID ConnectionID FlightDate )
          WITH VALUE #( ( %cid_ref = 'ROOT1'
                          %target  = VALUE #( ( %cid = 'B1' BookingID = '0001' CarrierID = 'LH' ConnectionID = '0400' FlightDate = '20300102' ) ) ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    SELECT COUNT( * ) FROM zrt_booking INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 1 ).
    SELECT COUNT( * ) FROM zrt_r_booking INTO @number.
    cl_abap_unit_assert=>assert_equals( act = number exp = 1 ).
  ENDMETHOD.
  METHOD validation.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode )
        WITH VALUE #( ( %cid = 'ROOT1' TravelID = '00000001' AgencyID = '070001' CustomerID = '000001'
                        BeginDate = '20300110' EndDate = '20300101' CurrencyCode = 'EUR' ) )
      FAILED DATA(failed).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 0 ).
  ENDMETHOD.
  METHOD delete.
    DATA travels  TYPE STANDARD TABLE OF zrt_travel.
    DATA bookings TYPE STANDARD TABLE OF zrt_booking.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' ) ( travel_uuid = 'F1000000000000000000000000000002' ) ).
    cds_test_environment->insert_test_data( travels ).
    bookings = VALUE #( ( booking_uuid = 'F1000000000000000000000000000003' parent_uuid = 'F1000000000000000000000000000001' ) ).
    cds_test_environment->insert_test_data( bookings ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel DELETE FROM VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' ) ) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 1 ).
    SELECT COUNT( * ) FROM zrt_booking INTO @number.
    cl_abap_unit_assert=>assert_equals( act = number exp = 0 ).
  ENDMETHOD.
  METHOD create_draft.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID ) WITH VALUE #( ( %cid = 'ROOT1' %is_draft = if_abap_behv=>mk-on TravelID = '00000001' ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 0 ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_entities DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS hierarchy FOR TESTING.
    METHODS hierarchy_doubled FOR TESTING.
    METHODS table_entity FOR TESTING.
ENDCLASS.
CLASS ltc_entities IMPLEMENTATION.
  METHOD hierarchy.
    DATA nodes TYPE STANDARD TABLE OF zrt_i_node.
    DATA(environment) = cl_cds_test_environment=>create( 'ZRT_I_NodeHier' ).
    nodes = VALUE #( ( nodeid = 'A' name = 'Root' ) ( nodeid = 'B' parentid = 'A' name = 'Child' ) ).
    environment->insert_test_data( nodes ).
    SELECT SINGLE FROM zrt_i_nodehier FIELDS hierlevel WHERE nodeid = 'B' INTO @DATA(level).
    cl_abap_unit_assert=>assert_equals( act = level exp = 2 ).
    environment->destroy( ).
  ENDMETHOD.
  METHOD hierarchy_doubled.
    DATA nodes TYPE STANDARD TABLE OF zrt_i_nodehier.
    DATA(environment) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_I_NODEHIER' ) ) ).
    nodes = VALUE #( ( nodeid = 'Z' hierlevel = 7 ) ).
    environment->insert_test_data( nodes ).
    SELECT SINGLE FROM zrt_i_nodehier FIELDS hierlevel WHERE nodeid = 'Z' INTO @DATA(level).
    cl_abap_unit_assert=>assert_equals( act = level exp = 7 ).
    environment->destroy( ).
  ENDMETHOD.
  METHOD table_entity.
    DATA nodes TYPE STANDARD TABLE OF zrt_node.
    DATA(environment) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_NODE' ) ) ).
    nodes = VALUE #( ( nodeid = 'Z' seq = 3 ) ).
    environment->insert_test_data( nodes ).
    SELECT SINGLE FROM zrt_node FIELDS seq WHERE nodeid = 'Z' INTO @DATA(seq).
    cl_abap_unit_assert=>assert_equals( act = seq exp = 3 ).
    environment->destroy( ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_errors DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    TYPES tt_travel TYPE STANDARD TABLE OF zrt_travel WITH EMPTY KEY.
    METHODS unknown_name FOR TESTING.
    METHODS no_dependency FOR TESTING.
    METHODS table_under_test FOR TESTING.
    METHODS not_a_dependency FOR TESTING.
    METHODS not_doubled FOR TESTING.
    METHODS no_line_type FOR TESTING.
    METHODS duplicate_key FOR TESTING.
    METHODS destroyed FOR TESTING.
    METHODS initial_data FOR TESTING.
    METHODS goes_on FOR TESTING.
ENDCLASS.
CLASS ltc_errors IMPLEMENTATION.
  METHOD unknown_name.
    cl_osql_test_environment=>create( VALUE #( ( 'ZRT_NOTHING' ) ) ).
  ENDMETHOD.
  METHOD no_dependency.
    cl_osql_test_environment=>create( VALUE #( ) ).
  ENDMETHOD.
  METHOD table_under_test.
    cl_cds_test_environment=>create( 'ZRT_TRAVEL' ).
  ENDMETHOD.
  METHOD not_a_dependency.
    cl_cds_test_environment=>create( i_for_entity = 'ZRT_C_Travel' i_dependency_list = VALUE #( ( name = 'ZRT_BOOKING' ) ) ).
  ENDMETHOD.
  METHOD not_doubled.
    DATA bookings TYPE STANDARD TABLE OF zrt_booking.
    cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) )->insert_test_data( bookings ).
  ENDMETHOD.
  METHOD no_line_type.
    DATA names TYPE STANDARD TABLE OF string.
    cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) )->insert_test_data( names ).
  ENDMETHOD.
  METHOD duplicate_key.
    DATA(environment) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) ).
    environment->insert_test_data( VALUE tt_travel( ( travel_uuid = 'F1000000000000000000000000000001' ) ( travel_uuid = 'F1000000000000000000000000000001' ) ) ).
  ENDMETHOD.
  METHOD destroyed.
    DATA(environment) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) ).
    environment->destroy( ).
    environment->clear_doubles( ).
  ENDMETHOD.
  METHOD initial_data.
    DATA data TYPE REF TO if_osql_test_data.
    cl_osql_test_environment=>create( VALUE #( ( 'ZRT_TRAVEL' ) ) )->get_double( 'ZRT_TRAVEL' )->insert( data ).
  ENDMETHOD.
  METHOD goes_on.
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 0 ).
  ENDMETHOD.
ENDCLASS.
`;

let results: UnitTestResult[];

beforeAll(async () => {
  const fixture = await generatedVariant(
    {
      ...VARIANT,
      ...DRAFT_CHANGES,
      "zrt_ui_travel.srvd.srvdsrv": (c: string) => c.replace(/(expose ZRT_C_Booking as Booking;)/, "$1\n  expose ZRT_I_Booked as Booked;\n  expose ZRT_I_Node as Node;"),
      "zrt_i_booked.ddls.asddls": BOOKED_VIEW,
      "zrt_i_booked.ddls.xml": ddls("ZRT_I_BOOKED"),
      "zrt_node.ddls.asddls": TABLE,
      "zrt_node.ddls.xml": ddls("ZRT_NODE"),
      "zrt_i_node.ddls.asddls": NODE,
      "zrt_i_node.ddls.xml": ddls("ZRT_I_NODE"),
      "zrt_i_nodehier.ddls.asddls": HIERARCHY,
      "zrt_i_nodehier.ddls.xml": ddls("ZRT_I_NODEHIER"),
      "zrt_cl_cases.clas.abap": CLASS,
      "zrt_cl_cases.clas.xml": (VARIANT["zrt_cl_round3_doubles.clas.xml"] as string).replace("ZRT_CL_ROUND3_DOUBLES", "ZRT_CL_CASES"),
      "zrt_cl_cases.clas.testclasses.abap": TESTS,
    },
    { tests: true },
  );
  results = (await runUnitTests({ dir: fixture.dir, env: {} })).tests;
});

const passed = (object: string, testClass: string, count: number): void => {
  const tests = results.filter((r) => r.object === object && r.class === testClass);
  expect(tests.flatMap((r) => r.alerts.map((a) => ({ method: r.method, ...a })))).toEqual([]);
  expect(tests.map((r) => r.status)).toEqual(Array.from({ length: count }, () => "passed"));
};

describe("the test classes for the trial system", () => {
  it("double a table and a CDS entity for ABAP SQL", () => {
    passed("ZRT_CL_ROUND3_DOUBLES", "LTC_SQL_TABLE", 5);
    passed("ZRT_CL_ROUND3_DOUBLES", "LTC_SQL_VIEW", 2);
  });

  it("test a CDS entity over doubles of its dependencies", () => {
    passed("ZRT_CL_ROUND3_DOUBLES", "LTC_CDS_UNIT", 2);
    passed("ZRT_CL_ROUND3_DOUBLES", "LTC_CDS_HIERARCHY", 1);
  });

  it("read and write the doubles with EML", () => {
    passed("ZRT_CL_ROUND3_DOUBLES", "LTC_EML", 3);
  });
});

describe("cl_osql_test_environment", () => {
  it("finds the double from the line type of the test data", () => {
    passed("ZRT_CL_CASES", "LTC_TYPES", 8);
  });

  it("redirects the writes, and keeps the test data when the LUW is rolled back", () => {
    passed("ZRT_CL_CASES", "LTC_WRITES", 5);
  });
});

describe("cl_cds_test_environment", () => {
  it("doubles the first level, a list, the base tables, the targets of the associations", () => {
    const tests = results.filter((r) => r.class === "LTC_VIEWS");
    expect(tests.map((r) => [r.method, r.status, r.alerts.map((a) => a.message)])).toEqual([
      ["FIRST_LEVEL", "passed", []],
      ["MIXED_HIERARCHY", "passed", []],
      ["ASSOCIATION", "passed", []],
      ["WITHOUT_ASSOCIATION", "error", [expect.stringContaining("ZRT_R_BOOKING has no double in this test environment (doubles: ZRT_BOOKING, ZRT_R_TRAVEL)")]],
    ]);
  });

  it("doubles table entities and hierarchies", () => {
    passed("ZRT_CL_CASES", "LTC_ENTITIES", 3);
  });

  it("runs the template of the RAP tutorials", () => {
    passed("ZRT_CL_CASES", "LTC_TUTORIAL", 5);
  });
});

describe("the errors of the test environments", () => {
  it("name what is wrong, and leave the next test alone", () => {
    const messages = Object.fromEntries(results.filter((r) => r.class === "LTC_ERRORS").map((r) => [r.method, `${r.status}: ${r.alerts.map((a) => a.message).join("; ")}`]));
    expect(messages).toEqual({
      UNKNOWN_NAME: expect.stringContaining("ZRT_NOTHING is not a table or a CDS entity of the application"),
      NO_DEPENDENCY: expect.stringContaining("i_dependency_list is empty"),
      TABLE_UNDER_TEST: expect.stringContaining("ZRT_TRAVEL is a table"),
      NOT_A_DEPENDENCY: expect.stringContaining("ZRT_BOOKING is not a dependency of ZRT_C_TRAVEL"),
      NOT_DOUBLED: expect.stringContaining("ZRT_BOOKING has no double in this test environment (doubles: ZRT_TRAVEL)"),
      NO_LINE_TYPE: expect.stringContaining("the line type STRING of the table is not a table or a CDS entity"),
      DUPLICATE_KEY: expect.stringContaining("the double of ZRT_TRAVEL already has a row with the same key"),
      DESTROYED: expect.stringContaining("the test environment is destroyed"),
      INITIAL_DATA: expect.stringContaining("test data: the reference is initial"),
      GOES_ON: "passed: ",
    });
  });
});
