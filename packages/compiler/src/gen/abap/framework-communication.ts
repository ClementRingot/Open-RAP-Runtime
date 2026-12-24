/**
 * Clean-room ABAP for reading the communication arrangements (decision D213):
 * cl_com_arrangement_factory finds the arrangements of a communication scenario, whose additional
 * properties the code reads (a signature key, a plant…). The kernel (ZRAP_EML) reads them from the
 * environment; what SAP offers to create, change and delete them is not there.
 */

import type { FrameworkSource } from "./framework.js";

const IF_COM_SCENARIO_FACTORY = `INTERFACE if_com_scenario_factory PUBLIC.
  TYPES ty_scenario_id TYPE c LENGTH 50.
  TYPES: BEGIN OF ty_query,
           cscn_id_range TYPE RANGE OF ty_scenario_id,
         END OF ty_query.
ENDINTERFACE.
`;

const IF_COM_ARRANGEMENT = `INTERFACE if_com_arrangement PUBLIC.
  TYPES ty_t_value TYPE STANDARD TABLE OF string WITH DEFAULT KEY.
  TYPES: BEGIN OF ty_property,
           name   TYPE string,
           values TYPE ty_t_value,
         END OF ty_property,
         ty_t_property TYPE STANDARD TABLE OF ty_property WITH DEFAULT KEY.
  "! The additional properties of the arrangement, with their values.
  METHODS get_properties RETURNING VALUE(rt_properties) TYPE ty_t_property.
  "! The communication system (here the environment, without a name).
  METHODS get_comm_system_id RETURNING VALUE(rv_id) TYPE string.
ENDINTERFACE.
`;

const IF_COM_ARRANGEMENT_FACTORY = `INTERFACE if_com_arrangement_factory PUBLIC.
  TYPES ty_t_com_arrangement TYPE STANDARD TABLE OF REF TO if_com_arrangement WITH DEFAULT KEY.
  TYPES: BEGIN OF ty_query,
           cscn_id_range TYPE if_com_scenario_factory=>ty_query-cscn_id_range,
           ca_property   TYPE if_com_arrangement=>ty_t_property,
         END OF ty_query.
  "! The arrangements of the scenarios, with one of the values given for each property.
  METHODS query_ca
    IMPORTING is_query           TYPE ty_query OPTIONAL
    EXPORTING et_com_arrangement TYPE ty_t_com_arrangement.
ENDINTERFACE.
`;

const ZRAP_CL_COM_ARRANGEMENT = `CLASS zrap_cl_com_arrangement DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_com_arrangement.
    METHODS constructor IMPORTING properties TYPE if_com_arrangement=>ty_t_property.
  PRIVATE SECTION.
    DATA properties TYPE if_com_arrangement=>ty_t_property.
ENDCLASS.

CLASS zrap_cl_com_arrangement IMPLEMENTATION.
  METHOD constructor.
    me->properties = properties.
  ENDMETHOD.

  METHOD if_com_arrangement~get_properties.
    rt_properties = properties.
  ENDMETHOD.

  METHOD if_com_arrangement~get_comm_system_id.
    CLEAR rv_id.
  ENDMETHOD.
ENDCLASS.
`;

const CL_COM_ARRANGEMENT_FACTORY = `CLASS cl_com_arrangement_factory DEFINITION PUBLIC FINAL CREATE PRIVATE.
  PUBLIC SECTION.
    INTERFACES if_com_arrangement_factory.
    CLASS-METHODS create_instance RETURNING VALUE(ro_factory) TYPE REF TO if_com_arrangement_factory.
  PRIVATE SECTION.
    METHODS matches
      IMPORTING properties    TYPE if_com_arrangement=>ty_t_property
                wanted        TYPE if_com_arrangement=>ty_t_property
      RETURNING VALUE(result) TYPE abap_bool.
ENDCLASS.

CLASS cl_com_arrangement_factory IMPLEMENTATION.
  METHOD create_instance.
    ro_factory = NEW cl_com_arrangement_factory( ).
  ENDMETHOD.

  METHOD if_com_arrangement_factory~query_ca.
    DATA rows TYPE zrap_eml=>ty_com_rows.
    DATA row TYPE zrap_eml=>ty_com_row.
    DATA scenarios TYPE if_com_scenario_factory=>ty_query-cscn_id_range.
    DATA id TYPE if_com_scenario_factory=>ty_scenario_id.
    DATA properties TYPE if_com_arrangement=>ty_t_property.
    DATA arrangement TYPE REF TO if_com_arrangement.
    DATA value_row TYPE zrap_eml=>ty_com_row.
    FIELD-SYMBOLS <scenario> LIKE LINE OF scenarios.
    FIELD-SYMBOLS <property> LIKE LINE OF properties.

    CLEAR et_com_arrangement.
    " a variable of the environment has no namespace: /ABC/SHOP is _ABC_SHOP
    scenarios = is_query-cscn_id_range.
    LOOP AT scenarios ASSIGNING <scenario>.
      TRANSLATE <scenario>-low USING '/_'.
      TRANSLATE <scenario>-low TO UPPER CASE.
      TRANSLATE <scenario>-high USING '/_'.
      TRANSLATE <scenario>-high TO UPPER CASE.
    ENDLOOP.

    zrap_eml=>com_arrangements( IMPORTING rows = rows ).
    LOOP AT rows INTO row WHERE property IS INITIAL.
      id = row-scenario.
      IF id NOT IN scenarios.
        CONTINUE.
      ENDIF.
      CLEAR properties.
      LOOP AT rows INTO value_row WHERE scenario = row-scenario AND property IS NOT INITIAL.
        READ TABLE properties ASSIGNING <property> WITH KEY name = value_row-property.
        IF sy-subrc <> 0.
          APPEND INITIAL LINE TO properties ASSIGNING <property>.
          <property>-name = value_row-property.
        ENDIF.
        APPEND value_row-value TO <property>-values.
      ENDLOOP.
      IF matches( properties = properties wanted = is_query-ca_property ) = abap_false.
        CONTINUE.
      ENDIF.
      CREATE OBJECT arrangement TYPE zrap_cl_com_arrangement EXPORTING properties = properties.
      APPEND arrangement TO et_com_arrangement.
    ENDLOOP.
  ENDMETHOD.

  METHOD matches.
    DATA wish LIKE LINE OF wanted.
    DATA property LIKE LINE OF properties.
    DATA value TYPE string.
    DATA found TYPE abap_bool.
    LOOP AT wanted INTO wish.
      found = abap_false.
      READ TABLE properties INTO property WITH KEY name = to_upper( wish-name ).
      IF sy-subrc = 0.
        LOOP AT wish-values INTO value.
          READ TABLE property-values TRANSPORTING NO FIELDS WITH KEY table_line = value.
          IF sy-subrc = 0.
            found = abap_true.
          ENDIF.
        ENDLOOP.
      ENDIF.
      IF found = abap_false.
        result = abap_false.
        RETURN.
      ENDIF.
    ENDLOOP.
    result = abap_true.
  ENDMETHOD.
ENDCLASS.
`;

export const COMMUNICATION_FRAMEWORK_SOURCES: FrameworkSource[] = [
  { fileName: "if_com_scenario_factory.intf.abap", source: IF_COM_SCENARIO_FACTORY },
  { fileName: "if_com_arrangement.intf.abap", source: IF_COM_ARRANGEMENT },
  { fileName: "if_com_arrangement_factory.intf.abap", source: IF_COM_ARRANGEMENT_FACTORY },
  { fileName: "zrap_cl_com_arrangement.clas.abap", source: ZRAP_CL_COM_ARRANGEMENT },
  { fileName: "cl_com_arrangement_factory.clas.abap", source: CL_COM_ARRANGEMENT_FACTORY },
];

/** The kernel entry, declared in ZRAP_EML (body replaced at run time). */
export const COMMUNICATION_KERNEL_DEFINITIONS = `    TYPES: BEGIN OF ty_com_row,
             scenario TYPE string,
             property TYPE string,
             value    TYPE string,
           END OF ty_com_row,
           ty_com_rows TYPE STANDARD TABLE OF ty_com_row WITH EMPTY KEY.
    "! The communication arrangements of the environment and the values of their properties (D213).
    CLASS-METHODS com_arrangements EXPORTING rows TYPE ty_com_rows.
`;

export const COMMUNICATION_KERNEL_IMPLEMENTATIONS = "  METHOD com_arrangements.\n  ENDMETHOD.\n";
