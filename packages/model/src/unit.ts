/**
 * ABAP Unit (decision D185): the plan of the tests the compiler writes (`abap/tests.json`) and the
 * report the runtime returns, printed by `rapt test`. The report is part of the public contract
 * (`rapt test --json`, docs/PUBLIC_API.md); the plan is internal.
 */

/** A test method, at the position of its implementation. */
export interface UnitTestMethod {
  /** Upper case. */
  name: string;
  file: string;
  line: number;
}

/** The fixture methods, by phase: the classes (upper case) that define one, in the order of the calls. */
export interface UnitTestFixture {
  classSetup: string[];
  setup: string[];
  teardown: string[];
  classTeardown: string[];
}

export interface UnitTestClass {
  /** The class pool (upper case). */
  object: string;
  /** The test class (upper case), local or global. */
  class: string;
  /** The JavaScript module that exports it (relative to `abap/`). */
  module: string;
  file: string;
  line: number;
  riskLevel: string;
  duration: string;
  fixture: UnitTestFixture;
  methods: UnitTestMethod[];
}

export interface UnitTestPlan {
  /** Original path of the compiled sources (by file name). */
  sources: Record<string, string>;
  /** First and last line of the statements written on several lines (by file name): a position is the first one. */
  statements: Record<string, Array<[number, number]>>;
  classes: UnitTestClass[];
}

/** `passed`; `failed`: an assertion; `error`: an exception not caught; `skipped`: not executed. */
export type UnitTestStatus = "passed" | "failed" | "error" | "skipped";

/** What went wrong in a test: an assertion, or an exception. */
export interface UnitTestAlert {
  message: string;
  /** The expected and actual values of an assertion that compares. */
  expected?: string;
  actual?: string;
  /** The first differences of two structures or internal tables. */
  differences?: string[];
  /** The line of the project where it happened. */
  file?: string;
  line?: number;
}

export interface UnitTestResult {
  object: string;
  class: string;
  method: string;
  /** Position of the test method. */
  file: string;
  line: number;
  status: UnitTestStatus;
  /** Milliseconds. */
  duration: number;
  alerts: UnitTestAlert[];
}

export interface UnitTestReport {
  tests: UnitTestResult[];
}
