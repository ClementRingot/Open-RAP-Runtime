CLASS zcl_rt_travel_job DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_apj_rt_run.
    DATA p_text TYPE c LENGTH 40.
    DATA s_id TYPE RANGE OF zrt_travel-travel_id.
ENDCLASS.

CLASS zcl_rt_travel_job IMPLEMENTATION.
  METHOD if_apj_rt_run~execute.
    DATA name TYPE cl_apj_rt_api=>ty_jobname.
    DATA count TYPE cl_apj_rt_api=>ty_jobcount.
    DATA template TYPE cl_apj_rt_api=>ty_template_name.
    DATA status TYPE cl_apj_rt_api=>ty_job_status.
    TRY.
        cl_apj_rt_api=>get_job_runtime_info( IMPORTING ev_jobname = name ev_jobcount = count ev_template_name = template ).
        cl_apj_rt_api=>get_job_status( EXPORTING iv_jobname = name iv_jobcount = count IMPORTING ev_job_status = status ).
      CATCH cx_apj_rt.
        RAISE EXCEPTION NEW cx_apj_rt_run( ).
    ENDTRY.
    SELECT travel_uuid FROM zrt_travel WHERE travel_id IN @s_id INTO TABLE @DATA(travels).
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( FOR travel IN travels ( TravelUUID = travel-travel_uuid Description = |{ p_text } { template } { status } { sy-uname }| ) ).
  ENDMETHOD.
ENDCLASS.
