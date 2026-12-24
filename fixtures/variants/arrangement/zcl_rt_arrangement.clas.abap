"! <p class="shorttext synchronized">Property of a communication arrangement</p>
CLASS zcl_rt_arrangement DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    "! The first value of a property, in the first arrangement of the scenario.
    CLASS-METHODS property
      IMPORTING scenario     TYPE string
                name         TYPE string
      RETURNING VALUE(value) TYPE string.
ENDCLASS.



CLASS zcl_rt_arrangement IMPLEMENTATION.
  METHOD property.
    DATA lr_cscn TYPE if_com_scenario_factory=>ty_query-cscn_id_range.

    lr_cscn = VALUE #( ( sign = 'I' option = 'EQ' low = scenario ) ).
    DATA(lo_factory) = cl_com_arrangement_factory=>create_instance( ).
    lo_factory->query_ca(
      EXPORTING
        is_query           = VALUE #( cscn_id_range = lr_cscn )
      IMPORTING
        et_com_arrangement = DATA(lt_ca) ).
    IF lt_ca IS INITIAL.
      RETURN.
    ENDIF.

    READ TABLE lt_ca INTO DATA(lo_ca) INDEX 1.
    READ TABLE lo_ca->get_properties( ) INTO DATA(property) WITH KEY name = name.
    IF sy-subrc = 0 AND property-values IS NOT INITIAL.
      value = property-values[ 1 ].
    ENDIF.
  ENDMETHOD.
ENDCLASS.
