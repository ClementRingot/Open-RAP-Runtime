/** PostgreSQL of the calculated elements (D67). */

import { cdsSqlFunction } from "./sql-abap-functions.js";
import { isCharacterLike, isNumeric, isUuid, type AbapType, type CdsCondition, type CdsExpression } from "@open-rap/model";

/** D103: `$session.system_language`, the one-letter language the runtime sets on each read and LUW. */
export const SESSION_LANGUAGE_SQL = `coalesce(nullif(current_setting('rapt.language', true), ''), 'E')`;

export interface SqlRefs {
  /** A column of the data source (`column` of the expression), or of a joined one (`source`, D104). */
  column(name: string, type: AbapType, source?: string): string;
  /** Another element of the entity (`$projection.X`). */
  element(name: string, type: AbapType): string;
  /** D100: an element reached through to-one associations. */
  path?(e: Extract<CdsExpression, { kind: "path" }>): string;
  /** D108: a hierarchy attribute (`$node.…`) of a CDS hierarchy. */
  node?(e: Extract<CdsExpression, { kind: "node" }>): string;
}

const literal = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const text = (sql: string): string => `(${sql})::text`;

/** The SQL of a calculated element, cast to the PostgreSQL type of the element. */
export function calculatedColumn(expression: CdsExpression, type: AbapType, sqlType: (t: AbapType) => string, refs: SqlRefs): string {
  return `CAST(${renderExpression(expression, sqlType, refs)} AS ${sqlType(type)})`;
}

export function renderExpression(e: CdsExpression, sqlType: (t: AbapType) => string, refs: SqlRefs): string {
  const render = (x: CdsExpression): string => renderExpression(x, sqlType, refs);
  switch (e.kind) {
    case "literal":
      if (e.value === null) {
        return "NULL";
      }
      if (typeof e.value === "number") {
        return e.value < 0 ? `(${e.value})` : String(e.value);
      }
      return e.type.kind === "char" ? literal(e.value) : `${literal(e.value)}::${sqlType(e.type)}`;
    case "column":
      return refs.column(e.name, e.type, e.source);
    case "element":
      return refs.element(e.name, e.type);
    case "path":
      return refs.path === undefined ? `NULL::${sqlType(e.type)}` : refs.path(e);
    case "node":
      return refs.node === undefined ? `NULL::${sqlType(e.type)}` : refs.node(e);
    case "parameter":
      // D107: set by the runtime on the transaction of the read
      return `nullif(current_setting('${e.setting}', true), '')::${sqlType(e.type)}`;
    case "aggregate":
      // D105: computed by the GROUP BY of the view; COUNT is an INT4 (bigint in PostgreSQL)
      if (e.operand === undefined) {
        return "count(*)::integer";
      }
      return e.fn === "count" ? `count(DISTINCT ${render(e.operand)})::integer` : `${e.fn}(${e.distinct ? "DISTINCT " : ""}${render(e.operand)})`;
    case "session":
      // D103: the user and the language of the request, set by the runtime on the transaction of
      // each read and each LUW (rapt.user, rapt.language, and D131 rapt.timezone, rapt.tz); one
      // client (D9)
      switch (e.variable) {
        case "user":
          return `coalesce(current_setting('rapt.user', true), '')`;
        case "system_language":
          return SESSION_LANGUAGE_SQL;
        case "client":
          return `'100'`;
        case "user_timezone":
          // D131: the time zone of the user (SAP key), set like rapt.user
          return `coalesce(nullif(current_setting('rapt.timezone', true), ''), 'UTC')`;
        case "user_date":
          // D131: the date in the time zone of the user (its IANA time zone, rapt.tz)
          return `(now() AT TIME ZONE coalesce(nullif(current_setting('rapt.tz', true), ''), 'UTC'))::date`;
        default:
          return "current_date";
      }
    case "negate":
      return `(-${render(e.operand)})`;
    case "arithmetic":
      if (e.operator === "/") {
        return `((${render(e.left)})::${e.type.kind === "fltp" ? "double precision" : "numeric"} / ${render(e.right)})`;
      }
      return `(${render(e.left)} ${e.operator} ${render(e.right)})`;
    case "case": {
      const subject = e.operand;
      const branches = e.branches.map((b) => {
        const when = isCondition(b.when) ? renderCondition(b.when, sqlType, refs) : subject === undefined ? render(b.when) : operand(b.when, subject, render);
        return `WHEN ${when} THEN ${render(b.then)}`;
      });
      const otherwise = e.else === undefined ? "" : ` ELSE ${render(e.else)}`;
      return `(CASE${subject === undefined ? "" : ` ${render(subject)}`} ${branches.join(" ")}${otherwise} END)`;
    }
    case "cast":
      return cast(render(e.operand), e.operand.type, e.type, sqlType);
    case "function":
      return functionCall(e, render);
  }
}

const isCondition = (x: CdsExpression | CdsCondition): x is CdsCondition =>
  x.kind === "compare" || x.kind === "isNull" || x.kind === "and" || x.kind === "or" || x.kind === "not";

function cast(sql: string, from: AbapType, to: AbapType, sqlType: (t: AbapType) => string): string {
  if (to.kind === "bool") {
    return from.kind === "bool" ? sql : `(coalesce(btrim(${text(sql)}), '') <> '')`;
  }
  if (from.kind === "bool" && isCharacterLike(to)) {
    return `(CASE WHEN ${sql} THEN 'X' ELSE '' END)::${sqlType(to)}`;
  }
  if (from.kind === "dats" && isCharacterLike(to)) {
    return `coalesce(to_char(${sql}, 'YYYYMMDD'), '00000000')::${sqlType(to)}`;
  }
  if (isCharacterLike(from) && to.kind === "dats") {
    return `(CASE WHEN coalesce(btrim(${text(sql)}), '') IN ('', '00000000') THEN NULL ELSE to_date(${text(sql)}, 'YYYYMMDD') END)`;
  }
  if (isCharacterLike(from) && isNumeric(to)) {
    // ABAP: an initial character value converts to 0
    return `coalesce(nullif(btrim(${text(sql)}), ''), '0')::${sqlType(to)}`;
  }
  // D220: DEC( 15 ), the time stamps of the SQL functions, and the time stamp of a data element
  const stamps = (t: AbapType): boolean => t.kind === "timestamp" || t.kind === "timestampl";
  if (from.kind === "dec" && stamps(to)) {
    return `(${cdsSqlFunction("stamp")}(${sql}) AT TIME ZONE 'UTC')`;
  }
  if (stamps(from) && isNumeric(to)) {
    return `${stampNumber(sql)}::${sqlType(to)}`;
  }
  return `(${sql})::${sqlType(to)}`;
}

function functionCall(e: Extract<CdsExpression, { kind: "function" }>, render: (x: CdsExpression) => string): string {
  const [a, b, c] = e.args.map(render) as [string, string | undefined, string | undefined];
  switch (e.name) {
    case "concat":
      return `concat(rtrim(${text(a)}), rtrim(${text(b ?? "''")}))`;
    case "concat_with_space":
      return `concat(rtrim(${text(a)}), repeat(' ', ${c ?? "1"}), rtrim(${text(b ?? "''")}))`;
    case "substring":
      return `substr(${text(a)}, ${b ?? "1"}, ${c ?? "0"})`;
    case "upper":
    case "lower":
      return `${e.name}(${text(a)})`;
    case "length":
      return `length(rtrim(${text(a)}))`;
    case "left":
      return `left(${text(a)}, ${b ?? "0"})`;
    case "right":
      return `right(rtrim(${text(a)}), ${b ?? "0"})`;
    case "ltrim":
    case "rtrim":
      return `${e.name}(${text(a)}, ${text(b ?? "' '")})`;
    case "replace":
      return `replace(${text(a)}, ${text(b ?? "''")}, ${text(c ?? "''")})`;
    case "coalesce":
      return `coalesce(${a}, ${b ?? "NULL"})`;
    case "div":
      return `div((${a})::numeric, ${b ?? "1"})`;
    case "division":
      return `round((${a})::numeric / ${b ?? "1"}, ${c ?? "0"})`;
    case "mod":
      return `mod(${a}, ${b ?? "1"})`;
    case "abs":
    case "ceil":
    case "floor":
      return `${e.name}(${a})`;
    case "round":
      return `round((${a})::numeric, ${b ?? "0"})`;
    case "dats_days_between":
      return `(${b ?? "NULL"} - ${a})`;
    case "dats_add_days":
      return `(${a} + (${b ?? "0"})::integer)`;
    case "currency_conversion": {
      const [, source, target, date, type, round, onError] = e.args;
      const literal = (x: CdsExpression | undefined): string => (x?.kind === "literal" ? String(x.value).trim() : "");
      const on = date === undefined ? "NULL" : date.type.kind === "dats" ? render(date) : `${cdsSqlFunction("date")}(${text(render(date))})`;
      return `${cdsSqlFunction("currency_conversion")}((${a})::numeric, ${text(source === undefined ? "''" : render(source))}, ${text(target === undefined ? "''" : render(target))}, ${on}, ${text(type === undefined ? "'M'" : render(type))}, ${["X", "true"].includes(literal(round))}, '${literal(onError)}')`;
    }
    case "unit_conversion": {
      const onError = e.args[3];
      return `${cdsSqlFunction("unit_conversion")}((${a})::numeric, ${text(b ?? "''")}, ${text(c ?? "''")}, '${onError?.kind === "literal" ? String(onError.value) : ""}')`;
    }
    case "replace_regexpr": {
      const [pattern, value, replacement, length, occurrence, sensitive, ...modes] = e.args;
      const on = (x: CdsExpression | undefined): boolean => x?.kind === "literal" && ["X", "true"].includes(String(x.value).trim());
      // two backslashes of the expression are one for the database of SAP: four in the source, with those of the literal
      const pcre = pattern?.kind === "literal" ? `'${String(pattern.value).replace(/\\\\/g, "\\").replace(/'/g, "''")}'` : text(pattern === undefined ? "''" : render(pattern));
      const arg = (x: CdsExpression | undefined, fallback: string): string => (x === undefined ? fallback : render(x));
      return `${cdsSqlFunction("replace_regexpr_cds")}(${pcre}, ${text(arg(value, "''"))}, ${text(arg(replacement, "''"))}, (${arg(length, "1")})::integer, (${arg(occurrence, "0")})::integer, '${on(sensitive) ? "X" : ""}', ${modes.map((m) => String(on(m))).join(", ")})`;
    }
    case "get_numeric_value":
    case "curr_to_decfloat_amount":
      return `(${a})::numeric`;
    case "bintohex":
      return isUuid(e.args[0]!.type) ? `upper(replace((${a})::text, '-', ''))` : `upper(encode(${a}, 'hex'))`;
    case "hextobin":
      return isUuid(e.type) ? `nullif(lower(${text(a)}), '')::uuid` : `decode(${text(a)}, 'hex')`;
    case "instr":
      return `strpos(rtrim(${text(a)}), ${text(b ?? "''")})`;
    case "lpad":
    case "rpad":
      return `${e.name}(rtrim(${text(a)}), ${b ?? "1"}, ${text(c ?? "''")})`;
    default:
      return dateTimeFunction(e, render);
  }
}

/**
 * D220: the functions of dates, times and time stamps: those of ABAP SQL (D217), whose values are
 * in ABAP form. The columns of the tables are converted for the call, and its result back. An
 * initial date or time is NULL in the database: on_error 'INITIAL' is 'NULL' for them.
 */
function dateTimeFunction(e: Extract<CdsExpression, { kind: "function" }>, render: (x: CdsExpression) => string): string {
  const fn = cdsSqlFunction(e.name);
  const [a, b, c] = e.args;
  const date = (x: CdsExpression | undefined): string => (x === undefined ? "NULL" : x.type.kind === "dats" ? `coalesce(to_char(${render(x)}, 'YYYYMMDD'), '00000000')` : text(render(x)));
  const time = (x: CdsExpression | undefined): string => (x === undefined ? "NULL" : x.type.kind === "tims" ? `coalesce(to_char(${render(x)}, 'HH24MISS'), '000000')` : text(render(x)));
  const stamp = (x: CdsExpression | undefined): string => (x === undefined ? "NULL" : x.type.kind === "timestamp" || x.type.kind === "timestampl" ? stampNumber(render(x)) : `(${render(x)})::numeric`);
  const zone = (x: CdsExpression | undefined): string => (x === undefined ? "''" : text(render(x)));
  const last = e.args[e.args.length - 1];
  const onError = last?.kind === "literal" ? String(last.value) : "FAIL";
  const mode = onError === "FAIL" ? "0" : "1";
  const number = (sql: string): string => (onError === "INITIAL" ? `coalesce(${sql}, 0)` : sql);
  const toDate = (sql: string): string => `${cdsSqlFunction("date")}(${sql})`;
  switch (e.name) {
    case "dats_is_valid":
      return `${fn}(${date(a)})`;
    case "tims_is_valid":
      return `${fn}(${time(a)})`;
    case "tstmp_is_valid":
      return `${fn}(${stamp(a)})`;
    case "dats_add_months": {
      const months = `(${b === undefined ? "0" : render(b)})::integer`;
      const result = toDate(`${fn}(${date(a)}, ${months}, ${mode})`);
      return onError === "UNCHANGED" && a !== undefined ? `coalesce(${result}, ${render(a)})` : result;
    }
    case "tstmp_current_utctimestamp":
      return `${fn}()`;
    case "utcl_current":
      return "statement_timestamp()";
    case "tstmp_seconds_between":
      return number(`${fn}(${stamp(a)}, ${stamp(b)}, ${mode})`);
    case "tstmp_add_seconds":
      return number(`${fn}(${stamp(a)}, (${b === undefined ? "0" : render(b)})::numeric, ${mode})`);
    case "tstmp_to_dats":
      return toDate(`${fn}(${stamp(a)}, ${zone(b)}, ${mode})`);
    case "tstmp_to_tims":
      return `${cdsSqlFunction("time")}(${fn}(${stamp(a)}, ${zone(b)}, ${mode}))`;
    case "tstmp_to_dst":
      return onError === "INITIAL" ? `coalesce(${fn}(${stamp(a)}, ${zone(b)}, 1), '')` : `${fn}(${stamp(a)}, ${zone(b)}, ${mode})`;
    case "dats_tims_to_tstmp":
      return number(`${fn}(${date(a)}, ${time(b)}, ${zone(c)}, ${mode})`);
    case "abap_system_timezone":
      return "'UTC'";
    case "abap_user_timezone":
      return `coalesce(nullif(current_setting('rapt.timezone', true), ''), 'UTC')`;
    default:
      return "NULL";
  }
}

/** A time stamp of the database as the number of ABAP, 0 for an initial one. */
const stampNumber = (sql: string): string => `coalesce(to_char(${sql} AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS')::numeric, 0)`;

export function renderCondition(c: CdsCondition, sqlType: (t: AbapType) => string, refs: SqlRefs): string {
  const render = (x: CdsExpression): string => renderExpression(x, sqlType, refs);
  switch (c.kind) {
    case "compare": {
      if (c.operator === "like") {
        return `(${text(render(c.left))} LIKE ${render(c.right)})`;
      }
      return `(${operand(c.left, c.right, render)} ${c.operator} ${operand(c.right, c.left, render)})`;
    }
    case "isNull":
      return `(${render(c.operand)} IS ${c.negated ? "NOT " : ""}NULL)`;
    case "isInitial": {
      // D102: the initial value of the ABAP type; dates, times, time stamps and UUIDs are stored NULL
      const value = render(c.operand);
      const t = c.operand.type;
      const initial = t.kind === "numc"
        ? `coalesce(ltrim(${value}, '0'), '') = ''`
        : isCharacterLike(t)
        ? `coalesce(${value}, '') = ''`
        : isNumeric(t)
          ? `coalesce(${value}, 0) = 0`
          : t.kind === "bool"
            ? `coalesce(${value}, FALSE) = FALSE`
            : `${value} IS NULL`;
      return c.negated ? `(NOT (${initial}))` : `(${initial})`;
    }
    case "and":
    case "or":
      return `(${renderCondition(c.left, sqlType, refs)} ${c.kind.toUpperCase()} ${renderCondition(c.right, sqlType, refs)})`;
    case "not":
      return `(NOT ${renderCondition(c.operand, sqlType, refs)})`;
  }
}

/** A boolean column (ABAP_BOOLEAN) compared with 'X' or '': the literal becomes TRUE or FALSE. */
function operand(e: CdsExpression, other: CdsExpression, render: (x: CdsExpression) => string): string {
  if (other.type.kind === "bool" && e.kind === "literal" && typeof e.value === "string") {
    return e.value.trim() === "" ? "FALSE" : "TRUE";
  }
  return render(e);
}
