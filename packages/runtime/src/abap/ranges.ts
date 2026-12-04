/**
 * ABAP range tables (SIGN, OPTION, LOW, HIGH) as SQL conditions, so that the database filters the
 * rows instead of the kernel (D119: the change documents of cl_chdo_read_tools).
 *
 * As in ABAP: an empty table is met by every value; a value meets the table when it meets one
 * row of sign I (or there is none) and no row of sign E. The values and the bounds are compared
 * without their trailing blanks, by their characters (`COLLATE "C"`); `CP` and `NP` are patterns
 * where `*` is any string, `+` one character and `#` escapes the next one, case-insensitive.
 */

import { sql, type RawBuilder } from "kysely";

export interface RangeRow {
  sign: string;
  option: string;
  low: string;
  high: string;
}

/** A pattern of `CP` as a `LIKE` pattern (escape character `\`). */
export function likePattern(mask: string): string {
  let pattern = "";
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i] ?? "";
    if (c === "#" && i + 1 < mask.length) {
      i++;
      pattern += (mask[i] ?? "").replace(/[\\%_]/g, "\\$&");
    } else if (c === "*") {
      pattern += "%";
    } else if (c === "+") {
      pattern += "_";
    } else {
      pattern += c.replace(/[\\%_]/g, "\\$&");
    }
  }
  return pattern;
}

function rowCondition(value: RawBuilder<unknown>, row: RangeRow): RawBuilder<boolean> {
  const low = row.low.replace(/\s+$/, "");
  const high = row.high.replace(/\s+$/, "");
  switch (row.option.toUpperCase() || "EQ") {
    case "NE":
      return sql<boolean>`${value} <> ${low} COLLATE "C"`;
    case "CP":
      return sql<boolean>`${value} ILIKE ${likePattern(low)} ESCAPE '\\'`;
    case "NP":
      return sql<boolean>`${value} NOT ILIKE ${likePattern(low)} ESCAPE '\\'`;
    case "BT":
      return sql<boolean>`(${value} >= ${low} COLLATE "C" AND ${value} <= ${high} COLLATE "C")`;
    case "NB":
      return sql<boolean>`(${value} < ${low} COLLATE "C" OR ${value} > ${high} COLLATE "C")`;
    case "GT":
      return sql<boolean>`${value} > ${low} COLLATE "C"`;
    case "GE":
      return sql<boolean>`${value} >= ${low} COLLATE "C"`;
    case "LT":
      return sql<boolean>`${value} < ${low} COLLATE "C"`;
    case "LE":
      return sql<boolean>`${value} <= ${low} COLLATE "C"`;
    default:
      return sql<boolean>`${value} = ${low} COLLATE "C"`;
  }
}

/** The condition that a text column meets a range table. */
export function rangeCondition(column: RawBuilder<unknown>, rows: RangeRow[]): RawBuilder<boolean> {
  if (rows.length === 0) {
    return sql<boolean>`TRUE`;
  }
  const value = sql`rtrim(${column})`;
  const included = rows.filter((r) => r.sign.toUpperCase() !== "E").map((r) => rowCondition(value, r));
  const excluded = rows.filter((r) => r.sign.toUpperCase() === "E").map((r) => rowCondition(value, r));
  const include = included.length === 0 ? sql<boolean>`TRUE` : sql<boolean>`(${sql.join(included, sql` OR `)})`;
  const exclude = excluded.length === 0 ? sql<boolean>`TRUE` : sql<boolean>`NOT (${sql.join(excluded, sql` OR `)})`;
  return sql<boolean>`(${include} AND ${exclude})`;
}
