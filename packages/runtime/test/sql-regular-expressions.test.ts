/**
 * The SQL functions with regular expressions (D238): in the ABAP SQL of the behavior pools and in the
 * CDS views, Perl compatible expressions on those of PostgreSQL.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { abapSqlFunctions } from "../../compiler/src/gen/sql-abap-functions.js";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

const CLASS = `CLASS zrt_cl_regex DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_regex IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_REGEX");

const TESTS = String.raw`CLASS ltc_regex DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    METHODS setup.
    METHODS select_list FOR TESTING.
    METHODS condition FOR TESTING.
    METHODS host_variables FOR TESTING.
    METHODS nested FOR TESTING.
    METHODS union FOR TESTING.
    METHODS unsupported FOR TESTING.
ENDCLASS.
CLASS ltc_regex IMPLEMENTATION.
  METHOD setup.
    DATA t TYPE zrt_travel.
    t-travel_uuid = 'F0000000000000000000000000000001'.
    t-travel_id = '99999921'.
    t-description = 'Order 4711, item 42'.
    INSERT zrt_travel FROM @t.
  ENDMETHOD.
  METHOD select_list.
    DATA a TYPE string. DATA b TYPE string. DATA n TYPE i. DATA o TYPE i. DATA p TYPE i. DATA l TYPE i.
    SELECT SINGLE FROM zrt_travel
      FIELDS replace_regexpr( pcre = '(\d)\d*', value = description, with = '<\1>' ) AS a,
             substring_regexpr( pcre = '\d+', value = description, occurrence = 2 ) AS b,
             occurrences_regexpr( pcre = '\bo', value = description, case_sensitive = ' ' ) AS n,
             locate_regexpr( pcre = '\d+', value = description ) AS o,
             locate_regexpr_after( pcre = '(\d+), (\w+)', value = description, group = 1 ) AS p,
             like_regexpr( pcre = '^order', value = description ) AS l
      WHERE travel_id = '99999921' INTO ( @a, @b, @n, @o, @p, @l ).
    cl_abap_unit_assert=>assert_equals( act = |{ a };{ b };{ n };{ o };{ p };{ l }| exp = 'Order <4>, item <4>;42;1;7;11;0' ).
  ENDMETHOD.
  METHOD condition.
    DATA id TYPE zrt_travel-travel_id.
    SELECT SINGLE FROM zrt_travel FIELDS travel_id
      WHERE travel_id = '99999921' AND like_regexpr( pcre = 'item\s\d{2}$', value = description ) = 1 AND NOT like_regexpr( pcre = 'x', value = description ) = 1 INTO @id.
    cl_abap_unit_assert=>assert_equals( act = id exp = '99999921' ).
  ENDMETHOD.
  METHOD host_variables.
    DATA pattern TYPE string VALUE '[a-z]+'.
    DATA text TYPE string.
    SELECT SINGLE replace_regexpr( pcre = @pattern, value = description, with = @( |{ 1 + 1 }| ), occurrence = 1, start = 8 ) FROM zrt_travel WHERE travel_id = '99999921' INTO @text.
    cl_abap_unit_assert=>assert_equals( act = text exp = 'Order 4711, 2 42' ).
    SELECT COUNT( * ) FROM zrt_travel WHERE travel_id = '99999921' AND like_regexpr( pcre = @pattern, value = description ) = 1 INTO @DATA(number).
    cl_abap_unit_assert=>assert_equals( act = number exp = 1 ).
  ENDMETHOD.
  METHOD nested.
    DATA text TYPE string.
    SELECT SINGLE FROM zrt_travel FIELDS upper( replace_regexpr( pcre = '\d', value = substring_regexpr( pcre = 'item.*', value = description ), with = '#' ) ) AS text
      WHERE travel_id = '99999921' INTO @text.
    cl_abap_unit_assert=>assert_equals( act = text exp = 'ITEM ##' ).
  ENDMETHOD.
  METHOD union.
    TYPES: BEGIN OF ty_row, travel_id TYPE zrt_travel-travel_id, END OF ty_row.
    DATA rows TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    SELECT travel_id FROM zrt_travel WHERE travel_id = '1'
      UNION ALL SELECT travel_id FROM zrt_travel WHERE like_regexpr( pcre = 'Order \d+', value = description ) = 1 INTO TABLE @rows.
    cl_abap_unit_assert=>assert_equals( act = lines( rows ) exp = 1 ).
  ENDMETHOD.
  METHOD unsupported.
    DATA text TYPE string.
    DATA message TYPE string.
    TRY.
        SELECT SINGLE replace_regexpr( pcre = 'a++', value = description, with = '' ) FROM zrt_travel WHERE travel_id = '99999921' INTO @text.
      CATCH cx_sy_open_sql_db INTO DATA(error).
        message = error->sqlmsg.
    ENDTRY.
    cl_abap_unit_assert=>assert_char_cp( act = message exp = '*possessive*' ).
  ENDMETHOD.
ENDCLASS.
`;

describe("the functions with regular expressions of ABAP SQL (D238)", () => {
  it("runs them in the select list, in conditions, behind UNION and in one another", async () => {
    const fixture = await generatedVariant({ "zrt_cl_regex.clas.abap": CLASS, "zrt_cl_regex.clas.xml": XML, "zrt_cl_regex.clas.testclasses.abap": TESTS }, { tests: true });
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests).toHaveLength(6);
  });
});

describe("Perl compatible expressions on PostgreSQL (D238)", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`CREATE SCHEMA s; ${abapSqlFunctions("s")}`);
  });
  afterAll(() => db.close());
  const call = async (sql: string, ...values: unknown[]): Promise<unknown> => (await db.query<{ v: unknown }>(`SELECT s.${sql} AS v`, values)).rows[0]?.v;

  // [expression, value, what String.replace of JavaScript, close to Perl, makes of it with <$&>]
  it.each([
    ["\\bcat\\b", "cat concat cat"],
    ["\\Bat", "cat at"],
    ["a.c", "abc a\nc"],
    ["(?s)a.c", "abc a\nc"],
    ["(?m)^b$", "a\nb\nc"],
    ["b$", "ab"],
    ["^a", "aba"],
    ["(?i)AB", "xab"],
    ["[^a]b", "ab\nb"],
    ["[]x]+", "a]x]"],
    ["[[:digit:]]+", "a12"],
    ["a{2}", "aaaa"],
    ["a{,2}", "a{,2}"],
    ["x{", "x{"],
    ["\\x41\\x{42}", "ABC"],
    ["(?<=a)b(?!c)", "abc abd"],
    ["(?P<year>\\d{4})-(\\d\\d)", "2026-12"],
    ["(?#comment)a+?", "aaa"],
    ["(a)\\1", "aab"],
    ["\\h+", "a \tb"],
    ["[\\w-]+", "a-b c"],
    ["\\.", "a.b"],
    ["(?:ab)+", "ababx"],
    ["[a-z]+|[0-9]+", "ab12"],
  ])("%s", async (pattern, value) => {
    const flags = /^\(\?([ims]+)\)/.exec(pattern)?.[1] ?? "";
    const own = pattern
      .replace(/^\(\?[ims]+\)/, "")
      .replace("(?P<", "(?<")
      .replace("(?#comment)", "")
      .replace("[[:digit:]]", "\\d")
      .replace("[]x]", "[\\]x]")
      .replace("\\x{42}", "\\x42")
      .replace("\\h", "[ \\t]");
    expect(await call("sql_replace_regexpr($1, $2, '<\\0>')", pattern, value)).toBe(value.replace(new RegExp(own, `g${flags}`), "<$&>"));
  });

  it("refuses what PostgreSQL has no equivalent of", async () => {
    for (const pattern of ["a++", "(?>a)", "\\Kx", "\\p{L}", "(?R)", "(*ACCEPT)", "a+b*?", "\\Qa\\E"]) {
      await expect(call("sql_replace_regexpr($1, 'a', 'b')", pattern), pattern).rejects.toThrow(/is not supported/);
    }
    // whether there is a match does not depend on the greediness
    expect(await call("sql_like_regexpr('a+b*?', 'xab')")).toBe(1);
  });

  it("takes the occurrence, the start and the group, and gives null for the values SAP refuses", async () => {
    expect(await call("sql_replace_regexpr('a', 'aaa', 'b', 2)")).toBe("aba");
    expect(await call("sql_replace_regexpr('a', 'aaa', 'b', 0, 'X', 3)")).toBe("aab");
    expect(await call("sql_substring_regexpr('(\\w)=(\\w)', 'a=1 b=2', 2, 'X', 1, 2)")).toBe("2");
    expect(await call("sql_substring_regexpr('x', 'abc')")).toBeNull();
    expect(await call("sql_locate_regexpr('x', 'abc')")).toBe(0);
    expect(await call("sql_locate_regexpr('a', 'abc', 0)")).toBeNull();
    expect(await call("sql_locate_regexpr('a', 'abc', 1, 'X', -1)")).toBeNull();
    expect(await call("sql_like_regexpr('B', 'abc', ' ')")).toBe(1);
    expect(await call("sql_like_regexpr(NULL, 'abc')")).toBeNull();
    // the trailing blanks of a field are none
    expect(await call("sql_like_regexpr('c$', 'abc   ')")).toBe(1);
  });
});
