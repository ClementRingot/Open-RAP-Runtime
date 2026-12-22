/**
 * The JSON schemas of the files a project writes (D184): `packages/compiler/schemas/`, shipped with
 * the compiler. Editors complete and check the files with them; `rapt check` reports what they
 * refuse and the readers of the files leave out in silence, above all a misspelled setting.
 *
 * The validator covers the keywords these schemas use (KEYWORDS; a test refuses another one, and
 * compares its verdicts with those of Ajv), and gives the line and column of each problem.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Diagnostics } from "../diagnostics.js";

export interface JsonSchema {
  $schema?: string;
  $id?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  title?: string;
  description?: string;
  /** D192: still read, gone in the next major version; the description says what to use instead. */
  deprecated?: boolean;
  type?: string | string[];
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
}

/** The keywords the validator knows. */
export const KEYWORDS: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "$ref",
  "$defs",
  "title",
  "description",
  "deprecated",
  "type",
  "enum",
  "pattern",
  "minimum",
  "maximum",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "anyOf",
]);

/** The files of a project and their schemas. */
export const PROJECT_SCHEMAS: Readonly<Record<string, string>> = {
  "rapt/config.json": "config.schema.json",
  "rapt/authorizations.json": "authorizations.schema.json",
  "rapt/number-ranges.json": "number-ranges.schema.json",
  "rapt/seed.json": "seed.schema.json",
  "rapt/mcp.json": "mcp.schema.json",
};

export const LAUNCHPAD_SCHEMA = "launchpad.schema.json";

/** The folder of the schemas, next to src/ and dist/. */
export const SCHEMAS_DIR = fileURLToPath(new URL("../../schemas/", import.meta.url));

const schemas = new Map<string, JsonSchema>();

export function readSchema(name: string): JsonSchema {
  let schema = schemas.get(name);
  if (schema === undefined) {
    schema = JSON.parse(readFileSync(path.join(SCHEMAS_DIR, name), "utf8")) as JsonSchema;
    schemas.set(name, schema);
  }
  return schema;
}

interface Position {
  line: number;
  column: number;
}

/** A JSON value with its position; for a member of an object, the position of its name. */
interface Node extends Position {
  value: unknown;
  members?: Map<string, { at: Position; node: Node }>;
  items?: Node[];
}

/** The values of a JSON text with their positions; throws the SyntaxError of JSON.parse. */
function parsePositions(text: string): Node {
  JSON.parse(text);
  // the text is valid: the scanner only follows it
  let index = 0;
  let line = 1;
  let start = 0;
  const space = (): void => {
    for (; /\s/.test(text[index] ?? ""); index++) {
      if (text[index] === "\n") {
        line++;
        start = index + 1;
      }
    }
  };
  const position = (): Position => ({ line, column: index - start + 1 });
  const scalar = (pattern: RegExp): unknown => {
    pattern.lastIndex = index;
    const token = pattern.exec(text)?.[0] ?? "";
    index += token.length;
    return JSON.parse(token);
  };
  const string = (): string => scalar(/"(?:[^"\\]|\\.)*"/y) as string;
  const read = (): Node => {
    space();
    const at = position();
    const first = text[index];
    if (first === "{") {
      const members = new Map<string, { at: Position; node: Node }>();
      index++;
      for (space(); text[index] !== "}"; space()) {
        const name = { at: position(), text: string() };
        space();
        index++; // :
        members.set(name.text, { at: name.at, node: read() });
        space();
        if (text[index] === ",") index++;
      }
      index++;
      return { ...at, value: Object.fromEntries([...members].map(([k, m]) => [k, m.node.value])), members };
    }
    if (first === "[") {
      const items: Node[] = [];
      index++;
      for (space(); text[index] !== "]"; space()) {
        items.push(read());
        space();
        if (text[index] === ",") index++;
      }
      index++;
      return { ...at, value: items.map((i) => i.value), items };
    }
    return { ...at, value: first === '"' ? string() : scalar(/[^\s,\]}]+/y) };
  };
  return read();
}

export interface SchemaProblem extends Position {
  /** `apps[0].url`; empty for the root. */
  path: string;
  message: string;
  /** The problem is a setting the schema does not know. */
  unknown?: true;
  /** The setting is deprecated (D192): the file is valid. */
  deprecated?: true;
}

const typeOf = (value: unknown): string => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);

function hasType(value: unknown, type: string): boolean {
  return type === "integer" ? Number.isInteger(value) : typeOf(value) === type;
}

const TYPE_TEXT: Record<string, string> = { object: "an object", array: "a list", string: "a text", number: "a number", integer: "a whole number", boolean: "true or false", null: "null" };

function check(node: Node, given: JsonSchema, root: JsonSchema, where: string, problems: SchemaProblem[]): void {
  const schema = given.$ref === undefined ? given : (root.$defs?.[given.$ref.replace("#/$defs/", "")] as JsonSchema);
  const problem = (message: string): void => {
    problems.push({ path: where, message, line: node.line, column: node.column });
  };
  if (schema.anyOf !== undefined) {
    const attempts = schema.anyOf.map((option) => {
      const found: SchemaProblem[] = [];
      check(node, option, root, where, found);
      return found;
    });
    const valid = attempts.find((found) => found.every((p) => p.deprecated === true));
    if (valid !== undefined) {
      problems.push(...valid);
    } else {
      // the problems inside the value, when a form of its type is allowed; else the forms
      const inside = attempts.find((found) => found.every((p) => p.path !== where || p.unknown === true || p.message.startsWith("needs ")));
      if (inside !== undefined) problems.push(...inside);
      else problem(`must be ${[...new Set(attempts.map((found) => found[0]?.message.replace(/^must be /, "") ?? ""))].join(", or ")}`);
    }
    return;
  }
  const { value } = node;
  const types = schema.type === undefined ? [] : [schema.type].flat();
  if (types.length > 0 && !types.some((t) => hasType(value, t))) {
    problem(`must be ${types.map((t) => TYPE_TEXT[t] ?? t).join(" or ")}`);
    return;
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    problem(`must be ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`);
  }
  if (schema.pattern !== undefined && typeof value === "string" && !new RegExp(schema.pattern, "u").test(value)) {
    problem(`must match ${schema.pattern}`);
  }
  if (typeof value === "number" && ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum))) {
    problem(`must be ${schema.minimum === undefined ? "" : `at least ${schema.minimum}`}${schema.minimum !== undefined && schema.maximum !== undefined ? " and " : ""}${schema.maximum === undefined ? "" : `at most ${schema.maximum}`}`);
  }
  if (node.members !== undefined) {
    const members = node.members;
    for (const name of schema.required ?? []) {
      if (!members.has(name)) problem(`needs ${name}`);
    }
    for (const [name, member] of members) {
      const inner = where === "" ? name : `${where}.${name}`;
      const known = Object.hasOwn(schema.properties ?? {}, name) ? schema.properties?.[name] : undefined;
      if (known !== undefined) {
        if (known.deprecated === true) {
          problems.push({ path: inner, message: `is deprecated and goes in the next major version: ${known.description ?? ""}`, deprecated: true, ...member.at });
        }
        check(member.node, known, root, inner, problems);
      } else if (typeof schema.additionalProperties === "object") {
        check(member.node, schema.additionalProperties, root, inner, problems);
      } else if (schema.additionalProperties === false) {
        const names = Object.keys(schema.properties ?? {}).filter((n) => n !== "$schema");
        problems.push({ path: inner, message: `is not a known setting (${names.join(", ")}): it is ignored`, unknown: true, ...member.at });
      }
    }
  }
  if (node.items !== undefined && schema.items !== undefined) {
    for (const [i, item] of node.items.entries()) {
      check(item, schema.items, root, `${where}[${i}]`, problems);
    }
  }
}

/** What a schema refuses in a JSON text (and the deprecated settings), with its position; throws when the text is not JSON. */
export function validateJson(text: string, schema: JsonSchema): SchemaProblem[] {
  const problems: SchemaProblem[] = [];
  check(parsePositions(text), schema, schema, "", problems);
  return problems;
}

/**
 * Reports what the schema of a file refuses, as warnings: the readers of the file already report
 * the errors, so nothing is added while the file has one. `label` names the file in the messages,
 * `name` in their position (default: the same).
 */
export function checkJsonFile(file: string, schema: string, code: string, label: string, diagnostics: Diagnostics, name = label): void {
  if (!existsSync(file) || diagnostics.items.some((d) => d.severity === "error" && d.file === name)) {
    return;
  }
  let problems: SchemaProblem[];
  try {
    problems = validateJson(readFileSync(file, "utf8"), readSchema(schema));
  } catch {
    return; // not JSON: reported by the reader of the file, when it gets to it
  }
  for (const p of problems) {
    // CFG002: rapt/config.json already reports its own unknown settings
    if (p.unknown === true && diagnostics.items.some((d) => d.code === "CFG002" && d.file === name && d.message.includes(` ${p.path} `))) {
      continue;
    }
    diagnostics.warning(code, `${label}: ${p.path === "" ? "the file" : p.path} ${p.message}`, { file: name, line: p.line, column: p.column });
  }
}

/** The files `rapt/*.json` of a project against their schemas (CFG004). */
export function checkProjectFiles(root: string, diagnostics: Diagnostics): void {
  for (const [name, schema] of Object.entries(PROJECT_SCHEMAS)) {
    checkJsonFile(path.join(root, name), schema, "CFG004", name, diagnostics);
  }
}
