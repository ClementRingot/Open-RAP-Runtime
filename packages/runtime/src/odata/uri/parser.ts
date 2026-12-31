/**
 * Chevrotain grammar of OData URL expressions: $filter, $orderby, $select, $expand (with nested
 * options), key predicates and function parameters. Resource paths are split by hand.
 */

import { createToken, EmbeddedActionsParser, Lexer, type IToken, type TokenType } from "chevrotain";
import type { UrlLiteral } from "../../values.js";
import { badRequest, ODataError } from "../errors.js";
import type { AggregateItem, ApplyStep, ExpandItem, Expr, HierarchyStep, KeyPredicate, OrderItem, QueryOptions, Segment } from "./ast.js";

const WhiteSpace = createToken({ name: "WhiteSpace", pattern: /\s+/, group: Lexer.SKIPPED });
const StringLiteral = createToken({ name: "StringLiteral", pattern: /'(?:[^']|'')*'/ });
/** `Namespace.EnumType'MEMBER'` (D55). */
const EnumLiteral = createToken({ name: "EnumLiteral", pattern: /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+'[^']*'/ });
const DateTimeOffset = createToken({ name: "DateTimeOffset", pattern: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/i });
const GuidLiteral = createToken({ name: "GuidLiteral", pattern: /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/ });
const DateLiteral = createToken({ name: "DateLiteral", pattern: /\d{4}-\d{2}-\d{2}/ });
const TimeLiteral = createToken({ name: "TimeLiteral", pattern: /\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?/ });
const DecimalLiteral = createToken({ name: "DecimalLiteral", pattern: /-?\d+\.\d+(?:[eE][+-]?\d+)?|-?\d+[eE][+-]?\d+/ });
const IntegerLiteral = createToken({ name: "IntegerLiteral", pattern: /-?\d+/ });
const Identifier = createToken({ name: "Identifier", pattern: /[A-Za-z_][A-Za-z0-9_]*/ });
const DollarName = createToken({ name: "DollarName", pattern: /\$[A-Za-z]+/ });
const LParen = createToken({ name: "LParen", pattern: /\(/ });
const RParen = createToken({ name: "RParen", pattern: /\)/ });
const Comma = createToken({ name: "Comma", pattern: /,/ });
const Slash = createToken({ name: "Slash", pattern: /\// });
const Semicolon = createToken({ name: "Semicolon", pattern: /;/ });
const Equals = createToken({ name: "Equals", pattern: /=/ });
const Star = createToken({ name: "Star", pattern: /\*/ });
const Dot = createToken({ name: "Dot", pattern: /\./ });
const Colon = createToken({ name: "Colon", pattern: /:/ });

const keywords = new Map<string, TokenType>();
function keyword(word: string): TokenType {
  const token = createToken({ name: `K_${word}`, pattern: new RegExp(`${word}(?![A-Za-z0-9_])`), longer_alt: Identifier, categories: [Identifier] });
  keywords.set(word, token);
  return token;
}
const K = {
  eq: keyword("eq"),
  ne: keyword("ne"),
  gt: keyword("gt"),
  ge: keyword("ge"),
  lt: keyword("lt"),
  le: keyword("le"),
  and: keyword("and"),
  or: keyword("or"),
  not: keyword("not"),
  in: keyword("in"),
  true: keyword("true"),
  false: keyword("false"),
  null: keyword("null"),
  asc: keyword("asc"),
  desc: keyword("desc"),
};

const tokens: TokenType[] = [
  WhiteSpace,
  EnumLiteral,
  StringLiteral,
  DateTimeOffset,
  GuidLiteral,
  DateLiteral,
  TimeLiteral,
  DecimalLiteral,
  IntegerLiteral,
  ...[...keywords.values()].sort((a, b) => String(b.name).length - String(a.name).length),
  Identifier,
  DollarName,
  LParen,
  RParen,
  Comma,
  Slash,
  Semicolon,
  Equals,
  Star,
  Dot,
  Colon,
];

const lexer = new Lexer(tokens, { ensureOptimizations: false, positionTracking: "onlyOffset" });

const img = (t: IToken | undefined): string => (typeof t?.image === "string" ? t.image : "");

const COMPARISON: Record<string, "eq" | "ne" | "gt" | "ge" | "lt" | "le"> = { eq: "eq", ne: "ne", gt: "gt", ge: "ge", lt: "lt", le: "le" };

class ExpressionParser extends EmbeddedActionsParser {
  public constructor() {
    super(tokens, { recoveryEnabled: false, maxLookahead: 3 });
    this.performSelfAnalysis();
  }

  public filter = this.RULE("filter", (): Expr => this.SUBRULE(this.orExpr));

  private orExpr = this.RULE("orExpr", (): Expr => {
    let left = this.SUBRULE(this.andExpr);
    this.MANY(() => {
      this.CONSUME(K.or);
      const right = this.SUBRULE1(this.andExpr);
      left = this.ACTION(() => ({ kind: "binary", op: "or", left, right }) as Expr);
    });
    return left;
  });

  private andExpr = this.RULE("andExpr", (): Expr => {
    let left = this.SUBRULE(this.notExpr);
    this.MANY(() => {
      this.CONSUME(K.and);
      const right = this.SUBRULE1(this.notExpr);
      left = this.ACTION(() => ({ kind: "binary", op: "and", left, right }) as Expr);
    });
    return left;
  });

  // keywords are also identifiers: `not (…)` is the operator, not a function call
  private notExpr = this.RULE("notExpr", (): Expr =>
    this.OR({
      IGNORE_AMBIGUITIES: true,
      DEF: [
      {
        ALT: () => {
          this.CONSUME(K.not);
          const operand = this.SUBRULE(this.notExpr);
          return this.ACTION(() => ({ kind: "not", operand }) as Expr);
        },
      },
      { ALT: () => this.SUBRULE(this.comparison) },
    ]}),
  );

  private comparison = this.RULE("comparison", (): Expr => {
    const left = this.SUBRULE(this.operand);
    let result: Expr = left;
    this.OPTION(() => {
      this.OR([
        {
          ALT: () => {
            const op = this.OR1([
              { ALT: () => this.CONSUME(K.eq) },
              { ALT: () => this.CONSUME(K.ne) },
              { ALT: () => this.CONSUME(K.gt) },
              { ALT: () => this.CONSUME(K.ge) },
              { ALT: () => this.CONSUME(K.lt) },
              { ALT: () => this.CONSUME(K.le) },
            ]);
            const right = this.SUBRULE1(this.operand);
            result = this.ACTION(() => ({ kind: "binary", op: COMPARISON[img(op)] ?? "eq", left, right }) as Expr);
          },
        },
        {
          ALT: () => {
            this.CONSUME(K.in);
            this.CONSUME(LParen);
            const list: Expr[] = [];
            this.AT_LEAST_ONE_SEP({
              SEP: Comma,
              DEF: () => {
                const value = this.SUBRULE2(this.operand);
                this.ACTION(() => list.push(value));
              },
            });
            this.CONSUME(RParen);
            result = this.ACTION(() => ({ kind: "in", operand: left, list }) as Expr);
          },
        },
      ]);
    });
    return result;
  });

  // literals first: true, false and null are also identifiers
  private operand = this.RULE("operand", (): Expr =>
    this.OR({
      IGNORE_AMBIGUITIES: true,
      DEF: [
      {
        ALT: () => {
          this.CONSUME(LParen);
          const inner = this.SUBRULE(this.orExpr);
          this.CONSUME(RParen);
          return inner;
        },
      },
      { ALT: () => this.SUBRULE(this.literal) },
      {
        // function call: an identifier directly followed by "("
        GATE: () => this.LA(2).tokenType === LParen,
        ALT: () => {
          const name = this.CONSUME(Identifier);
          this.CONSUME1(LParen);
          const args: Expr[] = [];
          this.MANY_SEP({
            SEP: Comma,
            DEF: () => {
              const arg = this.SUBRULE1(this.orExpr);
              this.ACTION(() => args.push(arg));
            },
          });
          this.CONSUME1(RParen);
          return this.ACTION(() => ({ kind: "call", name: img(name).toLowerCase(), args }) as Expr);
        },
      },
      {
        ALT: () => {
          const path = this.SUBRULE(this.memberPath);
          let lambda: Expr | undefined;
          // a lambda on a collection navigation (D82): path/any(v: predicate), path/all(v: predicate)
          this.OPTION(() => {
            this.CONSUME(Slash);
            const op = img(this.CONSUME2(Identifier)).toLowerCase() as "any" | "all";
            this.CONSUME2(LParen);
            let variable: string | undefined;
            let predicate: Expr | undefined;
            this.OPTION1(() => {
              variable = img(this.CONSUME3(Identifier));
              this.CONSUME(Colon);
              predicate = this.SUBRULE2(this.orExpr);
            });
            this.CONSUME2(RParen);
            lambda = this.ACTION(() => ({ kind: "lambda", op, path, ...(variable === undefined ? {} : { variable }), ...(predicate === undefined ? {} : { predicate }) }) as Expr);
          });
          return this.ACTION(() => lambda ?? ({ kind: "member", path } as Expr));
        },
      },
    ]}),
  );

  public memberPath = this.RULE("memberPath", (): string[] => {
    const path: string[] = [];
    this.OR([{ ALT: () => path.push(img(this.CONSUME(Identifier))) }, { ALT: () => path.push(img(this.CONSUME(DollarName))) }]);
    this.MANY({
      // not the any/all of a lambda (D82)
      GATE: () => !(this.LA(2).tokenType === Identifier && /^(any|all)$/i.test(this.LA(2).image) && this.LA(3).tokenType === LParen),
      DEF: () => {
        this.CONSUME(Slash);
        this.OR1([{ ALT: () => path.push(img(this.CONSUME1(Identifier))) }, { ALT: () => path.push(img(this.CONSUME1(DollarName))) }]);
      },
    });
    return path;
  });

  public literal = this.RULE("literal", (): Expr => {
    const literal = this.OR([
      { ALT: (): UrlLiteral => ({ type: "string", value: img(this.CONSUME(StringLiteral)).slice(1, -1).replace(/''/g, "'") }) },
      { ALT: (): UrlLiteral => ({ type: "enum", value: (/'([^']*)'$/.exec(img(this.CONSUME(EnumLiteral)))?.[1] ?? "").split(",")[0] ?? "" }) },
      { ALT: (): UrlLiteral => ({ type: "datetime", value: img(this.CONSUME(DateTimeOffset)) }) },
      { ALT: (): UrlLiteral => ({ type: "guid", value: img(this.CONSUME(GuidLiteral)).toLowerCase() }) },
      { ALT: (): UrlLiteral => ({ type: "date", value: img(this.CONSUME(DateLiteral)) }) },
      { ALT: (): UrlLiteral => ({ type: "time", value: img(this.CONSUME(TimeLiteral)) }) },
      { ALT: (): UrlLiteral => ({ type: "decimal", value: img(this.CONSUME(DecimalLiteral)) }) },
      { ALT: (): UrlLiteral => ({ type: "int", value: img(this.CONSUME(IntegerLiteral)) }) },
      { ALT: (): UrlLiteral => (this.CONSUME(K.true), { type: "bool", value: true }) },
      { ALT: (): UrlLiteral => (this.CONSUME(K.false), { type: "bool", value: false }) },
      { ALT: (): UrlLiteral => (this.CONSUME(K.null), { type: "null", value: null }) },
    ]);
    return { kind: "literal", literal };
  });

  public orderby = this.RULE("orderby", (): OrderItem[] => {
    const items: OrderItem[] = [];
    this.AT_LEAST_ONE_SEP({
      SEP: Comma,
      DEF: () => {
        const path = this.SUBRULE(this.memberPath);
        let descending = false;
        this.OPTION(() => {
          this.OR([{ ALT: () => this.CONSUME(K.asc) }, { ALT: () => { this.CONSUME(K.desc); descending = true; } }]);
        });
        this.ACTION(() => items.push({ path, descending }));
      },
    });
    return items;
  });

  public select = this.RULE("select", (): string[][] => {
    const items: string[][] = [];
    this.AT_LEAST_ONE_SEP({
      SEP: Comma,
      DEF: () => {
        this.OR([
          { ALT: () => { this.CONSUME(Star); items.push(["*"]); } },
          {
            ALT: () => {
              const path = this.SUBRULE(this.qualifiedPath);
              this.ACTION(() => items.push(path));
            },
          },
        ]);
      },
    });
    return items;
  });

  /** A member path whose segments may be namespace-qualified (actions in $select). */
  private qualifiedPath = this.RULE("qualifiedPath", (): string[] => {
    const path: string[] = [];
    const segment = (): void => {
      let text = img(this.CONSUME(Identifier));
      this.MANY(() => {
        this.CONSUME(Dot);
        this.OR([{ ALT: () => (text += `.${img(this.CONSUME1(Identifier))}`) }, { ALT: () => { this.CONSUME(Star); text += ".*"; } }]);
      });
      path.push(text);
    };
    segment();
    this.MANY1(() => {
      this.CONSUME(Slash);
      let text = img(this.CONSUME2(Identifier));
      this.MANY2(() => {
        this.CONSUME1(Dot);
        text += `.${img(this.CONSUME3(Identifier))}`;
      });
      path.push(text);
    });
    return path;
  });

  public expand = this.RULE("expand", (): ExpandItem[] => {
    const items: ExpandItem[] = [];
    this.AT_LEAST_ONE_SEP({
      SEP: Comma,
      DEF: () => {
        const path = this.OR([{ ALT: () => this.SUBRULE(this.memberPath) }, { ALT: () => { this.CONSUME(Star); return ["*"]; } }]);
        const options: QueryOptions = {};
        this.OPTION(() => {
          this.CONSUME(LParen);
          this.MANY_SEP({
            SEP: Semicolon,
            DEF: () => this.SUBRULE(this.expandOption, { ARGS: [options] }),
          });
          this.CONSUME(RParen);
        });
        this.ACTION(() => items.push({ path, options }));
      },
    });
    return items;
  });

  private expandOption = this.RULE("expandOption", (options: QueryOptions): void => {
    const name = this.CONSUME(DollarName);
    this.CONSUME(Equals);
    const option = img(name).toLowerCase();
    this.OR([
      {
        GATE: () => option === "$filter",
        ALT: () => {
          const filter = this.SUBRULE(this.orExpr);
          this.ACTION(() => (options.filter = filter));
        },
      },
      {
        GATE: () => option === "$orderby",
        ALT: () => {
          const orderby = this.SUBRULE(this.orderby);
          this.ACTION(() => (options.orderby = orderby));
        },
      },
      {
        GATE: () => option === "$select",
        ALT: () => {
          const select = this.SUBRULE(this.select);
          this.ACTION(() => (options.select = select));
        },
      },
      {
        GATE: () => option === "$expand",
        ALT: () => {
          const expand = this.SUBRULE(this.expand);
          this.ACTION(() => (options.expand = expand));
        },
      },
      {
        GATE: () => option === "$top" || option === "$skip",
        ALT: () => {
          const value = Number.parseInt(img(this.CONSUME(IntegerLiteral)), 10);
          this.ACTION(() => {
            if (option === "$top") options.top = value;
            else options.skip = value;
          });
        },
      },
      {
        GATE: () => option === "$count",
        ALT: () => {
          const value = this.OR1([{ ALT: () => (this.CONSUME(K.true), true) }, { ALT: () => (this.CONSUME(K.false), false) }]);
          this.ACTION(() => (options.count = value));
        },
      },
      {
        GATE: () => option === "$search",
        ALT: () => {
          const value = this.OR2([{ ALT: () => img(this.CONSUME1(Identifier)) }, { ALT: () => img(this.CONSUME(StringLiteral)).slice(1, -1) }]);
          this.ACTION(() => (options.search = value));
        },
      },
    ]);
  });

  /** `(value)` or `(Name=value,…)`. */
  public keyPredicate = this.RULE("keyPredicate", (): KeyPredicate => {
    this.CONSUME(LParen);
    const result = this.OR([
      {
        GATE: () => this.LA(2).tokenType === Equals,
        ALT: (): KeyPredicate => {
          const values: Array<{ name: string; value: Expr }> = [];
          this.AT_LEAST_ONE_SEP({
            SEP: Comma,
            DEF: () => {
              const name = img(this.CONSUME(Identifier));
              this.CONSUME(Equals);
              const value = this.SUBRULE(this.literal);
              this.ACTION(() => values.push({ name, value }));
            },
          });
          return { kind: "named", values };
        },
      },
      {
        ALT: (): KeyPredicate => {
          const value = this.SUBRULE1(this.literal);
          return { kind: "single", value };
        },
      },
    ]);
    this.CONSUME(RParen);
    return result;
  });

  /** Function parameters: `(Name=value,…)`, possibly empty. */
  public parameters = this.RULE("parameters", (): Array<{ name: string; value: Expr }> => {
    const values: Array<{ name: string; value: Expr }> = [];
    this.CONSUME(LParen);
    this.MANY_SEP({
      SEP: Comma,
      DEF: () => {
        const name = img(this.CONSUME(Identifier));
        this.CONSUME(Equals);
        const value = this.SUBRULE(this.literal);
        this.ACTION(() => values.push({ name, value }));
      },
    });
    this.CONSUME(RParen);
    return values;
  });
}

let parser: ExpressionParser | undefined;

function run<T>(text: string, what: string, rule: (p: ExpressionParser) => T): T {
  const lexed = lexer.tokenize(text);
  if (lexed.errors.length > 0) {
    const e = lexed.errors[0];
    throw badRequest(`Invalid ${what}: unexpected character at position ${(e?.offset ?? 0) + 1} in "${text}"`);
  }
  parser ??= new ExpressionParser();
  parser.input = lexed.tokens;
  const result = rule(parser);
  if (parser.errors.length > 0) {
    const e = parser.errors[0];
    const at = e?.token.tokenType.name === "EOF" ? "end" : `"${e?.token.image ?? ""}" (position ${(e?.token.startOffset ?? 0) + 1})`;
    throw badRequest(`Invalid ${what} "${text}": syntax error at ${at}`);
  }
  return result;
}

export const parseFilter = (text: string): Expr => run(text, "$filter", (p) => p.filter());
export const parseOrderby = (text: string): OrderItem[] => run(text, "$orderby", (p) => p.orderby());
export const parseSelect = (text: string): string[][] => run(text, "$select", (p) => p.select());
export const parseExpand = (text: string): ExpandItem[] => run(text, "$expand", (p) => p.expand());
export const parseKeyPredicate = (text: string): KeyPredicate => run(text, "key predicate", (p) => p.keyPredicate());
export const parseParameters = (text: string): Array<{ name: string; value: Expr }> => run(text, "function parameters", (p) => p.parameters());

// ---------------------------------------------------------------------------------------------
// $apply (D52): filter(…), groupby((…),aggregate(…)), aggregate(…), separated by /

/** Splits `text` at `separator` outside parentheses, brackets, braces and string literals. */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let doubleQuoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (doubleQuoted) {
      if (c === "\\") i++;
      else if (c === '"') doubleQuoted = false;
      continue;
    }
    if (c === "'") {
      if (quoted && text[i + 1] === "'") {
        i++;
        continue;
      }
      quoted = !quoted;
    } else if (!quoted && c === '"' && depth > 0) {
      // D108: the JSON of ExpandLevels
      doubleQuoted = true;
    } else if (!quoted && (c === "(" || c === "[" || c === "{")) {
      depth++;
    } else if (!quoted && (c === ")" || c === "]" || c === "}")) {
      depth--;
    } else if (!quoted && depth === 0 && c === separator) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((p) => p !== "");
}

/** `name(arguments)`: the name and the text between the outer parentheses. */
function callOf(text: string): { name: string; inner: string } {
  const match = /^([A-Za-z][A-Za-z0-9_.]*)\s*\(([\s\S]*)\)$/.exec(text.trim());
  if (match === null) {
    throw badRequest(`$apply: cannot read ${text}`);
  }
  return { name: (match[1] ?? "").toLowerCase(), inner: match[2] ?? "" };
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function aggregates(text: string): AggregateItem[] {
  return splitTopLevel(text, ",").map((item) => {
    const count = /^\$count\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i.exec(item);
    if (count !== null) {
      return { method: "count" as const, alias: count[1] ?? "" };
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s+with\s+(sum|min|max|average|countdistinct)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i.exec(item);
    if (match === null) {
      throw badRequest(`$apply: the aggregate ${item} is not "Property with sum|min|max|average|countdistinct as Alias" or "$count as Alias"`);
    }
    return { property: match[1] ?? "", method: (match[2] ?? "sum").toLowerCase() as AggregateItem["method"], alias: match[3] ?? "" };
  });
}

/** D108: `$root/Set` of the hierarchy functions. */
function rootSet(text: string | undefined): string {
  const match = /^\$root\/([A-Za-z_][A-Za-z0-9_]*)$/.exec((text ?? "").trim());
  if (match === null) throw badRequest(`$apply: the hierarchy nodes must be $root/<entity set>, not ${text ?? ""}`);
  return match[1] ?? "";
}

/** D108: a string literal `'…'` of a function parameter, or a plain identifier. */
function unquote(text: string | undefined): string {
  const value = (text ?? "").trim();
  return value.startsWith("'") && value.endsWith("'") ? value.slice(1, -1).replace(/''/g, "'") : value;
}

/** D108: ancestors(…) and descendants(…): set, qualifier, node property, input, [distance], [keep start]. */
function hierarchyFunction(kind: "ancestors" | "descendants", inner: string): ApplyStep {
  const [set, qualifier, property, input, ...rest] = splitTopLevel(inner, ",");
  if (input === undefined) throw badRequest(`$apply: ${kind}(…) needs the hierarchy nodes, the qualifier, the node property and a transformation`);
  const step: ApplyStep = { kind, set: rootSet(set), qualifier: unquote(qualifier), property: unquote(property), input: parseApply(input), keepStart: false };
  for (const option of rest) {
    if (/^keep\s+start$/i.test(option)) step.keepStart = true;
    else if (/^\d+$/.test(option)) step.distance = Number.parseInt(option, 10);
    else throw badRequest(`$apply: ${kind}(…): unknown parameter ${option}`);
  }
  return step;
}

/** D108: the ExpandLevels of TopLevels, JSON (OpenUI5) or with unquoted names. */
function expandLevels(text: string): Array<{ nodeId: string; levels: number | null }> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    try {
      value = JSON.parse(text.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":'));
    } catch {
      throw badRequest(`$apply: TopLevels: cannot read ExpandLevels ${text}`);
    }
  }
  if (!Array.isArray(value)) throw badRequest("$apply: TopLevels: ExpandLevels is a list");
  return value.map((item: unknown) => {
    const record = (item ?? {}) as Record<string, unknown>;
    const levels = record["Levels"];
    return { nodeId: String(record["NodeID"] ?? ""), levels: typeof levels === "number" ? levels : null };
  });
}

/** D108: com.sap.vocabularies.Hierarchy.v1.TopLevels(Name=value, …). */
function topLevels(inner: string): ApplyStep {
  const values = new Map<string, string>();
  for (const item of splitTopLevel(inner, ",")) {
    const index = item.indexOf("=");
    if (index < 0) throw badRequest(`$apply: TopLevels: ${item} is not Name=value`);
    values.set(item.slice(0, index).trim(), item.slice(index + 1).trim());
  }
  const step: ApplyStep = { kind: "topLevels", set: rootSet(values.get("HierarchyNodes")), qualifier: unquote(values.get("HierarchyQualifier")), property: unquote(values.get("NodeProperty")) };
  const levels = values.get("Levels");
  if (levels !== undefined && levels !== "null") {
    if (!/^\d+$/.test(levels)) throw badRequest(`$apply: TopLevels: Levels=${levels} is not a number`);
    step.levels = Number.parseInt(levels, 10);
  }
  const expand = values.get("ExpandLevels");
  if (expand !== undefined) step.expandLevels = expandLevels(expand);
  const show = values.get("Show");
  if (show !== undefined) {
    const list = JSON.parse(show.replace(/'/g, '"')) as unknown;
    step.show = Array.isArray(list) ? list.map(String) : [];
  }
  return step;
}

export function parseApply(text: string): ApplyStep[] {
  const steps: ApplyStep[] = [];
  for (const part of splitTopLevel(text, "/")) {
    const { name, inner } = callOf(part);
    switch (name) {
      case "filter":
        steps.push({ kind: "filter", filter: parseFilter(inner) });
        break;
      case "search":
        steps.push({ kind: "search", search: unquote(inner) });
        break;
      case "orderby":
        steps.push({ kind: "orderby", orderby: parseOrderby(inner) });
        break;
      case "ancestors":
      case "descendants":
        steps.push(hierarchyFunction(name, inner));
        break;
      case "com.sap.vocabularies.hierarchy.v1.toplevels":
        steps.push(topLevels(inner));
        break;
      case "aggregate":
        steps.push({ kind: "aggregate", aggregate: aggregates(inner) });
        break;
      case "groupby": {
        const [group, rest, extra] = splitTopLevel(inner, ",");
        if (group === undefined || !group.startsWith("(") || !group.endsWith(")") || extra !== undefined) {
          throw badRequest("$apply: groupby((Property,…)) or groupby((Property,…),aggregate(…))");
        }
        const properties = splitTopLevel(group.slice(1, -1), ",");
        if (properties.length === 0 || properties.some((p) => !IDENTIFIER.test(p))) {
          throw badRequest(`$apply: groupby needs properties, not ${group}`);
        }
        const aggregate = rest === undefined ? [] : (() => {
          const call = callOf(rest);
          if (call.name !== "aggregate") {
            throw badRequest(`$apply: only aggregate(…) may follow the properties of groupby, not ${rest}`);
          }
          return aggregates(call.inner);
        })();
        steps.push({ kind: "groupby", properties, aggregate });
        break;
      }
      // D235
      case "topcount":
      case "bottomcount": {
        const [n, property, extra] = splitTopLevel(inner, ",");
        if (extra !== undefined || property === undefined || !IDENTIFIER.test(property)) {
          throw badRequest(`$apply: ${name}(number,Property)`);
        }
        steps.push({ kind: name, count: rowCount(name, n), property });
        break;
      }
      case "skip":
      case "top":
        steps.push({ kind: name, count: rowCount(name, inner) });
        break;
      case "identity":
        steps.push({ kind: "identity" });
        break;
      case "concat": {
        const branches = splitTopLevel(inner, ",");
        if (branches.length < 2) {
          throw badRequest("$apply: concat needs two sequences of transformations or more");
        }
        steps.push({ kind: "concat", branches: branches.map(parseApply) });
        break;
      }
      default:
        throw notImplementedApply(name);
    }
  }
  if (steps.some(isHierarchical) && steps.some((s) => !isHierarchical(s) && !["filter", "search", "orderby"].includes(s.kind))) {
    throw notImplementedApply("a data aggregation with the transformations of a recursive hierarchy");
  }
  if (steps.some((s, i) => s.kind === "concat" && i < steps.length - 1)) {
    throw notImplementedApply("a transformation after concat");
  }
  return steps;
}

function rowCount(name: string, text: string | undefined): number {
  if (text === undefined || !/^\d+$/.test(text.trim())) {
    throw badRequest(`$apply: ${name} needs a number of rows, not ${text ?? ""}`);
  }
  return Number(text);
}

/** D108: a transformation of a recursive hierarchy. */
export function isHierarchical(step: ApplyStep): step is HierarchyStep {
  return step.kind === "ancestors" || step.kind === "descendants" || step.kind === "topLevels";
}

function notImplementedApply(what: string): ODataError {
  return new ODataError(501, "NOT_IMPLEMENTED", `$apply: ${what} is not supported (filter, search, groupby, aggregate, orderby, topcount, bottomcount, skip, top, concat, identity, and the transformations of a recursive hierarchy are)`);
}

// ---------------------------------------------------------------------------------------------
// query string and resource path

/** Splits a query string without turning `+` into a space (OData URLs percent-encode it). */
export function parseQueryString(query: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of query.split("&")) {
    if (part === "") {
      continue;
    }
    const index = part.indexOf("=");
    const rawName = index < 0 ? part : part.slice(0, index);
    const rawValue = index < 0 ? "" : part.slice(index + 1);
    let name: string;
    let value: string;
    try {
      name = decodeURIComponent(rawName);
      value = decodeURIComponent(rawValue);
    } catch {
      throw badRequest(`Invalid percent-encoding in the query option ${rawName}`);
    }
    if (result.has(name)) {
      throw badRequest(`Query option ${name} is given twice`);
    }
    result.set(name, value);
  }
  return result;
}

const SYSTEM_OPTIONS = new Set(["$filter", "$orderby", "$select", "$expand", "$top", "$skip", "$count", "$search", "$format", "$skiptoken", "$apply", "$levels", "$schemaversion", "$deltatoken", "$id"]);

/** System query options of the request; custom options (sap-client, …) are ignored. */
export function parseQueryOptions(query: Map<string, string>): QueryOptions {
  const options: QueryOptions = {};
  for (const [name, value] of query) {
    const lower = name.toLowerCase();
    if (!lower.startsWith("$")) {
      continue;
    }
    if (!SYSTEM_OPTIONS.has(lower)) {
      throw badRequest(`Unknown system query option ${name}`);
    }
    switch (lower) {
      case "$filter":
        options.filter = parseFilter(value);
        break;
      case "$orderby":
        options.orderby = parseOrderby(value);
        break;
      case "$select":
        options.select = parseSelect(value);
        break;
      case "$expand":
        options.expand = parseExpand(value);
        break;
      case "$top":
      case "$skip": {
        if (!/^\d+$/.test(value)) {
          throw badRequest(`${name} must be a non-negative integer`);
        }
        const n = Number.parseInt(value, 10);
        if (lower === "$top") options.top = n;
        else options.skip = n;
        break;
      }
      case "$count":
        if (value !== "true" && value !== "false") {
          throw badRequest("$count must be true or false");
        }
        options.count = value === "true";
        break;
      case "$search":
        options.search = value;
        break;
      case "$format":
        if (!/^json$|^application\/json/i.test(value)) {
          throw new ODataError(406, "NOT_ACCEPTABLE", `$format=${value} is not supported (JSON only)`);
        }
        break;
      case "$apply":
        options.apply = parseApply(value);
        break;
      default:
        throw badRequest(`${name} is not supported`);
    }
  }
  return options;
}

/** Splits the resource path into segments (outside parentheses and string literals). */
export function splitPath(path: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let inString = false;
  let current = "";
  for (let i = 0; i < path.length; i++) {
    const c = path[i] as string;
    if (c === "'" && depth > 0) {
      inString = !inString;
    } else if (!inString && c === "(") {
      depth++;
    } else if (!inString && c === ")") {
      depth--;
    }
    if (c === "/" && depth === 0 && !inString) {
      segments.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  if (current !== "") {
    segments.push(current);
  }
  return segments;
}

/**
 * Parses the resource path (already relative to the service root, percent-decoded per segment):
 * `Travel(…)/_Booking`, `Travel/$count`, `Travel(…)/ns.action`, `$1/_Booking`.
 */
export function parseResourcePath(path: string, isEntitySet: (name: string) => boolean, namespace: string): Segment[] {
  const segments: Segment[] = [];
  const raw = splitPath(path.replace(/^\/+/, ""));
  raw.forEach((text, index) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(text);
    } catch {
      throw badRequest(`Invalid percent-encoding in the resource path segment ${text}`);
    }
    if (decoded === "$count") {
      segments.push({ kind: "count" });
      return;
    }
    if (decoded === "$value") {
      segments.push({ kind: "value" });
      return;
    }
    if (index === 0 && /^\$[A-Za-z0-9_.~-]+$/.test(decoded) && !["$batch", "$metadata", "$count", "$value", "$all", "$crossjoin", "$entity", "$root"].includes(decoded)) {
      segments.push({ kind: "contentId", id: decoded.slice(1) });
      return;
    }
    const match = /^([A-Za-z_][A-Za-z0-9_.]*)(\(.*\))?$/.exec(decoded);
    if (match === null) {
      throw badRequest(`Invalid resource path segment ${decoded}`);
    }
    const name = match[1] as string;
    const parens = match[2];
    if (name.includes(".")) {
      const dot = name.lastIndexOf(".");
      const operation: Segment = { kind: "operation", namespace: name.slice(0, dot), name: name.slice(dot + 1) };
      if (operation.namespace !== namespace && operation.namespace !== "SAP__self") {
        throw badRequest(`Unknown namespace ${operation.namespace}`);
      }
      if (parens !== undefined) {
        operation.parameters = parseParameters(parens);
      }
      segments.push(operation);
      return;
    }
    const key = parens === undefined ? undefined : parseKeyPredicate(parens);
    if (index === 0) {
      if (!isEntitySet(name)) {
        throw badRequest(`Unknown entity set ${name}`);
      }
      segments.push(key === undefined ? { kind: "entitySet", name } : { kind: "entitySet", name, key });
    } else {
      segments.push(key === undefined ? { kind: "navigation", name } : { kind: "navigation", name, key });
    }
  });
  return segments;
}
