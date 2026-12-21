"! <p class="shorttext synchronized">ABAP 9.15 to 9.21 to compare with Open RAP (round 3)</p>
CLASS zrt_cl_round3_bridges DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_oo_adt_classrun.
ENDCLASS.



CLASS zrt_cl_round3_bridges IMPLEMENTATION.
  METHOD if_oo_adt_classrun~main.
    " D180: the constructs Open RAP Runtime bridges while abaplint does not know them
    TYPES: BEGIN OF ty_row,
             carrier TYPE c LENGTH 3,
             connid  TYPE n LENGTH 4,
             price   TYPE i,
           END OF ty_row.
    DATA rows TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA keyed TYPE STANDARD TABLE OF ty_row WITH NON-UNIQUE KEY carrier.
    DATA unkeyed TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA numbers TYPE STANDARD TABLE OF i WITH EMPTY KEY.
    DATA flag TYPE abap_boolean.
    DATA count TYPE i VALUE 3.
    DATA half TYPE f VALUE '0.5'.
    DATA rounded TYPE p LENGTH 8 DECIMALS 4.

    rows = VALUE #( ( carrier = 'LH' connid = '0400' price = 1 ) ( carrier = 'AA' connid = '0017' price = 2 )
                    ( carrier = 'LH' connid = '0400' price = 3 ) ( carrier = 'LH' connid = '0401' price = 4 ) ).
    keyed = rows.
    unkeyed = rows.
    DELETE DUPLICATES FROM rows COMPARING carrier connid.
    out->write( |DELETE DUPLICATES COMPARING carrier connid: sy-subrc { sy-subrc }, prices { REDUCE string( INIT s = `` FOR r IN rows NEXT s = s && r-price ) }| ).
    DELETE DUPLICATES FROM keyed.
    out->write( |DELETE DUPLICATES (primary key carrier): { REDUCE string( INIT s = `` FOR r IN keyed NEXT s = s && r-price ) }| ).
    DELETE DUPLICATES FROM unkeyed.
    out->write( |DELETE DUPLICATES (empty primary key): sy-subrc { sy-subrc }, { lines( unkeyed ) } rows| ).
    numbers = VALUE #( ( 3 ) ( 1 ) ( 3 ) ( 2 ) ( 1 ) ).
    DELETE DUPLICATES FROM numbers COMPARING table_line.
    out->write( |DELETE DUPLICATES COMPARING table_line: { REDUCE string( INIT s = `` FOR n IN numbers NEXT s = s && n ) }| ).
    DELETE DUPLICATES FROM numbers COMPARING ALL FIELDS.
    out->write( |DELETE DUPLICATES without duplicates: sy-subrc { sy-subrc }| ).

    IF count AND flag IS INITIAL.
      out->write( `IF count AND flag IS INITIAL: true` ).
    ENDIF.
    flag = count > 2.
    out->write( |flag = count > 2: '{ flag }'| ).
    flag = count > 5 OR rows IS INITIAL.
    out->write( |flag = count > 5 OR rows IS INITIAL: '{ flag }', COND { COND string( WHEN flag THEN `t` ELSE `f` ) }, xsdbool( count ) '{ xsdbool( count ) }'| ).

    out->write( |factorial( 5 ) { CONV i( factorial( 5 ) ) }, binomial( n = 5 k = 2 ) { CONV i( binomial( n = 5 k = 2 ) ) }, gamma( 5 ) { CONV i( gamma( 5 ) ) }| ).
    out->write( |binomial( n = -5 k = 2 ) { CONV i( binomial( n = -5 k = 2 ) ) }, binomial( n = 0 k = 0 ) { CONV i( binomial( n = 0 k = 0 ) ) }| ).
    rounded = erf( half ).
    out->write( |erf( 0.5 ) { rounded }| ).
    rounded = erfc_inv( half ).
    out->write( |erfc_inv( 0.5 ) { rounded }| ).
    rounded = log_gamma( 10 ).
    out->write( |log_gamma( 10 ) { rounded }| ).
    rounded = gamma_lower( arg = 2 limit = 1 ).
    out->write( |gamma_lower( arg = 2 limit = 1 ) { rounded }| ).
    rounded = gamma_lower( arg = 2 limit = 1 normalized = abap_true ).
    out->write( |gamma_lower( arg = 2 limit = 1 normalized = abap_true ) { rounded }| ).
    rounded = gamma_lower( arg = 2 limit = half normalized = abap_true inverse = abap_true ).
    out->write( |gamma_lower( arg = 2 limit = 0.5 inverse ) { rounded }| ).
    TRY.
        rounded = factorial( 171 ).
      CATCH cx_sy_arithmetic_overflow INTO DATA(overflow).
        out->write( |factorial( 171 ): { overflow->get_text( ) }| ).
    ENDTRY.
    TRY.
        rounded = gamma( 0 ).
      CATCH cx_sy_arithmetic_error INTO DATA(pole).
        out->write( |gamma( 0 ): { cl_abap_classdescr=>get_class_name( pole ) } { pole->get_text( ) }| ).
    ENDTRY.
  ENDMETHOD.
ENDCLASS.
