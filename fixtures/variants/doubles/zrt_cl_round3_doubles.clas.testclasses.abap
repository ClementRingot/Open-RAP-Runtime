"! ABAP SQL Test Double Framework: the double of a table.
CLASS ltc_sql_table DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_osql_test_environment.
    DATA cut TYPE REF TO zrt_cl_round3_doubles.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS teardown.

    METHODS starts_empty FOR TESTING.
    METHODS reads_the_double FOR TESTING.
    METHODS data_of_a_stub FOR TESTING.
    METHODS view_reads_the_table FOR TESTING.
    METHODS survives_a_rollback FOR TESTING.
ENDCLASS.

CLASS ltc_sql_table IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_osql_test_environment=>create( i_dependency_list = VALUE #( ( 'ZRT_TRAVEL' ) ) ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD setup.
    environment->clear_doubles( ).
    cut = NEW #( ).
  ENDMETHOD.

  METHOD teardown.
    ROLLBACK ENTITIES.
  ENDMETHOD.

  METHOD starts_empty.
    SELECT COUNT( * ) FROM zrt_travel INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 0 ).
  ENDMETHOD.

  METHOD reads_the_double.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' travel_id = '00000001' agency_id = '000001' begin_date = '20300101' )
                       ( travel_uuid = 'F1000000000000000000000000000002' travel_id = '00000002' agency_id = '000001' booking_fee = '12.50' )
                       ( travel_uuid = 'F1000000000000000000000000000003' travel_id = '00000003' agency_id = '000002' ) ).
    environment->insert_test_data( travels ).

    cl_abap_unit_assert=>assert_equals( act = cut->travels_of_agency( '000001' ) exp = 2 ).
    SELECT SINGLE FROM zrt_travel FIELDS begin_date, booking_fee WHERE travel_id = '00000002' INTO @DATA(second).
    cl_abap_unit_assert=>assert_equals( act = second-booking_fee exp = '12.50' ).
    cl_abap_unit_assert=>assert_initial( second-begin_date ).
  ENDMETHOD.

  METHOD data_of_a_stub.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' travel_id = '00000001' agency_id = '000007' ) ).
    environment->get_double( 'ZRT_TRAVEL' )->insert( cl_osql_test_data=>create( travels ) ).
    cl_abap_unit_assert=>assert_equals( act = cut->travels_of_agency( '000007' ) exp = 1 ).
  ENDMETHOD.

  METHOD view_reads_the_table.
    " only the ABAP SQL on the name ZRT_TRAVEL is redirected
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' travel_id = '00000001' agency_id = '999998' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = cut->travels_of_agency( '999998' ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = cut->travels_of_agency_cds( '999998' ) exp = 0 ).
  ENDMETHOD.

  METHOD survives_a_rollback.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' travel_id = '00000001' agency_id = '000001' ) ).
    environment->insert_test_data( travels ).
    ROLLBACK ENTITIES.
    cl_abap_unit_assert=>assert_equals( act = cut->travels_of_agency( '000001' ) exp = 1 ).
  ENDMETHOD.
ENDCLASS.


"! The double of a CDS view entity, without clear_doubles( ): do the data stay for the next method?
CLASS ltc_sql_view DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_osql_test_environment.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.

    METHODS first_method FOR TESTING.
    METHODS second_method FOR TESTING.
ENDCLASS.

CLASS ltc_sql_view IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_osql_test_environment=>create( i_dependency_list = VALUE #( ( 'ZRT_R_TRAVEL' ) ) ).
    DATA travels TYPE STANDARD TABLE OF zrt_r_travel.
    travels = VALUE #( ( traveluuid = 'F2000000000000000000000000000001' travelid = '00000001' agencyid = '000001' ) ).
    environment->insert_test_data( travels ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD first_method.
    DATA travels TYPE STANDARD TABLE OF zrt_r_travel.
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->travels_of_agency_cds( '000001' ) exp = 1 ).
    travels = VALUE #( ( traveluuid = 'F2000000000000000000000000000002' travelid = '00000002' agencyid = '000001' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->travels_of_agency_cds( '000001' ) exp = 2 ).
  ENDMETHOD.

  METHOD second_method.
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->travels_of_agency_cds( '000001' ) exp = 2 ).
  ENDMETHOD.
ENDCLASS.


"! CDS Test Double Framework, unit test: the first-level dependency of the projection view.
CLASS ltc_cds_unit DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_cds_test_environment.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.

    METHODS reads_the_double FOR TESTING.
    METHODS redirection FOR TESTING.
ENDCLASS.

CLASS ltc_cds_unit IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_cds_test_environment=>create( i_for_entity = 'ZRT_C_Travel' ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD setup.
    environment->clear_doubles( ).
    environment->get_access_control_double( )->disable_access_control( ).
  ENDMETHOD.

  METHOD reads_the_double.
    DATA travels TYPE STANDARD TABLE OF zrt_r_travel.
    travels = VALUE #( ( traveluuid = 'F3000000000000000000000000000001' travelid = '00000001' description = 'Double' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->description( '00000001' ) exp = 'Double' ).
  ENDMETHOD.

  METHOD redirection.
    " ABAP SQL on a dependency itself reads its double with enable_double_redirection( ) only
    DATA travels TYPE STANDARD TABLE OF zrt_r_travel.
    travels = VALUE #( ( traveluuid = 'F3000000000000000000000000000001' travelid = '00000001' agencyid = '999998' ) ).
    environment->insert_test_data( travels ).
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->travels_of_agency_cds( '999998' ) exp = 0 ).
    environment->enable_double_redirection( ).
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->travels_of_agency_cds( '999998' ) exp = 1 ).
    environment->disable_double_redirection( ).
  ENDMETHOD.
ENDCLASS.


"! CDS Test Double Framework, hierarchy test: the views stay, the base table is doubled.
CLASS ltc_cds_hierarchy DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_cds_test_environment.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.

    METHODS reads_the_base_table FOR TESTING.
ENDCLASS.

CLASS ltc_cds_hierarchy IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_cds_test_environment=>create( i_for_entity               = 'ZRT_C_Travel'
                                                   i_select_base_dependencies = abap_true ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD reads_the_base_table.
    DATA travels TYPE STANDARD TABLE OF zrt_travel.
    travels = VALUE #( ( travel_uuid = 'F4000000000000000000000000000001' travel_id = '00000001' description = 'Base table' ) ).
    environment->insert_test_data( i_data = travels ).
    cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_round3_doubles( )->description( '00000001' ) exp = 'Base table' ).
  ENDMETHOD.
ENDCLASS.


"! EML on a managed business object whose CDS entities are doubled.
CLASS ltc_eml DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_cds_test_environment.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS teardown.

    METHODS read_entities FOR TESTING.
    METHODS read_by_association FOR TESTING.
    METHODS modify_and_commit FOR TESTING.
ENDCLASS.

CLASS ltc_eml IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_cds_test_environment=>create_for_multiple_cds(
      i_for_entities = VALUE #( ( i_for_entity = 'ZRT_R_Travel' i_select_base_dependencies = abap_true )
                                ( i_for_entity      = 'ZRT_R_Booking'
                                  i_dependency_list = VALUE #( ( name = 'ZRT_BOOKING' type = 'TABLE' ) ) ) ) ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD setup.
    DATA travels  TYPE STANDARD TABLE OF zrt_travel.
    DATA bookings TYPE STANDARD TABLE OF zrt_booking.
    environment->clear_doubles( ).
    travels = VALUE #( ( travel_uuid = 'F5000000000000000000000000000001' travel_id = '00000001' agency_id = '000001' customer_id = '000001'
                         begin_date = '20300101' end_date = '20300110' currency_code = 'EUR' overall_status = 'O' ) ).
    environment->insert_test_data( travels ).
    bookings = VALUE #( ( booking_uuid = 'F5000000000000000000000000000002' parent_uuid = 'F5000000000000000000000000000001' ) ).
    environment->insert_test_data( bookings ).
  ENDMETHOD.

  METHOD teardown.
    ROLLBACK ENTITIES.
  ENDMETHOD.

  METHOD read_entities.
    READ ENTITIES OF zrt_r_travel
      ENTITY Travel
        FIELDS ( TravelID CurrencyCode ) WITH VALUE #( ( TravelUUID = 'F5000000000000000000000000000001' ) )
      RESULT DATA(travels)
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-CurrencyCode exp = 'EUR' ).
  ENDMETHOD.

  METHOD read_by_association.
    READ ENTITIES OF zrt_r_travel
      ENTITY Travel BY \_Booking
        ALL FIELDS WITH VALUE #( ( TravelUUID = 'F5000000000000000000000000000001' ) )
      RESULT DATA(bookings).
    cl_abap_unit_assert=>assert_equals( act = lines( bookings ) exp = 1 ).
  ENDMETHOD.

  METHOD modify_and_commit.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( ( TravelUUID = 'F5000000000000000000000000000001' Description = 'Changed' ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    SELECT SINGLE FROM zrt_travel FIELDS description WHERE travel_id = '00000001' INTO @DATA(description).
    cl_abap_unit_assert=>assert_equals( act = description exp = 'Changed' ).
  ENDMETHOD.
ENDCLASS.
