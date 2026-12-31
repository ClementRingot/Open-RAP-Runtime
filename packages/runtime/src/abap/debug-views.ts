/**
 * The values of the behavior pools as ABAP in a JavaScript debugger (decision D219): the debuggers
 * of VS Code and of Chrome ask an object for its text (`Symbol.for("debug.description")`), that of
 * VS Code also for the properties to unfold (`Symbol.for("debug.properties")`). Without them, a
 * variable shows the fields of the class of @abaplint/runtime that holds it. Installed when
 * a debugger is open only (`rapt dev --inspect`).
 */

import { abapGlobal, type AbapData } from "./convert.js";

const DESCRIPTION = Symbol.for("debug.description");
const PROPERTIES = Symbol.for("debug.properties");
/** Characters of a text, components of a structure shown in the text of a variable. */
const MAX_TEXT = 80;
const MAX_COMPONENTS = 6;

/** The name of an ABAP class: a local one without the object that contains it. */
function className(object: AbapData): string {
  const name = String(object?.constructor?.INTERNAL_NAME ?? object?.constructor?.name ?? "object");
  return (name.split("-").pop() ?? name).toUpperCase();
}

/** A data object as ABAP writes it: `'EUR'`, `12.50`, `{ TRAVEL_ID '00000001' … }`, `Standard Table [3]`. */
export function abapDescription(data: AbapData, nested = false): string {
  const { types } = abapGlobal();
  if (data === null || data === undefined) {
    return "INITIAL";
  }
  if (data instanceof types.FieldSymbol) {
    const target = data.getPointer();
    return target === undefined ? "<not assigned>" : abapDescription(target, nested);
  }
  if (data instanceof types.Table || data instanceof types.HashedTable) {
    const rows = data.array().length;
    return `${data instanceof types.HashedTable ? "Hashed Table" : "Table"} [${rows}]`;
  }
  if (data instanceof types.Structure) {
    if (nested) {
      return "{ … }";
    }
    const components = Object.entries(data.get() as Record<string, AbapData>);
    const text = components.slice(0, MAX_COMPONENTS).map(([name, value]) => `${name.toUpperCase()} ${abapDescription(value, true)}`);
    return `{ ${text.join("  ")}${components.length > MAX_COMPONENTS ? "  …" : ""} }`;
  }
  if (data instanceof types.ABAPObject) {
    const object = data.get();
    return object === undefined ? "INITIAL" : `→ ${className(object)}`;
  }
  if (data instanceof types.DataReference) {
    const target = data.getPointer();
    return target === undefined ? "INITIAL" : `→ ${abapDescription(target, true)}`;
  }
  const value = data.get();
  if (typeof value === "string" && !(data instanceof types.Packed || data instanceof types.DecFloat34 || data instanceof types.DecFloat16)) {
    const text = value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
    return data instanceof types.String ? `\`${text}\`` : `'${text}'`;
  }
  return data instanceof types.Packed ? packed(data) : String(value);
}

/** A packed number with the decimals of its type. */
function packed(data: AbapData): string {
  const value = data.get() as number | string;
  return typeof value === "number" ? value.toFixed(data.getDecimals()) : String(value);
}

/** What unfolds under a variable: the components of a structure, the rows of a table, the target of a reference. */
export function abapProperties(data: AbapData): Record<string, unknown> {
  const { types } = abapGlobal();
  const target = data instanceof types.FieldSymbol || data instanceof types.DataReference ? data.getPointer() : data;
  if (target === undefined) {
    return {};
  }
  if (target !== data && !(data instanceof types.FieldSymbol)) {
    return { "->*": target };
  }
  if (target instanceof types.Structure) {
    return Object.fromEntries(Object.entries(target.get() as Record<string, AbapData>).map(([name, value]) => [name.toUpperCase(), value]));
  }
  if (target instanceof types.Table || target instanceof types.HashedTable) {
    return Object.fromEntries((target.array() as AbapData[]).map((row, i) => [`[${i + 1}]`, row]));
  }
  if (target instanceof types.ABAPObject) {
    const object = target.get() as Record<string, AbapData> | undefined;
    // the attributes, without the references of the runtime (me, this.me)
    return object === undefined ? {} : Object.fromEntries(Object.entries(object).filter(([name, value]) => name !== "me" && name !== "FRIENDS_ACCESS_INSTANCE" && typeof value === "object").map(([name, value]) => [name.replace(/\$/g, "~").toUpperCase(), value]));
  }
  return {};
}

/** Makes the debuggers show the ABAP data objects as ABAP. */
export function installDebugViews(): void {
  const { types } = abapGlobal();
  for (const type of Object.values(types) as Array<{ prototype?: { get?: unknown; getPointer?: unknown } }>) {
    const prototype = type?.prototype;
    if (typeof type !== "function" || (typeof prototype?.get !== "function" && typeof prototype?.getPointer !== "function")) {
      continue;
    }
    Object.defineProperty(prototype, DESCRIPTION, { configurable: true, enumerable: false, value(this: AbapData) { return abapDescription(this); } });
    const elementary = ![types.Structure, types.Table, types.HashedTable, types.FieldSymbol, types.DataReference, types.ABAPObject].includes(type);
    if (!elementary) {
      Object.defineProperty(prototype, PROPERTIES, { configurable: true, enumerable: false, value(this: AbapData) { return abapProperties(this); } });
    }
  }
}
