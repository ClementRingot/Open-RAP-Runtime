/**
 * The RAP BO test doubles (decision D194) beside the classes of round 3: a draft business object,
 * its BO interface, internal create, late numbering, the handler methods of the doubled business
 * object, and the messages of the mistakes in a test.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { UnitTestResult } from "@open-rap/model";
import { runUnitTests } from "../src/unit.js";
import { INTERFACE_FILES } from "./bo-interface-files.js";
import { DRAFT_CHANGES, edit, generatedVariant, variantChanges } from "./helpers.js";

const VARIANT = variantChanges("bodoubles");
const UNIT = variantChanges("unit");
const change = (name: string, content: string): string => (UNIT[name] as (content: string) => string)(content);

const tableEntity = (name: string, fields: string): string => `@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Orders of the doubles'
define table entity ${name}
{
${fields}
}
`;

/** Orders created by the business object only, their items with late numbering. */
const ORDERS: Record<string, string> = {
  "zrt_lord.ddls.asddls": tableEntity("ZRT_LORD", "  key OrderNo     : abap.numc(8);\n      Description : abap.char(40);"),
  "zrt_litem.ddls.asddls": tableEntity("ZRT_LITEM", "  key OrderNo : abap.numc(8);\n  key ItemNo  : abap.numc(4);\n      Product : abap.char(20);"),
  "zrt_r_lorder.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Order'
define root view entity ZRT_R_LOrder
  as select from ZRT_LORD
  composition [0..*] of ZRT_R_LItem as _Item
{
  key OrderNo,
      Description,
      _Item
}
`,
  "zrt_r_litem.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Item'
define view entity ZRT_R_LItem
  as select from ZRT_LITEM
  association to parent ZRT_R_LOrder as _Order on $projection.OrderNo = _Order.OrderNo
{
  key OrderNo,
  key ItemNo,
      Product,
      _Order
}
`,
  "zrt_r_lorder.bdef.asbdef": `managed implementation in class zbp_rt_lorder unique;
strict ( 2 );

define behavior for ZRT_R_LOrder alias LOrder
persistent table zrt_lord
lock master
authorization master ( global )
{
  internal create;
  update;
  delete;
  field ( readonly : update ) OrderNo;
  association _Item { create; }
}

define behavior for ZRT_R_LItem alias LItem
persistent table zrt_litem
late numbering
lock dependent by _Order
authorization dependent by _Order
{
  update;
  delete;
  field ( readonly ) OrderNo, ItemNo;
  association _Order;
}
`,
  "zbp_rt_lorder.clas.abap": `CLASS zbp_rt_lorder DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zrt_r_lorder.
ENDCLASS.
CLASS zbp_rt_lorder IMPLEMENTATION.
ENDCLASS.
`,
  "zbp_rt_lorder.clas.xml": (VARIANT["zrt_cl_round3_bodoubles.clas.xml"] as string).replace("ZRT_CL_ROUND3_BODOUBLES", "ZBP_RT_LORDER").replace("    <WITH_UNIT_TESTS>X</WITH_UNIT_TESTS>\n", "    <ABSTRACT>X</ABSTRACT>\n"),
  "zbp_rt_lorder.clas.locals_imp.abap": `CLASS lhc_lorder DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR LOrder RESULT result.
ENDCLASS.
CLASS lhc_lorder IMPLEMENTATION.
  METHOD get_global_authorizations.
  ENDMETHOD.
ENDCLASS.
CLASS lsc_zrt_r_lorder DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS adjust_numbers REDEFINITION.
ENDCLASS.
CLASS lsc_zrt_r_lorder IMPLEMENTATION.
  METHOD adjust_numbers.
  ENDMETHOD.
ENDCLASS.
`,
};

/** The handler class of the travels, on the double of the travels. */
const HANDLER_TESTS = `CLASS ltc_travel DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_botd_txbufdbl_bo_test_env.
    CLASS-DATA handler TYPE REF TO lhc_travel.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS accepts FOR TESTING.
ENDCLASS.
CLASS ltc_travel IMPLEMENTATION.
  METHOD class_setup.
    CREATE OBJECT handler FOR TESTING.
    environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config(
      )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_Travel' ) ) )->handle_draft( VALUE #( ( 'ZRT_R_Travel' ) ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.
  METHOD accepts.
    DATA result TYPE TABLE FOR ACTION RESULT zrt_r_travel\\\\Travel~acceptTravel.
    DATA mapped TYPE RESPONSE FOR MAPPED EARLY zrt_r_travel.
    DATA failed TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    DATA reported TYPE RESPONSE FOR REPORTED EARLY zrt_r_travel.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID ) WITH VALUE #( ( %cid = 'ACTIVE' TravelID = '00000001' ) ( %cid = 'DRAFT' %is_draft = if_abap_behv=>mk-on TravelID = '00000002' ) )
      MAPPED DATA(created).
    handler->acceptTravel( EXPORTING keys     = VALUE #( ( %tky = created-travel[ 2 ]-%tky ) )
                           CHANGING  result   = result
                                     mapped   = mapped
                                     failed   = failed
                                     reported = reported ).
    cl_abap_unit_assert=>assert_equals( act = result[ 1 ]-%param-OverallStatus exp = 'A' ).
    cl_abap_unit_assert=>assert_equals( act = result[ 1 ]-%is_draft exp = if_abap_behv=>mk-on ).
    cl_abap_unit_assert=>assert_equals( act = lines( reported-travel ) exp = 1 ).
    READ ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel FIELDS ( OverallStatus ) WITH VALUE #( ( %tky = created-travel[ 1 ]-%tky ) )
      RESULT DATA(travels).
    cl_abap_unit_assert=>assert_initial( act = travels[ 1 ]-OverallStatus msg = 'the active travel' ).
  ENDMETHOD.
ENDCLASS.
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

const TESTS = `CLASS ltc_draft DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_botd_txbufdbl_bo_test_env.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS active_and_draft FOR TESTING.
    METHODS children_of_a_draft FOR TESTING.
    METHODS content_ids FOR TESTING.
    METHODS read_only_fields FOR TESTING.
    METHODS nothing_in_the_database FOR TESTING.
    METHODS mapped_and_reported FOR TESTING.
    METHODS forced_read_failure FOR TESTING.
ENDCLASS.
CLASS ltc_draft IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config(
      )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) )->handle_draft( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.
  METHOD setup.
    environment->clear_doubles( ).
  ENDMETHOD.
  METHOD active_and_draft.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' %is_draft = if_abap_behv=>mk-on Description = 'Draft' ) )
      MAPPED DATA(mapped).
    cl_abap_unit_assert=>assert_equals( act = mapped-travel[ 1 ]-%is_draft exp = if_abap_behv=>mk-on ).
    READ ENTITIES OF zrt_r_travel
      ENTITY Travel FIELDS ( Description ) WITH VALUE #( ( %tky = mapped-travel[ 1 ]-%tky ) ( TravelUUID = mapped-travel[ 1 ]-TravelUUID ) )
      RESULT DATA(travels)
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_equals( act = lines( travels ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-%is_draft exp = if_abap_behv=>mk-on ).
    cl_abap_unit_assert=>assert_equals( act = lines( failed-travel ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-%is_draft exp = if_abap_behv=>mk-off ).
  ENDMETHOD.
  METHOD children_of_a_draft.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' %is_draft = if_abap_behv=>mk-on Description = 'Draft' ) )
        CREATE BY \\_Booking FIELDS ( BookingID ) WITH VALUE #( ( %cid_ref = 'T' %is_draft = if_abap_behv=>mk-on
          %target = VALUE #( ( %cid = 'B1' %is_draft = if_abap_behv=>mk-on BookingID = '0001' ) ( %cid = 'B2' %is_draft = if_abap_behv=>mk-on BookingID = '0002' ) ) ) )
      MAPPED DATA(mapped)
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
    cl_abap_unit_assert=>assert_equals( act = lines( mapped-booking ) exp = 2 ).
    READ ENTITIES OF zrt_r_travel
      ENTITY Booking BY \\_Travel FIELDS ( Description ) WITH VALUE #( ( %tky = mapped-booking[ 2 ]-%tky ) )
      RESULT DATA(travels).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-Description exp = 'Draft' ).
  ENDMETHOD.
  METHOD content_ids.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' Description = 'First' ) )
        UPDATE FIELDS ( Description ) WITH VALUE #( ( %cid_ref = 'T' Description = 'Second' ) )
        CREATE AUTO FILL CID FIELDS ( Description ) WITH VALUE #( ( Description = 'Third' ) )
      MAPPED DATA(mapped).
    cl_abap_unit_assert=>assert_equals( act = lines( mapped-travel ) exp = 2 ).
    READ ENTITIES OF zrt_r_travel ENTITY Travel FIELDS ( Description ) WITH CORRESPONDING #( mapped-travel ) RESULT DATA(travels).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-Description exp = 'Second' ).
    cl_abap_unit_assert=>assert_equals( act = travels[ 2 ]-Description exp = 'Third' ).
  ENDMETHOD.
  METHOD read_only_fields.
    " the static field control stays: a consumer does not write TotalPrice
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FROM VALUE #( ( %cid = 'T' TotalPrice = '12.50' %control-TotalPrice = if_abap_behv=>mk-on Description = 'Given' %control-Description = if_abap_behv=>mk-on
                               AgencyID = '000001' ) )
      MAPPED DATA(mapped).
    READ ENTITIES OF zrt_r_travel ENTITY Travel ALL FIELDS WITH CORRESPONDING #( mapped-travel ) RESULT DATA(travels).
    cl_abap_unit_assert=>assert_initial( travels[ 1 ]-TotalPrice ).
    cl_abap_unit_assert=>assert_initial( act = travels[ 1 ]-AgencyID msg = 'not in %control' ).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-Description exp = 'Given' ).
  ENDMETHOD.
  METHOD nothing_in_the_database.
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(before).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' Description = 'Memory' ) ).
    COMMIT ENTITIES RESPONSE OF zrt_r_travel FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(after).
    cl_abap_unit_assert=>assert_equals( act = after exp = before ).
  ENDMETHOD.
  METHOD mapped_and_reported.
    DATA travels TYPE TABLE FOR UPDATE zrt_r_travel.
    DATA mapped TYPE RESPONSE FOR MAPPED EARLY zrt_r_travel.
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' Description = 'First' ) ) MAPPED DATA(created).
    travels = VALUE #( ( %tky = created-travel[ 1 ]-%tky Description = 'Changed' %control-Description = if_abap_behv=>mk-on ) ).
    mapped-travel = VALUE #( ( %cid = 'FORCED' TravelUUID = created-travel[ 1 ]-TravelUUID ) ).
    DATA(double) = environment->get_test_double( 'ZRT_R_TRAVEL' ).
    double->configure_additional_behavior( )->for_modify_update(
      )->when_input( double->create_modify_input_config( )->set_instance( travels[ 1 ] )
      )->then_set_output( double->create_modify_output_config( )->set_mapped( mapped ) ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel UPDATE FROM travels MAPPED DATA(mapped_cut).
    cl_abap_unit_assert=>assert_equals( act = mapped_cut-travel[ 1 ]-%cid exp = 'FORCED' ).
    READ ENTITIES OF zrt_r_travel ENTITY Travel FIELDS ( Description ) WITH CORRESPONDING #( created-travel ) RESULT DATA(read).
    cl_abap_unit_assert=>assert_equals( act = read[ 1 ]-Description exp = 'Changed' ).
  ENDMETHOD.
  METHOD forced_read_failure.
    DATA keys TYPE TABLE FOR READ IMPORT zrt_r_travel.
    DATA failed TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' Description = 'First' ) ) MAPPED DATA(created).
    keys = VALUE #( ( %tky = created-travel[ 1 ]-%tky ) ).
    failed-travel = VALUE #( ( %tky = created-travel[ 1 ]-%tky %fail-cause = if_abap_behv=>cause-unauthorized ) ).
    DATA(double) = environment->get_test_double( 'ZRT_R_TRAVEL' ).
    double->configure_additional_behavior( )->for_read(
      )->when_input( double->create_read_input_config( )->set_instance( keys[ 1 ] )
      )->then_set_output( double->create_read_output_config( )->set_failed( failed ) ).
    READ ENTITIES OF zrt_r_travel ENTITY Travel FIELDS ( Description ) WITH CORRESPONDING #( keys ) RESULT DATA(travels) FAILED DATA(failed_cut).
    cl_abap_unit_assert=>assert_initial( travels ).
    cl_abap_unit_assert=>assert_equals( act = failed_cut-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-unauthorized ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_interface DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS buffer FOR TESTING.
    METHODS mock FOR TESTING.
ENDCLASS.
CLASS ltc_interface IMPLEMENTATION.
  METHOD buffer.
    " the double of a BO interface is the double of its business object
    DATA travels TYPE TABLE FOR UPDATE zrt_i_travel_tp.
    DATA failed TYPE RESPONSE FOR FAILED EARLY zrt_i_travel_tp.
    DATA(environment) = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_I_TRAVEL_TP' ) ) ) ).
    DATA(double) = environment->get_test_double( 'ZRT_I_TRAVEL_TP' ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' Description = 'First' ) ) MAPPED DATA(created).
    DATA(uuid) = created-travel[ 1 ]-TravelUUID.
    MODIFY ENTITIES OF zrt_i_travel_tp ENTITY Travel UPDATE FIELDS ( Description ) WITH VALUE #( ( TravelUUID = uuid Description = 'Second' ) ) FAILED DATA(failed_1).
    cl_abap_unit_assert=>assert_initial( failed_1-travel ).
    travels = VALUE #( ( TravelUUID = uuid Description = 'Third' %control-Description = if_abap_behv=>mk-on ) ).
    failed-travel = VALUE #( ( TravelUUID = uuid %fail-cause = if_abap_behv=>cause-locked ) ).
    double->configure_additional_behavior( )->for_modify_update(
      )->when_input( double->create_modify_input_config( )->set_instance( travels[ 1 ] )
      )->then_set_output( double->create_modify_output_config( )->set_failed( failed ) ).
    MODIFY ENTITIES OF zrt_i_travel_tp ENTITY Travel UPDATE FROM travels FAILED DATA(failed_2).
    cl_abap_unit_assert=>assert_equals( act = failed_2-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-locked ).
    READ ENTITIES OF zrt_r_travel ENTITY Travel FIELDS ( Description ) WITH VALUE #( ( TravelUUID = uuid ) ) RESULT DATA(read).
    cl_abap_unit_assert=>assert_equals( act = read[ 1 ]-Description exp = 'Second' ).
    environment->destroy( ).
  ENDMETHOD.
  METHOD mock.
    TYPES ty_bookings TYPE TABLE FOR READ IMPORT zrt_i_travel_tp\\_Booking.
    DATA result TYPE TABLE FOR READ RESULT zrt_i_travel_tp\\_Booking.
    DATA(environment) = cl_botd_mockemlapi_bo_test_env=>create( cl_botd_mockemlapi_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_I_TRAVEL_TP' ) ) ) ).
    DATA(double) = environment->get_test_double( 'ZRT_I_TRAVEL_TP' ).
    DATA(builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_read( ).
    DATA(uuid) = CONV zrt_r_travel-traveluuid( 'F1000000000000000000000000000001' ).
    DATA(input) = builder->build_input_for_eml( )->add_entity_part( builder->build_entity_part( 'ZRT_I_TRAVEL_TP' )->set_instances_for_read_ba( VALUE ty_bookings( ( TravelUUID = uuid ) ) ) ).
    result = VALUE #( ( TravelUUID = uuid BookingID = '0007' ) ).
    double->configure_call( )->for_read( )->when_input( input )->then_set_output( cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_read(
      )->build_output_for_eml( )->set_result_for_read_ba( source_entity_name = 'ZRT_I_TRAVEL_TP' assoc_name = '_BOOKING' result = result ) ).
    READ ENTITIES OF zrt_i_travel_tp ENTITY Travel BY \\_Booking FIELDS ( BookingID ) WITH VALUE #( ( TravelUUID = uuid ) ) RESULT DATA(bookings).
    environment->destroy( ).
    cl_abap_unit_assert=>assert_equals( act = lines( bookings ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = bookings[ 1 ]-BookingID exp = '0007' ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_orders DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_botd_txbufdbl_bo_test_env.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS internal_create FOR TESTING.
ENDCLASS.
CLASS ltc_orders IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_LORDER' ) ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.
  METHOD internal_create.
    DATA orders TYPE TABLE FOR CREATE zrt_r_lorder.
    orders = VALUE #( ( OrderNo = '00000987' Description = 'Test data' %control-OrderNo = if_abap_behv=>mk-on %control-Description = if_abap_behv=>mk-on ) ).
    environment->get_test_double( 'zrt_r_lorder' )->insert_test_data( orders ).
    MODIFY ENTITIES OF zrt_r_lorder
      ENTITY LOrder
        UPDATE FIELDS ( Description ) WITH VALUE #( ( OrderNo = '00000987' Description = 'Updated' ) )
        CREATE BY \\_Item FIELDS ( Product ) WITH VALUE #( ( OrderNo = '00000987' %target = VALUE #( ( %cid = 'I1' Product = 'A' ) ( %cid = 'I2' Product = 'B' ) ) ) )
      MAPPED DATA(mapped)
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed-lorder ).
    cl_abap_unit_assert=>assert_equals( act = lines( mapped-litem ) exp = 2 ).
    cl_abap_unit_assert=>assert_not_initial( mapped-litem[ 1 ]-%pid ).
    READ ENTITIES OF zrt_r_lorder ENTITY LItem FIELDS ( Product ) WITH VALUE #( ( %pid = mapped-litem[ 2 ]-%pid ) ) RESULT DATA(items).
    cl_abap_unit_assert=>assert_equals( act = items[ 1 ]-Product exp = 'B' ).
    READ ENTITIES OF zrt_r_lorder ENTITY LOrder FIELDS ( Description ) WITH VALUE #( ( OrderNo = '00000987' ) ) RESULT DATA(read).
    cl_abap_unit_assert=>assert_equals( act = read[ 1 ]-Description exp = 'Updated' ).
  ENDMETHOD.
ENDCLASS.


"! Every test of this class ends with an error or a failure, on purpose.
CLASS ltc_mistakes DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    DATA buffer_environment TYPE REF TO if_botd_txbufdbl_bo_test_env.
    DATA mock_environment TYPE REF TO if_botd_mockemlapi_bo_test_env.
    METHODS teardown.
    METHODS buffer RETURNING VALUE(result) TYPE REF TO if_botd_txbufdbl_test_double.
    METHODS mock RETURNING VALUE(result) TYPE REF TO if_botd_mockemlapi_test_double.
    METHODS unknown_bdef FOR TESTING.
    METHODS no_bdef FOR TESTING.
    METHODS draft_not_listed FOR TESTING.
    METHODS doubled_twice FOR TESTING.
    METHODS draft_not_handled FOR TESTING.
    METHODS action_on_the_buffer FOR TESTING.
    METHODS create_not_internal FOR TESTING.
    METHODS destroyed FOR TESTING.
    METHODS wrong_table FOR TESTING.
    METHODS other_entity FOR TESTING.
    METHODS not_called FOR TESTING.
    METHODS called_too_often FOR TESTING.
ENDCLASS.
CLASS ltc_mistakes IMPLEMENTATION.
  METHOD teardown.
    IF buffer_environment IS BOUND.
      buffer_environment->destroy( ).
    ENDIF.
    IF mock_environment IS BOUND.
      mock_environment->destroy( ).
    ENDIF.
  ENDMETHOD.
  METHOD buffer.
    buffer_environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
    result = buffer_environment->get_test_double( 'ZRT_R_TRAVEL' ).
  ENDMETHOD.
  METHOD mock.
    mock_environment = cl_botd_mockemlapi_bo_test_env=>create( cl_botd_mockemlapi_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
    result = mock_environment->get_test_double( 'ZRT_R_TRAVEL' ).
  ENDMETHOD.
  METHOD unknown_bdef.
    buffer_environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_C_TRAVEL' ) ) ) ).
  ENDMETHOD.
  METHOD no_bdef.
    buffer_environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config( ) ).
  ENDMETHOD.
  METHOD draft_not_listed.
    buffer_environment = cl_botd_txbufdbl_bo_test_env=>create( cl_botd_txbufdbl_bo_test_env=>prepare_environment_config(
      )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_LORDER' ) ) )->handle_draft( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
  ENDMETHOD.
  METHOD doubled_twice.
    buffer( ).
    mock( ).
  ENDMETHOD.
  METHOD draft_not_handled.
    buffer( ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'T' %is_draft = if_abap_behv=>mk-on Description = 'Draft' ) ).
  ENDMETHOD.
  METHOD action_on_the_buffer.
    buffer( ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel EXECUTE acceptTravel FROM VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' ) ).
  ENDMETHOD.
  METHOD create_not_internal.
    DATA travels TYPE TABLE FOR CREATE zrt_r_travel.
    travels = VALUE #( ( %cid = 'T' ) ).
    buffer( )->insert_test_data( travels ).
  ENDMETHOD.
  METHOD destroyed.
    buffer( ).
    DATA(environment) = buffer_environment.
    CLEAR buffer_environment.
    environment->destroy( ).
    environment->clear_doubles( ).
  ENDMETHOD.
  METHOD wrong_table.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( )->build_entity_part( 'ZRT_R_TRAVEL' )->set_instances_for_update( travels ).
  ENDMETHOD.
  METHOD other_entity.
    DATA bookings TYPE TABLE FOR UPDATE zrt_r_booking.
    cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( )->build_entity_part( 'ZRT_R_TRAVEL' )->set_instances_for_update( bookings ).
  ENDMETHOD.
  METHOD not_called.
    mock( )->verify( )->read( )->is_called_at_least( 1 ).
  ENDMETHOD.
  METHOD called_too_often.
    DATA(double) = mock( ).
    DO 2 TIMES.
      MODIFY ENTITIES OF zrt_r_travel ENTITY Travel DELETE FROM VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' ) ).
    ENDDO.
    double->verify( )->is_called_at_most( 1 ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_mock DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_botd_mockemlapi_bo_test_env.
    DATA double TYPE REF TO if_botd_mockemlapi_test_double.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS created
      IMPORTING auto_fill     TYPE abap_bool
                partial       TYPE abap_bool DEFAULT abap_false
      RETURNING VALUE(result) TYPE string.
    METHODS auto_fill_cid FOR TESTING.
    METHODS without_auto_fill_cid FOR TESTING.
    METHODS partial_auto_fill_cid FOR TESTING.
    METHODS not_all_the_operations FOR TESTING.
    METHODS exact_before_ignore FOR TESTING.
ENDCLASS.
CLASS ltc_mock IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_botd_mockemlapi_bo_test_env=>create( cl_botd_mockemlapi_bo_test_env=>prepare_environment_config(
      )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) )->handle_draft( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
  ENDMETHOD.
  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.
  METHOD setup.
    environment->clear_doubles( ).
    double = environment->get_test_double( 'ZRT_R_TRAVEL' ).
  ENDMETHOD.
  METHOD created.
    DATA travels TYPE TABLE FOR CREATE zrt_r_travel.
    DATA mapped TYPE RESPONSE FOR MAPPED EARLY zrt_r_travel.
    travels = VALUE #( ( Description = 'Mocked' %control-Description = if_abap_behv=>mk-on ) ).
    mapped-travel = VALUE #( ( %cid = 'M' ) ).
    DATA(builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( ).
    DATA(input) = builder->build_input_for_eml( )->add_entity_part( builder->build_entity_part( 'ZRT_R_TRAVEL'
      )->set_instances_for_create( instances = travels is_auto_fill_cid = auto_fill ) ).
    DATA(output) = cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_modify( )->build_output_for_eml( )->set_mapped( mapped ).
    IF partial = abap_true.
      double->configure_call( )->for_modify( )->when_partial_input( input )->then_set_output( output ).
      MODIFY ENTITIES OF zrt_r_travel
        ENTITY Travel
          CREATE AUTO FILL CID FIELDS ( Description AgencyID ) WITH VALUE #( ( Description = 'Other' ) ( Description = 'Mocked' AgencyID = '000001' ) )
          DELETE FROM VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' ) )
        MAPPED DATA(mapped_partial).
      result = VALUE #( mapped_partial-travel[ 1 ]-%cid OPTIONAL ).
      RETURN.
    ENDIF.
    double->configure_call( )->for_modify( )->when_input( input )->then_set_output( output ).
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE AUTO FILL CID FIELDS ( Description ) WITH VALUE #( ( Description = 'Mocked' ) )
      MAPPED DATA(mapped_cut).
    result = VALUE #( mapped_cut-travel[ 1 ]-%cid OPTIONAL ).
  ENDMETHOD.
  METHOD auto_fill_cid.
    cl_abap_unit_assert=>assert_equals( act = created( abap_true ) exp = 'M' ).
  ENDMETHOD.
  METHOD without_auto_fill_cid.
    cl_abap_unit_assert=>assert_initial( created( abap_false ) ).
  ENDMETHOD.
  METHOD partial_auto_fill_cid.
    cl_abap_unit_assert=>assert_equals( act = created( auto_fill = abap_true partial = abap_true ) exp = 'M' ).
  ENDMETHOD.
  METHOD not_all_the_operations.
    " an exact input has all the operations of the statement
    DATA keys TYPE TABLE FOR DELETE zrt_r_travel.
    keys = VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' ) ).
    DATA(builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( ).
    DATA(input) = builder->build_input_for_eml( )->add_entity_part( builder->build_entity_part( 'TRAVEL' )->set_instances_for_delete( keys ) ).
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        DELETE FROM keys
        UPDATE FIELDS ( Description ) WITH VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' Description = 'And more' ) ).
    double->verify( )->modify( input )->is_never_called( ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel DELETE FROM keys.
    double->verify( )->modify( input )->is_called_times( 1 ).
    double->verify( )->modify( )->is_called_times( 2 ).
  ENDMETHOD.
  METHOD exact_before_ignore.
    DATA keys TYPE TABLE FOR DELETE zrt_r_travel.
    DATA locked TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    keys = VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' ) ).
    locked-travel = VALUE #( ( TravelUUID = 'F1000000000000000000000000000001' %fail-cause = if_abap_behv=>cause-locked ) ).
    DATA(builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( ).
    DATA(outputs) = cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_modify( ).
    DATA(input) = builder->build_input_for_eml( )->add_entity_part( builder->build_entity_part( 'TRAVEL' )->set_instances_for_delete( keys ) ).
    double->configure_call( )->for_modify( )->when_input( input )->then_set_output( outputs->build_output_for_eml( )->set_failed( locked ) ).
    double->configure_call( )->for_modify( )->ignore_input( )->then_set_output( outputs->build_output_for_eml( ) ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel DELETE FROM keys FAILED DATA(failed).
    cl_abap_unit_assert=>assert_equals( act = sy-subrc exp = 4 ).
    cl_abap_unit_assert=>assert_equals( act = lines( failed-travel ) exp = 1 ).
    MODIFY ENTITIES OF zrt_r_travel ENTITY Travel DELETE FROM VALUE #( ( TravelUUID = 'F1000000000000000000000000000002' ) ) FAILED failed.
    cl_abap_unit_assert=>assert_equals( act = sy-subrc exp = 0 ).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
  ENDMETHOD.
ENDCLASS.
`;

let results: UnitTestResult[] = [];

beforeAll(async () => {
  const locals = "zbp_rt_r_travel.clas.locals_imp.abap";
  const xml = "zbp_rt_r_travel.clas.xml";
  const built = await generatedVariant(
    {
      ...DRAFT_CHANGES,
      ...INTERFACE_FILES,
      "zrt_i_travel_tp.bdef.asbdef": edit(INTERFACE_FILES["zrt_i_travel_tp.bdef.asbdef"] as string, [["interface;", "interface;\nuse draft;"]]),
      ...ORDERS,
      "zrt_ui_travel.srvd.srvdsrv": (content) => content.replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_R_LOrder as LOrder;\n  expose ZRT_R_LItem as LItem;"),
      [locals]: (content) => change(locals, DRAFT_CHANGES[locals]?.(content) ?? content),
      [xml]: (content) => change(xml, DRAFT_CHANGES[xml]?.(content) ?? content),
      "zbp_rt_r_travel.clas.testclasses.abap": HANDLER_TESTS,
      "zrt_cl_cases.clas.abap": CLASS,
      "zrt_cl_cases.clas.xml": (VARIANT["zrt_cl_round3_bodoubles.clas.xml"] as string).replace("ZRT_CL_ROUND3_BODOUBLES", "ZRT_CL_CASES"),
      "zrt_cl_cases.clas.testclasses.abap": TESTS,
    },
    { tests: true },
  );
  results = (await runUnitTests({ dir: built.dir, env: {} })).tests;
}, 180_000);

const passed = (testClass: string, count: number): void => {
  const tests = results.filter((r) => r.class === testClass);
  expect(tests.flatMap((r) => r.alerts.map((a) => ({ method: r.method, ...a })))).toEqual([]);
  expect(tests.map((r) => r.status)).toEqual(Array.from({ length: count }, () => "passed"));
};

describe("the buffer double", () => {
  it("has the drafts, the content IDs and the static field control, and writes no table", () => passed("LTC_DRAFT", 7));
  it("takes test data for an internal create, and preliminary keys for late numbering", () => passed("LTC_ORDERS", 1));
  it("is the business object of its own handlers too (IN LOCAL MODE)", () => passed("LTC_TRAVEL", 1));
});

describe("the mock of the EML API", () => {
  it("matches the whole input of a statement", () => passed("LTC_MOCK", 5));
});

describe("the double of a BO interface", () => {
  it("is the one of its business object, configured with the types of the interface", () => passed("LTC_INTERFACE", 2));
});

describe("a mistake in a test", () => {
  const of = (method: string): { status?: string; text: string; line: number } => {
    const result = results.find((r) => r.class === "LTC_MISTAKES" && r.method.toLowerCase() === method);
    return { status: result?.status ?? "not run", text: (result?.alerts ?? []).map((a) => `${a.message}${a.expected === undefined ? "" : `: expected ${a.expected}, actual ${a.actual ?? ""}`}`).join("\n"), line: result?.alerts[0]?.line ?? 0 };
  };

  it.each([
    ["unknown_bdef", "error", "ZRT_C_TRAVEL is no root entity of a managed business object or of its interface"],
    ["no_bdef", "error", "no business object to double (set_bdef_dependencies)"],
    ["draft_not_listed", "error", "handle_draft: ZRT_R_TRAVEL is not in set_bdef_dependencies"],
    ["doubled_twice", "error", "ZRT_R_TRAVEL already has a test double in another environment"],
    ["draft_not_handled", "error", "the test double of ZRT_R_TRAVEL does not handle drafts"],
    ["action_on_the_buffer", "error", "EXECUTE acceptTravel on the test double of ZRT_R_TRAVEL: the transactional buffer double has no actions"],
    ["create_not_internal", "error", "insert_test_data: the create of Travel is not internal, use MODIFY ENTITIES"],
    ["destroyed", "error", "the test environment is destroyed"],
    ["wrong_table", "error", "set_instances_for_update: the instances have no derived type of a business object"],
    ["other_entity", "error", "set_instances_for_update: the instances are of Booking, the entity part of ZRT_R_TRAVEL"],
    ["not_called", "failed", "READ ENTITIES on ZRT_R_TRAVEL: expected at least 1 time, actual 0 times"],
    ["called_too_often", "failed", "EML on ZRT_R_TRAVEL: expected at most 1 time, actual 2 times"],
  ])("%s", (method, status, text) => {
    const result = of(method);
    expect(result.text).toContain(text);
    expect(result.status).toBe(status);
    expect(result.line).toBeGreaterThan(0);
  });
});
