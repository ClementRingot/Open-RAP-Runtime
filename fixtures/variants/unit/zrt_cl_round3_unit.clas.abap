"! Round 3 (D185): a class to test, and the behavior of ABAP Unit itself in its test classes.
"! Run its tests in ADT (Run As, ABAP Unit Test) and compare them with the ones of rapt test.
CLASS zrt_cl_round3_unit DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    TYPES ty_price TYPE p LENGTH 9 DECIMALS 2.

    METHODS total
      IMPORTING fee           TYPE ty_price
                flights       TYPE ty_price
      RETURNING VALUE(result) TYPE ty_price.

    METHODS share
      IMPORTING price         TYPE i
                persons       TYPE i
      RETURNING VALUE(result) TYPE i.
ENDCLASS.

CLASS zrt_cl_round3_unit IMPLEMENTATION.
  METHOD total.
    result = fee + flights.
  ENDMETHOD.

  METHOD share.
    result = price / persons.
  ENDMETHOD.
ENDCLASS.
