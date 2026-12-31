/**
 * Clean-room class of the ABAP OO Test Double Framework (decision D229), written from the public
 * documentation of SAP: `cl_abap_testdouble` makes a test double of a global interface or class,
 * whose method calls are configured (`configure_call( double )->returning( … )`) and counted
 * (`and_expect( )->is_called_times( n )`, `verify_expectations( double )`). The doubles are objects
 * of the kernel (ZRAP_EML=>testdouble_…): ABAP cannot make a class at run time.
 */

import type { FrameworkSource } from "./framework.js";

const EXPECTATION = `INTERFACE if_abap_testdouble_expect PUBLIC.
  METHODS is_called_once.
  METHODS is_never_called.
  METHODS is_called_times
    IMPORTING times TYPE i.
ENDINTERFACE.
`;

const CONFIG = `INTERFACE if_abap_testdouble_config PUBLIC.
  METHODS returning
    IMPORTING value       TYPE any
    RETURNING VALUE(self) TYPE REF TO if_abap_testdouble_config.
  METHODS set_parameter
    IMPORTING name        TYPE csequence
              value       TYPE any
    RETURNING VALUE(self) TYPE REF TO if_abap_testdouble_config.
  METHODS ignore_parameter
    IMPORTING name        TYPE csequence
    RETURNING VALUE(self) TYPE REF TO if_abap_testdouble_config.
  METHODS ignore_all_parameters
    RETURNING VALUE(self) TYPE REF TO if_abap_testdouble_config.
  METHODS raise_exception
    IMPORTING exception   TYPE REF TO cx_root
    RETURNING VALUE(self) TYPE REF TO if_abap_testdouble_config.
  METHODS times
    IMPORTING times       TYPE i
    RETURNING VALUE(self) TYPE REF TO if_abap_testdouble_config.
  METHODS and_expect
    RETURNING VALUE(expectation) TYPE REF TO if_abap_testdouble_expect.
ENDINTERFACE.
`;

const set = (operation: string, args = ""): string => `    zrap_eml=>testdouble_set( id = id operation = \`${operation}\`${args} ).\n    self = me.\n`;

const ZRAP_CONFIG = `CLASS zrap_cl_testdouble_config DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_abap_testdouble_config.
    INTERFACES if_abap_testdouble_expect.
    METHODS constructor IMPORTING id TYPE i.
  PRIVATE SECTION.
    DATA id TYPE i.
ENDCLASS.

CLASS zrap_cl_testdouble_config IMPLEMENTATION.
  METHOD constructor.
    me->id = id.
  ENDMETHOD.

  METHOD if_abap_testdouble_config~returning.
${set("RETURNING", " value = value")}  ENDMETHOD.

  METHOD if_abap_testdouble_config~set_parameter.
${set("SET_PARAMETER", " name = name value = value")}  ENDMETHOD.

  METHOD if_abap_testdouble_config~ignore_parameter.
${set("IGNORE_PARAMETER", " name = name")}  ENDMETHOD.

  METHOD if_abap_testdouble_config~ignore_all_parameters.
${set("IGNORE_ALL")}  ENDMETHOD.

  METHOD if_abap_testdouble_config~raise_exception.
${set("RAISE", " value = exception")}  ENDMETHOD.

  METHOD if_abap_testdouble_config~times.
${set("TIMES", " times = times")}  ENDMETHOD.

  METHOD if_abap_testdouble_config~and_expect.
    expectation = me.
  ENDMETHOD.

  METHOD if_abap_testdouble_expect~is_called_once.
    zrap_eml=>testdouble_set( id = id operation = \`EXPECT\` times = 1 ).
  ENDMETHOD.

  METHOD if_abap_testdouble_expect~is_never_called.
    zrap_eml=>testdouble_set( id = id operation = \`EXPECT\` times = 0 ).
  ENDMETHOD.

  METHOD if_abap_testdouble_expect~is_called_times.
    zrap_eml=>testdouble_set( id = id operation = \`EXPECT\` times = times ).
  ENDMETHOD.
ENDCLASS.
`;

const CL_ABAP_TESTDOUBLE = `CLASS cl_abap_testdouble DEFINITION PUBLIC ABSTRACT FINAL CREATE PRIVATE.
  PUBLIC SECTION.
    CLASS-METHODS create
      IMPORTING object_name   TYPE csequence
      RETURNING VALUE(double) TYPE REF TO object.
    CLASS-METHODS configure_call
      IMPORTING double               TYPE REF TO object
      RETURNING VALUE(configuration) TYPE REF TO if_abap_testdouble_config.
    CLASS-METHODS verify_expectations
      IMPORTING double TYPE REF TO object.
ENDCLASS.

CLASS cl_abap_testdouble IMPLEMENTATION.
  METHOD create.
    double = zrap_eml=>testdouble_create( object_name ).
  ENDMETHOD.

  METHOD configure_call.
    configuration = NEW zrap_cl_testdouble_config( zrap_eml=>testdouble_configure( double ) ).
  ENDMETHOD.

  METHOD verify_expectations.
    DATA text TYPE string.
    text = zrap_eml=>testdouble_verify( double ).
    IF text IS NOT INITIAL.
      cl_abap_unit_assert=>fail( msg = text ).
    ENDIF.
  ENDMETHOD.
ENDCLASS.
`;

export const OO_DOUBLE_KERNEL_DEFINITIONS = `    "! ABAP OO Test Double Framework (D229).
    CLASS-METHODS testdouble_create
      IMPORTING name          TYPE csequence
      RETURNING VALUE(double) TYPE REF TO object.
    CLASS-METHODS testdouble_configure
      IMPORTING double    TYPE REF TO object
      RETURNING VALUE(id) TYPE i.
    CLASS-METHODS testdouble_set
      IMPORTING id        TYPE i
                operation TYPE string
                name      TYPE csequence OPTIONAL
                value     TYPE any OPTIONAL
                times     TYPE i OPTIONAL.
    CLASS-METHODS testdouble_verify
      IMPORTING double      TYPE REF TO object
      RETURNING VALUE(text) TYPE string.
`;

export const OO_DOUBLE_KERNEL_IMPLEMENTATIONS = ["testdouble_create", "testdouble_configure", "testdouble_set", "testdouble_verify"].map((m) => `  METHOD ${m}.\n    RETURN.\n  ENDMETHOD.\n`).join("");

export const OO_DOUBLE_FRAMEWORK_SOURCES: FrameworkSource[] = [
  { fileName: "if_abap_testdouble_expect.intf.abap", source: EXPECTATION },
  { fileName: "if_abap_testdouble_config.intf.abap", source: CONFIG },
  { fileName: "zrap_cl_testdouble_config.clas.abap", source: ZRAP_CONFIG },
  { fileName: "cl_abap_testdouble.clas.abap", source: CL_ABAP_TESTDOUBLE },
];
