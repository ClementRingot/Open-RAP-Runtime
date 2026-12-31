/**
 * The SQL functions of ABAP SQL (D217): the ones whose name, arguments or rules differ between
 * ABAP SQL and PostgreSQL. The compiler writes one database function `sql_<name>` for each in the
 * ABAP SQL schema; the runtime calls it in the SQL of the behavior pools. The functions that are
 * the same on both sides (`abs`, `ceil`, `floor`, `mod`, `upper`, `lower`, `coalesce`, `greatest`,
 * `least`) are left as they are. abaplint does not parse the functions with regular expressions
 * (`LIKE_REGEXPR`, `REPLACE_REGEXPR`…).
 */
export const ABAP_SQL_FUNCTION_NAMES = [
  "concat",
  "concat_with_space",
  "initcap",
  "instr",
  "left",
  "length",
  "locate",
  "lpad",
  "ltrim",
  "replace",
  "right",
  "rpad",
  "rtrim",
  "substring",
  "div",
  "division",
  "round",
  "dats_is_valid",
  "dats_days_between",
  "dats_add_days",
  "dats_add_months",
  "tims_is_valid",
  "tstmp_is_valid",
  "tstmp_current_utctimestamp",
  "tstmp_seconds_between",
  "tstmp_add_seconds",
  "tstmp_to_dats",
  "tstmp_to_tims",
  "tstmp_to_dst",
  "dats_tims_to_tstmp",
  "utcl_current",
  "utcl_add_seconds",
  "utcl_seconds_between",
  "currency_conversion",
  "unit_conversion",
] as const;

export type AbapSqlFunctionName = (typeof ABAP_SQL_FUNCTION_NAMES)[number];

/** The database function of an ABAP SQL function, in the ABAP SQL schema. */
export function abapSqlFunction(name: AbapSqlFunctionName): string {
  return `sql_${name}`;
}

/** The classes of the parameter `on_error` (enumerated type ON_ERROR) and their constants. */
export const ABAP_SQL_ON_ERROR: Readonly<Record<string, readonly string[]>> = {
  sql_tstmp_seconds_between: ["fail", "set_to_null"],
  sql_tstmp_add_seconds: ["fail", "set_to_null"],
  sql_tstmp_to_dats: ["fail", "set_to_null"],
  sql_tstmp_to_tims: ["fail", "set_to_null"],
  sql_tstmp_to_dst: ["fail", "set_to_null"],
  sql_dats_tims_to_tstmp: ["fail", "set_to_null"],
  sql_currency_conversion: ["fail", "set_to_null"],
  sql_unit_conversion: ["fail", "set_to_null", "keep_unconverted"],
};
