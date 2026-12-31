/**
 * D238: the SQL functions with regular expressions. SAP takes Perl compatible ones, PostgreSQL its
 * "advanced" ones: `sql_pcre` writes the first as the second, or raises an error (SQLSTATE 2201B, a
 * CX_SY_OPEN_SQL_DB in ABAP) for what PostgreSQL has no equivalent of. `text` says that the text of
 * the match counts, not only whether there is one: PostgreSQL has one preference for the whole
 * expression, greedy or not.
 */

type Define = (signature: string, returns: string, body: string, options?: string) => string;

const refuse = (what: string): string => `RAISE EXCEPTION USING ERRCODE = '2201B', MESSAGE = format('regular expression %s: %s is not supported', pattern, ${what});`;

const PCRE = String.raw`DECLARE
  rest text := pattern;
  result text := '';
  flags text := CASE WHEN rtrim(case_sensitive) = '' THEN 'i' ELSE 'c' END;
  c text;
  n text;
  part text;
  in_class boolean := false;
  class_start boolean := false;
  greedy boolean := false;
  lazy boolean := false;
  is_lazy boolean;
BEGIN
  LOOP
    part := substring(rest FROM '^\(\?([imsxU]+)\)');
    EXIT WHEN part IS NULL;
    IF strpos(part, 'i') > 0 THEN flags := replace(flags, 'c', 'i'); END IF;
    IF strpos(part, 'x') > 0 THEN flags := flags || 'x'; END IF;
    IF strpos(part, 's') > 0 THEN single_line := true; END IF;
    IF strpos(part, 'm') > 0 THEN multi_line := true; END IF;
    IF strpos(part, 'U') > 0 THEN ungreedy := NOT ungreedy; END IF;
    rest := substr(rest, length(part) + 4);
  END LOOP;
  WHILE rest <> '' LOOP
    c := left(rest, 1);
    n := substr(rest, 2, 1);
    IF c = '\' THEN
      IF n = '' THEN
        ${refuse(String.raw`'\ at the end'`)}
      ELSIF n = 'x' THEN
        part := substring(rest FROM '^\\x\{([0-9A-Fa-f]{1,6})\}');
        IF part IS NOT NULL THEN
          rest := substr(rest, length(part) + 5);
        ELSE
          part := coalesce(substring(rest FROM '^\\x([0-9A-Fa-f]{1,2})'), '');
          rest := substr(rest, length(part) + 3);
        END IF;
        result := result || '\U' || lpad(part, 8, '0');
      ELSE
        IF n = 'h' THEN
          result := result || CASE WHEN in_class THEN ' \t' ELSE '[ \t]' END;
        ELSIF in_class THEN
          IF n ~ '[A-Za-z]' AND n !~ '[dDwWsSnrtfveb]' THEN
            ${refuse(String.raw`'\' || n`)}
          END IF;
          result := result || c || n;
        ELSIF n = 'b' THEN result := result || '\y';
        ELSIF n = 'B' THEN result := result || '\Y';
        ELSIF n = 'z' THEN result := result || '\Z';
        ELSIF n = 'Z' THEN result := result || '(?=\n?\Z)';
        ELSIF n = 'H' THEN result := result || '[^ \t]';
        ELSIF n = 'N' THEN result := result || '[^\n]';
        ELSIF n = 'R' THEN result := result || '(?:\r\n|[\n\v\f\r])';
        ELSIF n ~ '[A-Za-z]' AND n !~ '[AdDwWsSnrtfve]' THEN
          ${refuse(String.raw`'\' || n`)}
        ELSE result := result || c || n;
        END IF;
        rest := substr(rest, 3);
      END IF;
      class_start := false;
    ELSIF in_class THEN
      part := substring(rest FROM '^\[:\^?[a-z]+:\]');
      IF part IS NOT NULL THEN
        result := result || part;
        rest := substr(rest, length(part) + 1);
      ELSE
        IF c = ']' AND NOT class_start THEN in_class := false; END IF;
        result := result || CASE WHEN c = '[' THEN '\[' ELSE c END;
        rest := substr(rest, 2);
      END IF;
      class_start := false;
    ELSIF c = '[' THEN
      in_class := true;
      class_start := true;
      result := result || c || CASE WHEN n = '^' THEN '^' ELSE '' END;
      rest := substr(rest, CASE WHEN n = '^' THEN 3 ELSE 2 END);
    ELSIF c = '(' THEN
      part := substring(rest FROM '^\(\?P?(?:<[A-Za-z_]\w*>|''[A-Za-z_]\w*'')');
      IF part IS NOT NULL THEN
        result := result || '(';
        rest := substr(rest, length(part) + 1);
      ELSIF n = '*' THEN
        ${refuse("left(rest, 8)")}
      ELSIF rest ~ '^\(\?#' THEN
        rest := substr(rest, strpos(rest, ')') + 1);
      ELSIF n = '?' THEN
        part := substring(rest FROM '^\(\?(?::|=|!|<=|<!)');
        IF part IS NULL THEN
          ${refuse("left(rest, 3)")}
        END IF;
        result := result || part;
        rest := substr(rest, length(part) + 1);
      ELSE
        result := result || c;
        rest := substr(rest, 2);
      END IF;
    ELSIF c IN ('*', '+', '?') OR rest ~ '^\{\d+(,\d*)?\}' THEN
      part := CASE WHEN c = '{' THEN substring(rest FROM '^\{[^}]*\}') ELSE c END;
      rest := substr(rest, length(part) + 1);
      IF left(rest, 1) = '+' THEN
        ${refuse("'the possessive quantifier ' || part || '+'")}
      END IF;
      is_lazy := (left(rest, 1) = '?') <> ungreedy;
      IF left(rest, 1) = '?' THEN rest := substr(rest, 2); END IF;
      IF part !~ '^\{\d+\}$' THEN
        lazy := lazy OR is_lazy;
        greedy := greedy OR NOT is_lazy;
        IF is_lazy THEN part := part || '?'; END IF;
      END IF;
      result := result || part;
    ELSE
      -- $ is also in front of a line feed at the end; . is any character but a line feed
      result := result || CASE
        WHEN c = '$' AND NOT multi_line THEN '(?=\n?\Z)'
        WHEN c = '.' AND NOT single_line THEN '[^\n]'
        WHEN c = '{' THEN '\{'
        ELSE c END;
      rest := substr(rest, 2);
    END IF;
  END LOOP;
  IF "text" AND greedy AND lazy THEN
    ${refuse("'a mix of greedy and lazy quantifiers'")}
  END IF;
  RETURN ARRAY[result, flags || CASE WHEN multi_line THEN 'w' ELSE 's' END];
END`;

/** The functions, `schema` being the quoted name of the ABAP SQL schema; `replace_regexpr_cds` has the parameters of CDS. */
export function regexFunctions(define: Define, plpgsql: Define, schema: string): string[] {
  // the trailing blanks of the value are none in ABAP
  const on = (text: boolean, more = ""): string => `FROM (SELECT ${schema}."sql_pcre"(pcre, ${text}, case_sensitive${more}) AS p) AS p`;
  const pattern = "rtrim(value), (p.p)[1]";
  const flags = "(p.p)[2]";
  const position = `occurrence > 0 AND "start" >= 0 AND "group" >= 0`;
  const found = `occurrence integer DEFAULT 1, case_sensitive text DEFAULT 'X', "start" integer DEFAULT 1, "group" integer DEFAULT 0`;
  // \0 is the whole match; the occurrence 0: all of them
  const replace = (start: string): string => String.raw`regexp_replace(${pattern}, replace(rtrim("with"), '\0', '\&'), ${start}, greatest(occurrence, 0), ${flags})`;
  return [
    plpgsql('"sql_pcre"(pattern text, "text" boolean, case_sensitive text, single_line boolean DEFAULT false, multi_line boolean DEFAULT false, ungreedy boolean DEFAULT false)', "text[]", PCRE),
    define(`"sql_like_regexpr"(pcre text, value text, case_sensitive text DEFAULT 'X')`, "integer", `(regexp_count(${pattern}, 1, ${flags}) > 0)::integer ${on(false)}`),
    define(`"sql_occurrences_regexpr"(pcre text, value text, case_sensitive text DEFAULT 'X')`, "integer", `regexp_count(${pattern}, 1, ${flags}) ${on(true)}`),
    ...["", "_after"].map((after) =>
      define(`"sql_locate_regexpr${after}"(pcre text, value text, ${found})`, "integer", `regexp_instr(${pattern}, greatest("start", 1), greatest(occurrence, 1), ${after === "" ? 0 : 1}, ${flags}, "group") ${on(true)} WHERE ${position}`),
    ),
    define(`"sql_substring_regexpr"(pcre text, value text, ${found})`, "text", `regexp_substr(${pattern}, greatest("start", 1), greatest(occurrence, 1), ${flags}, "group") ${on(true)} WHERE ${position}`),
    define(
      `"sql_replace_regexpr"(pcre text, value text, "with" text, occurrence integer DEFAULT 0, case_sensitive text DEFAULT 'X', "start" integer DEFAULT 1)`,
      "text",
      `${replace(`greatest("start", 1)`)} ${on(true)} WHERE occurrence >= 0 AND "start" >= 0`,
    ),
    define(
      `"sql_replace_regexpr_cds"(pcre text, value text, "with" text, result_length integer, occurrence integer, case_sensitive text, single_line boolean, multi_line boolean, ungreedy boolean)`,
      "text",
      `rtrim(left(${replace("1")}, result_length)) ${on(true, ", single_line, multi_line, ungreedy")} WHERE occurrence >= 0`,
    ),
  ];
}
