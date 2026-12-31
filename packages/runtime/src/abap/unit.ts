/**
 * The checks of ABAP Unit (decision D185): cl_abap_unit_assert calls ZRAP_EML=>unit_assert, which
 * compares, records what failed in the test that runs and ends it as `quit` says. A test ended by
 * an assertion does not end by an ABAP exception: `CATCH cx_root` does not catch it.
 */

import type { UnitTestAlert } from "@open-rap/model";
import type { RapRuntime } from "../rap/runtime.js";
import { RapRuntimeError } from "../rap/types.js";
import { abapGlobal, abapString, component, rowsOf, type AbapData } from "./convert.js";
import type { TestEnvironments } from "./test-doubles.js";
import { installOoDoubles } from "./oo-doubles.js";
import { abapRegExp } from "./utils.js";

type Input = Record<string, AbapData> | undefined;

/** What ends when an assertion fails (if_abap_unit_constant=>quit). */
export type UnitQuit = "test" | "class" | "program";

/** Thrown to end a test method; its alert, if any, is already recorded. */
export class UnitStop extends Error {
  public constructor(
    public readonly quit: UnitQuit,
    /** cl_abap_unit_assert=>skip( ): the test is not executed. */
    public readonly skipped?: string,
  ) {
    super(skipped ?? "the test ended by an assertion");
  }
}

/** The test that runs: where its alerts go. */
export interface UnitTestRecorder {
  alerts: UnitTestAlert[];
  /** The line of the project the error comes from. */
  position(error: Error): { file: string; line: number } | undefined;
}

const QUIT: Record<number, UnitQuit | undefined> = { 1: "test", 2: "class", 3: "program" };

/** The default relative tolerance of assert_equals_float. */
const FLOAT_TOLERANCE = 1e-14;

const MAX_DIFFERENCES = 10;
const MAX_TEXT = 200;

/** The data object behind field symbols. */
function pointee(data: AbapData): AbapData {
  let value = data;
  while (typeof value?.getPointer === "function" && value.constructor?.name === "FieldSymbol") {
    value = value.getPointer();
  }
  return value;
}

type Kind = "structure" | "table" | "reference" | "number" | "text" | "other";

function kindOf(data: AbapData): Kind {
  const types = abapGlobal().types;
  if (data instanceof types.Structure) return "structure";
  if (data instanceof types.Table || data instanceof types.HashedTable) return "table";
  if (data instanceof types.ABAPObject || data instanceof types.DataReference) return "reference";
  if ([types.Integer, types.Integer8, types.Packed, types.Float, types.DecFloat16, types.DecFloat34].some((t) => t !== undefined && data instanceof t)) return "number";
  if (data instanceof types.Character || data instanceof types.String) return "text";
  return "other";
}

/** The number of a data object (a float gives its text with a decimal comma, its number with getRaw). */
function numberOf(data: AbapData): number {
  const value = pointee(data);
  const raw: unknown = typeof value?.getRaw === "function" ? value.getRaw() : undefined;
  return Number(typeof raw === "number" ? raw : (value?.get?.() ?? value));
}

const shorten = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

/** The value of a data object as the messages show it. */
export function unitValueText(data: AbapData): string {
  return shorten(valueText(pointee(data)));
}

function valueText(data: AbapData): string {
  if (data === undefined || data === null) {
    return "";
  }
  switch (kindOf(data)) {
    case "structure":
      return `( ${Object.entries(data.get() as Record<string, AbapData>)
        .map(([name, value]) => `${name} = ${valueText(pointee(value))}`)
        .join(" ")} )`;
    case "table": {
      const rows = data.array() as AbapData[];
      return `${rows.length} ${rows.length === 1 ? "row" : "rows"}${rows.length === 0 ? "" : `: ${rows.slice(0, 3).map((r) => valueText(pointee(r))).join(" ")}${rows.length > 3 ? " …" : ""}`}`;
    }
    case "reference": {
      const target = data instanceof abapGlobal().types.DataReference ? data.getPointer() : data.get();
      if (target === undefined || target === null) {
        return "initial reference";
      }
      const name = (target.constructor as { INTERNAL_NAME?: string }).INTERNAL_NAME;
      return name === undefined ? "data reference" : `instance of ${name.split("-").pop()}`;
    }
    case "number":
      return String(numberOf(data));
    default:
      return `'${abapString(data)}'`;
  }
}

/** ABAP comparison; values that cannot be compared (a text that is not a number) differ. */
function equal(left: AbapData, right: AbapData): boolean {
  try {
    return abapGlobal().compare.eq(left, right) === true;
  } catch {
    return false;
  }
}

function equalValues(act: AbapData, exp: AbapData, tolerance: number, ignoreSequence: boolean): boolean {
  const kinds = [kindOf(act), kindOf(exp)];
  if (kinds.some((k) => k === "table" || k === "structure") && kinds[0] !== kinds[1]) {
    return false;
  }
  if (tolerance !== 0 && kinds.every((k) => k === "number")) {
    return Math.abs(numberOf(act) - numberOf(exp)) <= Math.abs(tolerance);
  }
  if (ignoreSequence && kinds[0] === "table") {
    const left = [...(act.array() as AbapData[])];
    const right = exp.array() as AbapData[];
    return (
      left.length === right.length &&
      right.every((row) => {
        const at = left.findIndex((other) => equal(other, row));
        if (at >= 0) left.splice(at, 1);
        return at >= 0;
      })
    );
  }
  return equal(act, exp);
}

/** The components and rows that differ, with their path (`[2]-STATUS`). */
function differences(act: AbapData, exp: AbapData, path = "", found: string[] = []): string[] {
  const [a, e] = [pointee(act), pointee(exp)];
  if (found.length > MAX_DIFFERENCES || equal(a, e)) {
    return found;
  }
  const kinds = [kindOf(a), kindOf(e)];
  if (kinds[0] === "structure" && kinds[1] === "structure") {
    const expected = e.get() as Record<string, AbapData>;
    for (const [name, value] of Object.entries(a.get() as Record<string, AbapData>)) {
      if (expected[name] !== undefined) {
        differences(value, expected[name], `${path === "" ? "" : `${path}-`}${name.toUpperCase()}`, found);
      }
    }
  } else if (kinds[0] === "table" && kinds[1] === "table") {
    const [rows, expected] = [a.array() as AbapData[], e.array() as AbapData[]];
    if (rows.length !== expected.length) {
      found.push(`${path === "" ? "" : `${path}: `}expected ${expected.length} ${expected.length === 1 ? "row" : "rows"}, actual ${rows.length}`);
    }
    for (let i = 0; i < Math.min(rows.length, expected.length); i++) {
      differences(rows[i], expected[i], `${path}[${i + 1}]`, found);
    }
  } else if (path !== "") {
    found.push(`${path}: expected ${unitValueText(e)}, actual ${unitValueText(a)}`);
  }
  return found;
}

/** The result of a check: undefined when it holds, else what the alert says. */
function check(name: string, input: Input): Omit<UnitTestAlert, "file" | "line"> | undefined {
  const compare = abapGlobal().compare;
  const act = pointee(input?.["act"]);
  const exp = pointee(input?.["exp"]);
  const tolerance = input?.["tolerance"] === undefined ? 0 : numberOf(input["tolerance"]);
  const values = { expected: unitValueText(exp), actual: unitValueText(act) };
  const holds = (ok: boolean, message: string, details: Partial<UnitTestAlert> = values): Omit<UnitTestAlert, "file" | "line"> | undefined => (ok ? undefined : { message, ...details });
  const actual = { actual: values.actual };
  switch (name) {
    case "EQUALS": {
      if (equalValues(act, exp, tolerance, abapString(input?.["ignore_sequence"]) !== "")) {
        return undefined;
      }
      const found = differences(act, exp);
      const listed = found.length > MAX_DIFFERENCES ? [...found.slice(0, MAX_DIFFERENCES), "…"] : found;
      return { message: "the values differ", ...values, ...(listed.length === 0 ? {} : { differences: listed }) };
    }
    case "EQUALS_FLOAT": {
      const [a, e] = [numberOf(act), numberOf(exp)];
      const relative = Math.abs(tolerance === 0 ? FLOAT_TOLERANCE : tolerance);
      return holds(Math.abs(a - e) <= relative * Math.max(Math.abs(a), Math.abs(e)), "the numbers differ");
    }
    case "DIFFERS":
      return holds(!equalValues(act, exp, tolerance, false), "the values are equal", actual);
    case "BOUND":
      return holds(compare.initial(act) !== true, "the reference is initial", {});
    case "NOT_BOUND":
      return holds(compare.initial(act) === true, "the reference is bound", actual);
    case "INITIAL":
      return holds(compare.initial(act) === true, "the value is not initial", actual);
    case "NOT_INITIAL":
      return holds(compare.initial(act) !== true, "the value is initial", {});
    case "TRUE":
      return holds(abapString(act) === "X", "the value is not true", actual);
    case "FALSE":
      return holds(abapString(act) === "", "the value is not false", actual);
    case "CP":
      return holds(compare.cp(act, exp) === true, "the text does not match the pattern");
    case "NP":
      return holds(compare.np(act, exp) === true, "the text matches the pattern");
    case "MATCHES": {
      const pattern = abapString(exp);
      let expression: RegExp;
      try {
        expression = abapRegExp(`^(?:${pattern})$`, "");
      } catch (e) {
        return { message: `invalid regular expression ${pattern}: ${(e as Error).message}` };
      }
      return holds(expression.test(abapString(act)), "the text does not match the regular expression");
    }
    case "BETWEEN": {
      const n = numberOf(act);
      const [lower, upper] = [numberOf(exp), numberOf(input?.["upper"])];
      return holds(n >= lower && n <= upper, "the number is outside the interval", { expected: `${lower} to ${upper}`, actual: String(n) });
    }
    case "CONTAINS":
      return holds((act.array() as AbapData[]).some((row) => equal(row, exp)), "the table does not contain the line");
    case "NOT_CONTAINS":
      return holds(!(act.array() as AbapData[]).some((row) => equal(row, exp)), "the table contains the line", {});
    case "SUBRC":
      return holds(numberOf(act) === numberOf(exp), "the return code differs");
    case "THAT":
      return { message: "the constraint is not met", ...actual };
    case "FAIL":
      return { message: "the test failed" };
    default:
      throw new RapRuntimeError(`cl_abap_unit_assert: unknown check ${name}`);
  }
}

export function installUnit(kernel: AbapData, runtime: RapRuntime): void {
  const abap = abapGlobal();
  kernel.unit_assert = async (input: Input): Promise<AbapData> => {
    const recorder = runtime.context().background?.unit?.recorder;
    if (recorder === undefined) {
      throw new RapRuntimeError("cl_abap_unit_assert is allowed in ABAP Unit tests only (rapt test)");
    }
    const failed = new abap.types.Character(1);
    const name = abapString(input?.["check"]);
    const msg = abapString(input?.["msg"]);
    const detail = abapString(input?.["detail"]);
    const text = [msg, detail].filter((t) => t !== "").join(": ");
    const quit = input?.["quit"] === undefined ? 1 : numberOf(input["quit"]);
    if (name === "SKIP") {
      throw new UnitStop(QUIT[quit] ?? "test", text);
    }
    const alert = check(name, input);
    if (alert === undefined) {
      return failed;
    }
    recorder.alerts.push({ ...alert, ...(text === "" ? {} : { message: text }), ...recorder.position(new Error()) });
    const stop = QUIT[quit];
    if (stop !== undefined) {
      throw new UnitStop(stop);
    }
    return failed.set("X");
  };
  installTestEnvironments(kernel, runtime);
  installOoDoubles(kernel);
}

/** D186: the kernel of cl_osql_test_environment and cl_cds_test_environment. */
function installTestEnvironments(kernel: AbapData, runtime: RapRuntime): void {
  const environments = (): TestEnvironments => {
    const unit = runtime.context().background?.unit;
    if (unit === undefined) {
      throw new RapRuntimeError("the test environments are allowed in ABAP Unit tests only (rapt test)");
    }
    return unit.environments;
  };
  const integer = (value: number): AbapData => new (abapGlobal().types.Integer)().set(value);
  const names = (table: AbapData): string[] => rowsOf(pointee(table)).map((row) => abapString(kindOf(row) === "structure" ? component(row, "name") : row));
  const isSet = (value: AbapData): boolean => abapString(value) !== "";
  kernel.unit_sql_environment = async (input: Input): Promise<AbapData> => integer(await environments().createSql(names(input?.["dependencies"])));
  kernel.unit_cds_environment = async (input: Input): Promise<AbapData> => {
    const entities = rowsOf(pointee(input?.["entities"])).map((row) => ({
      entity: abapString(component(row, "i_for_entity")),
      dependencies: names(component(row, "i_dependency_list")),
      baseDependencies: isSet(component(row, "i_select_base_dependencies")),
      associations: isSet(component(row, "test_associations")),
    }));
    return integer(await environments().createCds(entities, isSet(input?.["redirection"])));
  };
  kernel.unit_environment = async (input: Input): Promise<void> => {
    const id = numberOf(input?.["id"]);
    const name = abapString(input?.["name"]);
    const operation = abapString(input?.["operation"]);
    switch (operation) {
      case "INSERT":
        return environments().insert(id, pointee(input?.["data"]), name === "" ? undefined : name);
      case "INSERT_TEST_DATA":
        return environments().insert(id, environments().testDataOf(numberOf(input?.["data"])), name);
      case "CLEAR":
        return environments().clear(id);
      case "DESTROY":
        return environments().destroy(id);
      case "REDIRECT":
        return environments().redirect(id, true);
      case "NO_REDIRECT":
        return environments().redirect(id, false);
      default:
        throw new RapRuntimeError(`unknown operation ${operation} of a test environment`);
    }
  };
  // D194: cl_botd_txbufdbl_bo_test_env and cl_botd_mockemlapi_bo_test_env
  kernel.unit_bo = async (input: Input): Promise<AbapData> => {
    const unit = runtime.context().background?.unit;
    if (unit === undefined) {
      throw new RapRuntimeError("the test environments are allowed in ABAP Unit tests only (rapt test)");
    }
    return unit.boDoubles.call(input);
  };
  kernel.unit_test_data = async (input: Input): Promise<AbapData> => integer(environments().addTestData(pointee(input?.["data"])));
}
