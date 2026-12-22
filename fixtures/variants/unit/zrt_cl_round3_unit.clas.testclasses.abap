"! The fixture and the tests its subclass inherits.
CLASS ltc_base DEFINITION ABSTRACT FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PROTECTED SECTION.
    CLASS-DATA started TYPE i.
    DATA cut   TYPE REF TO zrt_cl_round3_unit.
    DATA steps TYPE string.

    METHODS redefined FOR TESTING.

  PRIVATE SECTION.
    CLASS-METHODS class_setup.
    METHODS setup.
    METHODS inherited FOR TESTING.
ENDCLASS.

CLASS ltc_base IMPLEMENTATION.
  METHOD class_setup.
    started = started + 1.
  ENDMETHOD.

  METHOD setup.
    cut = NEW #( ).
    steps = |{ steps }base|.
  ENDMETHOD.

  METHOD inherited.
    cl_abap_unit_assert=>assert_equals( act = cut->total( fee = '10.50' flights = '89.50' )
                                        exp = 100 ).
  ENDMETHOD.

  METHOD redefined.
    cl_abap_unit_assert=>fail( 'the subclass redefines this test' ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_inheriting DEFINITION FINAL INHERITING FROM ltc_base FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PROTECTED SECTION.
    METHODS redefined REDEFINITION.

  PRIVATE SECTION.
    METHODS setup.
    METHODS own FOR TESTING.
ENDCLASS.

CLASS ltc_inheriting IMPLEMENTATION.
  METHOD setup.
    steps = |{ steps } sub|.
  ENDMETHOD.

  METHOD redefined.
    cl_abap_unit_assert=>assert_equals( act = steps exp = `base sub` msg = 'the setup of the superclass runs first' ).
  ENDMETHOD.

  METHOD own.
    cl_abap_unit_assert=>assert_equals( act = started exp = 1 msg = 'class_setup runs once' ).
  ENDMETHOD.
ENDCLASS.


"! Assertions that hold.
CLASS ltc_assertions DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    TYPES: BEGIN OF ty_flight,
             carrier TYPE c LENGTH 3,
             price   TYPE i,
           END OF ty_flight.
    TYPES tt_flight TYPE STANDARD TABLE OF ty_flight WITH EMPTY KEY.
    TYPES tt_hashed TYPE HASHED TABLE OF ty_flight WITH UNIQUE KEY carrier.

    METHODS values FOR TESTING.
    METHODS numbers FOR TESTING.
    METHODS references FOR TESTING.
    METHODS texts FOR TESTING.
    METHODS tables FOR TESTING.
    METHODS return_codes FOR TESTING.
    METHODS constraint FOR TESTING.
    METHODS exception FOR TESTING.
ENDCLASS.

CLASS ltc_between DEFINITION FINAL FOR TESTING.
  PUBLIC SECTION.
    INTERFACES if_constraint.
    METHODS constructor IMPORTING lower TYPE i upper TYPE i.

  PRIVATE SECTION.
    DATA lower TYPE i.
    DATA upper TYPE i.
ENDCLASS.

CLASS ltc_between IMPLEMENTATION.
  METHOD constructor.
    me->lower = lower.
    me->upper = upper.
  ENDMETHOD.

  METHOD if_constraint~is_valid.
    result = xsdbool( data_object >= lower AND data_object <= upper ).
  ENDMETHOD.

  METHOD if_constraint~get_description.
    result = VALUE #( ( |a number from { lower } to { upper }| ) ).
  ENDMETHOD.
ENDCLASS.

CLASS ltc_assertions IMPLEMENTATION.
  METHOD values.
    DATA(flight) = VALUE ty_flight( carrier = 'LH' price = 100 ).

    cl_abap_unit_assert=>assert_equals( act = flight exp = VALUE ty_flight( carrier = 'LH' price = 100 ) ).
    cl_abap_unit_assert=>assert_equals( act = 'LH ' exp = `LH` ).
    cl_abap_unit_assert=>assert_differs( act = 'LH' exp = 'AF' ).
    cl_abap_unit_assert=>assert_initial( VALUE ty_flight( ) ).
    cl_abap_unit_assert=>assert_not_initial( flight ).
    cl_abap_unit_assert=>assert_true( xsdbool( flight-price > 10 ) ).
    cl_abap_unit_assert=>assert_false( xsdbool( flight-price > 1000 ) ).
  ENDMETHOD.

  METHOD numbers.
    DATA third TYPE f.
    third = 1 / 3.

    cl_abap_unit_assert=>assert_equals( act = third exp = CONV f( '0.3333' ) tol = CONV f( '0.001' ) ).
    cl_abap_unit_assert=>assert_equals_float( act = third exp = CONV f( '0.33333' ) rtol = CONV f( '0.0001' ) ).
    cl_abap_unit_assert=>assert_number_between( number = 5 lower = 1 upper = 5 ).
  ENDMETHOD.

  METHOD references.
    DATA cut TYPE REF TO zrt_cl_round3_unit.

    cl_abap_unit_assert=>assert_not_bound( cut ).
    cut = NEW #( ).
    cl_abap_unit_assert=>assert_bound( cut ).
    cl_abap_unit_assert=>assert_equals( act = cut exp = cut ).
  ENDMETHOD.

  METHOD texts.
    cl_abap_unit_assert=>assert_char_cp( act = 'Travel 42' exp = 'travel*' ).
    cl_abap_unit_assert=>assert_char_np( act = 'Travel 42' exp = 'Booking*' ).
    cl_abap_unit_assert=>assert_text_matches( pattern = '[A-Z][a-z]+ \d+' text = 'Travel 42' ).
  ENDMETHOD.

  METHOD tables.
    DATA(flights) = VALUE tt_flight( ( carrier = 'LH' price = 1 ) ( carrier = 'AF' price = 2 ) ).

    cl_abap_unit_assert=>assert_equals( act = lines( flights ) exp = 2 ).
    cl_abap_unit_assert=>assert_table_contains( line = VALUE ty_flight( carrier = 'AF' price = 2 ) table = flights ).
    cl_abap_unit_assert=>assert_table_not_contains( line = VALUE ty_flight( carrier = 'AF' price = 3 ) table = flights ).
    cl_abap_unit_assert=>assert_equals( act = VALUE tt_hashed( ( carrier = 'LH' ) ( carrier = 'AF' ) )
                                        exp = VALUE tt_hashed( ( carrier = 'AF' ) ( carrier = 'LH' ) )
                                        ignore_hash_sequence = abap_true ).
  ENDMETHOD.

  METHOD return_codes.
    DATA(flights) = VALUE tt_flight( ( carrier = 'LH' ) ).

    READ TABLE flights WITH KEY carrier = 'LH' TRANSPORTING NO FIELDS.
    cl_abap_unit_assert=>assert_subrc( ).
    READ TABLE flights WITH KEY carrier = 'AF' TRANSPORTING NO FIELDS.
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
  ENDMETHOD.

  METHOD constraint.
    cl_abap_unit_assert=>assert_that( act = 5 exp = NEW ltc_between( lower = 1 upper = 9 ) ).
  ENDMETHOD.

  METHOD exception.
    TRY.
        NEW zrt_cl_round3_unit( )->share( price = 100 persons = 0 ).
        cl_abap_unit_assert=>fail( 'cx_sy_zerodivide expected' ).
      CATCH cx_sy_zerodivide.
        RETURN.
    ENDTRY.
  ENDMETHOD.
ENDCLASS.


"! Tests that do not pass, on purpose: how each one ends is what round 3 compares.
CLASS ltc_outcomes DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    TYPES: BEGIN OF ty_flight,
             carrier TYPE c LENGTH 3,
             price   TYPE i,
           END OF ty_flight.
    TYPES tt_flight TYPE STANDARD TABLE OF ty_flight WITH EMPTY KEY.

    METHODS not_caught FOR TESTING.
    METHODS goes_on FOR TESTING.
    METHODS raises FOR TESTING.
    METHODS not_executed FOR TESTING.
    METHODS part_of_text FOR TESTING.
    METHODS compares_tables FOR TESTING.
    METHODS constraint FOR TESTING.
ENDCLASS.

CLASS ltc_outcomes IMPLEMENTATION.
  METHOD not_caught.
    TRY.
        cl_abap_unit_assert=>fail( 'CATCH cx_root does not catch an assertion' ).
      CATCH cx_root.
        RETURN.
    ENDTRY.
  ENDMETHOD.

  METHOD goes_on.
    DATA(failed) = cl_abap_unit_assert=>assert_equals( act = 1 exp = 2 msg = 'first' quit = if_abap_unit_constant=>quit-no ).
    cl_abap_unit_assert=>assert_false( act = failed msg = 'second: the result is abap_true' ).
  ENDMETHOD.

  METHOD raises.
    NEW zrt_cl_round3_unit( )->share( price = 100 persons = 0 ).
  ENDMETHOD.

  METHOD not_executed.
    cl_abap_unit_assert=>skip( 'not today' ).
  ENDMETHOD.

  METHOD part_of_text.
    cl_abap_unit_assert=>assert_text_matches( pattern = '\d+' text = 'Travel 42' msg = 'the whole text must match' ).
  ENDMETHOD.

  METHOD compares_tables.
    cl_abap_unit_assert=>assert_equals( act = VALUE tt_flight( ( carrier = 'LH' price = 1 ) ( carrier = 'AF' price = 2 ) )
                                        exp = VALUE tt_flight( ( carrier = 'LH' price = 1 ) ( carrier = 'AZ' price = 3 ) ) ).
  ENDMETHOD.

  METHOD constraint.
    cl_abap_unit_assert=>assert_that( act = 50 exp = NEW ltc_between( lower = 1 upper = 9 ) ).
  ENDMETHOD.
ENDCLASS.


"! A setup that fails: does the teardown run?
CLASS ltc_setup_fails DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS setup.
    METHODS teardown.
    METHODS test FOR TESTING.
ENDCLASS.

CLASS ltc_setup_fails IMPLEMENTATION.
  METHOD setup.
    cl_abap_unit_assert=>fail( 'setup' ).
  ENDMETHOD.

  METHOD teardown.
    cl_abap_unit_assert=>fail( 'teardown ran' ).
  ENDMETHOD.

  METHOD test.
    cl_abap_unit_assert=>fail( 'test ran' ).
  ENDMETHOD.
ENDCLASS.


"! What a test method writes without a commit: does the next one see it?
CLASS ltc_isolation DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    METHODS first FOR TESTING.
    METHODS second FOR TESTING.
    METHODS insert_travel.
ENDCLASS.

CLASS ltc_isolation IMPLEMENTATION.
  METHOD first.
    insert_travel( ).
  ENDMETHOD.

  METHOD second.
    insert_travel( ).
  ENDMETHOD.

  METHOD insert_travel.
    DATA travel TYPE zrt_travel.

    SELECT COUNT( * ) FROM zrt_travel WHERE travel_id = '99999901' INTO @DATA(count).
    cl_abap_unit_assert=>assert_equals( act = count exp = 0 msg = 'the other test left its travel' ).
    travel-travel_uuid = 'F0000000000000000000000000000001'.
    travel-travel_id = '99999901'.
    INSERT zrt_travel FROM @travel.
    cl_abap_unit_assert=>assert_subrc( ).
  ENDMETHOD.
ENDCLASS.


"! A failure that ends the test class: is the other method executed?
CLASS ltc_quit_class DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS first FOR TESTING.
    METHODS second FOR TESTING.
ENDCLASS.

CLASS ltc_quit_class IMPLEMENTATION.
  METHOD first.
    cl_abap_unit_assert=>fail( msg = 'ends the class' quit = if_abap_unit_constant=>quit-class ).
  ENDMETHOD.

  METHOD second.
    cl_abap_unit_assert=>fail( msg = 'ends the class' quit = if_abap_unit_constant=>quit-class ).
  ENDMETHOD.
ENDCLASS.
