/**
 * The SQL functions of ABAP SQL as PostgreSQL functions of the ABAP SQL schema (D217), written
 * from the rules of the ABAP Keyword Documentation. Their arguments and results are in ABAP form,
 * as the columns of the views of that schema: dates `YYYYMMDD`, times `HHMMSS`, time stamps as
 * numbers, UTCLONG as ISO text. Trailing blanks of the character arguments are ignored, except in
 * the arguments ABAP respects them in (`sub`, `src`, `char`).
 */

import { TIME_ZONES } from "@open-rap/model";
import { regexFunctions } from "./sql-regex-functions.js";

const zoneCases = TIME_ZONES.map((z) => `WHEN '${z.id}' THEN '${z.iana}'`).join(" ");

/** The function of a CDS view (D220): one of the functions below, in the schema of the application. */
export function cdsSqlFunction(name: string): string {
  return `"rapt_sql_${name}"`;
}

/**
 * The functions the CDS views call (D220), in the schema of the application, which stays when the
 * ABAP SQL schema is created again. Another application may read the views (D159): their bodies
 * find each other in the schema they were created in.
 */
export function cdsSqlFunctions(): string {
  return abapSqlFunctions("@")
    .replace(/@\."sql_/g, '"rapt_sql_')
    .replace(/CREATE FUNCTION/g, "CREATE OR REPLACE FUNCTION")
    .replace(/ AS\s+\$f\$/g, (m) => ` SET search_path FROM CURRENT${m}`);
}

/**
 * D232: the conversions of the CDS views, in the schema of the application, from its reference data
 * (`rapt_exchrate`, `rapt_currency`, `rapt_uomconv`), as the tables TCUR… and T006… on SAP. The
 * rate is the last one valid at the date, else that of the opposite direction, inverted; a negative
 * rate is an indirect quotation. The result has the decimals of the target currency.
 */
export function cdsConversionFunctions(used: { currency: boolean; unit: boolean }): string {
  const error = (value: string, message: string): string => `    IF on_error = 'SET_TO_NULL' THEN RETURN NULL; END IF;
    IF on_error = 'KEEP_UNCONVERTED' THEN RETURN ${value}; END IF;
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = ${message};`;
  const parts: string[] = [];
  if (used.currency) {
    parts.push(`CREATE OR REPLACE FUNCTION ${cdsSqlFunction("currency_conversion")}(amount numeric, source_currency text, target_currency text, rate_date date, rate_type text, rounded boolean, on_error text)
RETURNS numeric LANGUAGE plpgsql STABLE SET search_path FROM CURRENT AS $f$
DECLARE
  factor numeric;
  places integer;
  result numeric;
BEGIN
  IF amount IS NULL THEN RETURN NULL; END IF;
  SELECT "currdec" INTO places FROM "rapt_currency" WHERE "waers" = target_currency;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM "rapt_currency" WHERE "waers" = source_currency) THEN
${error("amount", "format('currency conversion: unknown currency %s or %s', source_currency, target_currency)")}
  END IF;
  IF source_currency = target_currency THEN
    factor := 1;
  ELSE
    SELECT CASE WHEN "ukurs" < 0 THEN 1 / abs("ukurs") ELSE "ukurs" END * coalesce(nullif("tfact", 0), 1) / coalesce(nullif("ffact", 0), 1) INTO factor
      FROM "rapt_exchrate" WHERE "kurst" = rate_type AND "fcurr" = source_currency AND "tcurr" = target_currency AND "gdatu" <= rate_date AND "ukurs" <> 0 ORDER BY "gdatu" DESC LIMIT 1;
    IF NOT FOUND THEN
      SELECT CASE WHEN "ukurs" < 0 THEN abs("ukurs") ELSE 1 / "ukurs" END * coalesce(nullif("ffact", 0), 1) / coalesce(nullif("tfact", 0), 1) INTO factor
        FROM "rapt_exchrate" WHERE "kurst" = rate_type AND "fcurr" = target_currency AND "tcurr" = source_currency AND "gdatu" <= rate_date AND "ukurs" <> 0 ORDER BY "gdatu" DESC LIMIT 1;
    END IF;
  END IF;
  IF factor IS NULL THEN
${error("amount", "format('currency conversion: no exchange rate %s from %s to %s on %s', rate_type, source_currency, target_currency, rate_date)")}
  END IF;
  result := amount * factor;
  RETURN CASE WHEN rounded THEN round(result, places) ELSE trunc(result, places) END;
END
$f$;
`);
  }
  if (used.unit) {
    parts.push(`CREATE OR REPLACE FUNCTION ${cdsSqlFunction("unit_conversion")}(quantity numeric, source_unit text, target_unit text, on_error text)
RETURNS numeric LANGUAGE plpgsql STABLE SET search_path FROM CURRENT AS $f$
DECLARE
  factor numeric;
BEGIN
  IF quantity IS NULL THEN RETURN NULL; END IF;
  SELECT s."zaehl"::numeric * t."nennr" / (s."nennr"::numeric * t."zaehl") INTO factor
    FROM "rapt_uomconv" AS s JOIN "rapt_uomconv" AS t ON t."dimid" = s."dimid" WHERE s."msehi" = source_unit AND t."msehi" = target_unit;
  IF factor IS NULL THEN
${error("quantity", "format('unit conversion: no conversion from %s to %s', source_unit, target_unit)")}
  END IF;
  RETURN round(quantity * factor, 14);
END
$f$;
`);
  }
  return parts.join("");
}

/**
 * D236: the same conversions in ABAP SQL, on the functions of the schema of the application.
 * `on_error` is the base value of the enumerated type: 0 fail, 1 set_to_null, 2 keep_unconverted.
 */
export function abapConversionFunctions(schema: string, used: { currency: boolean; unit: boolean }): string {
  const onError = "CASE on_error WHEN 1 THEN 'SET_TO_NULL' WHEN 2 THEN 'KEEP_UNCONVERTED' ELSE 'FAIL_ON_ERROR' END";
  const options = "RETURNS numeric LANGUAGE sql STABLE SET search_path FROM CURRENT AS";
  return [
    used.currency
      ? `CREATE FUNCTION ${schema}."sql_currency_conversion"(amount numeric, source_currency text, target_currency text, exchange_rate_date text, exchange_rate_type text DEFAULT 'M', "round" text DEFAULT 'X', decimal_shift text DEFAULT 'X', decimal_shift_back text DEFAULT 'X', on_error integer DEFAULT 0)
${options}
  $f$ SELECT ${cdsSqlFunction("currency_conversion")}(amount, rtrim(source_currency), rtrim(target_currency), ${schema}."sql_date"(exchange_rate_date), rtrim(exchange_rate_type), rtrim("round") = 'X', ${onError}) $f$;\n`
      : "",
    used.unit
      ? `CREATE FUNCTION ${schema}."sql_unit_conversion"(quantity numeric, source_unit text, target_unit text, on_error integer DEFAULT 0)
${options}
  $f$ SELECT ${cdsSqlFunction("unit_conversion")}(quantity, rtrim(source_unit), rtrim(target_unit), ${onError}) $f$;\n`
      : "",
  ].join("");
}

/** The functions, `schema` being the quoted name of the ABAP SQL schema. */
export function abapSqlFunctions(schema: string): string {
  const define = (signature: string, returns: string, body: string, options = "IMMUTABLE STRICT"): string =>
    `CREATE FUNCTION ${schema}.${signature} RETURNS ${returns} LANGUAGE sql ${options} AS\n  $f$ SELECT ${body} $f$;\n`;
  const plpgsql = (signature: string, returns: string, body: string, options = "IMMUTABLE STRICT"): string =>
    `CREATE FUNCTION ${schema}.${signature} RETURNS ${returns} LANGUAGE plpgsql ${options} AS $f$\n${body}\n$f$;\n`;
  // on_error: the base value of SQL_…=>FAIL (0, the default) or SQL_…=>SET_TO_NULL (1)
  const orFail = (value: string, message: string): string => `coalesce(${value}, ${schema}."sql_error"(on_error, ${message})::${/::(\w+)$/.exec(value)?.[1] ?? "text"})`;
  const stamp = (moment: string): string => `to_char(${moment}, 'YYYYMMDDHH24MISS')::numeric`;
  const utcl = (moment: string): string => `to_char(${moment}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

  return [
    plpgsql(
      '"sql_error"(on_error integer, message text)',
      "text",
      "BEGIN\n  IF on_error = 1 THEN RETURN NULL; END IF;\n  RAISE EXCEPTION USING ERRCODE = '22007', MESSAGE = message;\nEND",
      // evaluated when it is reached only: PostgreSQL computes an immutable call when it plans
      "VOLATILE",
    ),
    // a valid date YYYYMMDD from 00010101 on, NULL otherwise
    define(
      '"sql_date"(v text)',
      "date",
      String.raw`CASE WHEN v ~ '^\d{8}$' AND v >= '00010101' AND substr(v, 5, 2) BETWEEN '01' AND '12' THEN
    CASE WHEN substr(v, 7, 2)::int BETWEEN 1 AND extract(day FROM make_date(substr(v, 1, 4)::int, substr(v, 5, 2)::int, 1) + interval '1 month' - interval '1 day')
      THEN make_date(substr(v, 1, 4)::int, substr(v, 5, 2)::int, substr(v, 7, 2)::int) END END`,
    ),
    // a valid time HHMMSS, NULL otherwise
    define('"sql_time"(v text)', "time", String.raw`CASE WHEN v ~ '^([01]\d|2[0-3])[0-5]\d[0-5]\d$' THEN make_time(substr(v, 1, 2)::int, substr(v, 3, 2)::int, substr(v, 5, 2)::int) END`),
    // a valid time stamp YYYYMMDDHHMMSS (UTC), NULL otherwise
    define(
      '"sql_stamp"(v numeric)',
      "timestamp",
      `${schema}."sql_date"(left(lpad(trunc(v)::text, 14, '0'), 8)) + ${schema}."sql_time"(right(lpad(trunc(v)::text, 14, '0'), 6))`,
    ),
    // the IANA time zone of a SAP time zone: UTC for an initial one, NULL for an unknown one
    define('"sql_zone"(v text)', "text", `CASE upper(btrim(v)) WHEN '' THEN 'UTC' ${zoneCases} END`),
    // strings
    define('"sql_concat"(a text, b text)', "text", "rtrim(rtrim(a) || rtrim(b))"),
    define('"sql_concat_with_space"(a text, b text, spaces integer)', "text", "rtrim(rtrim(a) || repeat(' ', spaces) || rtrim(b))"),
    define('"sql_initcap"(a text)', "text", "initcap(rtrim(a))"),
    define('"sql_instr"(a text, sub text)', "integer", "strpos(rtrim(a), sub)"),
    define('"sql_left"(a text, len integer)', "text", "left(rtrim(a), greatest(len, 0))"),
    define('"sql_right"(a text, len integer)', "text", "right(rtrim(a), greatest(len, 0))"),
    define('"sql_length"(a text)', "integer", "length(rtrim(a))"),
    define('"sql_lpad"(a text, len integer, src text)', "text", "lpad(rtrim(a), greatest(len, 0), src)"),
    define('"sql_rpad"(a text, len integer, src text)', "text", "rpad(rtrim(a), greatest(len, 0), src)"),
    define('"sql_ltrim"(a text, chars text)', "text", "ltrim(rtrim(a), chars)"),
    define('"sql_rtrim"(a text, chars text)', "text", "rtrim(rtrim(a), chars)"),
    define('"sql_replace"(a text, b text, c text)', "text", "replace(rtrim(a), rtrim(b), rtrim(c))"),
    define('"sql_substring"(a text, pos integer, len integer)', "text", "substr(rtrim(a), pos, greatest(len, 0))"),
    plpgsql(
      '"sql_locate"(a text, sub text, "start" integer DEFAULT 1, occ integer DEFAULT 1)',
      "integer",
      `DECLARE
  step integer := CASE WHEN "start" < 0 THEN -1 ELSE 1 END;
  pos integer := CASE WHEN "start" < 0 THEN length(a) + "start" + 1 ELSE greatest(coalesce("start", 1), 1) END;
  found_count integer := 0;
BEGIN
  IF a IS NULL OR sub IS NULL OR sub = '' OR occ IS NULL OR occ < 1 THEN RETURN 0; END IF;
  WHILE pos BETWEEN 1 AND length(a) LOOP
    IF substr(a, pos, length(sub)) = sub THEN
      found_count := found_count + 1;
      IF found_count = occ THEN RETURN pos; END IF;
    END IF;
    pos := pos + step;
  END LOOP;
  RETURN 0;
END`,
      "IMMUTABLE",
    ),
    // numbers
    define('"sql_div"(a numeric, b numeric)', "numeric", "div(a, b)"),
    define('"sql_division"(a numeric, b numeric, decimals integer)', "numeric", "round(a / b, decimals)"),
    define('"sql_round"(a numeric, pos integer)', "numeric", "round(a, pos)"),
    define('"sql_round"(a double precision, pos integer)', "double precision", "round(a::numeric, pos)::double precision"),
    // dates: an invalid date counts as 00010101
    define('"sql_dats_is_valid"(d text)', "integer", `(d IS NOT NULL AND ${schema}."sql_date"(d) IS NOT NULL)::int`, "IMMUTABLE"),
    define('"sql_dats_days_between"(a text, b text)', "integer", `coalesce(${schema}."sql_date"(b), DATE '0001-01-01') - coalesce(${schema}."sql_date"(a), DATE '0001-01-01')`),
    define(
      '"sql_dats_add_days"(d text, days integer)',
      "text",
      `CASE WHEN coalesce(${schema}."sql_date"(d), DATE '0001-01-01') - DATE '0001-01-01' + days::bigint BETWEEN 0 AND DATE '9999-12-31' - DATE '0001-01-01'
      THEN to_char(coalesce(${schema}."sql_date"(d), DATE '0001-01-01') + days, 'YYYYMMDD') ELSE '00000000' END`,
    ),
    define(
      '"sql_dats_add_months"(d text, months integer, on_error integer DEFAULT 0)',
      "text",
      `CASE WHEN extract(year FROM coalesce(${schema}."sql_date"(d), DATE '0001-01-01')) * 12 + extract(month FROM coalesce(${schema}."sql_date"(d), DATE '0001-01-01')) - 1 + months BETWEEN 12 AND 119999
      THEN to_char(coalesce(${schema}."sql_date"(d), DATE '0001-01-01') + make_interval(months => months), 'YYYYMMDD')
      ELSE ${schema}."sql_error"(on_error, 'DATS_ADD_MONTHS: the result is not a valid date') END`,
    ),
    define('"sql_tims_is_valid"(t text)', "integer", `(t IS NOT NULL AND ${schema}."sql_time"(t) IS NOT NULL)::int`, "IMMUTABLE"),
    // time stamps
    define('"sql_tstmp_is_valid"(t numeric)', "integer", `(t IS NOT NULL AND ${schema}."sql_stamp"(t) IS NOT NULL)::int`, "IMMUTABLE"),
    define('"sql_tstmp_current_utctimestamp"()', "numeric", stamp("clock_timestamp() AT TIME ZONE 'UTC'"), "VOLATILE"),
    define(
      `"sql_tstmp_seconds_between"(tstmp1 numeric, tstmp2 numeric, on_error integer DEFAULT 0)`,
      "numeric",
      orFail(`extract(epoch FROM ${schema}."sql_stamp"(tstmp2) - ${schema}."sql_stamp"(tstmp1))::numeric`, "'TSTMP_SECONDS_BETWEEN: invalid time stamp'"),
    ),
    define(
      `"sql_tstmp_add_seconds"(tstmp numeric, seconds numeric, on_error integer DEFAULT 0)`,
      "numeric",
      orFail(
        `CASE WHEN ${schema}."sql_stamp"(tstmp) + make_interval(secs => seconds::double precision) BETWEEN TIMESTAMP '0001-01-01' AND TIMESTAMP '9999-12-31 23:59:59' THEN ${stamp(`${schema}."sql_stamp"(tstmp) + make_interval(secs => seconds::double precision)`)} END::numeric`,
        "'TSTMP_ADD_SECONDS: invalid time stamp'",
      ),
    ),
    ...(
      [
        ["sql_tstmp_to_dats", "to_char(LOCAL, 'YYYYMMDD')"],
        ["sql_tstmp_to_tims", "to_char(LOCAL, 'HH24MISS')"],
        [
          "sql_tstmp_to_dst",
          // the offset at that moment is larger than the smallest one of the year
          `CASE WHEN LOCAL - ${schema}."sql_stamp"(tstmp) > least(OFFSET0101, OFFSET0701) THEN 'X' ELSE '' END`,
        ],
      ] as const
    ).map(([name, body]) => {
      const local = `(${schema}."sql_stamp"(tstmp) AT TIME ZONE 'UTC') AT TIME ZONE ${schema}."sql_zone"(tzone)`;
      const offset = (day: string): string => {
        const at = `make_timestamp(extract(year FROM ${schema}."sql_stamp"(tstmp))::int, ${day}, 1, 0, 0, 0)`;
        return `((${at} AT TIME ZONE 'UTC') AT TIME ZONE ${schema}."sql_zone"(tzone) - ${at})`;
      };
      const value = body.replace(/OFFSET0101/g, offset("1")).replace(/OFFSET0701/g, offset("7")).replace(/LOCAL/g, `(${local})`);
      return define(
        `"${name}"(tstmp numeric, tzone text, on_error integer DEFAULT 0)`,
        "text",
        `coalesce(CASE WHEN ${local} IS NOT NULL THEN ${value} END, ${schema}."sql_error"(on_error, '${name.slice(4).toUpperCase()}: invalid time stamp or time zone'))`,
      );
    }),
    define(
      `"sql_dats_tims_to_tstmp"("date" text, "time" text, tzone text, on_error integer DEFAULT 0)`,
      "numeric",
      orFail(`${stamp(`((${schema}."sql_date"("date") + ${schema}."sql_time"("time")) AT TIME ZONE ${schema}."sql_zone"(tzone)) AT TIME ZONE 'UTC'`)}`, "'DATS_TIMS_TO_TSTMP: invalid date, time or time zone'"),
    ),
    ...regexFunctions(define, plpgsql, schema),
    // UTCLONG: every row of a statement has the same time stamp
    define('"sql_utcl_current"()', "text", utcl("statement_timestamp() AT TIME ZONE 'UTC'"), "STABLE"),
    define('"sql_utcl_add_seconds"(u text, seconds numeric)', "text", `CASE WHEN btrim(u) = '' THEN '' ELSE ${utcl("btrim(u)::timestamp + seconds * interval '1 second'")} END`),
    define('"sql_utcl_seconds_between"(a text, b text)', "numeric", "extract(epoch FROM btrim(b)::timestamp - btrim(a)::timestamp)::numeric(21, 7)"),
  ].join("");
}
