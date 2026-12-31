/**
 * `rapt test` (decision D185): the test classes the compiler finds, the production code without
 * them, and the command itself, in the process that runs the tests. The assertions and the LUWs
 * of the tests are in packages/runtime/test/unit.test.ts.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnitTestPlan, UnitTestResult } from "@open-rap/model";
import { newBusinessObject } from "../src/authoring/new.js";
import { generateApplication } from "../src/build.js";
import { main } from "../src/cli.js";
import { formatCoverage } from "../src/coverage.js";
import { loadProject } from "../src/input/project.js";
import { runTests } from "../src/test.js";
import { FIXTURE_DIR, fixtureVariant, lf } from "./helpers.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const FOLDER = path.join(ROOT, "fixtures", "variants", "unit");
const TESTS = "zrt_cl_round3_unit.clas.testclasses.abap";
const source = (name: string): string => lf(readFileSync(path.join(FOLDER, name), "utf8"));
/** The line of the first occurrence of a text in a file of the variant. */
const lineOf = (name: string, text: string): number => source(name).split("\n").findIndex((l) => l.includes(text)) + 1;

/** The travel fixture with the variant `unit` of fixtures/variants.json. */
function unitVariant(changes: Record<string, string> = {}): { dir: string; cleanup: () => void } {
  const { files } = (JSON.parse(readFileSync(path.join(ROOT, "fixtures", "variants.json"), "utf8")) as Record<string, { files: Record<string, Array<[string, string]>> }>)["unit"] as { files: Record<string, Array<[string, string]>> };
  return fixtureVariant({
    ...Object.fromEntries(readdirSync(FOLDER).map((name) => [name, source(name)])),
    ...Object.fromEntries(Object.entries(files).map(([name, replacements]) => [name, (content: string) => replacements.reduce((text, [from, to]) => text.replace(from, () => to), lf(content))])),
    ...changes,
  });
}

let variant: ReturnType<typeof unitVariant>;
beforeAll(() => {
  variant = unitVariant();
});
afterAll(() => variant.cleanup());

describe("the test classes of a project (D185)", () => {
  it("lists the test classes and their methods, those of an abstract test class in its subclasses", async () => {
    const { files, diagnostics } = await generateApplication(loadProject(variant.dir), { scaffold: false, tests: true });
    expect(diagnostics.errors()).toEqual([]);
    const plan = JSON.parse(files.find((f) => f.path === "abap/tests.json")?.content ?? "{}") as UnitTestPlan;
    // ltc_base is abstract, ltc_between is a constraint without test methods
    expect(plan.classes.map((c) => c.class)).toEqual(["LTC_TRAVEL", "LTC_INHERITING", "LTC_ASSERTIONS", "LTC_OUTCOMES", "LTC_SETUP_FAILS", "LTC_ISOLATION", "LTC_QUIT_CLASS"]);
    expect(plan.classes[1]).toMatchObject({
      object: "ZRT_CL_ROUND3_UNIT",
      riskLevel: "HARMLESS",
      duration: "SHORT",
      file: `src/${TESTS}`,
      fixture: { classSetup: ["LTC_BASE"], setup: ["LTC_BASE", "LTC_INHERITING"], teardown: [], classTeardown: [] },
    });
    expect(plan.classes[1]?.methods.map((m) => [m.name, m.line])).toEqual([
      ["REDEFINED", lineOf(TESTS, "cl_abap_unit_assert=>assert_equals( act = steps") - 1],
      ["INHERITED", lineOf(TESTS, "METHOD inherited.")],
      ["OWN", lineOf(TESTS, "METHOD own.")],
    ]);
  });

  it("leaves the tests, the friends and the assertions out of the production code, as on SAP", async () => {
    const { files, diagnostics } = await generateApplication(loadProject(variant.dir), { scaffold: false });
    expect(diagnostics.errors()).toEqual([]);
    const names = files.map((f) => f.path);
    expect(names.filter((n) => /testclasses|unit_assert|tests\.json|\.map$/.test(n))).toEqual([]);
    const pool = files.find((f) => f.path === "abap/src/zbp_rt_r_travel.clas.locals_imp.abap")?.content ?? "";
    expect(pool).not.toMatch(/ltc_travel/i);
    // the same lines, for the positions of the errors
    expect(pool.split("\n").findIndex((l) => l.includes("CLASS lhc_travel DEFINITION"))).toBe(2);
  });

  it("leaves a global test class out of the production code", async () => {
    const global = unitVariant({
      "zrt_cl_global.clas.abap": "CLASS zrt_cl_global DEFINITION PUBLIC FINAL CREATE PUBLIC FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.\n  PRIVATE SECTION.\n    METHODS holds FOR TESTING.\nENDCLASS.\nCLASS zrt_cl_global IMPLEMENTATION.\n  METHOD holds.\n    DATA travel TYPE zrt_travel.\n    travel-travel_uuid = 'F0000000000000000000000000000001'.\n    INSERT zrt_travel FROM @travel.\n    cl_abap_unit_assert=>assert_subrc( ).\n  ENDMETHOD.\nENDCLASS.\n",
      "zrt_cl_global.clas.xml": source("zrt_cl_round3_unit.clas.xml").replace("ZRT_CL_ROUND3_UNIT", "ZRT_CL_GLOBAL"),
    });
    try {
      const production = await generateApplication(loadProject(global.dir), { scaffold: false });
      expect(production.diagnostics.errors()).toEqual([]);
      expect(production.files.some((f) => f.path.includes("zrt_cl_global"))).toBe(false);
      const { tests, error } = await runTests(global.dir, { filter: "zrt_cl_global", env: {} });
      expect(error).toBeUndefined();
      expect(tests).toMatchObject([{ object: "ZRT_CL_GLOBAL", class: "ZRT_CL_GLOBAL", method: "HOLDS", status: "passed" }]);
    } finally {
      global.cleanup();
    }
  });

  it("reports an error of a test class at its place, in rapt test only", async () => {
    const wrong = unitVariant({ [TESTS]: source(TESTS).replace("cut->total( fee = '10.50'", "cut->totals( fee = '10.50'") });
    try {
      const { tests, diagnostics } = await runTests(wrong.dir, { env: {} });
      expect(tests).toBeUndefined();
      expect(diagnostics.errors()[0]).toMatchObject({ code: "ABP004", file: `src/${TESTS}`, line: lineOf(TESTS, "cut->total( fee = '10.50'") });
      expect((await generateApplication(loadProject(wrong.dir), { scaffold: false })).diagnostics.errors()).toEqual([]);
    } finally {
      wrong.cleanup();
    }
  });
});

describe("rapt test", () => {
  let out: string[];
  let err: string[];
  beforeEach(() => {
    out = [];
    err = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => out.push(String(chunk)) > 0);
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => err.push(String(chunk)) > 0);
  });
  afterEach(() => vi.restoreAllMocks());

  it("--json: every test with its result, the failures at their line of the ABAP sources", async () => {
    expect(await main(["test", variant.dir, "--json"]), err.join("")).toBe(1);
    const report = JSON.parse(out.join("")) as { command: string; ok: boolean; totals: Record<string, number>; tests: Array<UnitTestResult & { path: string }> };
    expect(report).toMatchObject({ command: "test", ok: false, totals: { passed: 18, failed: 7, error: 1, skipped: 2 } });
    const alerts = (method: string): Array<[string, number | undefined]> => (report.tests.find((t) => t.class === "LTC_OUTCOMES" && t.method === method)?.alerts ?? []).map((a) => [a.file ?? "", a.line]);
    const line = (text: string): [string, number] => [`src/${TESTS}`, lineOf(TESTS, text)];
    expect(alerts("NOT_CAUGHT")).toEqual([line("'CATCH cx_root does not catch an assertion'")]);
    expect(alerts("GOES_ON")).toEqual([line("msg = 'first'"), line("msg = 'second")]);
    expect(alerts("NOT_EXECUTED")).toEqual([line("'not today'")]);
    // a statement of several lines: its first one
    expect(alerts("COMPARES_TABLES")).toEqual([line("act = VALUE tt_flight(")]);
    // an exception: where it was raised
    expect(alerts("RAISES")).toEqual([["src/zrt_cl_round3_unit.clas.abap", lineOf("zrt_cl_round3_unit.clas.abap", "result = price / persons")]]);
    expect(report.tests[0]?.path).toBe(path.join(variant.dir, "src", "zbp_rt_r_travel.clas.testclasses.abap"));
  });

  it("--filter: the tests whose name contains the text; none is an error", async () => {
    expect(await main(["test", variant.dir, "--filter", "ltc_travel->dates"]), err.join("")).toBe(0);
    expect(out.join("")).toMatch(/^ZBP_RT_R_TRAVEL=>LTC_TRAVEL\n {2}passed {2}DATES_REFUSED \(\d+ ms\)\n {2}passed {2}DATES_ACCEPTED \(\d+ ms\)\n2 test\(s\): 2 passed, 0 failed, 0 in error, 0 skipped\n$/);
    expect(await main(["test", variant.dir, "--filter", "nothing"])).toBe(1);
    expect(err.join("")).toContain("no test matches --filter nothing");
  });

  it("--filter several times: the tests whose name contains one of the texts", async () => {
    expect(await main(["test", variant.dir, "--json", "--filter", "ltc_travel->dates_refused", "--filter", "LTC_INHERITING->own"]), err.join("")).toBe(0);
    expect((JSON.parse(out.join("")) as { tests: UnitTestResult[] }).tests.map((t) => t.method)).toEqual(["DATES_REFUSED", "OWN"]);
  });

  it("--list: the test classes and their methods with their places, nothing runs (D195)", async () => {
    const listed = unitVariant();
    try {
      expect(await main(["test", listed.dir, "--list", "--json"]), err.join("")).toBe(0);
      const list = JSON.parse(out.join("")) as { ok: boolean; classes: Array<{ class: string; path: string; line: number; methods: Array<{ name: string; path: string; line: number }> }> };
      expect(existsSync(path.join(listed.dir, ".rapt"))).toBe(false);
      expect(list.classes.map((c) => c.class)).toEqual(["LTC_TRAVEL", "LTC_INHERITING", "LTC_ASSERTIONS", "LTC_OUTCOMES", "LTC_SETUP_FAILS", "LTC_ISOLATION", "LTC_QUIT_CLASS"]);
      const file = path.join(listed.dir, "src", TESTS);
      expect(list.classes[1]).toMatchObject({ object: "ZRT_CL_ROUND3_UNIT", path: file, line: lineOf(TESTS, "CLASS ltc_inheriting DEFINITION") });
      expect(list.classes[1]?.methods[2]).toEqual({ name: "OWN", file: `src/${TESTS}`, path: file, line: lineOf(TESTS, "METHOD own.") });
      out.length = 0;
      expect(await main(["test", listed.dir, "--list", "--filter", "ltc_travel->dates"])).toBe(0);
      expect(out.join("")).toMatch(/^ZBP_RT_R_TRAVEL=>LTC_TRAVEL\n {2}DATES_REFUSED \(src\/zbp_rt_r_travel\.clas\.testclasses\.abap:\d+\)\n {2}DATES_ACCEPTED \(.*\)\n2 test\(s\)\n$/);
    } finally {
      listed.cleanup();
    }
  });

  it("--list: names the syntax error of a test include, and lists the others", async () => {
    const wrong = unitVariant({ [TESTS]: source(TESTS).replace("  METHOD own.", "  METHOD own.\n    IF 1 = 1.") });
    try {
      expect(await main(["test", wrong.dir, "--list", "--json"])).toBe(1);
      const list = JSON.parse(out.join("")) as { classes: Array<{ class: string }>; diagnostics: Array<{ code: string; file: string }> };
      expect(list.classes.map((c) => c.class)).toEqual(["LTC_TRAVEL"]);
      expect(list.diagnostics[0]).toMatchObject({ code: "ABP004", file: `src/${TESTS}` });
    } finally {
      wrong.cleanup();
    }
  });

  it("without a test class: says how to write one", async () => {
    const plain = fixtureVariant({});
    try {
      expect(await main(["test", plain.dir]), err.join("")).toBe(0);
      expect(out.join("")).toContain("no ABAP Unit test: write a class FOR TESTING in <class>.clas.testclasses.abap");
      expect(existsSync(path.join(plain.dir, ".rapt", "test", "abap", "tests.json"))).toBe(true);
    } finally {
      plain.cleanup();
    }
  });
});

describe("rapt test --coverage (D237)", () => {
  it("counts the ABAP statements the tests run, by method and line, and writes them as LCOV", async () => {
    const main = `CLASS zrt_cl_round3_unit DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS sign IMPORTING number TYPE i RETURNING VALUE(result) TYPE string.
    METHODS total IMPORTING up_to TYPE i RETURNING VALUE(result) TYPE i.
    METHODS never.
ENDCLASS.
CLASS zrt_cl_round3_unit IMPLEMENTATION.
  METHOD sign.
    DATA text TYPE string.
    IF number < 0.
      text = 'minus'.
    ELSEIF number = 0.
      text = 'zero'.
    ELSE.
      text = 'plus'.
    ENDIF.
    result = text.
    IF number > 100. RETURN. ENDIF.
  ENDMETHOD.
  METHOD total.
    DO up_to TIMES.
      result = result + sy-index.
    ENDDO.
    CHECK result > 1000.
    result = 1000.
  ENDMETHOD.
  METHOD never.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;
    const tests = `CLASS ltc_cover DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS signs FOR TESTING.
ENDCLASS.
CLASS ltc_cover IMPLEMENTATION.
  METHOD signs.
    DATA(cut) = NEW zrt_cl_round3_unit( ).
    cl_abap_unit_assert=>assert_equals( act = cut->sign( 5 ) exp = 'plus' ).
    cl_abap_unit_assert=>assert_equals( act = cut->sign( -5 ) exp = 'minus' ).
    cl_abap_unit_assert=>assert_equals( act = cut->total( 3 ) exp = 6 ).
  ENDMETHOD.
ENDCLASS.
`;
    const covered = unitVariant({ "zrt_cl_round3_unit.clas.abap": main, [TESTS]: tests });
    try {
      const result = await runTests(covered.dir, { coverage: true, filter: "LTC_COVER" });
      expect(result.diagnostics.errors()).toEqual([]);
      expect(result.error).toBeUndefined();
      expect(result.tests).toMatchObject([{ status: "passed" }]);
      const file = result.coverage?.find((f) => f.file === "src/zrt_cl_round3_unit.clas.abap");
      expect(file?.methods).toEqual([
        { name: "ZRT_CL_ROUND3_UNIT->SIGN", line: 8, statements: 8, covered: 6 },
        { name: "ZRT_CL_ROUND3_UNIT->TOTAL", line: 20, statements: 4, covered: 3 },
        { name: "ZRT_CL_ROUND3_UNIT->NEVER", line: 27, statements: 1, covered: 0 },
      ]);
      expect(Object.fromEntries((file?.lines ?? []).map((l) => [l.line, l.hits]))).toMatchObject({ 10: 2, 11: 1, 13: 0, 15: 1, 17: 2, 18: 0, 22: 3, 25: 0, 28: 0 });
      // the test classes are not counted
      expect(result.coverage?.some((f) => f.file.includes("testclasses"))).toBe(false);
      const lcov = readFileSync(result.lcov as string, "utf8");
      expect(lcov).toContain("SF:src/zrt_cl_round3_unit.clas.abap\nFN:8,ZRT_CL_ROUND3_UNIT->SIGN\nFNDA:1,ZRT_CL_ROUND3_UNIT->SIGN");
      expect(lcov).toContain("DA:13,0");
      expect(formatCoverage(result.coverage ?? [])).toContain("ZRT_CL_ROUND3_UNIT->TOTAL: line 25");
    } finally {
      covered.cleanup();
    }
  });
});

describe("the components of the workspace (D159)", () => {
  it("creates their schema and seed data in the database of the tests", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "rapt-unit-"));
    try {
      const core = path.join(root, "core");
      cpSync(FIXTURE_DIR, core, { recursive: true, filter: (from) => !from.includes(".rapt") });
      writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL", "ZRT_CL_ONE"] }));
      writeFileSync(path.join(core, "rapt", "seed.json"), JSON.stringify({ zrt_travel: [{ travel_uuid: "f0000000-0000-0000-0000-000000000001", travel_id: "00000001" }] }));
      const stocks = path.join(root, "stocks");
      mkdirSync(stocks);
      expect(newBusinessObject(stocks, "Stock", { prefix: "ZST" }).error).toBeUndefined();
      mkdirSync(path.join(stocks, "rapt"), { recursive: true });
      writeFileSync(path.join(stocks, "rapt", "config.json"), JSON.stringify({ components: [{ name: "core", source: "../core" }] }));
      const src = path.join(stocks, "src");
      writeFileSync(path.join(src, "zst_cl_travels.clas.abap"), "CLASS zst_cl_travels DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\n    METHODS count RETURNING VALUE(result) TYPE i.\nENDCLASS.\nCLASS zst_cl_travels IMPLEMENTATION.\n  METHOD count.\n    SELECT COUNT( * ) FROM zrt_r_travel INTO @result.\n  ENDMETHOD.\nENDCLASS.\n");
      writeFileSync(path.join(src, "zst_cl_travels.clas.xml"), source("zrt_cl_round3_unit.clas.xml").replace("ZRT_CL_ROUND3_UNIT", "ZST_CL_TRAVELS"));
      writeFileSync(
        path.join(src, "zst_cl_travels.clas.testclasses.abap"),
        "CLASS ltc_travels DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.\n  PRIVATE SECTION.\n    METHODS count FOR TESTING.\n    METHODS doubled FOR TESTING.\nENDCLASS.\nCLASS ltc_travels IMPLEMENTATION.\n  METHOD count.\n    cl_abap_unit_assert=>assert_not_initial( NEW zst_cl_travels( )->count( ) ).\n  ENDMETHOD.\n" +
          "  METHOD doubled.\n    DATA(environment) = cl_osql_test_environment=>create( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ).\n    cl_abap_unit_assert=>assert_equals( act = NEW zst_cl_travels( )->count( ) exp = 0 ).\n    cl_abap_unit_assert=>assert_equals( act = zrt_cl_one=>get( ) exp = 1 ).\n    environment->destroy( ).\n    cl_abap_unit_assert=>assert_not_initial( NEW zst_cl_travels( )->count( ) ).\n  ENDMETHOD.\nENDCLASS.\n",
      );
      // D214: the tests of the component are its own, those of a class the project uses included
      const ownTest = (body: string): string => `CLASS ltc_core DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.\n  PRIVATE SECTION.\n    METHODS own FOR TESTING.\nENDCLASS.\nCLASS ltc_core IMPLEMENTATION.\n  METHOD own.\n${body}  ENDMETHOD.\nENDCLASS.\n`;
      writeFileSync(path.join(core, "src", "zbp_rt_r_travel.clas.testclasses.abap"), ownTest("    DATA bookings TYPE STANDARD TABLE OF zrt_booking.\n    READ ENTITIES OF zrt_r_travel ENTITY Travel ALL FIELDS WITH VALUE #( ( TravelUUID = '00000000000000000000000000000001' ) ) RESULT DATA(travels).\n"));
      writeFileSync(path.join(core, "src", "zrt_cl_one.clas.abap"), "CLASS zrt_cl_one DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\n    CLASS-METHODS get RETURNING VALUE(result) TYPE i.\nENDCLASS.\nCLASS zrt_cl_one IMPLEMENTATION.\n  METHOD get.\n    result = 1.\n  ENDMETHOD.\nENDCLASS.\n");
      writeFileSync(path.join(core, "src", "zrt_cl_one.clas.xml"), source("zrt_cl_round3_unit.clas.xml").replace("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ONE"));
      writeFileSync(path.join(core, "src", "zrt_cl_one.clas.testclasses.abap"), ownTest("    DATA bookings TYPE STANDARD TABLE OF zrt_booking.\n"));
      const { tests, error, diagnostics } = await runTests(stocks, { env: { RAPT_COMPONENT_CORE_SCHEMA: "elsewhere" } });
      expect(diagnostics.errors()).toEqual([]);
      expect(error).toBeUndefined();
      expect(tests).toMatchObject([
        { class: "LTC_TRAVELS", method: "COUNT", status: "passed", alerts: [] },
        // D186: the double of an entity of the component
        { class: "LTC_TRAVELS", method: "DOUBLED", status: "passed", alerts: [] },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
