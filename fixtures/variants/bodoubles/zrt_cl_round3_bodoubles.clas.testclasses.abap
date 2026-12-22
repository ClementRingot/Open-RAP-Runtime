"! Gives the instances of the double their read-only keys.
CLASS ltd_fields_handler DEFINITION FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_botd_bufdbl_fields_handler.
    CONSTANTS travel_1  TYPE zrt_r_travel-traveluuid VALUE 'F1000000000000000000000000000001'.
    CONSTANTS booking_1 TYPE zrt_r_booking-bookinguuid VALUE 'F2000000000000000000000000000001'.
ENDCLASS.

CLASS ltd_fields_handler IMPLEMENTATION.
  METHOD if_botd_bufdbl_fields_handler~set_readonly_fields.
    CASE entity_name.
      WHEN 'ZRT_R_TRAVEL'.
        CASE operation.
          WHEN if_abap_behv=>op-m-create.
            DATA travels TYPE TABLE FOR CREATE zrt_r_travel.
            travels = instances.
            LOOP AT travels ASSIGNING FIELD-SYMBOL(<travel>).
              <travel>-TravelUUID    = travel_1.
              <travel>-OverallStatus = 'O'.
            ENDLOOP.
            instances = travels.
          WHEN if_abap_behv=>op-m-create_ba.
            CASE association_name.
              WHEN '_BOOKING'.
                TYPES ty_bookings TYPE TABLE FOR CREATE zrt_r_travel\_Booking.
                FIELD-SYMBOLS <bookings> TYPE ty_bookings.
                ASSIGN instances TO <bookings>.
                LOOP AT <bookings> ASSIGNING FIELD-SYMBOL(<parent>).
                  LOOP AT <parent>-%target ASSIGNING FIELD-SYMBOL(<booking>).
                    <booking>-BookingUUID = booking_1.
                  ENDLOOP.
                ENDLOOP.
            ENDCASE.
        ENDCASE.
    ENDCASE.
  ENDMETHOD.
ENDCLASS.


"! RAP BO Test Double Framework: the double with a transactional buffer.
CLASS ltc_buffer DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA environment TYPE REF TO if_botd_txbufdbl_bo_test_env.
    DATA double TYPE REF TO if_botd_txbufdbl_test_double.
    DATA cut TYPE REF TO zrt_cl_round3_bodoubles.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS given_travel.

    METHODS starts_empty FOR TESTING.
    METHODS creates_in_the_buffer FOR TESTING.
    METHODS create_ba_passes FOR TESTING.
    METHODS create_ba_without_parent FOR TESTING.
    METHODS create_ba_unauthorized FOR TESTING.
    METHODS update_reported FOR TESTING.
    METHODS deletes_the_children FOR TESTING.
    METHODS same_key_twice FOR TESTING.
    METHODS numbering_without_handler FOR TESTING.
    METHODS after_a_rollback FOR TESTING.
ENDCLASS.

CLASS ltc_buffer IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_botd_txbufdbl_bo_test_env=>create(
      cl_botd_txbufdbl_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD setup.
    environment->clear_doubles( ).
    double = environment->get_test_double( 'ZRT_R_TRAVEL' ).
    double->configure_additional_behavior( )->set_fields_handler( NEW ltd_fields_handler( ) ).
    cut = NEW #( ).
  ENDMETHOD.

  METHOD given_travel.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID Description ) WITH VALUE #( ( %cid = 'TRAVEL_1' TravelID = '00000001' Description = 'Of the test' ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
  ENDMETHOD.

  METHOD starts_empty.
    cl_abap_unit_assert=>assert_equals( act = cut->description( ltd_fields_handler=>travel_1 ) exp = 'NONE' ).
  ENDMETHOD.

  METHOD creates_in_the_buffer.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID Description ) WITH VALUE #( ( %cid = 'TRAVEL_1' TravelID = '00000001' Description = 'Of the test' ) )
      MAPPED DATA(mapped).
    cl_abap_unit_assert=>assert_equals( act = mapped-travel[ 1 ]-TravelUUID exp = ltd_fields_handler=>travel_1 ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( ltd_fields_handler=>travel_1 ) exp = 'Of the test' ).

    READ ENTITIES OF zrt_r_travel
      ENTITY Travel
        FIELDS ( OverallStatus TotalPrice CreatedBy ) WITH VALUE #( ( TravelUUID = ltd_fields_handler=>travel_1 ) )
      RESULT DATA(travels).
    cl_abap_unit_assert=>assert_equals( act = travels[ 1 ]-OverallStatus exp = 'O' msg = 'the read-only field of the handler' ).
    " the double has no determination and no administrative fields
    cl_abap_unit_assert=>assert_initial( act = travels[ 1 ]-CreatedBy msg = 'administrative field' ).
  ENDMETHOD.

  METHOD create_ba_passes.
    given_travel( ).
    cut->create_booking( EXPORTING travel = ltd_fields_handler=>travel_1 IMPORTING mapped = DATA(mapped) failed = DATA(failed) ).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
    cl_abap_unit_assert=>assert_equals( act = lines( mapped-booking ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = mapped-booking[ 1 ]-%cid exp = 'BOOKING_1' ).

    READ ENTITIES OF zrt_r_travel
      ENTITY Travel BY \_Booking
        FIELDS ( TravelUUID CarrierID ) WITH VALUE #( ( TravelUUID = ltd_fields_handler=>travel_1 ) )
      RESULT DATA(bookings)
      LINK DATA(links).
    cl_abap_unit_assert=>assert_equals( act = lines( bookings ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = bookings[ 1 ]-CarrierID exp = 'LH' ).
    cl_abap_unit_assert=>assert_equals( act = bookings[ 1 ]-TravelUUID exp = ltd_fields_handler=>travel_1 ).
    cl_abap_unit_assert=>assert_equals( act = links[ 1 ]-target-BookingUUID exp = ltd_fields_handler=>booking_1 ).
  ENDMETHOD.

  METHOD create_ba_without_parent.
    cut->create_booking( EXPORTING travel = ltd_fields_handler=>travel_1 IMPORTING mapped = DATA(mapped) failed = DATA(failed) ).
    cl_abap_unit_assert=>assert_initial( mapped-booking ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-TravelUUID exp = ltd_fields_handler=>travel_1 ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-not_found ).
    cl_abap_unit_assert=>assert_equals( act = failed-booking[ 1 ]-%cid exp = 'BOOKING_1' ).
  ENDMETHOD.

  METHOD create_ba_unauthorized.
    DATA bookings TYPE TABLE FOR CREATE zrt_r_travel\_Booking.
    DATA failed TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    given_travel( ).
    bookings = VALUE #( ( TravelUUID = ltd_fields_handler=>travel_1
                          %target    = VALUE #( ( %cid         = 'BOOKING_1'
                                                  BookingID    = '0001' %control-BookingID    = if_abap_behv=>mk-on
                                                  CarrierID    = 'LH'   %control-CarrierID    = if_abap_behv=>mk-on
                                                  ConnectionID = '0400' %control-ConnectionID = if_abap_behv=>mk-on ) ) ) ).
    failed-booking = VALUE #( ( %cid = 'BOOKING_1' %fail-cause = if_abap_behv=>cause-unauthorized ) ).
    double->configure_additional_behavior( )->for_modify_create_ba(
      )->when_input( double->create_modify_input_config( )->set_instance( bookings[ 1 ] )
      )->then_set_output( double->create_modify_output_config( )->set_failed( failed ) ).

    cut->create_booking( EXPORTING travel = ltd_fields_handler=>travel_1 IMPORTING mapped = DATA(mapped_cut) failed = DATA(failed_cut) ).
    cl_abap_unit_assert=>assert_initial( mapped_cut-booking ).
    cl_abap_unit_assert=>assert_equals( act = lines( failed_cut-booking ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = failed_cut-booking[ 1 ]-%fail-cause exp = if_abap_behv=>cause-unauthorized ).
  ENDMETHOD.

  METHOD update_reported.
    DATA travels TYPE TABLE FOR UPDATE zrt_r_travel.
    DATA failed TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    given_travel( ).
    cut->describe( EXPORTING travel = ltd_fields_handler=>travel_1 description = 'Changed' IMPORTING failed = DATA(failed_cut) ).
    cl_abap_unit_assert=>assert_initial( failed_cut-travel ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( ltd_fields_handler=>travel_1 ) exp = 'Changed' ).

    travels = VALUE #( ( TravelUUID = ltd_fields_handler=>travel_1 Description = 'Locked' %control-Description = if_abap_behv=>mk-on ) ).
    failed-travel = VALUE #( ( TravelUUID = ltd_fields_handler=>travel_1 %fail-cause = if_abap_behv=>cause-locked ) ).
    double->configure_additional_behavior( )->for_modify_update(
      )->when_input( double->create_modify_input_config( )->set_instance( travels[ 1 ] )
      )->then_set_output( double->create_modify_output_config( )->set_failed( failed ) ).
    cut->describe( EXPORTING travel = ltd_fields_handler=>travel_1 description = 'Locked' IMPORTING failed = failed_cut ).
    cl_abap_unit_assert=>assert_equals( act = failed_cut-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-locked ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( ltd_fields_handler=>travel_1 ) exp = 'Changed' ).
  ENDMETHOD.

  METHOD deletes_the_children.
    given_travel( ).
    cut->create_booking( ltd_fields_handler=>travel_1 ).
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel DELETE FROM VALUE #( ( TravelUUID = ltd_fields_handler=>travel_1 ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
    READ ENTITIES OF zrt_r_travel
      ENTITY Booking FROM VALUE #( ( BookingUUID = ltd_fields_handler=>booking_1 ) )
      RESULT DATA(bookings)
      FAILED DATA(failed_read).
    cl_abap_unit_assert=>assert_initial( bookings ).
    cl_abap_unit_assert=>assert_equals( act = failed_read-booking[ 1 ]-%fail-cause exp = if_abap_behv=>cause-not_found ).
  ENDMETHOD.

  METHOD same_key_twice.
    " question of round 3: the cause of the failure
    given_travel( ).
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID ) WITH VALUE #( ( %cid = 'TRAVEL_2' TravelID = '00000002' ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-%cid exp = 'TRAVEL_2' ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-conflict ).
  ENDMETHOD.

  METHOD numbering_without_handler.
    " question of round 3: field ( numbering : managed, readonly ) without a fields handler
    environment->clear_doubles( ).
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID ) WITH VALUE #( ( %cid = 'TRAVEL_1' TravelID = '00000001' ) )
      MAPPED DATA(mapped).
    cl_abap_unit_assert=>assert_not_initial( mapped-travel[ 1 ]-TravelUUID ).
  ENDMETHOD.

  METHOD after_a_rollback.
    " question of round 3: the buffer of the double after ROLLBACK ENTITIES
    given_travel( ).
    ROLLBACK ENTITIES.
    cl_abap_unit_assert=>assert_equals( act = cut->description( ltd_fields_handler=>travel_1 ) exp = 'Of the test' ).
  ENDMETHOD.
ENDCLASS.


"! RAP BO Test Double Framework: the double with mocked EML responses.
CLASS ltc_mock DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CONSTANTS travel_1 TYPE zrt_r_travel-traveluuid VALUE 'F1000000000000000000000000000001'.
    CLASS-DATA environment TYPE REF TO if_botd_mockemlapi_bo_test_env.
    DATA double TYPE REF TO if_botd_mockemlapi_test_double.
    DATA cut TYPE REF TO zrt_cl_round3_bodoubles.

    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS setup.
    METHODS read_input RETURNING VALUE(result) TYPE REF TO if_botd_mockeml_in_cfg_read.
    METHODS read_output
      IMPORTING description   TYPE zrt_r_travel-description
      RETURNING VALUE(result) TYPE REF TO if_botd_mockeml_out_cfg_read.

    METHODS create_ba_mapped FOR TESTING.
    METHODS read_result FOR TESTING.
    METHODS outputs_in_sequence FOR TESTING.
    METHODS partial_input FOR TESTING.
    METHODS ignored_input_of_an_action FOR TESTING.
    METHODS nothing_configured FOR TESTING.
ENDCLASS.

CLASS ltc_mock IMPLEMENTATION.
  METHOD class_setup.
    environment = cl_botd_mockemlapi_bo_test_env=>create(
      cl_botd_mockemlapi_bo_test_env=>prepare_environment_config( )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
  ENDMETHOD.

  METHOD class_teardown.
    environment->destroy( ).
  ENDMETHOD.

  METHOD setup.
    environment->clear_doubles( ).
    double = environment->get_test_double( 'ZRT_R_TRAVEL' ).
    cut = NEW #( ).
  ENDMETHOD.

  METHOD read_input.
    DATA travels TYPE TABLE FOR READ IMPORT zrt_r_travel.
    travels = VALUE #( ( TravelUUID = travel_1 ) ).
    DATA(builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_read( ).
    result = builder->build_input_for_eml( )->add_entity_part( builder->build_entity_part( 'ZRT_R_TRAVEL' )->set_instances_for_read( travels ) ).
  ENDMETHOD.

  METHOD read_output.
    DATA travels TYPE TABLE FOR READ RESULT zrt_r_travel.
    travels = VALUE #( ( TravelUUID = travel_1 Description = description ) ).
    result = cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_read( )->build_output_for_eml( )->set_result_for_read( travels ).
  ENDMETHOD.

  METHOD create_ba_mapped.
    DATA bookings TYPE TABLE FOR CREATE zrt_r_travel\_Booking.
    DATA mapped TYPE RESPONSE FOR MAPPED EARLY zrt_r_travel.
    bookings = VALUE #( ( TravelUUID = travel_1
                          %target    = VALUE #( ( %cid         = 'BOOKING_1'
                                                  BookingID    = '0001' %control-BookingID    = if_abap_behv=>mk-on
                                                  CarrierID    = 'LH'   %control-CarrierID    = if_abap_behv=>mk-on
                                                  ConnectionID = '0400' %control-ConnectionID = if_abap_behv=>mk-on ) ) ) ).
    mapped-booking = VALUE #( ( %cid = 'BOOKING_1' BookingUUID = 'F2000000000000000000000000000001' ) ).
    DATA(input_builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( ).
    DATA(input) = input_builder->build_input_for_eml(
      )->add_entity_part( input_builder->build_entity_part( 'ZRT_R_TRAVEL' )->set_instances_for_create_ba( bookings ) ).
    DATA(output) = cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_modify( )->build_output_for_eml( )->set_mapped( mapped ).
    double->configure_call( )->for_modify( )->when_input( input )->then_set_output( output ).

    double->verify( )->modify( input )->is_never_called( ).
    cut->create_booking( EXPORTING travel = travel_1 IMPORTING mapped = DATA(mapped_cut) failed = DATA(failed_cut) ).
    cl_abap_unit_assert=>assert_initial( failed_cut-travel ).
    cl_abap_unit_assert=>assert_equals( act = mapped_cut-booking[ 1 ]-BookingUUID exp = 'F2000000000000000000000000000001' ).
    double->verify( )->modify( input )->is_called_times( 1 ).
    double->verify( )->modify( input )->is_called_at_least( 1 ).
    double->verify( )->read( )->is_never_called( ).
  ENDMETHOD.

  METHOD read_result.
    double->configure_call( )->for_read( )->when_input( read_input( ) )->then_set_output( read_output( 'Mocked' ) ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( travel_1 ) exp = 'Mocked' ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( 'F1000000000000000000000000000002' ) exp = 'NONE' ).
    double->verify( )->read( read_input( ) )->is_called_times( 1 ).
    double->verify( )->is_called_times( 2 ).
  ENDMETHOD.

  METHOD outputs_in_sequence.
    " question of round 3: the third and the fourth call
    double->configure_call( )->for_read( )->when_input( read_input( )
      )->then_set_output( read_output( 'First' )
      )->then_set_output( read_output( 'Second' ) )->for_times( 2 ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( travel_1 ) exp = 'First' ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( travel_1 ) exp = 'Second' ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( travel_1 ) exp = 'Second' ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( travel_1 ) exp = 'NONE' ).
  ENDMETHOD.

  METHOD partial_input.
    DATA travels TYPE TABLE FOR UPDATE zrt_r_travel.
    DATA failed TYPE RESPONSE FOR FAILED EARLY zrt_r_travel.
    travels = VALUE #( ( TravelUUID = travel_1 ) ).
    failed-travel = VALUE #( ( TravelUUID = travel_1 %fail-cause = if_abap_behv=>cause-locked ) ).
    DATA(builder) = cl_botd_mockemlapi_bldrfactory=>get_input_config_builder( )->for_modify( ).
    DATA(input) = builder->build_input_for_eml( )->add_entity_part( builder->build_entity_part( 'Travel' )->set_instances_for_update( travels ) ).
    DATA(output) = cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_modify( )->build_output_for_eml( )->set_failed( failed ).

    double->configure_call( )->for_modify( )->when_partial_input( input )->then_set_output( output ).
    cut->describe( EXPORTING travel = travel_1 description = 'Any' IMPORTING failed = DATA(failed_cut) ).
    cl_abap_unit_assert=>assert_equals( act = failed_cut-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-locked ).
    double->verify( )->modify( input )->is_never_called( ).
  ENDMETHOD.

  METHOD ignored_input_of_an_action.
    DATA travels TYPE TABLE FOR ACTION RESULT zrt_r_travel\\Travel~acceptTravel.
    travels = VALUE #( ( TravelUUID = travel_1 %param-OverallStatus = 'A' ) ).
    DATA(output) = cl_botd_mockemlapi_bldrfactory=>get_output_config_builder( )->for_modify( )->build_output_for_eml( )->set_result_for_action( travels ).
    double->configure_call( )->for_modify( )->ignore_input( )->then_set_output( output ).
    cl_abap_unit_assert=>assert_equals( act = cut->accept( travel_1 ) exp = 'A' ).
  ENDMETHOD.

  METHOD nothing_configured.
    " question of round 3: a statement without a configuration
    cut->describe( EXPORTING travel = travel_1 description = 'Any' IMPORTING failed = DATA(failed) ).
    cl_abap_unit_assert=>assert_initial( failed-travel ).
    cl_abap_unit_assert=>assert_equals( act = cut->description( travel_1 ) exp = 'NONE' ).
  ENDMETHOD.
ENDCLASS.
