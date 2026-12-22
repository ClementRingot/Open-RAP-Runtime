/**
 * Clean-room classes of the test double frameworks for the database (decision D186), written from
 * the public documentation of SAP: the ABAP SQL Test Double Framework (`cl_osql_test_environment`)
 * and the CDS Test Double Framework (`cl_cds_test_environment`). The doubles are made in the kernel
 * (ZRAP_EML=>unit_…), in the database of the test.
 */

import type { FrameworkSource } from "./framework.js";

const ACCESS_CONTROL = `INTERFACE zrap_if_access_control_double PUBLIC.
  METHODS disable_access_control.
ENDINTERFACE.
`;

const testData = (name: string): string => `INTERFACE if_${name}_test_data PUBLIC.
  "! The kernel keeps the rows; 0 is an initial reference.
  DATA id TYPE i READ-ONLY.
ENDINTERFACE.
`;

const testDataClass = (name: string): string => `CLASS cl_${name}_test_data DEFINITION PUBLIC FINAL CREATE PRIVATE.
  PUBLIC SECTION.
    INTERFACES if_${name}_test_data.
    CLASS-METHODS create
      IMPORTING i_data        TYPE ANY TABLE
      RETURNING VALUE(result) TYPE REF TO if_${name}_test_data.
ENDCLASS.

CLASS cl_${name}_test_data IMPLEMENTATION.
  METHOD create.
    DATA test_data TYPE REF TO cl_${name}_test_data.
    CREATE OBJECT test_data.
    test_data->if_${name}_test_data~id = zrap_eml=>unit_test_data( i_data ).
    result = test_data.
  ENDMETHOD.
ENDCLASS.
`;

const stub = (name: string): string => `INTERFACE if_${name}_stub PUBLIC.
  METHODS insert
    IMPORTING i_test_data TYPE REF TO if_${name}_test_data.
ENDINTERFACE.
`;

const environment = (name: string, more: string): string => `INTERFACE if_${name}_test_environment PUBLIC.
${more}
  METHODS insert_test_data
    IMPORTING i_data TYPE ANY TABLE.
  METHODS get_double
    IMPORTING i_name        TYPE csequence
    RETURNING VALUE(result) TYPE REF TO if_${name}_stub.
  METHODS get_access_control_double
    RETURNING VALUE(result) TYPE REF TO zrap_if_access_control_double.
  METHODS clear_doubles.
  METHODS destroy.
ENDINTERFACE.
`;

/** The double of one table or entity, and the methods both environments share. */
const doubleClass = (name: string): string => `CLASS zrap_cl_${name}_double DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_${name}_stub.
    INTERFACES zrap_if_access_control_double.
    METHODS constructor
      IMPORTING id   TYPE i
                name TYPE csequence OPTIONAL.
  PRIVATE SECTION.
    DATA mv_id TYPE i.
    DATA mv_name TYPE string.
ENDCLASS.

CLASS zrap_cl_${name}_double IMPLEMENTATION.
  METHOD constructor.
    mv_id = id.
    mv_name = name.
  ENDMETHOD.

  METHOD if_${name}_stub~insert.
    DATA test_data TYPE i.
    IF i_test_data IS BOUND.
      test_data = i_test_data->id.
    ENDIF.
    zrap_eml=>unit_environment( id = mv_id operation = \`INSERT_TEST_DATA\` name = mv_name data = test_data ).
  ENDMETHOD.

  METHOD zrap_if_access_control_double~disable_access_control.
    " the ABAP SQL of the application does not apply the access controls
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const environmentMethods = (name: string): string => `  METHOD if_${name}_test_environment~insert_test_data.
    zrap_eml=>unit_environment( id = mv_id operation = \`INSERT\` data = i_data ).
  ENDMETHOD.

  METHOD if_${name}_test_environment~get_double.
    CREATE OBJECT result TYPE zrap_cl_${name}_double EXPORTING id = mv_id name = i_name.
  ENDMETHOD.

  METHOD if_${name}_test_environment~get_access_control_double.
    CREATE OBJECT result TYPE zrap_cl_${name}_double EXPORTING id = mv_id.
  ENDMETHOD.

  METHOD if_${name}_test_environment~clear_doubles.
    zrap_eml=>unit_environment( id = mv_id operation = \`CLEAR\` ).
  ENDMETHOD.

  METHOD if_${name}_test_environment~destroy.
    zrap_eml=>unit_environment( id = mv_id operation = \`DESTROY\` ).
  ENDMETHOD.
`;

const CL_OSQL_TEST_ENVIRONMENT = `CLASS cl_osql_test_environment DEFINITION PUBLIC FINAL CREATE PRIVATE.
  PUBLIC SECTION.
    INTERFACES if_osql_test_environment.
    CLASS-METHODS create
      IMPORTING i_dependency_list TYPE if_osql_test_environment=>ty_t_sobjnames
      RETURNING VALUE(result)     TYPE REF TO if_osql_test_environment.
  PRIVATE SECTION.
    DATA mv_id TYPE i.
ENDCLASS.

CLASS cl_osql_test_environment IMPLEMENTATION.
  METHOD create.
    DATA environment TYPE REF TO cl_osql_test_environment.
    CREATE OBJECT environment.
    environment->mv_id = zrap_eml=>unit_sql_environment( i_dependency_list ).
    result = environment.
  ENDMETHOD.

${environmentMethods("osql")}ENDCLASS.
`;

const CL_CDS_TEST_ENVIRONMENT = `CLASS cl_cds_test_environment DEFINITION PUBLIC FINAL CREATE PRIVATE.
  PUBLIC SECTION.
    INTERFACES if_cds_test_environment.
    CLASS-METHODS create
      IMPORTING i_for_entity               TYPE csequence
                i_dependency_list          TYPE if_cds_test_environment=>ty_t_dependencies OPTIONAL
                i_select_base_dependencies TYPE abap_bool DEFAULT abap_false
                test_associations          TYPE abap_bool DEFAULT abap_false
      RETURNING VALUE(result)              TYPE REF TO if_cds_test_environment.
    CLASS-METHODS create_for_multiple_cds
      IMPORTING i_for_entities TYPE if_cds_test_environment=>ty_t_entities
      RETURNING VALUE(result)  TYPE REF TO if_cds_test_environment.
  PRIVATE SECTION.
    DATA mv_id TYPE i.
    CLASS-METHODS new_environment
      IMPORTING it_entities    TYPE if_cds_test_environment=>ty_t_entities
                iv_redirection TYPE abap_bool
      RETURNING VALUE(result)  TYPE REF TO if_cds_test_environment.
ENDCLASS.

CLASS cl_cds_test_environment IMPLEMENTATION.
  METHOD create.
    DATA entities TYPE if_cds_test_environment=>ty_t_entities.
    DATA entity LIKE LINE OF entities.
    entity-i_for_entity = i_for_entity.
    entity-i_dependency_list = i_dependency_list.
    entity-i_select_base_dependencies = i_select_base_dependencies.
    entity-test_associations = test_associations.
    APPEND entity TO entities.
    result = new_environment( it_entities = entities iv_redirection = abap_false ).
  ENDMETHOD.

  METHOD create_for_multiple_cds.
    " the redirection of ABAP SQL is on, as on SAP
    result = new_environment( it_entities = i_for_entities iv_redirection = abap_true ).
  ENDMETHOD.

  METHOD new_environment.
    DATA environment TYPE REF TO cl_cds_test_environment.
    CREATE OBJECT environment.
    environment->mv_id = zrap_eml=>unit_cds_environment( entities = it_entities redirection = iv_redirection ).
    result = environment.
  ENDMETHOD.

  METHOD if_cds_test_environment~enable_double_redirection.
    zrap_eml=>unit_environment( id = mv_id operation = \`REDIRECT\` ).
  ENDMETHOD.

  METHOD if_cds_test_environment~disable_double_redirection.
    zrap_eml=>unit_environment( id = mv_id operation = \`NO_REDIRECT\` ).
  ENDMETHOD.

${environmentMethods("cds")}ENDCLASS.
`;

const OSQL_TYPES = `  TYPES ty_sobjname TYPE c LENGTH 40.\n  TYPES ty_t_sobjnames TYPE STANDARD TABLE OF ty_sobjname WITH DEFAULT KEY.`;

const CDS_TYPES = `  TYPES:
    BEGIN OF ty_dependency,
      name TYPE c LENGTH 40,
      type TYPE c LENGTH 10,
    END OF ty_dependency.
  TYPES ty_t_dependencies TYPE STANDARD TABLE OF ty_dependency WITH DEFAULT KEY.
  TYPES:
    BEGIN OF ty_entity,
      i_for_entity               TYPE string,
      i_dependency_list          TYPE ty_t_dependencies,
      i_select_base_dependencies TYPE abap_bool,
      test_associations          TYPE abap_bool,
    END OF ty_entity.
  TYPES ty_t_entities TYPE STANDARD TABLE OF ty_entity WITH DEFAULT KEY.
  METHODS enable_double_redirection.
  METHODS disable_double_redirection.`;

export const TEST_DOUBLE_KERNEL_DEFINITIONS = `    "! Test doubles of the database (D186): cl_osql_test_environment and cl_cds_test_environment.
    CLASS-METHODS unit_sql_environment
      IMPORTING dependencies TYPE any
      RETURNING VALUE(id)    TYPE i.
    CLASS-METHODS unit_cds_environment
      IMPORTING entities    TYPE any
                redirection TYPE abap_bool
      RETURNING VALUE(id)   TYPE i.
    CLASS-METHODS unit_environment
      IMPORTING id        TYPE i
                operation TYPE string
                name      TYPE csequence OPTIONAL
                data      TYPE any OPTIONAL.
    CLASS-METHODS unit_test_data
      IMPORTING data      TYPE any
      RETURNING VALUE(id) TYPE i.
`;

export const TEST_DOUBLE_KERNEL_IMPLEMENTATIONS = ["unit_sql_environment", "unit_cds_environment", "unit_environment", "unit_test_data"].map((m) => `  METHOD ${m}.\n  ENDMETHOD.\n`).join("");

const intf = (name: string, source: string): FrameworkSource => ({ fileName: `${name}.intf.abap`, source });
const clas = (name: string, source: string): FrameworkSource => ({ fileName: `${name}.clas.abap`, source });

export const TEST_DOUBLE_FRAMEWORK_SOURCES: FrameworkSource[] = [
  intf("zrap_if_access_control_double", ACCESS_CONTROL),
  intf("if_osql_test_data", testData("osql")),
  clas("cl_osql_test_data", testDataClass("osql")),
  intf("if_osql_stub", stub("osql")),
  intf("if_osql_test_environment", environment("osql", OSQL_TYPES)),
  clas("zrap_cl_osql_double", doubleClass("osql")),
  clas("cl_osql_test_environment", CL_OSQL_TEST_ENVIRONMENT),
  intf("if_cds_test_data", testData("cds")),
  clas("cl_cds_test_data", testDataClass("cds")),
  intf("if_cds_stub", stub("cds")),
  intf("if_cds_test_environment", environment("cds", CDS_TYPES)),
  clas("zrap_cl_cds_double", doubleClass("cds")),
  clas("cl_cds_test_environment", CL_CDS_TEST_ENVIRONMENT),
];
