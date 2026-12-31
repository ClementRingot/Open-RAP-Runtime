# Bridges to abaplint (D180)

Open RAP Runtime reads and transpiles ABAP with `@abaplint/core`, `@abaplint/transpiler` and
`@abaplint/runtime`, which it does not patch (AGENTS.md, rule 3). When SAP ships ABAP syntax that
abaplint does not know yet, or when abaplint has a gap a RAP application meets, our own layers
bridge it. A bridge is **temporary**: it goes once the pinned abaplint knows the construct. This
page lists every bridge, what it does, its limits, and how to tell it can go.

Reference versions: `@abaplint/core` 2.120.145, `@abaplint/transpiler` and `@abaplint/runtime`
2.15.2.

## How a bridge is watched

Each bridge has a **probe**: a few statements that use the construct and nothing else.

- `BRIDGES` (packages/compiler/src/gen/abap/bridges.ts): the syntax of newer ABAP releases.
- `WORKAROUNDS` (same file): older gaps of abaplint that a RAP layer works around.
- `packages/compiler/test/abaplint-bridges.test.ts` runs the probes of the parser and of the
  syntax check (the `ABAP for Cloud Development` version, as `rapt check`);
  `packages/runtime/test/abaplint-probes.test.ts` runs the probes of `@abaplint/runtime`.

A probe test **fails on purpose** when the pinned abaplint accepts its construct, with a message
that names the bridge and what to remove. The monthly review of the repository upgrades abaplint,
runs these tests and removes the bridges whose probe now fails, then updates this page,
KNOWN_GAPS.md and FEATURES.md.

To remove a bridge of `BRIDGES`: delete its entry, the code that writes it (below), its kernel
method if any (`framework.ts`, `runtime/src/abap/bridges.ts`), its tests, and its line here. The
behavior pools keep working: abaplint then reads the construct itself, and the transpiler
translates it.

## Proposed to abaplint

For each new bridge or workaround, a pull request is proposed to abaplint (AGENTS.md, rule 3;
[D215](DECISIONS.md)). Its link goes in the line of the bridge or workaround below. The bridge
does not wait for it: it goes, as above, once the pinned abaplint has the fix.

## Where the bridges run

1. **Before abaplint parses** (`abaplintRegistry`, packages/compiler/src/ir/handlers.ts): a
   statement abaplint does not parse is written in the ABAP it knows, in the registry every
   later step reads (the handlers, the syntax check, the rewrite pass). An unparsed `IF` would
   leave its `ENDIF` unmatched, and abaplint would lose the structure of the whole class.
2. **In the rewrite pass** (D2, packages/compiler/src/gen/abap/rewrite.ts): the expressions
   abaplint parses but does not type (a built-in function it does not know, a data object as an
   argument of `xsdbool( )`).

Each bridged statement keeps its first line, and the lines after it keep their number: the
diagnostics point to the original source.

## Bridges of newer ABAP syntax

| Id | SAP syntax (release) | What the bridge writes | Limits |
|---|---|---|---|
| `delete-duplicates`, `delete-duplicates-primary-key` | `DELETE DUPLICATES FROM itab [COMPARING {comp1 comp2 …}\|{ALL FIELDS}]` (9.19, 2605) | `zrap_eml=>delete_duplicates( EXPORTING comparing = … CHANGING table = itab )`: the kernel keeps the first row of each value, in the order of the table, without sorting it; `sy-subrc` 0 when a row is deleted, else 4. Without `COMPARING`, the primary table key (the standard key: the character-like and byte-like components; an empty key deletes nothing, as `DELETE ADJACENT DUPLICATES`). `table_line` is `ALL FIELDS`. | `USING KEY` and components named dynamically are refused (ABP014). abaplint reads `DELETE DUPLICATES FROM itab.` without `COMPARING` as `DELETE itab FROM idx` of a table named `duplicates`: the bridge takes `DELETE DUPLICATES FROM` as the new statement. |
| `data-object-condition` | A data object as a relational expression: `IF dobj.`, also in `ELSEIF`, `WHILE`, `CHECK`, `ASSERT` and with `AND`, `OR`, `EQUIV`, `NOT` (9.19, 2605) | `dobj IS NOT INITIAL` | |
| `data-object-argument` | A data object as the logical expression of `xsdbool( )`, `boolc( )` and of `WHEN` in `COND` (9.19, 2605) | `dobj IS NOT INITIAL` | |
| `boolean-value-expression` | `target = logical expression.` (9.21, 2611) | `target = xsdbool( … ).` | The target must be typed `c LENGTH 1` (`abap_boolean`, `abap_bool`); another type is refused (ABP014), as is an inline declaration (`DATA(flag) = a > 0.`). What SAP gives other types is a question of round 3. |
| `create-object-for-testing` | `CREATE OBJECT oref FOR TESTING.` (7.56): an instance of a RAP handler class in a test class | `CREATE OBJECT oref.` | For the test classes (D185). |
| `class-deferred-for-testing` | `CLASS cls DEFINITION DEFERRED FOR TESTING.` (7.56): the test class a handler class names among its friends | `CLASS cls DEFINITION DEFERRED.` | Left out of the production code, with the friend (D185). |
| `function-factorial`, `function-binomial` | `factorial( n )`, `binomial( n = … k = … )` (9.15, 2505) | `zrap_eml=>math_factorial( … )`, `zrap_eml=>math_binomial( … )` | Results of type `f` only (SAP also has `decfloat34` when an argument is); `binomial` exact up to 5000 rows of Pascal's triangle, `f` beyond. `factorial( 171 )` and beyond raise `cx_sy_arithmetic_overflow`. |
| `function-erf`, `-erfc`, `-erf_inv`, `-erfc_inv`, `-gamma`, `-log_gamma`, `-gamma_lower` | the error function, the gamma function and the lower incomplete gamma function (9.16, 2508) | `zrap_eml=>math_<name>( … )` | Type `f` only; precision of a binary float (about 15 digits), computed in JavaScript (Lanczos, continued fractions, Newton steps). A pole raises `cx_sy_arithmetic_overflow`, an argument outside the domain `cx_sy_arg_out_of_domain`. A method of the class with the same name is called, not the function. |

## Workarounds of older abaplint gaps

These are not new ABAP. The workaround stays with the decision that made it; the probe tells
when part of it can go.

| Id | Gap | Decision | Once the probe fails |
|---|---|---|---|
| `eml-auto-fill-cid` | abaplint does not parse every EML form (`CREATE AUTO FILL CID`, `CREATE BY \_assoc SET FIELDS`) | D2 (M4) | The EML stays lowered by `gen/abap/eml.ts`; the skip of the EML statements in `syntaxCheck` (`EML_START`) can be narrowed to the forms abaplint still rejects. |
| `select-aggregate`, `select-sum`, `select-avg`, `select-alias-fields` | abaplint types the inline target of some `SELECT`s `void` (`SELECT_todo`) | D26, D80, D102 | Drop the form from `declareSelectTarget` (rewrite pass) and from `untypedSelectTargets` (ABP009). |
| `loop-int8-bounds` | `@abaplint/runtime` mixes BigInt and numbers in `LOOP AT … FROM/TO` with an `int8` bound | D102 | Remove `loopBoundsAsIntegers` (rewrite pass). |

The rewrite pass and the database client also stand in for these gaps of `@abaplint/transpiler`, found
while the SQL functions were added; no probe yet. *Proposed* is the branch written for abaplint (D215),
with its tests: its pull request takes its place here once it is open.

| Gap | Decision | Where | Proposed |
|---|---|---|---|
| A host variable inside an expression of the select list is written as a column name | D217 | `bindSelectHosts` | [select-host-in-expression](https://github.com/ClementRingot/transpiler/tree/select-host-in-expression) |
| Two expressions without an alias in the select list come back as one column | D217 | `nameExpressions` (runtime/src/abap/sql.ts) | [select-into-list-column-names](https://github.com/ClementRingot/transpiler/tree/select-into-list-column-names) |
| The keyword parameters and `on_error` of the time stamp functions are dropped in a condition | D217 | `checkNamedSqlFunctions` (refused) | |
| `UPDATE dbtab SET col = @packed` goes through a JavaScript number | D218 | `exactSetValues` | [#2386](https://github.com/abaplint/transpiler/pull/2386) |
| `OFFSET` is dropped | D224 | `bindOffset` | [select-offset](https://github.com/ClementRingot/transpiler/tree/select-offset) |
| The actual parameters of `FROM view( p = … )` are dropped | D224 | `bindViewParameters` | |
| The SELECTs behind a `UNION` are dropped (`INTERSECT`, `EXCEPT` too) | D234 | `bindUnion` | [select-union](https://github.com/ClementRingot/transpiler/tree/select-union) (`UNION`) |
| `WITH` is not translated; `@abaplint/core` reads `WITH … INTO wa` as the start of a loop | D234 | `commonTableExpressions` (`INTO TABLE` only) | |
| A column of type DECFLOAT34 is refused in the database schema | D232 | `shadow.ts` (packed, 14 decimals) | |
| `@abaplint/core` reads `REPLACE_REGEXPR`… in the syntax of SAP HANA, not in the one of ABAP SQL (`pcre = …, value = …`) | D238 | `regexFunctions` (`sql-regular-expressions`) | |
| A literal with a backslash or a double quote in an ABAP SQL statement is written without escape | D238 | `bridgeSqlLiterals` (a host expression) | [select-literal-backslash](https://github.com/ClementRingot/transpiler/tree/select-literal-backslash) |

### Realigned

- **Host components after an alias** (`@ls-comp` in a `SELECT` with `t~col`): the transpiler read
  them as a subtraction; the rewrite pass wrote them `@( ls-comp )`. `@abaplint/transpiler` 2.15.2
  translates them right: the workaround was removed with D180.
- **The existence check and `COUNT(*)`** (`SELECT SINGLE @abap_true … INTO @DATA(x)`,
  `SELECT COUNT(*) … INTO @DATA(n)`): `@abaplint/core` 2.120.145 types them (`c LENGTH 1`,
  `int8`). The rewrite pass still declares them, with the same types: to remove at the next
  review.

## The constructs not bridged

`MERGE` (ABAP SQL), recursive structure references, `TYPE ANY STRUCTURE`, `IS COMPATIBLE WITH`
and `CASE DATA TYPE OF` stay errors (ABP004) with their classic forms in KNOWN_GAPS.md: their
meaning needs the typing abaplint does, a bridge would only be a rewrite of the whole statement.
