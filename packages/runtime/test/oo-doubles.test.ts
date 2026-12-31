/**
 * The ABAP OO Test Double Framework (D229): `cl_abap_testdouble` on a global interface and a global
 * class of the project.
 */

import { describe, expect, it } from "vitest";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_PRICING");

const RATES_XML = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_INTF" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <VSEOINTERF><CLSNAME>ZRT_IF_RATES</CLSNAME><LANGU>E</LANGU><DESCRIPT>Rates</DESCRIPT><EXPOSURE>2</EXPOSURE><STATE>1</STATE><UNICODE>X</UNICODE></VSEOINTERF>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const RATES = `INTERFACE zrt_if_rates PUBLIC.
  TYPES ty_rate TYPE p LENGTH 9 DECIMALS 5.
  METHODS rate
    IMPORTING source      TYPE csequence
              target      TYPE csequence DEFAULT 'EUR'
    RETURNING VALUE(rate) TYPE ty_rate
    RAISING   cx_sy_zerodivide.
  METHODS bounds
    EXPORTING low  TYPE ty_rate
              high TYPE ty_rate.
ENDINTERFACE.
`;

const PRICING = `CLASS zrt_cl_pricing DEFINITION PUBLIC CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS constructor IMPORTING rates TYPE REF TO zrt_if_rates OPTIONAL.
    METHODS price
      IMPORTING amount       TYPE i
                currency     TYPE string
      RETURNING VALUE(price) TYPE i.
  PRIVATE SECTION.
    DATA rates TYPE REF TO zrt_if_rates.
ENDCLASS.
CLASS zrt_cl_pricing IMPLEMENTATION.
  METHOD constructor.
    me->rates = rates.
  ENDMETHOD.
  METHOD price.
    TRY.
        price = amount * rates->rate( currency ).
      CATCH cx_sy_zerodivide.
        price = -1.
    ENDTRY.
  ENDMETHOD.
ENDCLASS.
`;

const TESTS = `CLASS ltc_doubles DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    DATA rates TYPE REF TO zrt_if_rates.
    DATA cut TYPE REF TO zrt_cl_pricing.
    METHODS setup.
    METHODS returning FOR TESTING.
    METHODS exception FOR TESTING.
    METHODS times FOR TESTING.
    METHODS exporting FOR TESTING.
    METHODS expectation FOR TESTING.
    METHODS wrong_expectation FOR TESTING.
    METHODS global_class FOR TESTING.
ENDCLASS.
CLASS ltc_doubles IMPLEMENTATION.
  METHOD setup.
    rates ?= cl_abap_testdouble=>create( 'zrt_if_rates' ).
    cut = NEW #( rates ).
  ENDMETHOD.
  METHOD returning.
    " the same call as in the configuration
    cl_abap_testdouble=>configure_call( rates )->returning( CONV zrt_if_rates=>ty_rate( 2 ) ).
    rates->rate( source = 'USD' ).
    cl_abap_unit_assert=>assert_equals( act = cut->price( amount = 10 currency = \`USD\` ) exp = 20 ).
    " no configuration: initial
    cl_abap_unit_assert=>assert_equals( act = cut->price( amount = 10 currency = \`GBP\` ) exp = 0 ).
    cl_abap_testdouble=>configure_call( rates )->ignore_parameter( 'SOURCE' )->returning( CONV zrt_if_rates=>ty_rate( 3 ) ).
    rates->rate( source = '' ).
    cl_abap_unit_assert=>assert_equals( act = cut->price( amount = 10 currency = \`GBP\` ) exp = 30 ).
  ENDMETHOD.
  METHOD exception.
    cl_abap_testdouble=>configure_call( rates )->ignore_all_parameters( )->raise_exception( NEW cx_sy_zerodivide( ) ).
    rates->rate( source = 'X' ).
    cl_abap_unit_assert=>assert_equals( act = cut->price( amount = 1 currency = \`USD\` ) exp = -1 ).
  ENDMETHOD.
  METHOD times.
    cl_abap_testdouble=>configure_call( rates )->ignore_all_parameters( )->returning( CONV zrt_if_rates=>ty_rate( 1 ) ).
    rates->rate( source = 'X' ).
    cl_abap_testdouble=>configure_call( rates )->ignore_all_parameters( )->returning( CONV zrt_if_rates=>ty_rate( 5 ) )->times( 1 ).
    rates->rate( source = 'X' ).
    cl_abap_unit_assert=>assert_equals( act = cut->price( amount = 1 currency = \`USD\` ) exp = 5 ).
    cl_abap_unit_assert=>assert_equals( act = cut->price( amount = 1 currency = \`USD\` ) exp = 1 ).
  ENDMETHOD.
  METHOD exporting.
    DATA low TYPE zrt_if_rates=>ty_rate.
    DATA high TYPE zrt_if_rates=>ty_rate.
    cl_abap_testdouble=>configure_call( rates )->set_parameter( name = 'LOW' value = CONV zrt_if_rates=>ty_rate( '0.5' ) )->set_parameter( name = 'HIGH' value = CONV zrt_if_rates=>ty_rate( 2 ) ).
    rates->bounds( ).
    rates->bounds( IMPORTING low = low high = high ).
    cl_abap_unit_assert=>assert_equals( act = low exp = CONV zrt_if_rates=>ty_rate( '0.5' ) ).
    cl_abap_unit_assert=>assert_equals( act = high exp = CONV zrt_if_rates=>ty_rate( 2 ) ).
  ENDMETHOD.
  METHOD expectation.
    cl_abap_testdouble=>configure_call( rates )->ignore_all_parameters( )->returning( CONV zrt_if_rates=>ty_rate( 1 ) )->and_expect( )->is_called_times( 2 ).
    rates->rate( source = 'X' ).
    cut->price( amount = 1 currency = \`USD\` ).
    cut->price( amount = 1 currency = \`GBP\` ).
    cl_abap_testdouble=>verify_expectations( rates ).
  ENDMETHOD.
  METHOD wrong_expectation.
    cl_abap_testdouble=>configure_call( rates )->ignore_all_parameters( )->and_expect( )->is_never_called( ).
    rates->rate( source = 'X' ).
    cut->price( amount = 1 currency = \`USD\` ).
    cl_abap_testdouble=>verify_expectations( rates ).
  ENDMETHOD.
  METHOD global_class.
    DATA pricing TYPE REF TO zrt_cl_pricing.
    pricing ?= cl_abap_testdouble=>create( 'ZRT_CL_PRICING' ).
    cl_abap_testdouble=>configure_call( pricing )->returning( 42 ).
    pricing->price( amount = 1 currency = \`USD\` ).
    cl_abap_unit_assert=>assert_equals( act = pricing->price( amount = 1 currency = \`USD\` ) exp = 42 ).
    cl_abap_unit_assert=>assert_equals( act = pricing->price( amount = 2 currency = \`USD\` ) exp = 0 ).
  ENDMETHOD.
ENDCLASS.
`;

describe("cl_abap_testdouble (D229)", () => {
  it("configures the calls of a double and verifies its expectations", async () => {
    const fixture = await generatedVariant(
      { "zrt_if_rates.intf.abap": RATES, "zrt_if_rates.intf.xml": RATES_XML, "zrt_cl_pricing.clas.abap": PRICING, "zrt_cl_pricing.clas.xml": XML, "zrt_cl_pricing.clas.testclasses.abap": TESTS },
      { tests: true },
    );
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.method !== "WRONG_EXPECTATION" && t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests).toHaveLength(7);
    const wrong = tests.find((t) => t.method === "WRONG_EXPECTATION");
    expect(wrong?.status).toBe("failed");
    expect(wrong?.alerts[0]?.message).toBe("test double of ZRT_IF_RATES: ZRT_IF_RATES~RATE called 1 time(s), expected 0");
  });
});
