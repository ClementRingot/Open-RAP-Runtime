CLASS zcl_rt_travel_legacy_job DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_apj_dt_exec_object.
    INTERFACES if_apj_rt_exec_object.
ENDCLASS.

CLASS zcl_rt_travel_legacy_job IMPLEMENTATION.
  METHOD if_apj_dt_exec_object~get_parameters.
    et_parameter_def = VALUE #( ( selname = 'P_FAIL' kind = if_apj_dt_exec_object=>parameter datatype = 'C' length = 1 param_text = 'Fail' changeable_ind = abap_true ) ).
    et_parameter_val = VALUE #( ( selname = 'P_FAIL' kind = if_apj_dt_exec_object=>parameter sign = 'I' option = 'EQ' low = 'X' ) ).
  ENDMETHOD.

  METHOD if_apj_rt_exec_object~execute.
    LOOP AT it_parameters INTO DATA(parameter) WHERE selname = 'P_FAIL' AND low = 'X'.
      RAISE EXCEPTION NEW cx_apj_rt_content( ).
    ENDLOOP.
  ENDMETHOD.
ENDCLASS.
