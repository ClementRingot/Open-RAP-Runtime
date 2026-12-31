/**
 * The ABAP OO Test Double Framework (decision D229): the kernel of cl_abap_testdouble. A double is
 * an object of a JavaScript class made for the interface or class it stands for, from the methods
 * @abaplint/transpiler describes (`METHODS`): each call looks for the configuration that fits its
 * importing parameters, the last one first; without one, the results are initial.
 */

import { RapRuntimeError } from "../rap/types.js";
import { abapGlobal, abapString, type AbapData } from "./convert.js";

type Input = Record<string, AbapData> | undefined;

interface Parameter {
  type: () => AbapData;
  is_optional: string;
  /** I importing, E exporting, C changing, R returning. */
  parm_kind: "I" | "E" | "C" | "R";
}

interface Configuration {
  double: Double;
  /** Known once the method is called after configure_call( ). */
  method?: string;
  given: Record<string, AbapData>;
  ignored: Set<string>;
  ignoreAll: boolean;
  returning?: AbapData;
  outputs: Map<string, AbapData>;
  exception?: AbapData;
  /** How often its output is given (`times`); then the configuration before it applies. */
  times: number;
  calls: number;
  expected?: number;
}

interface Double {
  name: string;
  /** The configuration that waits for the call of its method. */
  pending?: Configuration;
  configurations: Configuration[];
}

const doubles = new WeakMap<object, Double>();

/** Runs a call of a method of a double. `name`: the method as the message names it. */
async function call(double: Double, name: string, parameters: Record<string, Parameter>, input: Input): Promise<AbapData> {
  const abap = abapGlobal();
  const entries = Object.entries(parameters).map(([key, p]) => ({ key: key.toLowerCase(), ...p }));
  const returning = entries.find((p) => p.parm_kind === "R");
  const importing = entries.filter((p) => p.parm_kind === "I" || p.parm_kind === "C");
  const valueOf = (from: Input, p: { key: string; type: () => AbapData }): AbapData => from?.[p.key] ?? p.type();

  const pending = double.pending;
  if (pending !== undefined) {
    // the call that follows configure_call( ): what it matches, its parameters kept as they are now
    delete double.pending;
    pending.method = name;
    pending.given = Object.fromEntries(importing.map((p) => [p.key, copy(valueOf(input, p))]));
    double.configurations.push(pending);
    return returning?.type();
  }
  const fits = (c: Configuration): boolean =>
    c.method === name && (c.ignoreAll || importing.every((p) => c.ignored.has(p.key) || abap.compare.eq(c.given[p.key], valueOf(input, p))));
  const matching = [...double.configurations].reverse().filter(fits);
  const configuration = matching.find((c) => c.calls < c.times) ?? matching[0];
  if (configuration === undefined) {
    return returning?.type();
  }
  configuration.calls++;
  if (configuration.exception !== undefined) {
    throw configuration.exception;
  }
  for (const [key, value] of configuration.outputs) {
    input?.[key]?.set(value);
  }
  const result = returning?.type();
  if (result !== undefined && configuration.returning !== undefined) {
    result.set(configuration.returning);
  }
  return result;
}

/** A copy of a data object; an object reference stays one to the same object. */
function copy(value: AbapData): AbapData {
  const { types } = abapGlobal();
  const source = value instanceof types.FieldSymbol ? value.getPointer() : value;
  return typeof source?.clone === "function" ? source.clone() : source;
}

/** The interface and those it contains. */
function interfaces(name: string, all: string[] = []): string[] {
  const type = abapGlobal().Classes[name];
  if (type === undefined || all.includes(name)) return all;
  all.push(name);
  for (const other of (type.IMPLEMENTED_INTERFACES ?? []) as string[]) interfaces(other, all);
  return all;
}

function makeDouble(name: string): AbapData {
  const abap = abapGlobal();
  const type = abap.Classes[name];
  if (type === undefined || name.includes("-")) {
    throw new RapRuntimeError(`cl_abap_testdouble=>create( '${name}' ): no global interface or class of this name`);
  }
  const double: Double = { name, configurations: [] };
  const define = (prototype: object, key: string, method: string, parameters: Record<string, Parameter>): void => {
    Object.defineProperty(prototype, key, { configurable: true, writable: true, value: (input: Input) => call(double, method, parameters, input) });
  };
  if (type.INTERNAL_TYPE === "INTF") {
    const all = interfaces(name);
    class InterfaceDouble {
      static INTERNAL_TYPE = "CLAS";
      static INTERNAL_NAME = `ZRAP_TESTDOUBLE_${name}`;
      static IMPLEMENTED_INTERFACES = all;
      static ATTRIBUTES = {};
      static METHODS = {};
      public me: AbapData = new abap.types.ABAPObject();
      public INTERNAL_ID = abap.internalIdCounter++;
      public constructor() {
        this.me.set(this);
      }
    }
    const object = new InterfaceDouble() as unknown as Record<string, unknown>;
    for (const part of all) {
      const prefix = `${part.toLowerCase()}$`;
      for (const [attribute, { type: make, is_class }] of Object.entries((abap.Classes[part].ATTRIBUTES ?? {}) as Record<string, { type: () => AbapData; is_class: string }>)) {
        if (is_class !== "X") object[prefix + attribute.toLowerCase()] = make();
      }
      for (const [method, { parameters }] of Object.entries((abap.Classes[part].METHODS ?? {}) as Record<string, { parameters: Record<string, Parameter> }>)) {
        define(object, prefix + method.toLowerCase(), `${part}~${method}`, parameters);
      }
    }
    doubles.set(object, double);
    return object;
  }
  // a class: its instance, with the public methods of the class and of its superclasses replaced
  const object = new type();
  for (let current = type; current !== undefined && current !== null; current = current.STATIC_SUPER) {
    for (const [method, { parameters, visibility }] of Object.entries((current.METHODS ?? {}) as Record<string, { parameters: Record<string, Parameter>; visibility: string }>)) {
      const key = method.toLowerCase().replace(/~/g, "$");
      if (visibility === "U" && key !== "constructor" && !Object.hasOwn(object, key)) define(object, key, method, parameters);
    }
  }
  for (const part of ((type.IMPLEMENTED_INTERFACES ?? []) as string[]).flatMap((i) => interfaces(i))) {
    for (const [method, { parameters }] of Object.entries((abap.Classes[part].METHODS ?? {}) as Record<string, { parameters: Record<string, Parameter> }>)) {
      define(object, `${part.toLowerCase()}$${method.toLowerCase()}`, `${part}~${method}`, parameters);
    }
  }
  doubles.set(object, double);
  return object;
}

export function installOoDoubles(kernel: AbapData): void {
  const abap = abapGlobal();
  const configurations = new Map<number, Configuration>();
  let last = 0;
  const doubleOf = (reference: AbapData, method: string): Double => {
    const double = doubles.get(reference?.get?.() ?? {});
    if (double === undefined) {
      throw new RapRuntimeError(`cl_abap_testdouble=>${method}: the object is no test double of cl_abap_testdouble=>create( )`);
    }
    return double;
  };

  kernel.testdouble_create = async (input: Input): Promise<AbapData> => {
    const object = makeDouble(abapString(input?.["name"]).trim().toUpperCase());
    return new abap.types.ABAPObject().set(object);
  };
  kernel.testdouble_configure = async (input: Input): Promise<AbapData> => {
    const double = doubleOf(input?.["double"], "configure_call");
    double.pending = { double, given: {}, ignored: new Set(), ignoreAll: false, outputs: new Map(), times: Infinity, calls: 0 };
    configurations.set(++last, double.pending);
    return new abap.types.Integer().set(last);
  };
  kernel.testdouble_set = async (input: Input): Promise<void> => {
    const configuration = configurations.get(input?.["id"]?.get()) as Configuration;
    const name = input?.["name"] === undefined ? "" : abapString(input["name"]).trim().toLowerCase();
    const times = input?.["times"]?.get() as number;
    switch (abapString(input?.["operation"])) {
      case "RETURNING":
        configuration.returning = copy(input?.["value"]);
        break;
      case "SET_PARAMETER":
        configuration.outputs.set(name, copy(input?.["value"]));
        break;
      case "IGNORE_PARAMETER":
        configuration.ignored.add(name);
        break;
      case "IGNORE_ALL":
        configuration.ignoreAll = true;
        break;
      case "RAISE":
        configuration.exception = input?.["value"]?.get();
        break;
      case "TIMES":
        configuration.times = times;
        break;
      case "EXPECT":
        configuration.expected = times;
        break;
    }
  };
  kernel.testdouble_verify = async (input: Input): Promise<AbapData> => {
    const double = doubleOf(input?.["double"], "verify_expectations");
    const wrong = double.configurations.filter((c) => c.expected !== undefined && c.calls !== c.expected).map((c) => `${c.method ?? ""} called ${c.calls} time(s), expected ${c.expected ?? 0}`);
    return new abap.types.String().set(wrong.length === 0 ? "" : `test double of ${double.name}: ${wrong.join("; ")}`);
  };
}
