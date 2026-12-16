CLASS lhc_statusall DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_instance_features FOR INSTANCE FEATURES
      IMPORTING keys REQUEST requested_features FOR StatusAll RESULT result.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR StatusAll RESULT result.
ENDCLASS.

CLASS lhc_statusall IMPLEMENTATION.
  METHOD get_instance_features.
    " the codes are frozen while a status 'Z' exists: no Edit, no new code
    SELECT SINGLE @abap_true FROM zrt_status WHERE status_code = 'Z' INTO @DATA(frozen).
    DATA(enabled) = COND #( WHEN frozen = abap_true THEN if_abap_behv=>fc-o-disabled ELSE if_abap_behv=>fc-o-enabled ).
    result = VALUE #( FOR key IN keys ( %tky           = key-%tky
                                        %action-Edit   = enabled
                                        %assoc-_Status = enabled ) ).
  ENDMETHOD.

  METHOD get_global_authorizations.
    " as the generated business configurations: Edit is authorized as a change of the table
    DATA(authorized) = if_abap_behv=>auth-allowed.
    IF requested_authorizations-%update = if_abap_behv=>mk-on.
      result-%update = authorized.
    ENDIF.
    IF requested_authorizations-%action-Edit = if_abap_behv=>mk-on.
      result-%action-Edit = authorized.
    ENDIF.
  ENDMETHOD.
ENDCLASS.

CLASS lhc_status DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_features FOR GLOBAL FEATURES
      IMPORTING REQUEST requested_features FOR Status RESULT result.
ENDCLASS.

CLASS lhc_status IMPLEMENTATION.
  METHOD get_global_features.
    result-%update = if_abap_behv=>fc-o-enabled.
    result-%delete = if_abap_behv=>fc-o-enabled.
  ENDMETHOD.
ENDCLASS.

CLASS lsc_zrt_i_status_s DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS save_modified REDEFINITION.
ENDCLASS.

CLASS lsc_zrt_i_status_s IMPLEMENTATION.
  METHOD save_modified.
    " the singleton root has no table: nothing to save for it, the codes are saved by the
    " managed runtime
  ENDMETHOD.
ENDCLASS.
