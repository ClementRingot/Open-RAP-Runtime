/**
 * Bridges to ABAP syntax that `@abaplint/core` does not parse or type yet (decision D180).
 *
 * The rewrite pass (D2) writes each construct of a newer ABAP release in the classic ABAP that
 * abaplint and the transpiler know, with the same meaning, or as a call of the kernel. A bridge is
 * temporary: `BRIDGES` lists each one with a probe, and `test/abaplint-bridges.test.ts` fails as
 * soon as the pinned abaplint accepts a probe, so that the bridge is removed at the next upgrade
 * of abaplint (docs/ABAPLINT_BRIDGES.md).
 */

import * as abaplint from "@abaplint/core";
import { ABAP_SQL_REGEX_FUNCTIONS } from "@open-rap/model";
import { joinTokens, type Tok } from "./tokens.js";

/** A construct the rewrite pass bridges, with the probe that shows abaplint does not know it. */
export interface Bridge {
  /** Identifier, as in docs/ABAPLINT_BRIDGES.md. */
  id: string;
  /** The construct, as SAP documents it. */
  construct: string;
  /** The ABAP release (and SAP BTP ABAP environment release) that brought it. */
  release: string;
  /** Statements of a method of a class (`zcl_rapt_probe`) that use the construct, nothing else. */
  probe: string;
  /** What abaplint reports today: a parser error, or an error of its syntax check (typing). */
  fails: "parser" | "check";
}

export const BRIDGES: readonly Bridge[] = [
  {
    id: "sql-regular-expressions",
    construct: "The ABAP SQL functions with regular expressions (LIKE_REGEXPR, REPLACE_REGEXPR…) and their keyword parameters",
    release: "7.81",
    probe: "SELECT a FROM zprobe WHERE like_regexpr( pcre = 'a', value = 'b' ) = 1 INTO TABLE @DATA(rows).",
    fails: "parser",
  },
  {
    id: "delete-duplicates",
    construct: "DELETE DUPLICATES FROM itab [COMPARING {comp1 comp2 …}|{ALL FIELDS}]",
    release: "9.19 (2605)",
    probe: "DATA itab TYPE STANDARD TABLE OF i WITH EMPTY KEY.\nDELETE DUPLICATES FROM itab COMPARING table_line.",
    fails: "parser",
  },
  {
    id: "delete-duplicates-primary-key",
    construct: "DELETE DUPLICATES FROM itab (primary table key): abaplint reads DELETE itab FROM idx of a table named duplicates",
    release: "9.19 (2605)",
    probe: "DATA itab TYPE STANDARD TABLE OF i WITH EMPTY KEY.\nDELETE DUPLICATES FROM itab.",
    fails: "check",
  },
  {
    id: "data-object-condition",
    construct: "A data object as a relational expression (IF dobj.)",
    release: "9.19 (2605)",
    probe: "DATA dobj TYPE i.\nIF dobj.\nENDIF.",
    fails: "parser",
  },
  {
    id: "data-object-argument",
    construct: "A data object as the logical expression of xsdbool( ) and boolc( )",
    release: "9.19 (2605)",
    probe: "DATA dobj TYPE i.\nDATA(flag) = xsdbool( dobj ).",
    fails: "check",
  },
  {
    id: "boolean-value-expression",
    construct: "Boolean value expressions (flag = dobj > 0.)",
    release: "9.21 (2611)",
    probe: "DATA dobj TYPE i.\nDATA flag TYPE abap_boolean.\nflag = dobj > 0.",
    fails: "parser",
  },
  {
    id: "create-object-for-testing",
    construct: "CREATE OBJECT oref FOR TESTING (an instance of a RAP handler class, in a test class)",
    release: "7.56",
    probe: "DATA oref TYPE REF TO zcl_rapt_probe.\nCREATE OBJECT oref FOR TESTING.",
    fails: "parser",
  },
  {
    id: "class-deferred-for-testing",
    construct: "CLASS cls DEFINITION DEFERRED FOR TESTING (the test class a handler class names as a friend)",
    release: "7.56",
    probe: "CLASS ltc_probe DEFINITION DEFERRED FOR TESTING.",
    fails: "parser",
  },
  ...["factorial( 5 )", "binomial( n = 5 k = 2 )"].map((call) => ({
    id: `function-${call.slice(0, call.indexOf("("))}`,
    construct: `Built-in function ${call.slice(0, call.indexOf("("))}( )`,
    release: "9.15 (2505)",
    probe: `DATA(result) = ${call}.`,
    fails: "check" as const,
  })),
  ...["erf( 1 )", "erfc( 1 )", "erf_inv( 1 )", "erfc_inv( 1 )", "gamma( 3 )", "log_gamma( 3 )", "gamma_lower( arg = 2 limit = 1 )"].map((call) => ({
    id: `function-${call.slice(0, call.indexOf("("))}`,
    construct: `Built-in function ${call.slice(0, call.indexOf("("))}( )`,
    release: "9.16 (2508)",
    probe: `DATA(result) = ${call}.`,
    fails: "check" as const,
  })),
];

/**
 * A gap of abaplint (parser, typing, transpiler or runtime) that an older layer of Open RAP Runtime
 * works around for RAP, with the probe that shows the gap is still there. The construct is not
 * new ABAP: the workaround stays, but the part of it named by `realign` can go once the probe
 * passes (docs/ABAPLINT_BRIDGES.md).
 */
export interface Workaround {
  id: string;
  /** The gap, in a few words. */
  gap: string;
  /** The decision that works around it. */
  decision: string;
  /** Statements of a method of zcl_rapt_probe (with the table zprobe, one INT4 key field A). */
  probe: string;
  /**
   * parser: an unknown statement; void: abaplint types the inline target `v` void ("SELECT_todo");
   * runtime: probed in packages/runtime/test/abaplint-probes.test.ts.
   */
  fails: "parser" | "void" | "runtime";
  /** What to change once the probe passes. */
  realign: string;
}

export const WORKAROUNDS: readonly Workaround[] = [
  {
    id: "eml-auto-fill-cid",
    gap: "abaplint does not parse every EML form (CREATE AUTO FILL CID, CREATE BY \\_assoc SET FIELDS)",
    decision: "D2 (M4)",
    probe: "DATA rows TYPE STANDARD TABLE OF i WITH EMPTY KEY.\nMODIFY ENTITIES OF zr_probe ENTITY Probe CREATE AUTO FILL CID SET FIELDS WITH rows.",
    fails: "parser",
    realign: "the EML stays lowered by gen/abap/eml.ts; the skip of the EML statements in syntaxCheck (ir/handlers.ts, EML_START) can be narrowed to the forms abaplint still rejects",
  },
  ...[
    ["select-aggregate", "SELECT SINGLE FROM zprobe FIELDS MAX( a ) INTO @DATA(v)."],
    ["select-sum", "SELECT SUM( a ) FROM zprobe INTO @DATA(v)."],
    ["select-avg", "SELECT SINGLE FROM zprobe FIELDS AVG( a ) INTO @DATA(v)."],
    ["select-alias-fields", "SELECT FROM zprobe AS p FIELDS p~a INTO TABLE @DATA(v)."],
  ].map(([id, probe]) => ({
    id: id as string,
    gap: "abaplint types the inline target of some SELECTs void (SELECT_todo)",
    decision: "D26, D80, D102",
    probe: probe as string,
    fails: "void" as const,
    realign: "drop the form from declareSelectTarget (gen/abap/rewrite.ts) and from untypedSelectTargets (ABP009, gen/abap/generate.ts)",
  })),
  {
    id: "loop-int8-bounds",
    gap: "@abaplint/runtime mixes BigInt and numbers in LOOP AT … FROM/TO with an int8 bound",
    decision: "D102",
    probe: "DATA rows TYPE STANDARD TABLE OF i WITH EMPTY KEY.\nDATA offset TYPE int8.\nLOOP AT rows INTO DATA(row) FROM offset + 1.\nENDLOOP.",
    fails: "runtime",
    realign: "remove loopBoundsAsIntegers (gen/abap/rewrite.ts)",
  },
];

/** A construct a bridge recognizes, in a form it does not cover: the rewrite reports it (ABP014). */
export class BridgeError extends Error {
  public constructor(
    message: string,
    public readonly token: Tok,
  ) {
    super(message);
  }
}

/** The result of a bridge on a statement abaplint does not parse. */
export interface BridgedStatement {
  /** The statement in classic ABAP, its period included. */
  text: string;
  /** For a Boolean value expression: the first token of its target, whose type is checked (c LENGTH 1). */
  booleanTarget?: Tok;
}

/** The built-in functions of 9.15 and 9.16: their kernel method (D180). */
export const MATH_FUNCTIONS = new Set(["FACTORIAL", "BINOMIAL", "ERF", "ERFC", "ERF_INV", "ERFC_INV", "GAMMA", "LOG_GAMMA", "GAMMA_LOWER"]);

const CONDITION_STATEMENTS = new Set(["IF", "ELSEIF", "WHILE", "CHECK", "ASSERT"]);
const LOGICAL = new Set(["AND", "OR", "EQUIV", "NOT"]);
const RELATIONAL = new Set([
  "=", "<>", "<", ">", "<=", ">=", "=<", "=>", "><",
  "EQ", "NE", "LT", "GT", "LE", "GE",
  "CO", "CN", "CA", "NA", "CS", "NS", "CP", "NP",
  "BYTE-CO", "BYTE-CN", "BYTE-CA", "BYTE-NA", "BYTE-CS", "BYTE-NS",
  "O", "Z", "M", "IS", "IN", "BETWEEN",
]);
const NAME = /^[A-Za-z_%/<][\w%/~<>-]*$/;

const isOpen = (t: Tok): boolean => t.str === "(" || t.str === "[" || (t.str.length > 1 && t.str.endsWith("(") && !/^['`|]/.test(t.str));
const isClose = (t: Tok): boolean => t.str === ")" || t.str === "]" || (t.str.length > 1 && t.str.startsWith(")"));
const adjacentTo = (a: Tok | undefined, b: Tok): boolean => a !== undefined && a.endRow === b.row && a.endCol === b.col;

/**
 * The atoms of a logical expression that are a single operand (a data object, a table expression,
 * a calculation): they become `operand IS NOT INITIAL`, which is what ABAP 9.19 gives them. A
 * relational expression, a predicate (`IS …`, `IN`, `BETWEEN`) and a predicative method call stay.
 * Returns the tokens to complete, mapped to their new text.
 */
export function bareOperands(tokens: readonly Tok[]): Map<Tok, string> {
  const result = new Map<Tok, string>();
  // the open brackets: logical (a blank before them) or of an operand (call, table expression)
  const stack: Array<"logical" | "operand"> = [];
  let atom: Tok[] = [];
  // BETWEEN … AND: that AND belongs to the predicate
  let between = false;
  const close = (): void => {
    if (atom.length > 0 && !relational(atom)) {
      const last = atom[atom.length - 1] as Tok;
      result.set(last, `${result.get(last) ?? last.str} IS NOT INITIAL`);
    }
    atom = [];
    between = false;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Tok;
    const inOperand = stack.includes("operand");
    // NOT is logical at the start of an atom only (IS NOT INITIAL, NOT IN, NOT BETWEEN are predicates)
    const logical = t.upper === "NOT" ? atom.length === 0 : LOGICAL.has(t.upper) && !(t.upper === "AND" && between);
    if (!inOperand && logical) {
      close();
      continue;
    }
    if (!inOperand && t.upper === "AND" && between) {
      between = false;
      atom.push(t);
      continue;
    }
    if (!inOperand && t.upper === "BETWEEN") {
      between = true;
    }
    if (!inOperand && t.str === "(" && !adjacentTo(tokens[i - 1], t)) {
      close();
      stack.push("logical");
      continue;
    }
    if (isOpen(t)) {
      stack.push("operand");
      atom.push(t);
      continue;
    }
    if (isClose(t)) {
      if (stack.pop() === "logical") {
        close();
        continue;
      }
    }
    atom.push(t);
  }
  close();
  return result;
}

/** An atom with an operator of comparison or a predicate at its own level, or a predicative call. */
function relational(atom: readonly Tok[]): boolean {
  let depth = 0;
  for (let i = 0; i < atom.length; i++) {
    const t = atom[i] as Tok;
    if (isOpen(t)) {
      depth++;
    } else if (isClose(t)) {
      depth--;
    } else if (depth === 0 && i > 0 && RELATIONAL.has(t.upper)) {
      return true;
    }
  }
  // a predicative method call or a predicate function: the atom ends with the bracket of a call
  const last = atom[atom.length - 1];
  if (last !== undefined && last.str === ")") {
    let level = 0;
    for (let i = atom.length - 1; i >= 0; i--) {
      const t = atom[i] as Tok;
      if (isClose(t)) {
        level++;
      } else if (isOpen(t)) {
        level--;
        if (level === 0) {
          return t.str !== "(" || (NAME.test(atom[i - 1]?.str ?? "") && adjacentTo(atom[i - 1], t));
        }
      }
    }
  }
  return false;
}

/** Whether the statement (its period included) parses in ABAP for Cloud Development. */
export function parses(statement: string): boolean {
  const source = `CLASS zcl_rapt_probe DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\n    METHODS m.\nENDCLASS.\nCLASS zcl_rapt_probe IMPLEMENTATION.\n  METHOD m.\n${statement}\n  ENDMETHOD.\nENDCLASS.\n`;
  const config = abaplint.Config.getDefault().get();
  config.syntax.version = abaplint.Version.Cloud;
  const registry = new abaplint.Registry(new abaplint.Config(JSON.stringify(config))).addFile(new abaplint.MemoryFile("zcl_rapt_probe.clas.abap", source));
  registry.parse();
  const file = (registry.getFirstObject() as abaplint.ABAPObject | undefined)?.getABAPFiles()[0];
  return file !== undefined && file.getStatements().every((s) => !(s.get() instanceof abaplint.Unknown));
}

/**
 * Bridges one statement abaplint does not parse (its tokens, the period included). Returns
 * undefined when no bridge knows it (abaplint's parser error stays), throws a BridgeError for a
 * form a bridge recognizes but does not cover.
 */
export function bridgeStatement(tokens: readonly Tok[], expressions: ReadonlyMap<Tok, string> = new Map()): BridgedStatement | undefined {
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  if (first === undefined || last?.str !== "." || tokens.some((t) => t.str === ":")) {
    return undefined;
  }
  const body = tokens.slice(0, -1);
  const bridged = regexFunctions(body) ?? createForTesting(body) ?? deferredForTesting(body) ?? deleteDuplicates(body) ?? condition(body, expressions) ?? booleanValue(body, expressions);
  return bridged !== undefined && parses(bridged.text) ? bridged : undefined;
}

/**
 * The literals with a backslash of an ABAP SQL statement, as host expressions (D238): the transpiler
 * writes a literal as it is into a string of JavaScript, where `\d` is `d` and `\1` an error. The one of
 * ESCAPE has to stay a literal.
 */
function backslashLiterals(body: readonly Tok[]): Map<Tok, string> {
  return new Map(body.filter((t, i) => /^['`].*\\/.test(t.str) && body[i - 1]?.upper !== "ESCAPE" && body[i - 2]?.str !== "@").map((t) => [t, `@( ${t.str} )`]));
}

/** An ABAP SQL statement abaplint parses, whose literals the transpiler would change. */
export function bridgeSqlLiterals(tokens: readonly Tok[]): string | undefined {
  const texts = backslashLiterals(tokens);
  return texts.size === 0 ? undefined : joinTokens(tokens, texts);
}

/**
 * The ABAP SQL functions with regular expressions (D238): abaplint reads their names with the syntax
 * of SAP HANA. COALESCE takes any number of SQL expressions: it carries the arguments, behind a
 * literal that names the function and its parameters, which the kernel turns back into the call.
 */
function regexFunctions(body: readonly Tok[]): BridgedStatement | undefined {
  const texts = new Map<Tok, string>();
  const dropped = new Set<Tok>();
  body.forEach((t, i) => {
    const definition = ABAP_SQL_REGEX_FUNCTIONS[t.str.toLowerCase()];
    if (definition === undefined || body[i + 1]?.str !== "(") {
      return;
    }
    const names: Tok[] = [];
    let depth = 0;
    for (let j = i + 1; j < body.length; j++) {
      const token = body[j] as Tok;
      depth += isOpen(token) ? 1 : isClose(token) ? -1 : 0;
      if (depth === 0) break;
      if (depth !== 1 || j === i + 1 || (j !== i + 2 && body[j - 1]?.str !== ",")) continue;
      const name = token.str.toLowerCase();
      if (body[j + 1]?.str !== "=" || (!definition.mandatory.includes(name) && !definition.optional.includes(name))) {
        throw new BridgeError(`${t.upper}: ${token.str} is not one of its parameters (${[...definition.mandatory, ...definition.optional].join(", ")})`, token);
      }
      names.push(token);
      dropped.add(body[j + 1] as Tok);
      if (names.length > 1) dropped.add(token);
    }
    const given = names.map((n) => n.str.toLowerCase());
    const missing = definition.mandatory.filter((m) => !given.includes(m));
    if (missing.length > 0) {
      throw new BridgeError(`${t.upper} without its parameter ${missing.join(", ")}`, t);
    }
    texts.set(t, "coalesce");
    texts.set(names[0] as Tok, `'#rapt:fn:${t.str.toLowerCase()}:${given.join(",")}#',`);
  });
  if (texts.size === 0) {
    return undefined;
  }
  backslashLiterals(body).forEach((text, t) => texts.set(t, text));
  return { text: `${joinTokens(body.filter((t) => !dropped.has(t)), texts)}.` };
}

/** CREATE OBJECT oref FOR TESTING (D185): the handler classes are plain classes here, created as any other. */
function createForTesting(body: readonly Tok[]): BridgedStatement | undefined {
  const n = body.length;
  if (body[0]?.upper !== "CREATE" || body[1]?.upper !== "OBJECT" || body[n - 2]?.upper !== "FOR" || body[n - 1]?.upper !== "TESTING" || n < 5) {
    return undefined;
  }
  return { text: `${joinTokens(body.slice(0, -2))}.` };
}

/** CLASS cls DEFINITION DEFERRED FOR TESTING (D185): declared as any other local class. */
function deferredForTesting(body: readonly Tok[]): BridgedStatement | undefined {
  if (body[0]?.upper !== "CLASS" || body.slice(2).map((t) => t.upper).join(" ") !== "DEFINITION DEFERRED FOR TESTING") {
    return undefined;
  }
  return { text: `${joinTokens(body.slice(0, -2))}.` };
}

/** DELETE DUPLICATES FROM itab [COMPARING …] (9.19): the kernel keeps the first row of each value, in place. */
function deleteDuplicates(body: readonly Tok[]): BridgedStatement | undefined {
  if (body[0]?.upper !== "DELETE" || body[1]?.upper !== "DUPLICATES" || body[2]?.upper !== "FROM") {
    return undefined;
  }
  let end = body.length;
  const using = body.findIndex((t, i) => i > 2 && t.upper === "USING" && body[i + 1]?.upper === "KEY");
  if (using >= 0) {
    throw new BridgeError("DELETE DUPLICATES … USING KEY is not supported by the bridge of Open RAP Runtime (D180): use the primary key or COMPARING", body[using] as Tok);
  }
  const comparing = body.findIndex((t, i) => i > 2 && t.upper === "COMPARING");
  let components = "";
  if (comparing >= 0) {
    end = comparing;
    const names = body.slice(comparing + 1);
    if (names.length === 2 && names[0]?.upper === "ALL" && names[1]?.upper === "FIELDS") {
      components = "*";
    } else {
      const dynamic = names.find((t) => t.str.startsWith("("));
      if (names.length === 0 || dynamic !== undefined) {
        throw new BridgeError("DELETE DUPLICATES … COMPARING: name the components statically", dynamic ?? (body[comparing] as Tok));
      }
      components = names.some((t) => t.upper === "TABLE_LINE") ? "*" : joinTokens(names).toUpperCase();
    }
  }
  const table = body.slice(3, end);
  if (table.length === 0) {
    return undefined;
  }
  return { text: `zrap_eml=>delete_duplicates( EXPORTING comparing = \`${components}\` CHANGING table = ${joinTokens(table)} ).` };
}

/** IF, ELSEIF, WHILE, CHECK, ASSERT with a data object as a relational expression (9.19). */
function condition(body: readonly Tok[], expressions: ReadonlyMap<Tok, string>): BridgedStatement | undefined {
  const head = body[0] as Tok;
  if (!CONDITION_STATEMENTS.has(head.upper) || (head.upper === "ASSERT" && ["ID", "SUBKEY", "FIELDS", "CONDITION"].includes(body[1]?.upper ?? ""))) {
    return undefined;
  }
  const operands = bareOperands(body.slice(1));
  if (operands.size === 0) {
    return undefined;
  }
  return { text: `${joinTokens(body, merge(expressions, operands))}.` };
}

/** target = logical expression (9.21): xsdbool( ) of the expression, for a target typed c LENGTH 1. */
function booleanValue(body: readonly Tok[], expressions: ReadonlyMap<Tok, string>): BridgedStatement | undefined {
  const equals = body.findIndex((t) => t.str === "=");
  if (equals <= 0) {
    return undefined;
  }
  const target = body.slice(0, equals);
  const expression = body.slice(equals + 1);
  if (!isLogical(expression)) {
    return undefined;
  }
  const head = target[0] as Tok;
  if (["DATA", "FINAL"].includes(head.upper) && adjacentTo(head, target[1] as Tok)) {
    throw new BridgeError("a Boolean value expression cannot be declared inline by the bridge of Open RAP Runtime (D180): declare the target TYPE abap_boolean", head);
  }
  const operands = bareOperands(expression);
  return { text: `${joinTokens(target, new Map(expressions))} = xsdbool( ${joinTokens(expression, merge(expressions, operands))} ).`, booleanTarget: head };
}

/** The changes of the expressions, then IS NOT INITIAL after the bare operands. */
function merge(expressions: ReadonlyMap<Tok, string>, operands: ReadonlyMap<Tok, string>): Map<Tok, string> {
  const result = new Map(expressions);
  for (const [token, text] of operands) {
    result.set(token, `${expressions.get(token) ?? token.str}${text.slice(token.str.length)}`);
  }
  return result;
}

/** An expression with a logical operator or a comparison at its own level. */
function isLogical(expression: readonly Tok[]): boolean {
  let depth = 0;
  return expression.some((t, i) => {
    if (isOpen(t)) {
      depth++;
    } else if (isClose(t)) {
      depth--;
    } else if (depth === 0 && i > 0 && (RELATIONAL.has(t.upper) || (LOGICAL.has(t.upper) && t.upper !== "NOT"))) {
      return true;
    } else if (depth === 0 && t.upper === "NOT") {
      return true;
    }
    return false;
  });
}

/**
 * In a statement abaplint parses: the arguments of xsdbool( ), boolc( ) and the conditions of
 * COND that are a single data object (9.19), completed with IS NOT INITIAL.
 */
export function bareOperandsInExpressions(tokens: readonly Tok[]): Map<Tok, string> {
  const result = new Map<Tok, string>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Tok;
    const next = tokens[i + 1];
    let from = -1;
    let to = -1;
    if ((t.upper === "XSDBOOL" || t.upper === "BOOLC") && next?.str === "(" && adjacentTo(t, next) && !["->", "=>", "~"].includes(tokens[i - 1]?.str ?? "")) {
      from = i + 2;
      to = closing(tokens, i + 1);
    } else if (t.upper === "WHEN" && insideCond(tokens, i)) {
      from = i + 1;
      to = tokens.findIndex((u, j) => j > i && u.upper === "THEN");
    }
    if (from >= 0 && to > from) {
      for (const [token, text] of bareOperands(tokens.slice(from, to))) {
        result.set(token, text);
      }
    }
  }
  return result;
}

/** Index of the bracket that closes the one at `open`. */
function closing(tokens: readonly Tok[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i] as Tok;
    if (isOpen(t)) {
      depth++;
    } else if (isClose(t)) {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/** Whether the WHEN at `index` is one of a COND (not of SWITCH nor CASE). */
function insideCond(tokens: readonly Tok[], index: number): boolean {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const t = tokens[i] as Tok;
    if (isClose(t)) {
      depth++;
    } else if (isOpen(t)) {
      if (depth === 0) {
        return tokens[i - 1]?.upper === "COND" || tokens[i - 2]?.upper === "COND";
      }
      depth--;
    }
  }
  return false;
}
