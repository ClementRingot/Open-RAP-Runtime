# Known gaps

This file lists what is not (yet) supported, in particular the ABAP features
`@abaplint/transpiler` does not handle: the rule of the project is to document them here rather
than to work around the transpiler. The overall feature coverage is tracked in
[docs/FEATURES.md](docs/FEATURES.md).

Reference versions: `@abaplint/core` 2.120.145, `@abaplint/transpiler` 2.15.2,
`@abaplint/runtime` 2.15.2.

## Status for 1.x

The last column of each table says what 1.x does with the gap ([D196](docs/DECISIONS.md)):

- **Accepted**: 1.x stays as it is; the line gives the reason or the workaround. An addition may
  still lift the gap.
- **Planned**: comes in a minor version after 1.0, with the phase of the
  [roadmap](docs/ROADMAP.md).
- **SAP trial**: the answer of SAP decides, in the rounds on the trial ([round 2](conformance/btp/round-2.md),
  [round 3](conformance/btp/round-3.md)) or at the first import: before 1.0.
- **Before 1.0**: lifting it later would change the data or the payload of a running application;
  [ROAD_TO_1.0.md](docs/ROAD_TO_1.0.md) lists them.
- **Solved**.

## Not planned

What the project deliberately leaves out; the planned work is in
[docs/ROADMAP.md](docs/ROADMAP.md).

| Item | Reason |
|---|---|
| Classic ABAP: reports, module pools, dynpros, Adobe forms | Not part of ABAP Cloud: the target is the ABAP environment of SAP BAIP, where they do not exist. |
| Table functions (`define table function`, AMDP) | They run SQLScript, the proprietary language of SAP HANA; translating it to PostgreSQL would not be faithful. Refused with CDS002 (D196). |
| SAPUI5 (`sap.fe`, `sap.ovp`, `sap.ushell`) in the repository, the published packages or the CI | Licensed by SAP under the SAP Developer License. Compatibility with SAP Fiori elements is shown by OData protocol tests written by the project; running the real `sap.fe` against Open RAP Runtime is done by each user, locally, under their own license. Only a written agreement of SAP would change this. |
| ABAP cleaner embedded in the tools | A Java tool: offered when the user has installed it, never shipped. |
| Release check method by method | SAP releases objects (classes, interfaces, views), not single methods; the clean-room base only exposes the public signatures of the released classes (D24). |

## abaplint transpiler and runtime

| Gap | Effect | Workaround | For 1.x |
|---|---|---|---|
| The RAP derived types (`TYPE TABLE FOR …`, `keys`, `failed`, `reported`, `result`) are typed `void` by abaplint. | The transpiler refuses the ABP (`TypeNameOrInfer, type not found: #`). | The compiler generates the types and rewrites the ABP before transpilation (D2). | Solved (M4) |
| abaplint does not parse all the EML forms (`CREATE AUTO FILL CID SET FIELDS WITH`, `CREATE BY \_assoc SET FIELDS WITH` are unknown statements for it), and the EML lowering of the transpiler handles neither `BY \_assoc`, nor `LINK`, nor `CREATE BY`, nor `IN LOCAL MODE`. | Syntax error or "not supported" at runtime. | Our own EML parser and lowering to `ZRAP_EML` by the rewriting pass (D2). | Solved (M4) |
| The arithmetic of packed numbers (`p`) went through JavaScript numbers (the storage itself is exact). | Beyond about 15 significant digits, a result lost its last digits. | `+`, `-`, `*` and `MOD` between `p`, `i` and `int8` are exact since `@abaplint/runtime` 2.14.41 (D117), the division (`/`) since 2.14.46 (D152); with an `f` operand the calculation type is `f`, a binary float, as on SAP. | Solved (D152) |
| The SQL layer of the transpiler fails on CDS associations. | Transpilation impossible with the original DDLS. | "Shadow" DDIC without CDS views (D19). | Solved (M4) |
| The private methods of the local classes are only reachable through `FRIENDS_ACCESS_INSTANCE`, an internal detail of the generated code. | May change with a version of the transpiler. | Pinned versions; the tests of M4 call all the handlers through this path. | Accepted |
| Namespaced objects (`/DMO/…`) give modules named with `#`, imported as `%23`. | The module loader of Vitest does not find them. | The modules are renamed (`#` → `_`) on generation. | Solved (M4) |
| abaplint does not type the inline declaration of the result of a `SELECT` with a literal, an aggregate or an expression (`void` type "SELECT_todo"). | The transpiled method fails as soon as it is called. | The rewriting pass declares the existence check (`@abap_true`: `abap_boolean`), `MAX`/`MIN`/`SUM` of a single source (type of the column), `AVG` (`f`) and `COUNT` (`int8`); diagnostic ABP009 for the other forms (D26, D80). | Accepted |
| The transpiler read a component host (`@ls-comp`) as a subtraction (`ls - comp`) when the `SELECT` used fields prefixed by an alias (`t~col`). | Invalid or ambiguous SQL at runtime. | Translated right by `@abaplint/transpiler` 2.15.2; the rewrite as `@( ls-comp )` is removed (D180). | Solved (D180) |
| `SELECT … ENDSELECT` reads whole rows of the table then assigns them to the target. | With a field list, elementary target failing, shorter structure filled by position. | The rewriting pass reads a loop with a field list into a table, then `LOOP AT` (D80); `sy-dbcnt` is not counted in the loop. ABP007 for an inline target, a list of targets, `PACKAGE SIZE`, `APPENDING`. | Accepted |
| An `int8` value (`get_offset( )`, `get_page_size( )` of the paging of a query) in `LOOP AT … FROM`/`TO` | The runtime mixes BigInt and numbers: exception "Cannot mix BigInt" | The rewriting pass writes the bounds `CONV i( … )` (D80). | Accepted |
| An enumerated object converted to `c` or `string` (string template, `&&`, `CONV string( … )`, assignment to a character-like variable) gives its base value (`1`), not the name of its constant (`M`). | Texts and messages differ from SAP. | The rewriting pass calls the kernel with the members of the enumerated type (D80). Other conversions (a component of a structure, a method parameter of type `string`, `WRITE … TO`) keep the base value. | Accepted |
| `OPEN CURSOR … ORDER BY`: the transpiler writes `ORDER BY` twice; `FETCH NEXT CURSOR … INTO TABLE @DATA(…)` makes it fail ("InlineDeclarations"). | — | The duplicate is removed on SQL translation; declare the target of the `FETCH`. Cursors are not part of ABAP Cloud anyway (refused by the check). | Accepted |
| ABAP syntax of the releases 9.18 to 9.21 (SAP BAIP 2602 to 2611) that `@abaplint/core` 2.120.145 does not parse or type and no bridge covers: recursive structure references (`TYPES … TYPE REF TO` the structure being defined), `FIELD-SYMBOLS <fs> TYPE ANY STRUCTURE`, `IS COMPATIBLE WITH` and `CASE DATA TYPE OF`, ABAP SQL `MERGE`. | Error ABP004 (syntax or check error) in `rapt check`. | The classic forms: `TYPE any` / `TYPE data` with RTTI, `MODIFY` from a table in the saver. `DELETE DUPLICATES`, a data object as a logical expression and Boolean value expressions are bridged (D180, docs/ABAPLINT_BRIDGES.md). `cl_abap_weak_object_reference` (9.18) is not in the clean-room base either. | Planned (D180) |
| The built-in functions of 9.15 and 9.16 (`factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower`) are bridged by kernel methods in type `f` (D180). | SAP computes in `decfloat34` when an argument is `decfloat34`: beyond about 15 significant digits the results differ. | Pass `f` arguments, or round the result. | Accepted |

## Debugging (D219)

| Gap | Status | For 1.x |
|---|---|---|
| Steps and expressions | A step is a statement of JavaScript (an ABAP statement may need two); the *Watch* view and the conditions of the breakpoints are JavaScript. No change of a variable as ABAP. | Accepted |

## Behavior pool (ABAP)

| Gap | Status | For 1.x |
|---|---|---|
| ABAP SQL writes (`INSERT`, `UPDATE`, `MODIFY`, `DELETE` on a table) outside the saver | Diagnostic ABP007 (D26): the RAP runtime writes the BO, change it with EML. Allowed in `save_modified` (D30) and in the handler class of an HTTP service (D212). | Accepted |
| `UNION`, `INTERSECT`, `EXCEPT`, `WITH` (D234) | In the SELECTs behind the first and in `WITH`: no ranges table (`IN @range`), `IS INITIAL`, parameterized view nor `SELECT SINGLE`; `WITH` with `INTO TABLE` a declared table only (ABP007). | Accepted |
| Classic ABAP SQL writes of packed numbers (including `TIMESTAMPL`) | Exact for `INSERT|UPDATE|MODIFY|DELETE dbtab FROM @wa`, `FROM TABLE @itab` and `INSERT INTO dbtab VALUES @wa`, written by the kernel (D80), for `MAPPING FROM ENTITY`, and for `UPDATE dbtab SET col = @value` (D218). In an expression (`SET col = col + @value`), the value goes through the abaplint runtime: about 15 significant digits. | Accepted |
| `DELETE dbtab FROM @wa` | Deletes the row of the key of the work area, written by the kernel (D80); the transpiler alone would empty the table. A `DELETE` without a condition is refused at runtime. | Accepted |
| Tables and views outside the project in a `SELECT` (`/dmo/agency`, SAP tables) | Error ABP004: only the tables and CDS entities of the project exist in the generated database. | Planned (phase 5) |
| `SELECT` and unsaved changes of the LUW | Not visible, as in RAP: `SELECT` reads the database (read the BO with EML to see the buffer). | Accepted |
| `SELECT` conditions on a date, a UUID, a timestamp or a boolean | Evaluated on the ABAP form computed by the view: no usable index, sequential read of the table (D26). | Accepted |
| ABAP SQL functions | Those of the ABAP Keyword Documentation for strings, numbers, dates, times and time stamps (D217), with the regular expressions (D238), except the generic functions of dates (`ADD_DAYS`, `IS_VALID`…) and those of `DATN`. Outside of the select list, the functions with keyword parameters take them in the documented order, without `on_error` (ABP007). | Planned (phase 4) |
| SQL error at runtime | `CX_SY_OPEN_SQL_DB` for the values, the constraints and a subquery with several rows (D216); a statement PostgreSQL refuses, a deadlock or a lost connection stays a runtime error (500). | Accepted |
| `SELECT … FOR UPDATE`, `CLIENT SPECIFIED`, `USING CLIENT`, secondary connections | Not supported by the transpiler or irrelevant (single tenant, D9). | Accepted |
| Saver class (`lsc_…`) | `save_modified` and `cleanup` for additional and unmanaged save (D30), `adjust_numbers` for late numbering (D109); the other methods are not called (ABP003). The rows of `update` always carry all the values. | Planned (phase 4) |
| Unmanaged save: database constraints | No child → parent foreign key (the BDEF has no persistent table): `save_modified` deletes the children (`delete` contains them). | Accepted |
| EML on a projection BDEF (`MODIFY ENTITIES OF zc_travel`, D227) | Run on the base, with what the projection uses; `augment`, prechecks and field characteristics of the projection are not applied. ABP007 for a projection that renames elements of its base: use the base BDEF. Without test double (`cl_botd_…`). | Planned (phase 4) |
| `RELATING TO`, `AUGMENTING`, a dynamic `ONLY` clause; the dynamic forms (D239) on a test double | Diagnostics ABP005/ABP007; a runtime error on a double. | Planned (phase 4) |
| Late numbering (D109) | Managed BOs, with draft too (D240): `adjust_numbers` gives the final keys in the late save phase; `CONVERT KEY` gives them in the saver methods and between `COMMIT ENTITIES BEGIN` and `END` (D150), where a preliminary key without final key leaves the target initial. Until then ABAP code finds preliminary values in the key fields of a created instance (initial on SAP, with the `%pid`); the service shows them initial. | Accepted |
| Regular expressions in ABAP SQL and CDS (D238) | Run by PostgreSQL: between alternatives it takes the longest one, PCRE the first one. Possessive quantifiers, atomic groups, `\K`, `\p`, recursion, and greedy with lazy quantifiers in one pattern are an error (`CX_SY_OPEN_SQL_DB`). | Accepted |
| `COMMIT ENTITIES` and `ROLLBACK ENTITIES` in a handler | Runtime error, as in RAP. | Accepted |
| Responses of an EML statement | Replace the content of the given `FAILED`/`REPORTED`/`MAPPED` targets; `sy-subrc` is 4 when `failed` is not empty (convention, not documented by SAP). | Accepted |
| Seventh decimal of the generated `TIMESTAMPL`s | The runtime generates them to the microsecond (D8). | Accepted |
| Copy action of an instance hierarchy (D118) | An instance-bound factory action of one instance, as SAP describes it; to confirm on SAP BAIP 2508+: the cardinality, `Hierarchy.RecursiveHierarchyActions` in the `$metadata` (namespace of the service). `external`, `lock : none` and `authorization : …` are ignored (BDEF003); the source of the CDS hierarchy must be the entity (BDEF033). Whether the descendants are copied is up to the handler. No tree table in the generated UI: the action is a button only when annotated `#FOR_ACTION`. | Planned (phase 4) |

## ABAP Unit (D185, D186, D194, D195)

| Gap | Status | For 1.x |
|---|---|---|
| Test doubles of classes and functions: `cl_abap_behv_test_environment`, `cl_aunit_authority_check`, `cl_function_test_environment`, `cl_amdp_test_environment` | Not provided. | Planned (phase 3) |
| `cl_abap_testdouble` (D229) | Without `set_answer`, `set_matcher` and `raise_event`; a parameter a call leaves out counts as initial, not as its default value; global interfaces and classes of the project only. | Planned (phase 3) |
| RAP BO test doubles (D194): the actions handler of the buffer double (`if_botd_bufdbl_actions_handler`), the mock of `SET LOCKS` and `GET PERMISSIONS`, `if_abap_behavior_testdouble` | Not provided: the first has no public signature we could read; both statements on a double are a runtime error. An action on the buffer double is an error; mock it with `cl_botd_mockemlapi_bo_test_env`. | Planned (phase 3) |
| RAP BO test doubles where SAP is silent: the buffer after a commit or a rollback, the cause of some failures, a statement without a configuration | Assumptions, asked in round 3 (variant `bodoubles`). | SAP trial |
| Test doubles of the database (D186): `enable_access_control`, `create_access_control_data`, `null` values (`if_osql_null_values_config`), test data for the currency and unit conversions, parameter values of `create( )` of the test data | Not provided. `disable_access_control` is accepted: ABAP SQL does not apply the access controls here. | Planned (phase 3) |
| Custom entities in a test environment | Refused: they have no data in the database. | Accepted |
| CDS entities with parameters in a test environment | As a dependency. Under test, or between the entity under test and its base tables, they find no row (D107). | Planned (phase 4) |
| Entities of a component (D159) and reference data (`I_Currency`…) in a test environment | As a dependency; not as the entity under test. | Accepted |
| Draft tables in a test environment | Doubled empty: `insert_test_data` for a draft table is refused, create the draft with EML (`%is_draft`). The draft administration is not doubled. | Accepted |
| EML with a CDS test environment without `enable_double_redirection( )` | Reads the doubles, but writes the table: use `enable_double_redirection( )` or `create_for_multiple_cds( )`, as the RAP tutorials of SAP do (round 3). | SAP trial |
| `cl_aunit_constraints` | Not provided: write a class that implements `if_constraint` for `assert_that`. | Planned (phase 3) |
| What follows a commit in a test | bgPF processes, events, e-mails and jobs do not start. | Accepted |
| Transactional buffer of `class_setup` | Lost before the first test unless `class_setup` commits it (`COMMIT ENTITIES`); each test starts with an empty buffer. | Accepted |
| `COMMIT ENTITIES IN SIMULATION MODE` in a test | Empties the transactional buffer when it succeeds. | Accepted |
| Risk level, duration, `level` of an assertion | Read, not enforced nor reported: no time limit ends a test. | Accepted |
| `abort` | As `skip`: the test is reported as skipped. | Accepted |
| Static attributes | Shared by the test classes of a run: set them in `class_setup`. | Accepted |
| Branch coverage, test seams, test classes of other objects than classes | Not yet. `rapt test --coverage` counts the statements and the methods (D237), `rapt test --inspect` debugs the tests (D231). | Planned (phase 6) |

## Remote APIs (D31)

| Gap | Status | For 1.x |
|---|---|---|
| Client proxy: `$batch` (`create_request_for_batch`), `$expand`, deep insert, navigation by association (`navigate_to_many`…), actions and functions of the remote service, `$search`, delta | Not supported: methods missing from the base (ABAP check error). | Accepted |
| Value controls (`value_controls` of the SCM2 classes, `_vc` fields of the abstract entities) | Neither read nor filled: a `null` value of the service gives the initial value; updating a value to `null` is not possible. | Accepted |
| `comm_system_id`, `i_service_instance_name`, `i_authn_mode` | Ignored: a destination is a set of environment variables. No user propagation (principal propagation); OAuth 2.0: the client credentials and refresh token grants only (D122, D123; the first refresh token comes from a consent done outside the application); OAuth 1.0 with HMAC signatures only (no RSA-SHA1, no PLAINTEXT, D124). | Accepted |
| Destination with a client certificate or `_CA` (D124) | Called with `node:https`: the outgoing proxy (`HTTPS_PROXY`) is not used, redirects only on the same origin. | Accepted |
| Parameters `is_proxy_model_key`, `iv_service_definition_name` | Ignored: the proxy reads the `$metadata` of the remote service (one more call per proxy). | Accepted |
| Destination named by a variable | Works, but is not listed in the generated `.env.example` (only literals are). | Accepted |
| Communication targets (COTA), SOAP (`cl_soap_destination_provider`), RFC | Not supported. | Accepted |
| Outgoing HTTP proxy | The `fetch` of Node.js only reads `HTTPS_PROXY` with `NODE_USE_ENV_PROXY=1` (or `--use-env-proxy`). | Accepted |
| Remote calls and LUW | The call goes out during the interaction (action, determination…): a rollback of the LUW does not undo what was written remotely, as on SAP. | Accepted |

## CDS

| Gap | Status | For 1.x |
|---|---|---|
| Expressions in the select list (D67, D220, D232, D238): application session variables (`$session.bs_…`), only the built-in ones are supported (D103) | Diagnostic CDS002 | Planned (phase 4) |
| Currency conversion (D232) | The rate of the two currencies, or the inverted one: none through a third currency (TCURV). A month counts 30 days and a year 365 in the unit conversion. An element of type DECFLOAT is a packed number with 14 decimals in ABAP. | SAP trial |
| `extend view entity` (D226) | Elements and associations; not of a view with `UNION` or `GROUP BY` (CDS002). `@AbapCatalog.viewEnhancementCategory` is not checked. | Accepted |
| External entities | Warning CDS002, left out of the application (D196). | Planned (phase 4) |
| `$session.client` | Always `100` (one client, D9; also `sy-mandt`). `$session.user`, `system_language`, `user_timezone` and `user_date` are those of the OData request or of the LUW (D131); a read outside a request (background, e-mail) has an empty user and the time zone UTC. | Accepted |
| Calculated elements read with EML in the behavior pool (D67) | Value of the active view (last save), not recomputed on the changes of the transaction; initial value for a draft instance. | Planned (phase 4) |
| Association paths in the select list (`_Agency.Name`) | To-one associations, also in an expression and in a projection (D100): read-only, from the active instances of the targets (also for a draft instance); a to-many association or a filter in the path (`_X[…]`): CDS002; in a view entity, an association of its data source it does not declare itself (`as select from ZI_Slot { _Workshop.Name }`): CDS002 (declare the association in the view, or join). | Accepted |
| Aggregates (D105) | `MAX`, `MIN`, `SUM`, `AVG( … AS type )`, `COUNT( DISTINCT … )`, `COUNT(*)` with `GROUP BY` and `HAVING` in view entities; the reference annotations of the aggregated amounts and quantities are not checked; the analytical annotations (`@Aggregation.default`, D52) are separate. | Accepted |
| Joins (D104, D223) | Inner, left outer, right outer and cross joins of tables and CDS entities, in view entities: the columns of a joined source are read-only (also a key); an outer join without match gives the initial value, as ABAP reads it. In the draft part of a view with joins, a joined column is read from the first match (an inner join does not remove a draft instance). | Accepted |
| WHERE clause (D101, D102) | View entities and projections: comparisons, `[NOT] BETWEEN`, `LIKE`, `IS [NOT] NULL`, `IS [NOT] INITIAL`, `AND`/`OR`/`NOT` on the columns, the elements and to-one association paths; also applied to the draft instances. As on SAP, no `IN` list (CDS001). | Accepted |
| Hierarchies (D108) | `define hierarchy` with START WHERE, SIBLINGS ORDER BY, DEPTH, DIRECTORY … FILTER BY, MULTIPLE PARENTS, ORPHANS, CYCLES and the `$node` attributes; the OData recursive hierarchy (`@OData.hierarchy.recursiveHierarchy`) read by `ancestors`, `descendants`, `orderby` and `Hierarchy.TopLevels`. Not yet: PERIOD (temporal hierarchies) and GENERATE SPANTREE (CDS002), island orphans with ORPHANS ROOT, an OData hierarchy with parameters or on several node elements, the editable treeview beyond the copy action (D118: the reorder action, the hierarchy index field, the ascending and descending associations, the PATCH binding the parent of a node), the tree table in the generated UI (the list report shows the rows as a table). The qualifier and the four hierarchy properties of the `$metadata`, and the distance of the nodes read by `descendants`, are to confirm on SAP BAIP. | Planned (phase 4) |
| Parameters (D107) | View entities `with parameters`, `$parameters`, `@Environment.systemField` (SYSTEM_DATE, SYSTEM_LANGUAGE, USER, CLIENT), actual parameters of the data source (literals, parameters, session variables); read in OData as `View(p=…)/Set`. Also in the ABAP SQL of the behavior pools, `SELECT FROM view( p = … )` (D224). Not yet: a projection of a parameterized view, a join or an association to one, two uses of one parameterized view with different values in one query; the form of the `$metadata` (parameter type, `Set` contained) is to confirm on SAP BAIP. | Planned (phase 4) |
| UNION (D106) | `UNION` and `UNION ALL` of view entities, nested as a chain; associations in a union view: CDS002; the type matrix of SAP is simplified to families (numbers, characters, the same type otherwise; CURR with the same decimals), its warnings are not reported. | Accepted |
| `EXCEPT` and `INTERSECT` of view entities (D204) | CDS002. | Accepted |
| Custom entities (D43): parameters, aggregation (`get_aggregation`), nested `$expand`; DCL not applied (the query class filters itself) | Not handled | Accepted |
| Custom entities: a `$filter` outside ranges (OR between elements, functions other than `contains`/`startswith`/`endswith`, comparison between elements) | `get_as_ranges` raises `cx_rap_query_filter_no_range`, as in SAP; `get_as_sql_string` stays available. Functions and expressions that cannot be translated: 501. | Accepted |
| Managed BO with unmanaged save on a custom entity (D43) | Specific to Open RAP Runtime (BDEF027 warning); no database lock: the LUWs of the application are serialized, the target API keeps its own checks. | Accepted |
| DCL access control: EML and ABAP SQL of the behavior pool | Not filtered (like `WITH PRIVILEGED ACCESS`); only the OData reads are (D35). As in RAP, changes go through the instance authorization, not through the DCL. | Accepted |
| DCL access control: other aspects (`bypass when`, user-defined aspects), paths of several associations | A condition that is not evaluated grants no row (DCL002). The subqueries of `$filter` on a navigation (`_Travel/…`, `any`/`all`) apply the DCL of their target (D82). | Accepted |
| `@AccessControl.authorizationCheck` | Informative: a role applies if it exists, whatever the value. | Accepted |
| Table entities (D55): `@ClientHandling.type` | Read, without effect: no client column (D9). | Accepted |
| Table entities: `null` columns | The PostgreSQL column keeps its default value (ABAP initial value) like the others; `null` is a distinct state only for the types without an initial value. | Accepted |
| Table entities: `SOURCE_TYPE` of the abapGit XML written by `rapt abapgit` | `T`, derived from the documentation: to check on the first import; ADT rewrites the XML on activation. | SAP trial |
| Enumerated types: `cl_abap_enumdescr` | Not provided. In a view, `CAST( x AS enum )` and the constant `Type.#CONST` are supported (D222). In the behavior pool, an ABAP enumerated object converted to text gives the name of its constant (D80); a CDS enumerated type is its base value. | Planned (phase 4) |
| Enumerated types exposed in OData | Refused in `standard` mode as on SAP (CDS021); `EnumType` in `enhanced` mode only. | Accepted |
| Conversion exits (D150) | ALPHA on a CHAR domain only, at the OData boundary (payloads, keys, `$filter` literals). ISOLA (the ISO code of a language: the fields of type LANG keep their one-letter key), CUNIT (the ISO code of a unit) and the other exits are not applied, with a warning DDIC012; `$search` compares the text with the internal value (with its leading zeros). | Before 1.0 |

## Database

| Gap | Status | For 1.x |
|---|---|---|
| Client column (`CLNT`) | Removed: single-tenant applications (D9) | Accepted |
| Seventh decimal of the `TIMESTAMPL`s | Lost: `timestamptz(6)` (D8) | Accepted |
| Adjustment of the tables (D140) | A conversion that may lose data is refused unless `SCHEMA=convert` (SAP converts on activation). A table whose object is deleted is kept (SAP drops it). A NUMC key field added to a table with rows gets `''`, not zeros; a new key field without an initial value in PostgreSQL (date, time stamp, UUID, binary) cannot be added to a table with rows. | Accepted |
| Mass import (D144) | Not an SAP tool (SAP has the Migration Cockpit and its migration objects): a command of the application, one request per row (no transaction around the file: a refused row does not undo the others); one entity set per file, except the compositions of a JSON row; the user of the import has every authorization; a value shown as its text only (`TextOnly`) is not read back; `.xls` (Excel 97) is not read. | Accepted |
| Backup and restore (D141) | Not an SAP feature (SAP backs up the ABAP environment). A logical copy: no point-in-time recovery, and a restore holds the whole backup in one transaction; for very large databases, the tools of PostgreSQL. The tables of the backup are replaced whole: no restore of one BO or of chosen rows. | Accepted |

## OData

| Gap | Status | For 1.x |
|---|---|---|
| `lt`/`le` comparisons on an initial date: in ABAP `00000000` is lower than any date; here the initial value is `NULL` and no comparison keeps it (OData semantics of `null`). | Accepted | Accepted |
| `$value` of an entity (a media entity, `HasStream`) | No source makes an entity a media entity: the large objects of a RAP BO are stream properties (`@Semantics.largeObject`, D133), whose `$value` works. 400 response, with this reason (D150). | Accepted |
| `any`/`all` on a path of several navigations or on a custom entity; nested `$expand` of a custom entity, deeper than 5 levels | 501 or 400 response | Accepted |
| JSON batch (D120): `if` conditions of a request; references to the ETag (`if-match: $<id>`) or to a value of the response body (`$<id>/<path>` in an expression) of a previous request; asynchronous batch. The requests run one after the other, in their order (no parallel processing). | Like SAP, which leaves them out: 424 Failed Dependency for a request with `if` (and its whole atomicity group); a reference is not resolved: `$<id>` is read as an ETag value or a literal. | Accepted |
| `$apply` (D52, D235): `compute`, `toppercent`, `topsum`, `join`, `expand`…, a transformation after `concat`, `@Aggregation` annotation | 501 response; the aggregates are on the properties of the type, without hierarchy. | Planned (phase 2) |
| Enumeration literals (D55): a single member (`Ns.Type'A'`, no `'A,B'` flags), `has` operator | The first member is taken; `has`: 400. | Accepted |
| `etag dependent by`: master with unmanaged save, or ETag field of the master that is not an administrative timestamp | The runtime does not change the ETag of the master when a dependent entity changes: `save_modified` or the application must do it (D32). | Accepted |
| `etag dependent by` through a projection that does not expose the association | No ETag for the dependent entity (neither `@odata.etag`, nor `If-Match` check). | Accepted |
| Global feature control (`features : global`) in the reads | Exposed like the instance feature control (`__EntityControl`, `__OperationControl`: same value for all the instances), computed again on each request, without a cache. Static action: checked at runtime only (no instance for `Core.OperationAvailable`). | Accepted |

## Generated application

| Gap | Status | For 1.x |
|---|---|---|
| Preload bundles of the UI not minified (`sap-ui-core.js`, `library-preload.js`, `Component-preload.js`, D129) | Accepted: compressed with gzip; about 40 requests on the first load. | Accepted |
| Sessions: neither token refresh, nor revocation before the expiry of the cookie (8 h) | Accepted (D28). | Accepted |
| ABAP user names (D114): an identifier of more than 12 characters gets a generated name `CB…` | Kept in the database of each application: behind a launchpad whose applications have their own databases, the same person may have a different generated name in each one. The identifiers of 12 characters or less keep their name everywhere: choose a short claim with `OIDC_USER_CLAIM` when the documents of several applications must name the same user. The generated name appears as such in `CreatedBy`; `I_BusinessUserBasic` gives the full name. | Accepted |
| Locks between several instances of the application | PostgreSQL row locks (`NOWAIT`), tested against another transaction (`rap-locks.test.ts`); no load test. | Accepted |
| TypeScript 7.1.2 compiles `new (x as T).Y()` without parentheses | Form avoided in the code (D29). | Accepted |
| Freestyle applications (D125): the OpenUI5 libraries the application serves only (`sap.ui.core`, `sap.m`, `sap.f`, `sap.uxap`, `sap.ui.layout`, `sap.ui.unified`, `sap.ui.table`, `sap.ui.fl`): no other library of OpenUI5 (`sap.tnt`, `sap.ui.codeeditor`…), no library of SAPUI5 alone (`sap.ui.comp`, `sap.fe`, `sap.ushell`…); no FLP services (`sap.ushell.Container`, cross-application navigation) | WAPP004 warns; the application reads its intent parameters from its own address. | Accepted |
| Export to spreadsheet (D143): `.xlsx` only (no PDF, no CSV), no "split cells with multiple values"; at most 100,000 rows; the values as the service gives them (a digit sequence keeps its leading zeros); the custom columns of the extensions (D126) are not exported | Gap: the export of SAP Fiori elements is `sap.ui.export`, a library of SAPUI5 that OpenUI5 does not have; the file is written by the runtime. | Accepted |
| Texts of the UI (D127): English and French only; the tiles of the development launchpad of `rapt dev` in English; the labels of the annotations not translated (no translation of the texts of the sources) | Another language is one more column of `gen/ui/texts.ts`. | Accepted |
| Extensions of the UI (D126), enhanced mode only (UIX004 in standard mode: not the `sap.fe` of SAP, not importable into a Fiori elements application): a subset of the `ExtensionAPI` of SAP Fiori elements (no `editFlow`, `routing`, `intentBasedNavigation`, side effects); custom sections and columns, header and toolbar actions only (no custom fields in a form, header facets, filter fields nor views) | Gap. | Accepted |

## Launchpad (D37)

| Gap | Status | For 1.x |
|---|---|---|
| Attachments (D133) | `@Semantics.largeObject` on a RAWSTRING only (not on a STRING), in an entity with a view (not a custom entity); the whole content in memory and in the database (`bytea`, the body limit of 20 MB), no `cacheControl.maxAge`; read in a `$batch`: 400 (read at its own URL); a PUT or DELETE is an update of the instance, so the MIME type and file name elements must be updatable; in the generated UI, upload in edit mode of a draft and in display mode of a non-draft instance (not while creating one), one file at a time, no drag and drop. | Accepted |
| Intent-based navigation of the generated UI (D132) | The buttons of the list report and of the object page header, the links of the tables, forms and cards; not in the toolbars of the tables of an object page. A semantic object alone opens its first application (SAP Fiori elements lists them in a popover). The context is passed in the address (no `sap-xapp-state`): long for a big instance; without a selected row, the filter values of the list report are not passed. `semanticObjectBinding` with `localElement` only (no `localParameter`, `localConstant`), no `@Consumption.semanticObjectMapping` nor `UI.Hidden` path on a button. No `CrossApplicationNavigation` service for the code of a freestyle application: it navigates by `/go/<intent>`. | Accepted |
| Intent parameters (D128) | The key or the semantic key of one instance opens it; the other parameters fill filter fields only (`=` values; no range, no `sap-xapp-state`, no parameter mapping of the target mappings, no match with or without the prefix `P_`); the technical key goes before the semantic key; a parameter that is no filter field is ignored, with a warning in the log of UI5 (LPD019 for a tile, D203); parameters on a page other than the start page are ignored. | Accepted |
| Application loaded full page, not in a container of the shell | Accepted: one application per page; the shell bar is shown by the application. | Accepted |
| Shell header of the SAP Fiori launchpad (D170) | The back button, the logo, the name of the launchpad and the title of the application; no navigation menu under the title (the hierarchy and the related apps of the SAP shell), no dirty-state protection of the back button (the draft of a draft BO is kept; an unsaved create of a BO without draft is lost, as with the back button of the browser). | Accepted |
| Personalization (groups and tiles of the user), notifications, enterprise search | Not planned. Spaces and pages are supported (D48). | Accepted |
| Pages of a space: drop-down list above the sections | Accepted: SAP shows them in the menu of the tab of the space. | Accepted |
| Tile counters | Read on load, when the launchpad is shown again, and every `refresh` seconds of the tile (D98); no refresh while the launchpad is hidden. | Accepted |
| KPI tiles (D147) | Described in `launchpad.json`, not by `@UI.kpi` / `@UI.dataPoint` annotations nor by the KPI design apps of SAP; one value per tile (no trend arrow, no comparison, no micro chart); the aggregate is over the whole filter: a measure with a currency or a unit needs a filter on one currency or unit. | Planned (phase 2) |
| Shared session: same `SESSION_SECRET` for the launchpad and its applications, no revocation before expiry | Accepted: one level of trust, like the sessions (D28). | Accepted |
| Applications behind the launchpad in `AUTH_MODE=none`: their development user, independent of the one of the launchpad | Development only. | Accepted |
| CDS views over the tables of another application of the launchpad | Through its released views only, on one database (D159, steps 1 to 3): declare it as a component, release its views in ADT (API state C1, read from the `.apis.xml` of abapGit by the fields its sources show, to be confirmed on the trial, [ROADMAP](docs/ROADMAP.md)) or list them in its `rapt/config.json`, give the database user the grants the start asks for (`rapt launchpad` does it). `rapt launchpad dev` needs a PostgreSQL `DATABASE_URL` for them (PGlite is one database per process). Other ways: put the business objects that read each other in one application, or read the other one through its OData service (custom entity, or its Web API, D158). | SAP trial |
| BO interfaces (D160) | An element of an interface view keeps the name of the element it projects, an interface entity the alias of its base entity (BDEF026); no calculated element, `use event`, `augment` nor precheck of the interface itself. Workaround: name the elements as in the base. | SAP trial |
| BO interfaces across components (D160) | The application log the behavior of the component writes is in the tables of the consumer (there is no application log object, APLO, to say whose log it is); its business events and e-mails go through the event destination and the mail server of the consumer; its jobs start at the next poll of the scheduler of the component (30 s). A consumer refuses a component that runs another release than the one it is built on (it is not built again by itself). On separate databases there is no LUW across two applications. Workaround: rebuild the consumer with its component (`rapt launchpad`). | Accepted |
| Released classes of a component (D162) | They run in the consumer: their ABAP SQL reads what the consumer reads (its own objects and the released views of the component), not the tables of the component. Workaround: read through a released view, or a released BO interface for the writes (D160). | Accepted |
| Access controls of a component | Not applied to its consumers (D159): a view of another application reads all the rows of a released view. Workaround: an access control on the view of the consumer that it exposes. | Accepted |
| Overflow button of a toolbar on a phone (D171) | Workaround of OpenUI5 1.154 in the generated UI and the launchpad, until OpenUI5 fixes it: the first opening shows the shadow of the popover without its shift. Freestyle applications (D125) are not covered: they load their own modules. | Accepted |
| OpenUI5 resources served by each application (`/apps/<id>/resources/`) with `UI5_CDN=off` | Accepted: no cache shared between the applications; prepared in each image (D166). By default the browsers load OpenUI5 from its CDN. | Accepted |

## ABAP Cloud utilities (D40)

| Gap | Status | For 1.x |
|---|---|---|
| Time zone of the user (D131) | The `zoneinfo` claim of the identity provider, else `USER_TIME_ZONE`, else UTC: no personal setting of the user (the *Settings* of the launchpad of SAP). The time zones of I_TimeZone only (19, an IANA time zone of another name becomes the one with the same rules, else UTC); the system time zone is UTC, as on SAP BAIP (`sy-datum`, `GET TIME STAMP`, `systemtstmp_*`). | Accepted |
| Numbering and application log | Written in the LUW of the request: rolled back if it fails (on SAP, a drawn number is consumed). `use_2nd_db_connection` is ignored. | Accepted |
| Number range interval not configured | `cx_nr_object_not_found` in standard mode, as on SAP (D97); created on the first request from 1 to 99999999999999999999 in enhanced mode. External numbering and alphanumeric intervals not supported. | Accepted |
| `/ui2/cl_json` | No `generate` (dynamic data), nor `assoc_arrays`, nor `conversion_exits`, nor `type_descr`; object references are written `null`. Invalid JSON leaves the data unchanged. | Accepted |
| `xco_cp_json` | `from_abap` writes the `abap_bool`s as `"X"`/`""`; the names of the members are matched ignoring case and `_` on read. | Accepted |
| `cl_abap_regex`, `cl_abap_matcher` | Regular expression engine of JavaScript: the constructs specific to PCRE (possessive quantifiers, `\K`, recursion…) are not supported (`cx_sy_regex`, or another meaning); the POSIX syntax is approximated (classes `[:alpha:]`…, `\<`, `\>`). `FIND … REGEX object` with a `cl_abap_regex` object is not supported. | Accepted |
| RTTS | `describe_by_name` raises `cx_sy_rtti_type_not_released`; no creation of types (`cl_abap_structdescr=>create`, `CREATE DATA … TYPE HANDLE`), no attributes nor methods in `cl_abap_classdescr`. `absolute_name` comes from the qualified name of the transpiler. | Accepted |
| `cl_abap_random*` | Park-Miller generator (not cryptographic): the sequences differ from those of SAP for the same seed. No `cl_abap_random_packed*` nor `decfloat16`. | Accepted |
| RAP business events (D134) | `deep parameter` (an abstract BDEF with hierarchy) and derived events (`managed event … on …`) are not supported (BDEF002, BDEF003); no interface BDEF (`use event`). The local consumers are called after the commit in the same process: an event left by an application that stopped is consumed at its next start (D230); a failed consumer is not retried (no SAP Application Interface Framework). The remote delivery is a POST of a CloudEvent to `EVENTS_URL`, not the AMQP or MQTT channel of SAP Event Mesh; no consumption of events of other systems (event consumption model). | Planned (phase 4) |
| HTTP services (D212) | The abapGit format of an HTTP service is not documented: the handler is read from any element of `<name>.http.xml` that names a class of the sources with `if_http_service_extension`, and the file `rapt generate http` writes may not import on SAP (create the service in ADT there). No multipart request (`num_multiparts`, `get_multipart`), no cookies, no CORS (`OPTIONS`), no client certificate; `COMMUNICATION_USER_…` stands for the communication arrangements. ABAP SQL writes in the handler class and its superclasses only, not in the classes they call (ABP007). The HTTP services of a component run in the component, not in its consumers. The requests of an application run one after the other, as all its ABAP. | Accepted |
| Communication arrangements (D213) | Read only, from `COMMUNICATION_ARRANGEMENT_<SCENARIO>`: one arrangement for each scenario, `query_ca` by scenario and by property, `get_properties`; `get_comm_system_id` is empty. No communication scenario, system or user as an object, no creation or change (`create_ca`…), no outbound services of an arrangement (`create_by_comm_arrangement` reads `DESTINATION_…`), no BAdI. The names of the parameters SAP does not document are to be confirmed (round 3, step 9g). | Accepted |
| Application jobs (D135) | The *Application Jobs* app of the launchpad (D138) schedules a template with the values of the template (they cannot be changed there), once or every N minutes, hours, days, weeks or months. No job log (an application log assigned to the job), no restart (`restart_job`), no dynamic values of a template (`@STARTDAYPLUSDAY@…`), no value help or check exit of a catalog entry; the periodicities by weekday, day of the month and the holiday rules of a factory calendar are `cx_apj_rt`. `schedule_job` schedules for the current user only (`iv_username`), and `start_immediately` is allowed in a RAP behavior implementation (refused on SAP, where it commits). A running job cannot be stopped: *Cancel* on a job in process marks it failed (for a run whose application stopped during it, D151) and lets it run to its end; the runs missed while the application was stopped are not caught up. | Accepted |
| E-mail templates (D136) | Read from the abapGit XML (`<name>.smtg.xml`) only: the AFF file (`<name>.smtg.json`) has no content. No *Maintain Email Templates* app: a template changes in the sources. The placeholders are `{{Element}}` only (no conditions or loops), the values formatted in one way (YYYY-MM-DD…) whatever the language of the user; no translation other than the languages of the CONTENT of the template; the CDS view is not checked for the `OUTPUT_EMAIL_DATA_PROVIDER` capability. | Accepted |
| Print forms (D145) | A form object of ABAP Cloud is kept in the system (it has no abapGit file): the folder `forms/<NAME>/` stands for it (`form.json`, the layout). The XML of `cl_fp_fdp_services` is that of Open RAP Runtime (`<Form>`, the entity set of the root node, an element per instance of an association, the values as in the ABAP SQL schema with ISO dates and times): a layout designed with the XSD of SAP binds only where the names match, and `get_xsd` gives the schema of this XML. The data is read in its active instances (the `IsActiveEntity` of `it_select_add` is accepted; SAP reads the draft when it is not given), without the access controls (DCL), without the language of `iv_language` (texts are read as the views give them), down to 10 levels of associations when `iv_max_depth` is not given; `get_data_optimized` changes nothing (all the elements are written). `render_pdf` sends the layout inline (no template store of the Forms Service, no font embedding option: `is_options` has `trace_level` only), and `render_4_pq` raises `cx_fp_ads_util` (no print queues, `cl_print_queue_utils` is not provided). Without a destination `ADS`, an XDP layout cannot be rendered: the application does not render XFA. The HTML templates of the enhanced mode: Helvetica only (WinAnsi characters: other characters are printed `?`), no images, no CSS beyond `text-align`, no column spans; the values are printed as in the XML (no formatting by locale). | Accepted |
| Launchpad notifications (D137) | The service of the application stands for SAP Build Work Zone: no grouping (`TemplateGrouped`, `GroupActionText`, `BulkActionByHeader`), no e-mail delivery channel (`DeliveryChannels`, `EmailSubject`…: stored, not sent), no push to the browser (the bell reads again every minute) nor to SAP Mobile Start, no notification settings of the user, no `PATCH` of a type; the notifications are written with the LUW of the caller (rolled back with it; Work Zone keeps a notification sent before a rollback). The actions go to an HTTP endpoint outside the application: the HTTP services of ABAP (`if_http_service_extension`) are not supported. The bell is in the shell bar of the launchpad, not in a standalone application without one. | Accepted |
| Administration apps of the launchpad (D138) | The latest 200 rows of each area, no filter, sorting or paging on the server; no change of the values of a job template when scheduling, no export. The business events are read only (no new delivery of an event in error), the application logs are not deleted before their expiry, a notification type is deleted without its notifications. | Accepted |
| Business catalogs (D139) | On SAP, the IAM apps (SIA6), business catalogs (SIA1) and their app assignments (SIA7) are development objects kept in the system and moved by its transports, not serialized in an abapGit repository, and the business roles are configuration of the tenant: `rapt/authorizations.json` stands for that state of the system, next to the sources. The business roles are the roles of the identity provider (no *Maintain Business Roles* app). No restriction types and fields, no access categories (read, write, value help) per catalog in a role: an IAM app gives its authorizations as written. An IAM app lists services, not the UI5 apps (launchpad app descriptor items): a tile takes the catalogs of the IAM apps of the service of its application, or names its own. The names of the catalogs of the administration apps are those of Open RAP Runtime, not those of SAP. | Accepted |
| Built-in identity provider (D142) | Not an SAP component: on SAP BAIP the users come from SAP Cloud Identity Services; use it where there is no identity provider. A user name and a password only: no second factor, no password reset by e-mail, no federation with another provider, no refresh tokens for the applications and launchpads (the session of the host lasts its `maxAge`, then a new login; the registered MCP clients have theirs, D169). No consent screen (the login page names the client that asks), no revocation endpoint (RFC 7009) and no list of the registered clients in *Maintain Business Users*: a new password, a lock or the deletion of a user ends the access of its clients; the registration is open to anyone (redirect URIs on the loopback or an allowed origin), 500 clients at most, 20 waiting for their first token (`IDENTITY_MAX_CLIENTS`, `IDENTITY_MAX_PENDING_CLIENTS`): registrations that never connect can delay a new connection for the grace period (`IDENTITY_CLIENT_GRACE_MINUTES`, an hour), no limit per address (the host does not know the address of the client behind a proxy) (D183). The codes and the temporary-password steps of a login are kept in the memory of the process: one instance of the host (several instances need a sticky session during the login). The business roles of a user are text: a role that `rapt/authorizations.json` does not have gives nothing. | Accepted |
| Background processing (D41) | An operation that holds a reference to a data object does not survive a stop of the application (D230). No restart of an `ERRONEOUS` process, no queue by name (`set_name` is used for tracking), no check of the transactional phase of the call (on SAP, `save_for_execution` of a controlled operation happens in the save phase). `if_bgmc_process_monitor`: states `NEW`, `SUCCESSFUL`, `ERRONEOUS` (names specific to Open RAP Runtime). A single `COMMIT ENTITIES` per operation. | Planned (phase 4) |
| E-mail (D41, D230) | `send( )` always returns the state `W` (waiting); a failed sending is tried again up to five times. Neither signature nor encryption. | Accepted |

## Change documents (D119)

| Gap | Status | For 1.x |
|---|---|---|
| `asynchronous` | Accepted; the documents are written in the commit of the save, not by the background processing framework afterwards: after the commit, the result is the same. | Accepted |
| `utc` | The date and time of the documents are UTC with or without it: the system time zone of Open RAP Runtime is UTC, as on SAP BAIP. | Accepted |
| Object ID, table key, field names | Assumptions where SAP documents nothing: the object ID is the key of the master instance and the table key the key of the changed instance, in character form (UUIDs in upper-case hexadecimal, key fields concatenated); TABNAME is the CDS entity and FNAME the element, in upper case (RAP logs on the level of the CDS entity). | SAP trial |
| Items of `create : data` and `delete : data` | A `KEY` item (`I` or `D`) and one item per relevant field with a value (`J` or `E`), as the classic change documents with field documentation; on SAP the exact items are to be confirmed on the trial. | SAP trial |
| Reading | `cl_chdo_read_tools=>changedocument_read` (released on SAP BAIP): object class, object IDs, dates and times, user names, change numbers, `only_headers`; not `local_time`, `time_zone` nor the archive. The views `I_ChangeDocument_2` and `C_ChangeDocument_2` (the Fiori display of the RAP guide) are not provided: not released on SAP BAIP (CDS005). | Accepted |
| Change history of the object page (D146) | An extension of the enhanced mode, not SAP Fiori elements: on SAP BAIP, show the change documents with a function of the BO that reads them with `cl_chdo_read_tools`. The section shows the newest 500 documents; the values of currency and quantity fields are shown as stored, without their currency or unit. | Accepted |
| Not yet | `for persistent tables` (not in ABAP Cloud: BDEF035), change documents in BDEF extensions, long texts, currency and unit keys of the items, `cl_chdo_delete_tools`, the deletion of the documents with the instances. | Planned (phase 4) |

## Standard views and value helps (D44)

| Gap | Status | For 1.x |
|---|---|---|
| Available standard views | `I_Currency`, `I_UnitOfMeasure`, `I_Country`, `I_Language`, `I_Region`, `I_TimeZone` and their text views, `I_CalendarDate`, `I_BusinessUserBasic`, `I_ExchangeRate`. The other released views are not provided: CDS005. | Planned (phase 5) |
| `I_Region` | Regions of the United States, Canada, Germany and Australia only. | Planned (phase 5) |
| `I_ExchangeRate` | No rate delivered (empty table `rapt_exchrate`): to load by the application or `rapt/seed.json`. `CURRENCY_CONVERSION` reads it (D232). | Planned (phase 4) |
| `I_BusinessUserBasic` | A user only appears after their first request; no synchronization with the IdP (departures, name changes). | Accepted |
| Reference data | Texts in English only; units: about thirty common units (the content of SAP has many more); no shift of the decimals (`TCURX`): `Decimals` is informative. | Planned (phase 5) |
| Elements of the standard views | The commonly used ones; the other elements of the SAP views (and their associations) do not exist. | Planned (phase 5) |
| Value help | A single value help per element (the first one if several, without `qualifier`); `useForValidation` checked in the UI, not by the service (as in RAP); no `distinctValues`, nor `presentationVariantQualifier`. | Accepted |

## Round trip to SAP BAIP (D84)

| Gap | Status | For 1.x |
|---|---|---|
| The authorization object `ZAO_TRAVL` of `fixtures/travel` names the authorization field `ZAGENCY`, which the fixture does not define (nor its data element, nor the object class `ZRT`) | The Travel fixture does not activate on SAP as is; the `trial` variant leaves the authorizations out. To fix with the first activation results. | Accepted |
| The `trial` variant replaces each `AUTHORITY-CHECK` and its `COND #( WHEN sy-subrc = 0 … )` by `if_abap_behv=>auth-allowed` (writing `sy-subrc` is refused by ABAP Cloud, D85), and the access conditions by an unconditional `grant select` (SAP warns: `Conditions defined by full access rule in role …`) | A trial user cannot be granted authorizations of their own; the behavior of the authorizations is not compared with SAP. | Accepted |
| Draft tables written for SAP: element names, types and the reference fields of the amounts derived from the model | No message on them at the first activation on the trial (2611, D85); not compared field by field with the tables ADT generates. | SAP trial |
| Draft tables checked as SAP (BDEF039, D164) | The types are compared as Open RAP Runtime resolves them (kind, length, decimals: a data element and the built-in type it stands for are the same); the reference fields of amounts and quantities, the data elements themselves and the order of the fields are not checked; the messages are ours, those of SAP are to confirm on the trial (round 3). | SAP trial |
| The application of `rapt new --template management` (D148) | Not yet imported and activated on SAP BAIP. The number range objects (`<P>_CUST`, `<P>_PROD`, `<P>_ORDER`) and the form with its data service are created in the apps of SAP (they have no abapGit file); the XDP layout is a starting point bound to the XML of Open RAP Runtime (D145), not checked by the Adobe Document Services of SAP. | SAP trial |
| No `authorization:` addition per association (`create ( authorization : … )`): a creation by association is always authorized as an update of its source (D85) | As SAP by default; the own indicator `%assoc` of such an addition is not supported. | Accepted |
| Sources SAP BAIP must refuse (D91) | `fixtures/negative/cases.json` holds 11 cases; the outcome of SAP BAIP is known for `write-sy-subrc` only. To settle on the trial: `missing-handler` and `database-write-in-handler` (refused by Open RAP Runtime, maybe accepted at activation by SAP), `commit-in-handler` (accepted by Open RAP Runtime, maybe refused by SAP). `CALL FUNCTION` is refused whatever the function module: the few function modules released on SAP BAIP are not known (D94). | SAP trial |
| `$metadata` compared with SAP BAIP (D90, D92) | [conformance/btp/2611/metadata-diff.md](conformance/btp/2611/metadata-diff.md) lists every difference with the trial 2611 (314 facts the same, 133 different after D199: the value helps are inline, D44). Still different: `Scale=variable` of the amounts with a currency; the value help entities exposed as entity sets with an inline `Common.ValueList` instead of `ValueListReferences` to a value help service `ResultIsActiveEntity` of a factory action on a draft BO; the labels, headings, quick infos and documentation of the data elements of SAP; the capabilities SAP adds to the entity container (`BatchSupport`, `FilterFunctions`, `KeyAsSegmentSupported`…) and `Searchable` of `I_DraftAdministrativeData`; `Common.IsUpperCase`; the order of the actions in `UI.Identification`; annotations nested in records are not compared. Matching is by name: the comparison does not say which difference matters to SAP Fiori elements. | Accepted |
| The DDLX and SRVB written flat were refused by the abapGit of SAP BAIP at the first pull (D85) | Written in the format of SAP BAIP since D85; an existing flat XML file of a project is not rewritten by `rapt abapgit`. | Solved (D85) |

## Draft (D54)

| Gap | Status | For 1.x |
|---|---|---|
| Logic of the BO on a draft (D81) | Runs in a transaction of its own whose buffer holds the draft, on each request: what the handlers write elsewhere (another instance through EML, the database) is dropped; ABAP SQL in a handler reads the active instances, not the draft (as on SAP). | Accepted |
| Actions of the application on a draft | Instance and factory actions run on a draft (D81, D110; a factory action on a draft creates a draft of its own); static actions apply to the collection. `%is_draft` (D110): a creation with it on makes a new draft, a read of the other image works; changing the other image in EML is a runtime error, and a draft created by EML gets the determinations on modify at its first change. The children created by EML with such a draft are not checked against the instance feature control of the creation (D202): a creation in the draft by the service is. | Accepted |
| `draft query view`, `with draft` on an unmanaged BO | Not supported. `with draft` with `with unmanaged save` in a managed BO is supported (D168: the singleton root of a business configuration). | Planned (phase 4) |
| Business configuration (D168) | The singleton root, its codes, the `.smbc.json` object and *Custom Business Configurations* are supported; `appConfiguration` of the object (table type, variants, mass edit…) is not used, the generated UI has its own settings; the app opens the generated UI of the application in the window (SAP shows it inside the app), its shell bar shows the title of the application; no transport (the *No Transport* option of the SAP generator, the one `rapt generate bcobject` writes); `rapt generate bcobject` takes one text table (`#TEXT_KEY`, the first by name), not the additional tables of the wizard (foreign keys `#KEY`) nor its copy, deprecation and consistency check options; the language of a text is a one-letter key in OData (D150); `field ( notrigger )` is accepted without its check; the base views of a draft BO (`I_…`) exposed directly by a service are not supported, expose the projections (`C_…`) as the generator does; the total ETag `LastChangedAtMax` is not compared on Edit. | Accepted |
| Collaborative draft (D59) | No real time (WebSocket): the Object Page of the root reads the draft again every 5 s, the page of a child does not; the end of the draft by another user does not say whether it was saved or discarded (D189); no field lock; `ShareAll` ignored; joining a draft only checks the Edit authorization; two-segment navigation `DraftAdministrativeData/DraftAdministrativeUser`: read `DraftAdministrativeUser?$filter=DraftUUID eq …`. | Planned (phase 7) |
| State messages (D81, D94) | `SAP__Messages` on every entity type of a business object in a service with a UI (D94); stored by `Prepare` for the drafts only (empty without draft); the messages of a refused activation are returned, not stored (the LUW is rolled back). The property on the entities without draft is to confirm on a service without draft on the trial. | SAP trial |
| Administrative data (D87) | `I_DraftAdministrativeData` has the elements of SAP BAIP; `DraftEntityType` is the root entity of the BO in upper case (on SAP the name of the draft entity, to confirm on the trial); `DraftAccessType` empty, `DraftIsKeptByUser` false, `ProcessingStartDateTime` and `EnqueueStartDateTime` are the creation and the last change of the draft; the descriptions of the users come from `rapt_bususer` when the project has it, empty otherwise; the value help of the users (`I_DraftAdministrativeUserVH`, D96) is an entity set of the service with an inline `Common.ValueList` (on SAP a value help service) and lists the users who have had a draft. | SAP trial |
| Advertised actions (D89) | Every action under operation control is advertised (`{}`) in a full representation, available or not, without `title` nor `target`; not in a `$select` naming it. | Accepted |
| Strict handling (D88) | `Prefer: handling=strict` is answered in `Preference-Applied` as on SAP BAIP, but no warning refuses an action with `412 Precondition Failed` (the confirmation popup of SAP Fiori elements): the warnings are shown once the save or the action is done (D211). | Accepted |
| Exclusive lock (D188) | Ends 15 minutes after the last change of the draft; no adjustable duration. The number of a new draft is not locked for a direct creation. A draft not changed for 28 days is discarded (D200), without a setting for the duration; the duration on SAP BAIP is to confirm on the trial (round 3). | SAP trial |
| Field characteristics of a projection BDEF (D207) | A characteristic on a field that the base BDEF already characterizes is a syntax error on SAP; here a warning (BDEF040), both apply. | Accepted |
| `field ( readonly : create )` (D161) | A value in a new draft (no active instance) is refused with `400`. The generated UI makes the field read-only in create mode only: a new draft reopened later (*Resume*) shows the field editable and its change is refused. No OData term says it, so SAP Fiori elements shows the field editable on create; what SAP BAIP gives is to confirm on the trial (round 3). | SAP trial |

## Floorplans (D53)

| Gap | Status | For 1.x |
|---|---|---|
| Analytical List Page | One chart (the first `@UI.chart`) and one dimension; no visual filter bar, nor multiple charts, nor `@Aggregation` measures. | Planned (phase 2) |
| Overview Page | `kpi`, `list`, `table`, `chart` cards described in `rapt/config.json` (no `@UI.dataPoint` / `@UI.kpi` annotations), without a global filter. | Planned (phase 2) |
| Charts | Our own SVG control: columns, bars, lines, pie, donut; no zoom, rich tooltip nor export. | Accepted |

## Web APIs and OAuth 2.0 (D60)

| Gap | Status | For 1.x |
|---|---|---|
| Development OAuth server | Development only: no refresh token, nor consent, nor revocation; signing key regenerated on each start. | Accepted |
| Web API of a draft BO | Active instances only (the draft is not exposed). | Accepted |
| Service with a UI and a Web API binding | Both served by the application (D158). The Web API is not in the MCP server (D47), which follows the UI binding; the development launchpad of `rapt dev` shows no tile for it. | Accepted |
| OData V2 | Not supported: the generated service is always OData V4 (SRVD003). | Planned (phase 7) |

## Enhanced mode (D45)

| Gap | Status | For 1.x |
|---|---|---|
| Check of the mandatory fields | By the service on save; the UI marks a mandatory field left empty when it is left (D98, both modes); fields under dynamic feature control (instance `fc-mandatory`) not checked. | Accepted |

## MCP (D47)

| Gap | Status | For 1.x |
|---|---|---|
| Transport | HTTP, JSON responses; no SSE stream, nor MCP session, nor server notifications. No stdio transport (a client that only speaks stdio goes through an HTTP relay). | Accepted |
| Authentication | Bearer token or development user; in OIDC mode the server publishes its protected resource metadata (D113) but is not an authorization server itself: the identity provider signs the users in and registers the clients. The audience of the tokens is the one of `OIDC_AUDIENCE`, shared with the OData service (no separate audience for `/mcp`). | Accepted |
| Tools | No MCP resources nor prompts; `$expand` not offered in `_list`. | Accepted |
| MCP server of the launchpad (D163) | The tools are asked to the applications at each `tools/list` (no cache, no `notifications/tools/list_changed` when an application changes); a tool name prefixed with the id of its application can pass the 64 characters some clients accept (keep the ids short); one audience for the launchpad and its applications (`OIDC_AUDIENCE`), no token exchange. | Accepted |

## UI variants (D51)

| Gap | Status | For 1.x |
|---|---|---|
| Shared (public) variants, variant applied automatically, contexts | Not supported: personal variants. | Accepted |
| Order of the columns, grouping | Not supported (visibility and sorting only). | Accepted |

## rapt agent (D64)

| Gap | Status | For 1.x |
|---|---|---|
| Transport | stdio only; one request at a time (the compiler is not reentrant on a project). | Accepted |
| Running the application | No tool starts `rapt dev`: the user starts it (a long-running server is not a tool call); the agent then uses the OData service or the MCP server of the service. | Accepted |
| Agent mode of VS Code | Needs VS Code 1.101 or later (the MCP server API); one server per workspace folder. | Accepted |

## Website (D63)

| Gap | Status | For 1.x |
|---|---|---|
| Documentation of the website | Rendered at each publication from `docs/`: the website shows the documentation of the `main` branch, not of each version. | Accepted |

## Security (D197)

What the security review found and left as it is. How to report something else:
[SECURITY.md](SECURITY.md).

| Gap | Status | For 1.x |
|---|---|---|
| Guessing passwords (built-in identity provider) | Five wrong passwords lock the user five minutes, so somebody who knows a user name can keep it locked, as on SAP (`login/fails_to_user_lock`). No limit per address: a flood of logins delays the others; to limit in the reverse proxy. | Accepted |
| End of a session | The session cookie is checked by its signature, not in the database: a user who is locked, or loses a role, keeps an open session until it expires (8 h at most) and an access token one hour. Changing `SESSION_SECRET` ends every session. | Accepted |
| Audience of the tokens | Without `OIDC_AUDIENCE`, the tokens of every client of the identity provider are accepted, ID tokens too: a warning at the start. | Accepted |
| Cookies of the domain | The names of the cookies have no `__Host-` prefix: another site of the same parent domain can set them (its own session, never the one of somebody else). `/auth/logout` is a link: another site can sign a user out. | Accepted |
| Size of the requests | 20 MB for a signed-in user, kept in memory (64 KB before the sign-in); no limit on the number of requests of a `$batch` or of an MCP batch. | Accepted |
| Policy of the contents of the pages | `frame-ancestors` only: OpenUI5 and its bootstrap need inline scripts and styles. | Accepted |
