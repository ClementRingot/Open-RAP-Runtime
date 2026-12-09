"! <p class="shorttext synchronized">Values to compare with Open RAP Runtime (round 3)</p>
CLASS zrt_cl_round3_checks DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_oo_adt_classrun.
ENDCLASS.



CLASS zrt_cl_round3_checks IMPLEMENTATION.
  METHOD if_oo_adt_classrun~main.
    " D152: the division of packed numbers beyond 15 significant digits, rounded to the target
    DATA amount TYPE p LENGTH 16 DECIMALS 2.
    amount = '123456789012345678901234567.90'.
    amount = amount / 7.
    out->write( |D152 amount / 7: { amount }| ).
    DATA stamp TYPE timestampl.
    stamp = '20261114123456.1234567'.
    stamp = stamp / 7.
    out->write( |D152 TIMESTAMPL / 7: { stamp }| ).
    DATA half TYPE p LENGTH 16 DECIMALS 2.
    half = '-123456789012345678901234567.00'.
    half = half / 8.
    out->write( |D152 negative half / 8: { half }| ).

    " D131: the time zone of the user, and the local date and time after GET TIME
    TRY.
        out->write( |D131 user time zone: { cl_abap_context_info=>get_user_time_zone( ) }| ).
      CATCH cx_abap_context_info_error INTO DATA(error).
        out->write( |D131 user time zone: { error->get_text( ) }| ).
    ENDTRY.
    GET TIME.
    out->write( |D131 sy-zonlo { sy-zonlo }, sy-datlo { sy-datlo }, sy-timlo { sy-timlo }| ).
    out->write( |D131 system date { cl_abap_context_info=>get_system_date( ) }, system time { cl_abap_context_info=>get_system_time( ) }| ).
  ENDMETHOD.
ENDCLASS.
