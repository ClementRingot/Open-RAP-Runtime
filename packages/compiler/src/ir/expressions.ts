/**
 * Calculated elements of view entities and projections (D67): the parsed expression of an element
 * resolved against the data source, and typed.
 */

import { isCharacterLike, isNumeric, type AbapType, type HierarchyAttribute, type CdsCondition, type CdsExpression, type CdsFunctionName } from "@open-rap/model";
import { isCondition, type CdsCondAst, type CdsExprAst } from "../cds/expression-ast.js";
import { parseBuiltInType } from "../ddic/catalog.js";
import type { Dictionary } from "./dictionary.js";

/** A diagnostic of an expression: CDS002 unsupported, CDS004 unknown name, CDS022 invalid. */
export class ExpressionIssue extends Error {
  public constructor(
    public readonly code: "CDS002" | "CDS004" | "CDS022",
    message: string,
  ) {
    super(message);
  }
}

export interface ExpressionScope {
  /** Prefixes of the paths to the data source (its name, its alias). */
  sourcePrefixes: string[];
  /** Names of the associations of the entity. */
  associations: Set<string>;
  /** A plain name of the data source: a table column (lower case) or an element of the source entity. */
  column(name: string): { name: string; type: AbapType } | undefined;
  /** The data source, for messages. */
  sourceName: string;
  /** `$projection.X`: an element of the entity itself, typed; undefined when unknown. */
  element(name: string): { name: string; type: AbapType } | undefined;
  /**
   * D100: a path through to-one associations (`_Agency.Name`), typed by the element it reaches;
   * throws an ExpressionIssue on an unknown name or a to-many association.
   */
  associationPath?(path: string[], localized?: boolean): { from: "self" | "source"; element: string; type: AbapType; textLanguage?: string };
  /** D107: `$parameters.name`: an input parameter of the entity. */
  parameter?(name: string): { name: string; setting: string; type: AbapType } | undefined;
  /** D108: `$node.attribute` in the element list of a CDS hierarchy, typed. */
  node?(attribute: string): { attribute: HierarchyAttribute; type: AbapType } | undefined;
  /** D104: a column of a joined data source, by its alias; undefined when the alias is not one. */
  joined?(alias: string, name: string): { name: string; type: AbapType } | undefined;
  dictionary: Dictionary;
}

const FUNCTIONS: Record<CdsFunctionName, number> = {
  concat: 2,
  concat_with_space: 3,
  substring: 3,
  upper: 1,
  lower: 1,
  length: 1,
  left: 2,
  right: 2,
  ltrim: 2,
  rtrim: 2,
  replace: 3,
  coalesce: 2,
  div: 2,
  division: 3,
  mod: 2,
  abs: 1,
  round: 2,
  ceil: 1,
  floor: 1,
  dats_days_between: 2,
  dats_add_days: 3,
  instr: 2,
  lpad: 3,
  rpad: 3,
  dats_is_valid: 1,
  dats_add_months: 3,
  tims_is_valid: 1,
  tstmp_is_valid: 1,
  tstmp_current_utctimestamp: 0,
  tstmp_seconds_between: 3,
  tstmp_add_seconds: 3,
  tstmp_to_dats: 4,
  tstmp_to_tims: 4,
  tstmp_to_dst: 4,
  dats_tims_to_tstmp: 5,
  utcl_current: 0,
  abap_system_timezone: 2,
  abap_user_timezone: 3,
  currency_conversion: 7,
  unit_conversion: 4,
  get_numeric_value: 1,
  curr_to_decfloat_amount: 1,
  bintohex: 1,
  hextobin: 1,
  replace_regexpr: 9,
};

/** The values of the parameter on_error of the date and time functions of CDS (D220). */
const ON_ERROR: Partial<Record<CdsFunctionName, readonly string[]>> = {
  dats_add_months: ["FAIL", "NULL", "INITIAL", "UNCHANGED"],
  tstmp_seconds_between: ["FAIL", "NULL", "INITIAL"],
  tstmp_add_seconds: ["FAIL", "NULL", "INITIAL"],
  tstmp_to_dats: ["FAIL", "NULL", "INITIAL"],
  tstmp_to_tims: ["FAIL", "NULL", "INITIAL"],
  tstmp_to_dst: ["FAIL", "NULL", "INITIAL"],
  dats_tims_to_tstmp: ["FAIL", "NULL", "INITIAL"],
  abap_system_timezone: ["FAIL", "NULL", "INITIAL"],
  abap_user_timezone: ["FAIL", "NULL", "INITIAL"],
  currency_conversion: ["FAIL_ON_ERROR", "SET_TO_NULL", "KEEP_UNCONVERTED"],
  unit_conversion: ["FAIL_ON_ERROR", "SET_TO_NULL", "KEEP_UNCONVERTED"],
};

const INT_RANK: Partial<Record<AbapType["kind"], number>> = { int1: 1, int2: 2, int4: 3, int8: 4 };
const INT_DIGITS: Partial<Record<AbapType["kind"], number>> = { int1: 3, int2: 5, int4: 10, int8: 19 };
const MAX_DIGITS = 31;

const isNullLiteral = (e: CdsExpression): boolean => e.kind === "literal" && e.value === null;
const isInteger = (t: AbapType): boolean => INT_RANK[t.kind] !== undefined;
const isPacked = (t: AbapType): boolean => t.kind === "dec" || t.kind === "curr" || t.kind === "quan";
const plain = (t: AbapType): AbapType => {
  const { dataElement: _d, enumType: _e, ...rest } = t;
  return rest;
};

/** D101: resolves the condition of a WHERE clause. Throws an ExpressionIssue. */
export function resolveCondition(ast: CdsCondAst, scope: ExpressionScope): CdsCondition {
  return new Resolver(scope).whereCondition(ast);
}

/** Resolves and types the expression of a calculated element. Throws an ExpressionIssue. */
export function resolveExpression(ast: CdsExprAst, scope: ExpressionScope): CdsExpression {
  const expression = new Resolver(scope).expression(ast);
  if (isNullLiteral(expression)) {
    throw new ExpressionIssue("CDS022", "the type of NULL cannot be inferred: use CAST( NULL AS type )");
  }
  return expression;
}

class Resolver {
  public constructor(private readonly scope: ExpressionScope) {}

  public expression(ast: CdsExprAst): CdsExpression {
    switch (ast.kind) {
      case "literal":
        return this.literal(ast);
      case "path":
        return this.path(ast.path, ast.localized === true);
      case "negate": {
        const operand = this.expression(ast.operand);
        this.numeric(operand, "-");
        return { kind: "negate", operand, type: plain(operand.type) };
      }
      case "arithmetic":
        return this.arithmetic(ast.operator, this.expression(ast.left), this.expression(ast.right));
      case "case":
        return this.case(ast);
      case "cast":
        return { kind: "cast", operand: this.expression(ast.operand), type: this.castType(ast.type) };
      case "function":
        return this.function(ast.name, ast.args.map((a) => this.expression(a)));
      case "aggregate":
        return this.aggregate(ast);
    }
  }

  /** D105: the aggregate expressions of a view entity and their result types, as SAP types them. */
  private aggregate(ast: Extract<CdsExprAst, { kind: "aggregate" }>): CdsExpression {
    const name = ast.fn.toUpperCase();
    if (ast.operand === undefined) {
      if (ast.fn !== "count") {
        throw new ExpressionIssue("CDS022", `${name}(*): only COUNT(*) counts rows`);
      }
      return { kind: "aggregate", fn: "count", distinct: false, type: { kind: "int4" } };
    }
    const operand = this.expression(ast.operand);
    if (operand.kind === "aggregate") {
      throw new ExpressionIssue("CDS022", `${name}: an aggregate expression cannot contain another one`);
    }
    if (operand.type.kind === "string" || operand.type.kind === "rawstring") {
      throw new ExpressionIssue("CDS022", `${name}: the operand cannot be a STRING or a RAWSTRING`);
    }
    switch (ast.fn) {
      case "count":
        if (!ast.distinct) {
          throw new ExpressionIssue("CDS022", "COUNT counts COUNT(*) rows or COUNT( DISTINCT … ) values");
        }
        return { kind: "aggregate", fn: "count", distinct: true, operand, type: { kind: "int4" } };
      case "avg": {
        if (ast.type === undefined) {
          throw new ExpressionIssue("CDS022", "AVG needs the type of its result: AVG( … AS abap.dec(…) )");
        }
        const type = this.castType(ast.type);
        if (!["dec", "curr", "quan", "decfloat16", "decfloat34", "fltp"].includes(type.kind)) {
          throw new ExpressionIssue("CDS022", `AVG ( … AS ${ast.type} ): the type of the result is DEC, CURR, QUAN, D16N, D34N or FLTP`);
        }
        this.numeric(operand, "AVG");
        return { kind: "aggregate", fn: "avg", distinct: ast.distinct, operand, type };
      }
      case "sum":
        this.numeric(operand, "SUM");
        return { kind: "aggregate", fn: "sum", distinct: ast.distinct, operand, type: plain(operand.type) };
      default:
        return { kind: "aggregate", fn: ast.fn, distinct: ast.distinct, operand, type: plain(operand.type) };
    }
  }

  private literal(ast: Extract<CdsExprAst, { kind: "literal" }>): CdsExpression {
    if (ast.value === null) {
      return { kind: "literal", value: null, type: { kind: "char", length: 1 } };
    }
    if (ast.typed !== undefined) {
      const type = parseBuiltInType(ast.typed);
      if (type === undefined) {
        throw new ExpressionIssue("CDS022", `unknown type of the typed literal ${ast.text}`);
      }
      const value = String(ast.value);
      if (isCharacterLike(type) && type.length === undefined) {
        type.length = Math.max(1, value.length);
      }
      return { kind: "literal", value: isNumeric(type) ? Number(value) : value, type };
    }
    if (typeof ast.value === "string") {
      return { kind: "literal", value: ast.value, type: { kind: "char", length: Math.max(1, ast.value.length) } };
    }
    if (Number.isInteger(ast.value)) {
      return { kind: "literal", value: ast.value, type: { kind: Math.abs(ast.value) <= 2147483647 ? "int4" : "int8" } };
    }
    const digits = ast.text.replace(/^-/, "").split(".");
    const scale = digits[1]?.length ?? 0;
    return { kind: "literal", value: ast.value, type: { kind: "dec", length: Math.min(MAX_DIGITS, (digits[0]?.length ?? 1) + scale), decimals: scale } };
  }

  private path(path: string[], localized = false): CdsExpression {
    let rest = path;
    if (rest.length > 1 && this.scope.sourcePrefixes.some((p) => p.toUpperCase() === (rest[0] ?? "").toUpperCase())) {
      rest = rest.slice(1);
    }
    const head = (rest[0] ?? "").toUpperCase();
    const text = path.join(".");
    if (head === "$PROJECTION" && rest.length === 2) {
      const element = this.scope.element(rest[1] ?? "");
      if (element === undefined) {
        throw new ExpressionIssue("CDS004", `${text}: no element ${rest[1] ?? ""} in the entity`);
      }
      return { kind: "element", name: element.name, type: { ...element.type } };
    }
    if (head === "$PARAMETERS" && rest.length === 2) {
      const parameter = this.scope.parameter?.(rest[1] ?? "");
      if (parameter === undefined) {
        throw new ExpressionIssue("CDS004", `${text}: no parameter ${rest[1] ?? ""} in the entity`);
      }
      return { kind: "parameter", name: parameter.name, setting: parameter.setting, type: { ...parameter.type } };
    }
    // D108: `:name`, the old syntax of an input parameter (hierarchies, conditions)
    if (head.startsWith(":") && rest.length === 1) {
      const parameter = this.scope.parameter?.(head.slice(1));
      if (parameter === undefined) {
        throw new ExpressionIssue("CDS004", `${text}: no parameter ${head.slice(1)} in the entity`);
      }
      return { kind: "parameter", name: parameter.name, setting: parameter.setting, type: { ...parameter.type } };
    }
    if (head === "$NODE" && rest.length === 2 && this.scope.node !== undefined) {
      const node = this.scope.node(rest[1] ?? "");
      if (node === undefined) {
        throw new ExpressionIssue("CDS004", `${text}: no hierarchy attribute ${rest[1] ?? ""} (hierarchy_rank, hierarchy_tree_size, hierarchy_parent_rank, hierarchy_level, hierarchy_is_cycle, hierarchy_is_orphan, node_id, parent_id)`);
      }
      return { kind: "node", attribute: node.attribute, type: { ...node.type } };
    }
    // D222: `Type.#CONSTANT`, a constant of a CDS enumerated type: its base value
    if (rest.length === 2 && (rest[1] ?? "").startsWith("#")) {
      const enumType = this.scope.dictionary.dataElement(rest[0] ?? "")?.enum;
      if (enumType === undefined) {
        throw new ExpressionIssue("CDS004", `${text}: ${rest[0] ?? ""} is no CDS enumerated type of the sources`);
      }
      const constant = enumType.values.find((v) => v.name.toUpperCase() === (rest[1] ?? "").slice(1).toUpperCase());
      if (constant === undefined) {
        throw new ExpressionIssue("CDS004", `${text}: ${enumType.name} has no constant ${(rest[1] ?? "").slice(1)} (${enumType.values.map((v) => v.name).join(", ")})`);
      }
      return { kind: "literal", value: constant.value, type: { ...enumType.base, enumType: enumType.name.toUpperCase() } };
    }
    if (head === "$SESSION") {
      const variable = (rest[1] ?? "").toLowerCase();
      if (variable === "system_date" && rest.length === 2) {
        return { kind: "session", variable: "system_date", type: { kind: "dats", length: 8 } };
      }
      // D103: the user, the language and the client of the request
      if (variable === "user" && rest.length === 2) {
        return { kind: "session", variable: "user", type: { kind: "char", length: 12 } };
      }
      if (variable === "system_language" && rest.length === 2) {
        return { kind: "session", variable: "system_language", type: { kind: "lang", length: 1 } };
      }
      if (variable === "client" && rest.length === 2) {
        return { kind: "session", variable: "client", type: { kind: "clnt", length: 3 } };
      }
      // the time zone of the user and the date there (D131)
      if (variable === "user_timezone" && rest.length === 2) {
        return { kind: "session", variable: "user_timezone", type: { kind: "char", length: 6 } };
      }
      if (variable === "user_date" && rest.length === 2) {
        return { kind: "session", variable: "user_date", type: { kind: "dats", length: 8 } };
      }
      throw new ExpressionIssue("CDS002", `session variable ${text} is not supported (the built-in ones of CDS view entities only: user, client, system_language, system_date, user_timezone, user_date)`);
    }
    if (head.startsWith("$")) {
      throw new ExpressionIssue("CDS002", `${text} is not supported in expressions`);
    }
    // D104: alias.column of a joined data source
    if (rest.length === 2 && this.scope.joined !== undefined) {
      const joined = this.scope.joined(rest[0] ?? "", rest[1] ?? "");
      if (joined !== undefined) {
        return { kind: "column", name: joined.name, type: { ...joined.type }, source: (rest[0] ?? "").toLowerCase() };
      }
    }
    if (this.scope.associations.has(head) && rest.length > 1 && this.scope.associationPath !== undefined) {
      const reached = this.scope.associationPath(rest, localized);
      return {
        kind: "path",
        from: reached.from,
        associations: rest.slice(0, -1),
        element: reached.element,
        type: { ...reached.type },
        ...(reached.textLanguage === undefined ? {} : { textLanguage: reached.textLanguage }),
      };
    }
    if (localized) {
      throw new ExpressionIssue("CDS002", `${text}: localized needs a path through a text association`);
    }
    if (this.scope.associations.has(head) || rest.length > 1) {
      throw new ExpressionIssue("CDS002", `path expressions (${text}) are not supported here`);
    }
    const column = this.scope.column(rest[0] ?? "");
    if (column === undefined) {
      throw new ExpressionIssue("CDS004", `${this.scope.sourceName} has no element ${rest[0] ?? ""}`);
    }
    return { kind: "column", name: column.name, type: { ...column.type } };
  }

  private numeric(e: CdsExpression, operator: string): void {
    if (!isNullLiteral(e) && !isNumeric(e.type)) {
      throw new ExpressionIssue("CDS022", `operator ${operator} needs numeric operands (${e.type.kind}); use CAST or a function`);
    }
  }

  private arithmetic(operator: "+" | "-" | "*" | "/", left: CdsExpression, right: CdsExpression): CdsExpression {
    this.numeric(left, operator);
    this.numeric(right, operator);
    const a = isNullLiteral(left) ? right.type : left.type;
    const b = isNullLiteral(right) ? left.type : right.type;
    return { kind: "arithmetic", operator, left, right, type: arithmeticType(operator, a, b) };
  }

  private case(ast: Extract<CdsExprAst, { kind: "case" }>): CdsExpression {
    const operand = ast.operand === undefined ? undefined : this.expression(ast.operand);
    const branches = ast.branches.map((b) => ({
      when: isCondition(b.when) ? this.condition(b.when) : this.expression(b.when),
      then: this.expression(b.then),
    }));
    const otherwise = ast.else === undefined ? undefined : this.expression(ast.else);
    const results = [...branches.map((b) => b.then), ...(otherwise === undefined ? [] : [otherwise])].filter((e) => !isNullLiteral(e));
    const first = results[0];
    if (first === undefined) {
      throw new ExpressionIssue("CDS022", "the type of a CASE whose results are all NULL cannot be inferred: use CAST");
    }
    let type: AbapType = { ...first.type };
    if (results.every((r) => isCharacterLike(r.type))) {
      type = results.some((r) => r.type.kind === "string" || r.type.length === undefined)
        ? { kind: "string" }
        : { kind: "char", length: Math.max(...results.map((r) => r.type.length ?? 1)) };
    } else if (results.every((r) => isNumeric(r.type))) {
      type = results.slice(1).reduce((t, r) => numericUnion(t, r.type), plain(first.type));
    }
    const result: CdsExpression = { kind: "case", branches, type };
    if (operand !== undefined) {
      result.operand = operand;
    }
    if (otherwise !== undefined) {
      result.else = otherwise;
    }
    return result;
  }

  public whereCondition(ast: CdsCondAst): CdsCondition {
    return this.condition(ast);
  }

  private condition(ast: CdsCondAst): CdsCondition {
    switch (ast.kind) {
      case "compare":
        return { kind: "compare", operator: ast.operator, left: this.expression(ast.left), right: this.expression(ast.right) };
      case "isNull":
        return { kind: "isNull", operand: this.expression(ast.operand), negated: ast.negated };
      case "isInitial":
        return { kind: "isInitial", operand: this.expression(ast.operand), negated: ast.negated };
      case "and":
      case "or":
        return { kind: ast.kind, left: this.condition(ast.left), right: this.condition(ast.right) };
      case "not":
        return { kind: "not", operand: this.condition(ast.operand) };
    }
  }

  private castType(text: string): AbapType {
    const type = /^abap\./i.test(text) ? parseBuiltInType(text) : this.scope.dictionary.dataElement(text)?.type;
    if (type === undefined) {
      throw new ExpressionIssue("CDS022", `unknown type ${text} in CAST (a built-in type abap.xxx or a data element of the sources)`);
    }
    return { ...type };
  }

  private function(name: string, args: CdsExpression[]): CdsExpression {
    if (!Object.hasOwn(FUNCTIONS, name)) {
      throw new ExpressionIssue("CDS002", `the SQL function ${name.toUpperCase()} is not supported yet`);
    }
    const fn = name as CdsFunctionName;
    const arity = FUNCTIONS[fn];
    if (args.length !== arity) {
      throw new ExpressionIssue("CDS022", `${fn.toUpperCase()} takes ${arity} argument(s), not ${args.length}`);
    }
    const [a, b, c] = args as [CdsExpression, CdsExpression | undefined, CdsExpression | undefined];
    const intLiteral = (e: CdsExpression | undefined): number | undefined =>
      e?.kind === "literal" && typeof e.value === "number" && Number.isInteger(e.value) ? e.value : undefined;
    const charLength = (e: CdsExpression): number | undefined =>
      e.type.kind === "string" || e.type.length === undefined ? undefined : isCharacterLike(e.type) ? e.type.length : undefined;
    const charOf = (length: number | undefined): AbapType => (length === undefined ? { kind: "string" } : { kind: "char", length: Math.max(1, length) });
    let type: AbapType;
    switch (fn) {
      case "concat":
      case "concat_with_space": {
        const la = charLength(a);
        const lb = b === undefined ? undefined : charLength(b);
        const spaces = fn === "concat" ? 0 : intLiteral(c);
        if (fn === "concat_with_space" && (spaces === undefined || spaces < 1)) {
          throw new ExpressionIssue("CDS022", "CONCAT_WITH_SPACE needs a positive integer literal as number of spaces");
        }
        type = charOf(la === undefined || lb === undefined ? undefined : la + lb + (spaces ?? 0));
        break;
      }
      case "substring":
        type = charOf(intLiteral(c) ?? charLength(a));
        break;
      case "left":
      case "right":
        type = charOf(intLiteral(b) ?? charLength(a));
        break;
      case "upper":
      case "lower":
      case "ltrim":
      case "rtrim":
        type = charOf(charLength(a));
        break;
      case "replace":
        type = { kind: "string" };
        break;
      case "length":
      case "dats_days_between":
        type = { kind: "int4" };
        break;
      case "coalesce": {
        const typed = args.find((e) => !isNullLiteral(e));
        if (typed === undefined) {
          throw new ExpressionIssue("CDS022", "the type of COALESCE( NULL, NULL ) cannot be inferred: use CAST");
        }
        type = plain(typed.type);
        break;
      }
      case "div":
        this.numeric(a, "DIV");
        type = isInteger(a.type) ? plain(a.type) : { kind: "dec", length: a.type.length ?? MAX_DIGITS, decimals: 0 };
        break;
      case "division": {
        const decimals = intLiteral(c);
        if (decimals === undefined || decimals < 0) {
          throw new ExpressionIssue("CDS022", "DIVISION needs an integer literal as number of decimals");
        }
        type = { kind: "dec", length: MAX_DIGITS, decimals };
        break;
      }
      case "mod":
      case "abs":
      case "round":
      case "ceil":
      case "floor":
        this.numeric(a, fn.toUpperCase());
        type = plain(a.type);
        break;
      case "dats_add_days":
      case "dats_add_months":
      case "tstmp_to_dats":
        type = { kind: "dats", length: 8 };
        break;
      case "tstmp_to_tims":
        type = { kind: "tims", length: 6 };
        break;
      case "tstmp_to_dst":
        type = { kind: "char", length: 1 };
        break;
      case "abap_system_timezone":
      case "abap_user_timezone":
        type = { kind: "char", length: 6 };
        break;
      case "utcl_current":
        type = { kind: "utclong" };
        break;
      case "tstmp_current_utctimestamp":
      case "tstmp_seconds_between":
      case "tstmp_add_seconds":
      case "dats_tims_to_tstmp":
        type = { kind: "dec", length: 15 };
        break;
      case "instr":
      case "dats_is_valid":
      case "tims_is_valid":
      case "tstmp_is_valid":
        type = { kind: "int4" };
        break;
      case "currency_conversion":
        if (a.type.kind !== "curr" && a.type.kind !== "decfloat34") {
          throw new ExpressionIssue("CDS022", "CURRENCY_CONVERSION: amount has the type CURR or DECFLOAT34");
        }
        if (args[3]?.type.kind !== "dats" && args[3]?.kind !== "literal") {
          throw new ExpressionIssue("CDS022", "CURRENCY_CONVERSION: exchange_rate_date has the type DATS");
        }
        type = plain(a.type);
        break;
      case "unit_conversion":
        this.numeric(a, "UNIT_CONVERSION");
        type = a.type.kind.startsWith("decfloat") ? plain(a.type) : { kind: "quan", length: 31, decimals: 14 };
        break;
      case "get_numeric_value":
      case "curr_to_decfloat_amount":
        this.numeric(a, fn.toUpperCase());
        if (fn === "curr_to_decfloat_amount" && a.type.kind !== "curr") {
          throw new ExpressionIssue("CDS022", "CURR_TO_DECFLOAT_AMOUNT takes a field of type CURR");
        }
        type = { kind: "decfloat34" };
        break;
      case "replace_regexpr": {
        // D238: pcre, value, with, result_length, occurrence, case_sensitive, single_line, multi_line, ungreedy
        const length = args[3] === undefined ? undefined : intLiteral(args[3]);
        if (length === undefined || length < 1 || length > 1333) {
          throw new ExpressionIssue("CDS022", "REPLACE_REGEXPR needs an integer literal from 1 to 1333 as result_length");
        }
        for (const flag of args.slice(5)) {
          if (!(flag.kind === "literal" && ["X", "true", "", "false"].includes(String(flag.value).trim()))) {
            throw new ExpressionIssue("CDS022", "REPLACE_REGEXPR: case_sensitive, single_line, multi_line and ungreedy are one of the literals 'X', 'true', ' ' and 'false'");
          }
        }
        type = charOf(length);
        break;
      }
      case "bintohex":
        if (a.type.kind !== "raw") {
          throw new ExpressionIssue("CDS022", "BINTOHEX takes a value of type RAW");
        }
        type = { kind: "char", length: 2 * (a.type.length ?? 16) };
        break;
      case "hextobin": {
        const length = charLength(a);
        if (length === undefined || length % 2 !== 0) {
          throw new ExpressionIssue("CDS022", "HEXTOBIN takes a value of type CHAR with an even length");
        }
        type = { kind: "raw", length: length / 2 };
        break;
      }
      case "lpad":
      case "rpad": {
        const length = intLiteral(b);
        if (length === undefined || length < 1 || length > 1333) {
          throw new ExpressionIssue("CDS022", `${fn.toUpperCase()} needs an integer literal from 1 to 1333 as length`);
        }
        type = charOf(length);
        break;
      }
    }
    if (fn === "currency_conversion") {
      const round = args[5];
      if (!(round?.kind === "literal" && ["X", "true", "", "false"].includes(String(round.value).trim()))) {
        throw new ExpressionIssue("CDS022", "CURRENCY_CONVERSION: round is one of the literals 'X', 'true', ' ' and 'false'");
      }
    }
    const allowed = ON_ERROR[fn];
    const onError = args[args.length - 1];
    if (allowed !== undefined && !(onError?.kind === "literal" && allowed.includes(String(onError.value)))) {
      throw new ExpressionIssue("CDS022", `${fn.toUpperCase()}: the last argument ${fn.endsWith("_conversion") ? "error_handling" : "on_error"} is one of the literals ${allowed.map((v) => `'${v}'`).join(", ")}`);
    }
    return { kind: "function", name: fn, args, type };
  }
}

/** The type of `a op b` on numeric types (ABAP CDS rules, simplified). */
function arithmeticType(operator: "+" | "-" | "*" | "/", a: AbapType, b: AbapType): AbapType {
  if (a.kind === "fltp" || b.kind === "fltp") {
    return { kind: "fltp" };
  }
  if (operator === "/") {
    return { kind: "decfloat34" };
  }
  if (a.kind.startsWith("decfloat") || b.kind.startsWith("decfloat")) {
    return { kind: a.kind === "decfloat34" || b.kind === "decfloat34" ? "decfloat34" : "decfloat16" };
  }
  if (isInteger(a) && isInteger(b)) {
    return largerInteger(a, b);
  }
  const x = digits(a);
  const y = digits(b);
  if (operator === "*") {
    const scale = Math.min(MAX_DIGITS, x.scale + y.scale);
    return { kind: "dec", length: Math.min(MAX_DIGITS, x.integer + y.integer + scale), decimals: scale };
  }
  const scale = Math.max(x.scale, y.scale);
  return { kind: "dec", length: Math.min(MAX_DIGITS, Math.max(x.integer, y.integer) + 1 + scale), decimals: scale };
}

/** A numeric type holding the values of both (the results of a CASE). */
function numericUnion(a: AbapType, b: AbapType): AbapType {
  if (a.kind === "fltp" || b.kind === "fltp" || a.kind.startsWith("decfloat") || b.kind.startsWith("decfloat")) {
    return arithmeticType("+", a, b);
  }
  if (isInteger(a) && isInteger(b)) {
    return largerInteger(a, b);
  }
  const x = digits(a);
  const y = digits(b);
  const scale = Math.max(x.scale, y.scale);
  return { kind: "dec", length: Math.min(MAX_DIGITS, Math.max(x.integer, y.integer) + scale), decimals: scale };
}

function largerInteger(a: AbapType, b: AbapType): AbapType {
  const kind = (INT_RANK[a.kind] ?? 0) >= (INT_RANK[b.kind] ?? 0) ? a.kind : b.kind;
  return { kind: (INT_RANK[kind] ?? 0) < 3 ? "int4" : kind };
}

function digits(t: AbapType): { integer: number; scale: number } {
  return isPacked(t) ? { integer: (t.length ?? 16) - (t.decimals ?? 0), scale: t.decimals ?? 0 } : { integer: INT_DIGITS[t.kind] ?? 10, scale: 0 };
}
