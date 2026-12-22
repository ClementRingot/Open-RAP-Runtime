/**
 * ABAP Unit (decision D185): the test classes of the variant `unit` (the ones to run on a trial
 * system, conformance/btp/round-3.md) and the LUWs inside a test, run by the runner of `rapt test`.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { UnitTestResult } from "@open-rap/model";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges, type GeneratedFixture } from "./helpers.js";

const LUW_CLASS = `CLASS zrt_cl_luw DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_luw IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const LUW_XML = variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string;

const LUW_TESTS = `CLASS ltc_luw DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-METHODS class_setup.
    CLASS-METHODS class_teardown.
    METHODS travels RETURNING VALUE(result) TYPE i.
    METHODS create_travel IMPORTING end_date TYPE zrt_r_travel-enddate.
    METHODS shared_data FOR TESTING.
    METHODS shared_data_again FOR TESTING.
    METHODS work FOR TESTING.
    METHODS failed_commit FOR TESTING.
    METHODS simulation FOR TESTING.
    METHODS commit_block FOR TESTING.
ENDCLASS.

CLASS ltc_luw IMPLEMENTATION.
  METHOD class_setup.
    DATA travel TYPE zrt_travel.
    travel-travel_uuid = 'F0000000000000000000000000000001'.
    travel-travel_id = '99999921'.
    INSERT zrt_travel FROM @travel.
  ENDMETHOD.

  METHOD class_teardown.
    cl_abap_unit_assert=>fail( 'class_teardown' ).
  ENDMETHOD.

  METHOD travels.
    SELECT COUNT( * ) FROM zrt_travel WHERE travel_id LIKE '999999%' INTO @result.
  ENDMETHOD.

  METHOD create_travel.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode )
        WITH VALUE #( ( %cid = 'T1' TravelID = '99999922' AgencyID = '070001' CustomerID = '000001'
                        BeginDate = '20300105' EndDate = end_date CurrencyCode = 'EUR' ) )
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
  ENDMETHOD.

  METHOD shared_data.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
    DELETE FROM zrt_travel WHERE travel_id = '99999921'.
    COMMIT WORK.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 0 ).
  ENDMETHOD.

  METHOD shared_data_again.
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 msg = 'the data of class_setup is back' ).
  ENDMETHOD.

  METHOD work.
    UPDATE zrt_travel SET description = 'kept' WHERE travel_id = '99999921'.
    COMMIT WORK.
    UPDATE zrt_travel SET description = 'undone' WHERE travel_id = '99999921'.
    ROLLBACK WORK.
    SELECT SINGLE FROM zrt_travel FIELDS description WHERE travel_id = '99999921' INTO @DATA(description).
    cl_abap_unit_assert=>assert_equals( act = description exp = 'kept' ).
  ENDMETHOD.

  METHOD failed_commit.
    create_travel( '20300101' ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    " the buffer stays: the next commit fails again, until the rollback
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    ROLLBACK ENTITIES.
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
    create_travel( '20300110' ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 2 ).
  ENDMETHOD.

  METHOD simulation.
    create_travel( '20300110' ).
    COMMIT ENTITIES IN SIMULATION MODE.
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 1 ).
  ENDMETHOD.

  METHOD commit_block.
    create_travel( '20300110' ).
    COMMIT ENTITIES BEGIN RESPONSE OF zrt_r_travel FAILED DATA(failed).
    COMMIT ENTITIES END.
    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_equals( act = travels( ) exp = 2 ).
  ENDMETHOD.
ENDCLASS.


CLASS ltc_no_setup DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-METHODS class_setup.
    METHODS first FOR TESTING.
    METHODS second FOR TESTING.
ENDCLASS.
CLASS ltc_no_setup IMPLEMENTATION.
  METHOD class_setup.
    cl_abap_unit_assert=>fail( 'class_setup' ).
  ENDMETHOD.
  METHOD first.
    RETURN.
  ENDMETHOD.
  METHOD second.
    RETURN.
  ENDMETHOD.
ENDCLASS.


CLASS ltc_program DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS ends FOR TESTING.
    METHODS after FOR TESTING.
ENDCLASS.
CLASS ltc_program IMPLEMENTATION.
  METHOD ends.
    cl_abap_unit_assert=>fail( msg = 'ends' quit = if_abap_unit_constant=>quit-program ).
  ENDMETHOD.
  METHOD after.
    RETURN.
  ENDMETHOD.
ENDCLASS.

CLASS ltc_never DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS never FOR TESTING.
ENDCLASS.
CLASS ltc_never IMPLEMENTATION.
  METHOD never.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

let fixture: GeneratedFixture;
let results: UnitTestResult[];

beforeAll(async () => {
  const changes = variantChanges("unit");
  fixture = await generatedVariant(
    {
      ...changes,
      "zrt_cl_luw.clas.abap": LUW_CLASS,
      "zrt_cl_luw.clas.xml": LUW_XML.replace("ZRT_CL_ROUND3_UNIT", "ZRT_CL_LUW"),
      "zrt_cl_luw.clas.testclasses.abap": LUW_TESTS,
    },
    { tests: true },
  );
  results = (await runUnitTests({ dir: fixture.dir, env: {} })).tests;
});

const of = (testClass: string): Record<string, string> => Object.fromEntries(results.filter((r) => r.class === testClass).map((r) => [r.method, r.status]));
const test = (testClass: string, method: string): UnitTestResult => results.find((r) => r.class === testClass && r.method === method) as UnitTestResult;

describe("the test classes of a behavior pool", () => {
  it("call the methods of the handler class and use the business object through EML", () => {
    expect(results.filter((r) => r.class === "LTC_TRAVEL").flatMap((r) => r.alerts)).toEqual([]);
    expect(of("LTC_TRAVEL")).toEqual({ DATES_REFUSED: "passed", DATES_ACCEPTED: "passed", SAVED: "passed", SAVE_REFUSED: "passed", ROLLED_BACK: "passed" });
  });
});

describe("cl_abap_unit_assert", () => {
  it("passes the assertions that hold", () => {
    expect(results.filter((r) => r.class === "LTC_ASSERTIONS").flatMap((r) => r.alerts)).toEqual([]);
    expect(Object.values(of("LTC_ASSERTIONS"))).toEqual(Array.from({ length: 8 }, () => "passed"));
  });

  // the lines are checked with `rapt test` (packages/compiler/test/unit-tests.test.ts): vitest changes the modules it loads
  it("reports what failed", () => {
    expect(of("LTC_OUTCOMES")).toEqual({ NOT_CAUGHT: "failed", GOES_ON: "failed", RAISES: "error", NOT_EXECUTED: "skipped", PART_OF_TEXT: "failed", COMPARES_TABLES: "failed", CONSTRAINT: "failed" });
    // CATCH cx_root does not catch an assertion
    expect(test("LTC_OUTCOMES", "NOT_CAUGHT").alerts).toMatchObject([{ message: "CATCH cx_root does not catch an assertion", file: "src/zrt_cl_round3_unit.clas.testclasses.abap" }]);
    // quit = no: the test goes on, both assertions are reported
    expect(test("LTC_OUTCOMES", "GOES_ON").alerts.map((a) => a.message)).toEqual(["first", "second: the result is abap_true"]);
    expect(test("LTC_OUTCOMES", "NOT_EXECUTED").alerts[0]?.message).toBe("not today");
    expect(test("LTC_OUTCOMES", "COMPARES_TABLES").alerts[0]).toMatchObject({
      message: "the values differ",
      expected: "2 rows: ( carrier = 'LH' price = 1 ) ( carrier = 'AZ' price = 3 )",
      actual: "2 rows: ( carrier = 'LH' price = 1 ) ( carrier = 'AF' price = 2 )",
      differences: ["[2]-CARRIER: expected 'AZ', actual 'AF'", "[2]-PRICE: expected 3, actual 2"],
    });
    expect(test("LTC_OUTCOMES", "CONSTRAINT").alerts[0]).toMatchObject({ message: "a number from 1 to 9", actual: "50" });
  });

  it("reports an exception the test does not catch where it was raised", () => {
    const [alert] = test("LTC_OUTCOMES", "RAISES").alerts;
    expect(alert?.message).toContain("CX_SY_ZERODIVIDE");
    expect(alert?.file).toBe("src/zrt_cl_round3_unit.clas.abap");
  });
});

describe("the fixture and the flow of a test class", () => {
  it("runs the inherited tests and the fixture of the superclass first", () => {
    expect(results.some((r) => r.class === "LTC_BASE")).toBe(false);
    expect(of("LTC_INHERITING")).toEqual({ INHERITED: "passed", REDEFINED: "passed", OWN: "passed" });
  });

  it("runs the teardown of a setup that fails, not the test", () => {
    expect(test("LTC_SETUP_FAILS", "TEST").alerts.map((a) => a.message)).toEqual(["setup", "teardown ran"]);
  });

  it("fails every test of a class whose class_setup fails, and reports class_teardown", () => {
    expect(of("LTC_NO_SETUP")).toEqual({ FIRST: "failed", SECOND: "failed" });
    expect(test("LTC_LUW", "CLASS_TEARDOWN")).toMatchObject({ status: "failed", alerts: [{ message: "class_teardown" }] });
  });

  it("ends the class or the program when the assertion asks for it", () => {
    expect(of("LTC_QUIT_CLASS")).toEqual({ FIRST: "failed", SECOND: "skipped" });
    expect(of("LTC_PROGRAM")).toEqual({ ENDS: "failed", AFTER: "skipped" });
    expect(of("LTC_NEVER")).toEqual({ NEVER: "skipped" });
  });
});

describe("the database and the LUWs of a test", () => {
  it("undoes what a test wrote, and keeps the data of class_setup", () => {
    expect(of("LTC_ISOLATION")).toEqual({ FIRST: "passed", SECOND: "passed" });
    const luw = results.filter((r) => r.class === "LTC_LUW" && r.method !== "CLASS_TEARDOWN");
    expect(luw.flatMap((r) => r.alerts)).toEqual([]);
    expect(luw.map((r) => [r.method, r.status])).toEqual([
      ["SHARED_DATA", "passed"],
      ["SHARED_DATA_AGAIN", "passed"],
      ["WORK", "passed"],
      ["FAILED_COMMIT", "passed"],
      ["SIMULATION", "passed"],
      ["COMMIT_BLOCK", "passed"],
    ]);
  });
});

describe("the filter", () => {
  it("runs only the tests whose name contains the text", async () => {
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {}, filter: "ltc_travel->dates" });
    expect(tests.map((t) => t.method)).toEqual(["DATES_REFUSED", "DATES_ACCEPTED"]);
    expect((await runUnitTests({ dir: fixture.dir, env: {}, filter: "nothing like it" })).tests).toEqual([]);
  });
});
