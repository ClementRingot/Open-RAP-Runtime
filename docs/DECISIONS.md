# Technical decisions

Each entry gives the decision, the reason and the consequence. Numbers D1 to D13
correspond to points 1 to 13 of §11 of PLAN.md. The milestones M1 to M6 are those of PLAN.md §8.

## D1 — BDEF grammar written with Chevrotain

- **Decision**: Chevrotain grammar for the BDEFs (managed behavior and projection); the BDEF
  parser of abaplint is used as an oracle in the tests.
- **Why**: typed AST, positioned error messages, full control over the handling of the
  out-of-scope constructs. The parser of abaplint only produces a generic tree.
- **Consequence**: two parsers to keep aligned; a test compares the entities, aliases and
  operations each one finds.

## D2 — ABP: generated derived types and source-to-source rewrite

- **Decision**: for each managed BDEF, the compiler generates an ABAP interface
  (`ZRAP_DT_<BDEF>`) containing the RAP derived types (`%tky`, `%control`, `FOR …` tables,
  `FAILED/REPORTED/MAPPED` responses, authorization and feature control requests and results),
  then rewrites the behavior pool before giving it to the transpiler: signatures of the handlers,
  `TYPE TABLE|STRUCTURE|RESPONSE FOR …` references, removal of `FOR BEHAVIOR OF`, and **all** the
  EML statements (`READ`, `MODIFY`, `COMMIT`, `ROLLBACK ENTITIES`, long and short forms) lowered
  into calls of the kernel class `ZRAP_EML` (`begin`, operations, `end`). The `#` of the operands
  become the expected derived type; the inline declarations (`RESULT DATA(x)`) are hoisted as
  `DATA x TYPE …`.
- **Adjustment (M4)**: the EML is parsed by a token-based parser of the project
  (`gen/abap/eml.ts`), and no longer left to the lowering of the transpiler: abaplint does not
  recognize all the forms (`CREATE AUTO FILL CID SET FIELDS WITH` is an unknown statement for
  it), and the lowering of the transpiler lost `IN LOCAL MODE`, `BY \_assoc`, `LINK` and
  `CREATE BY`. The complete ABAP check (types included) runs on the rewritten sources, with the
  configuration of the transpiler; each replacement keeps the number of lines of the replaced
  text, so that the errors (ABP004) point to the original line.
- **Adjustment (feature control)**: as on SAP, the feature control requests and results
  (`FOR INSTANCE FEATURES`, `FOR GLOBAL FEATURES`) only contain what the BDEF declares at the
  matching level: `%create`, `%update`, `%delete` of the `( features : … )` operations,
  `%action-x` of the `( features : … )` actions, `%assoc-_x` of the `create ( features : … )`,
  `%field-x` of the `field ( features : instance )` fields. A pool that writes `%update` without
  `update ( features : instance )` is refused (ABP004) instead of passing `rapt check` and then
  failing on activation on SAP.
- **Why**: abaplint types these constructs as `void` and the transpiler then refuses the ABP.
  The PoC (PLAN.md, V10) proved the approach with the published packages; M4 generalized it.
- **Consequence**: the transpiler and the runtime are never patched nor monkeypatched; they are
  given standard ABAP. The methods of `ZRAP_EML`, a "clean-room" class of the project, are
  replaced at runtime by the JavaScript kernel (`runtime/src/rap/kernel.ts`). Any construct the
  pass cannot handle produces a diagnostic (ABP005 to ABP007) and an entry in KNOWN_GAPS.md. An
  upstream contribution (derived types in abaplint) remains desirable; it is public and will
  only be proposed with the agreement of the owner of the project.

## D3 — Fastify rather than Express

- **Why**: `inject()` lets the server be tested without a network; encapsulated plugins; good
  TypeScript typing; performance.

## D4 — OData reads through generated SQL views

- **Decision**: each CDS view becomes a PostgreSQL view (`zr_*` on the tables, then `zc_*` on
  `zr_*`). The OData reads query the `zc_*` views; the writes go through the RAP runtime, to the
  tables.
- **Why**: it is the separation of RAP (query through the CDS projection, transaction through
  the BO). Future CDS expressions (CASE, CAST…) will translate directly into SQL.

## D5 — OData scope extended to what a V4 List Report / Object Page sends

- **Decision**: in addition to the initial list: navigation `Entity(…)/_Assoc` (read and
  creation), `ge`, `le`, `not`, `startswith`, `endswith`, `/$count` segment, simple `$search`,
  CSRF token, `IEEE754Compatible=true`, one-level deep insert, `sap-messages` header,
  `$<Content-ID>` references in a changeset, `sap-*` parameters ignored.
- **Why**: without them, a Fiori Elements V4 application (or our OpenUI5 UI, which uses the same
  ODataModel) does not fully work.

## D6 — Path of the service modeled on RAP

- **Decision**: by default `/sap/opu/odata4/sap/<binding>/srvd/sap/<srvd>/0001/`, configurable.
- **Why**: an existing Fiori Elements application can point to the service without changing its
  manifest.

## D7 — Fixture activatable as is on a real system

- **Decision**: the `fixtures/travel` fixture is a complete and consistent abapGit export
  (strict(2), global authorization, managed numbering…). The authorization is no longer ignored:
  it is part of the supported non-draft features (D14).
- **Why**: the reference behavior can be checked on an SAP system.

## D8 — Timestamps as `timestamptz(6)`

- **Decision**: `TIMESTAMPL`/`UTCLONG` → `timestamptz(6)`, `TIMESTAMP` → `timestamptz(0)`.
- **Why**: natural type in SQL and for the OData filters. The timestamps generated by the runtime
  are to the microsecond, which keeps the ETags stable.
- **Consequence**: the seventh ABAP decimal is lost (KNOWN_GAPS.md).
- **Adjustment (M4)**: `@abaplint/runtime` 2.14.24 stores the packed numbers in an exact form
  (scaled `BigInt` integer). The conversions between the buffer and ABAP go through text
  (`toFixed`): a `TIMESTAMPL` reaches the ABP intact and comes back intact. Only the arithmetic
  operations of the runtime on packed numbers go through JavaScript numbers (KNOWN_GAPS.md). The
  ETags are canonical values of the buffer, never recomputed by the ABP.

## D9 — Client removed

- **Decision**: the `CLNT` column (`CLIENT`, `MANDT`) is removed from the tables; single-tenant
  application.

## D10 — Freestyle OpenUI5 1.136 LTS UI

- **Decision**: `sap.m`, `sap.f`, `sap.uxap`, `sap.ui.layout` controls, `sap_horizon` theme,
  ODataModel V4 with `autoExpandSelect`. `sap.ui.mdc` is a possible evolution.
- **Why**: Apache-2.0 libraries; the ODataModel V4 is the one of Fiori Elements V4.
- **Version**: OpenUI5 1.154 since D121 (1.136 is out of maintenance).
- **Implementation (M5)**: `rapt build` writes `ui/`: one List Report XML view per root entity
  set and one Object Page view per entity set, generated from the `@UI` annotations (same
  derivation as the CSDL), and generic controllers driven by `ui/model/layout.json` (filters,
  search, non-draft creation, edit and save with `submitBatch`, deletion, actions with a
  parameter dialog, factory actions, editable composition tables, messages). The feature control
  goes through `__OperationControl`, `__EntityControl` and `__FieldControl`, which the ODataModel
  selects itself.

## D11 — Serialized ABP execution, reentrant within a LUW

- **Decision**: a lock per process wraps the ABP calls; it is reentrant for the LUW that holds
  it (a determination that runs an internal action does not block itself).
- **Why**: the abaplint runtime has a global state (`sy-*`, static attributes).
- **Consequence**: scaling with processes or containers.
- **Implementation (M4)**: `RapRuntime.transaction` chains the LUWs on a promise (one LUW at a
  time per process); the current LUW is carried by `AsyncLocalStorage`, which makes the EML calls
  of the handlers reentrant. Between processes, the locks are PostgreSQL row locks
  (`SELECT … FOR UPDATE NOWAIT` on the instance of the `lock master`, cause `locked` when refused).

## D12 — Naming and license

- **Decision**: packages `@open-rap/model`, `@open-rap/compiler`,
  `@open-rap/runtime`; `rapt` CLI; MIT license for this repository.

## D13 — Test corpus of the parsers

- **Initial decision**: an extract of BDEF and CDS sources of the SAP-samples repositories
  (Apache-2.0).
- **Adjustment (M1)**: the SAP-samples repositories were reorganized and their paths can no
  longer be found by code search. The corpus is therefore written for the project
  (`packages/compiler/test/bdef-parser.test.ts`): namespaced names, operation options, static,
  factory and internal actions, functions, side effects, `control` mappings, and the
  out-of-scope constructs (draft, late numbering, events…). The same sources are compared with
  the BDEF parser of abaplint (D1). An SAP-samples extract may be added later.

## D14 — Functional scope: a complete non-draft managed RAP BO

- **Decision**: the target is the set of features of a managed BO without draft, tracked in
  [FEATURES.md](FEATURES.md). It adds to the initial MVP: authorizations (global and instance),
  static and dynamic feature control, external numbering, static, factory, internal actions and
  actions with a parameter, on save determinations, precheck, side effects (CSDL), T100 messages,
  reads and creations by association in the ABP.
- **Still out of scope**, with their reason in FEATURES.md: draft (excluded by the
  specification, then added by D54), unmanaged implementation, late numbering, events, change
  documents, extensions, analytics. `with additional save` and `with unmanaged save`, excluded at
  first, are supported since D30.

## D15 — Generic runtime driven by the IR

- **Decision**: the generated application contains a generic runtime (`@open-rap/runtime`)
  that reads `model.json`. Only the SQL, the CSDL, the JavaScript of the ABP, the UI and the
  packaging are generated. The runtime is bundled as a tarball in `vendor/`.
- **Why**: a single runtime tested for all BOs; a standalone output without a private registry.
- **Adjustment (M6)**: rather than a tarball, `vendor/` contains the compiled `runtime` and
  `model` packages (`dist/` and a production `package.json`); their version carries a hash of
  their content, so that `npm install` updates them after a new `rapt build`. The `.npmrc`
  (`install-links=true`) installs them as ordinary packages. `server.mjs` calls `start()` of the
  runtime, configured by environment variables (`.env.example`).

## D16 — Canonical representation of the values

- **Decision**: in the transactional buffer, the values are canonical JavaScript values: strings
  for CHAR, NUMC and STRING (trailing blanks removed); strings for decimals and INT8 (no loss of
  precision); `YYYY-MM-DD` for dates (initial = `null`); `HH:MM:SS` for times; ISO 8601 UTC to
  the microsecond for timestamps; lower-case UUIDs with dashes; booleans for `ABAP_BOOLEAN`.
- **Why**: a single pivot form between ABAP, SQL and OData; the conversions are isolated and
  tested.

## D17 — Toolchain

- **Decision**: TypeScript 7.0 (`strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `verbatimModuleSyntax`), ESM `NodeNext` with `.js` specifiers,
  `tsc` compilation to `dist/`, Vitest (aliases to the sources), pnpm workspaces.

## D18 — Database of the tests

- **Decision**: PGlite (PostgreSQL in WASM, in process) for the integration tests; a real
  PostgreSQL for the e2e.

## D19 — "Shadow" DDIC for the transpiler

- **Decision**: the registry given to the transpiler receives the tables of the model with
  predefined types (DATATYPE, LENG, DECIMALS), the data elements of the standard catalog and of
  the project; no CDS views.
- **Why**: the SQL layer of the transpiler fails on associations and does not know the standard
  SAP data elements; the types of the ABP come from the derived interface (D2); our SQL comes
  from the IR.
- **Consequence**: a `TYPE zr_travel` type (CDS view) was not available in the ABP; the derived
  types and the tables were.
- **Adjusted (D26)**: the CDS entities are given as "shadow" tables with the same name and
  elements (predefined types, without associations), for ABAP SQL; `TYPE zr_travel` is therefore
  typed. The shadow tables no longer have a client column (D9). The CDS views themselves stay out
  of the registry of the transpiler.

## D20 — `field ( mandatory )` without a check at runtime

- **Decision**: as in RAP, no runtime check; `Common.FieldControl` Mandatory in the CSDL and
  required field in the UI. `mandatory : create`, on the other hand, is checked on creation, as
  in RAP.

## D21 — Triggering of the determinations and validations

- **Decision**: the on modify determinations run at the end of each modifying request, in
  successive rounds: a round handles the instances whose trigger was touched since the previous
  run of this determination; a determination is not triggered again by its own changes; the loop
  is bounded (error beyond 20 rounds). The validations and the on save determinations run in the
  save sequence, on the accumulated changes of the LUW.

## D22 — RAP failure causes and HTTP statuses

- **Decision**: the first entry of `failed` gives the status of the OData error: `unspecific`
  400, `unauthorized` 403, `not_found` 404, `locked` and `conflict` 409, `readonly` 400,
  `disabled` 409, `dependency` 424; a missing `If-Match` on PATCH, PUT and DELETE of an entity
  with an ETag gives 428, a stale ETag 412. The main message is the first error message of
  `reported`; the other messages go into `details`. Without a message, a generic text describes
  the cause ("Travel(…) is locked by another user").
- **Why**: SAP does not publish a mapping table; these statuses are those of the HTTP protocol
  for each cause, and Fiori elements shows the message whatever the status.

## D23 — One LUW per request or per change set; responses rendered after the commit

- **Decision**: a modifying request (or a change set of a `$batch`) is a LUW: the operations, the
  on modify determinations at the end of each request (D21), then the save sequence, in a
  PostgreSQL transaction. The responses (created entity, result of an action…) are read after the
  commit in the projection views; in a change set, they are deferred until the end of the change
  set. A failure rolls back the whole change set, which receives a single error response.
- **Why**: the response shows the saved state (determinations, administrative fields, ETag), as
  in RAP, and the reads never have to see the unsaved buffer. The navigations of a write
  (`$1/_Booking`, `Travel(…)/_Booking(…)`) are resolved in the LUW, which sees the instances
  created earlier in the change set.

## D24 — Extended "clean-room" ABAP base

- **Decision**: in addition to `if_abap_behv`, `cl_abap_behavior_handler` and
  `cl_abap_context_info`, the compiler provides `if_message`, `if_t100_message`,
  `if_t100_dyn_msg`, `if_abap_behv_message`, `cx_root` (and `cx_static_check`,
  `cx_dynamic_check`, `cx_no_check`, the classes of the runtime errors), `cl_system_uuid`, the
  `scx_t100key` structure and the standard data elements of the DDIC catalog. The text of an
  exception is its T100 message, its attributes resolved by name (native method
  `ZRAP_EML=>exception_text`).
- **Why**: real behavior pools use message exception classes (pattern
  `/DMO/CM_FLIGHT_MESSAGES`), `cl_system_uuid` and these types. The transpiler turns any class
  named `CX_ROOT` into a subclass of the JavaScript `Error`: it is enough to provide it.
- **Consequence**: these objects are written from the public signatures of SAP (LICENSES.md); an
  object of the project with the same name takes precedence.

## D25 — Checks of the OData interface of the writes

- **Decision**: the `readonly` properties, the managed numbering properties and the
  administrative fields sent by an OData client are ignored (as `Core.Computed` provides); an
  unknown property gives 400. The operations that are not exposed (`use create` missing,
  `internal` operation) give 405. The keys of an entity do not change with PATCH (400). The
  feature control (`__EntityControl`, `__OperationControl`, `__FieldControl`) is only computed
  when the request selects these properties (or has no `$select`). The global feature control of
  `update`, `delete` and the instance actions is also there, with the same value for all the
  instances: RAP presents it like the instance feature control ("consumer hint"). In the
  generated views, these values are read with `%{…}` (raw value): `${…}` would give the text
  formatted by the OData type (`"1"` for an Edm.Byte), and the comparison would fail.
- **Why**: it is the behavior the ODataModel V4 of Fiori elements expects; computing the feature
  control calls the ABP and must not slow down the reads that do not use it.

## D26 — Read ABAP SQL in the ABP

- **Initial decision**: any ABAP SQL statement in a behavior pool was a compile error (ABP007),
  for lack of a database connection for the abaplint runtime.
- **Revised decision**: `SELECT` (simple, `SINGLE`, `INTO TABLE`, `FOR ALL ENTRIES`, joins,
  aggregates, subqueries, `SELECT … ENDSELECT` with `SELECT *`) reads the tables and the CDS
  entities of the project. The writes (`INSERT`, `UPDATE`, `MODIFY`, `DELETE` on a table) are
  refused in the handlers (ABP007): a managed BO is written by the RAP runtime, the code changes
  it with EML. They are allowed in the saver (`save_modified`) of a BO with additional or
  unmanaged save (D30). Common table expressions (`WITH`) stay refused.
- **Implementation**:
  - the SQL `@abaplint/transpiler` generates assumes columns in ABAP format (its own schemas store
    dates as `NCHAR(8)`, UUIDs as 32 hexadecimal digits). The generated schema therefore adds a
    `rapt_abap` schema of views, one per table (without a client column, D9) and per CDS entity,
    lower-case column names: dates `YYYYMMDD`, times `HHMMSS`, UUIDs and binaries in upper-case
    hexadecimal, booleans `X`/space, timestamps as packed numbers (`YYYYMMDDhhmmss.fffffff`), ABAP
    initial values instead of `NULL`s. Fixed-length character types become `bpchar`, whose
    comparisons ignore trailing blanks like ABAP. `abap.dbo.schemaPrefix` (option of the abaplint
    runtime) makes the transpiled code read these views;
  - the runtime registers a read-only database client (`DatabaseClient` of the abaplint runtime)
    that runs the query in the transaction of the current LUW, after a translation to PostgreSQL:
    `UP TO n ROWS` → `LIMIT`, `ORDER BY PRIMARY KEY`, `ASCENDING`, operators `EQ`/`GE`…,
    `alias~field`, lower-case identifiers. Only the views of `rapt_abap` are readable. Each query
    runs in a savepoint: an SQL error leaves the transaction of the LUW usable.
    `COMMIT WORK`/`ROLLBACK WORK` are a runtime error, as in RAP;
  - the CDS entities are given to the transpiler as "shadow" tables with the same name and
    elements (D19): `SELECT FROM zr_travel` and `DATA ls TYPE zr_travel` are typed;
  - abaplint does not type the inline declaration of the result of a literal, of an aggregate
    other than `COUNT(*)` or of an expression: the transpiled method would fail on start. The
    rewriting pass declares the two most common forms (existence check
    `SELECT SINGLE @abap_true … INTO @DATA(x)`: `abap_boolean`; `MAX( col )`/`MIN( col )` of a
    single source, numbering pattern of the RAP100 tutorial: the type of the column); the others
    are reported at compile time (ABP009);
  - `MESSAGE … INTO` takes its texts from the message classes of the project.
- **Semantics**: as in RAP, `SELECT` reads the database, not the transactional buffer: the
  unsaved changes of the LUW are not visible in it (read the BO with EML for that).
- **Why**: reading control tables with SQL, the uniqueness of an identifier or numbering with
  `MAX` are common in real behavior pools; views in ABAP format leave the SQL of the transpiler
  almost intact and give the ABAP semantics of the comparisons. Trade-off: a condition on a
  converted column (date, UUID, timestamp) cannot use an index (KNOWN_GAPS.md).
- **Related fix**: the failure of a lock (`FOR UPDATE NOWAIT`) left the PostgreSQL transaction
  of the LUW in an error state; it is also isolated in a savepoint (test `rap-locks.test.ts` on a
  real PostgreSQL).

## D27 — OpenUI5 resources served from the npm packages

- **Decision**: the runtime serves `/resources/` from the npm packages of OpenUI5 (`@openui5/*`
  1.136, 1.154 since D121, Apache-2.0): the sources of the libraries as they are, and the themes
  compiled on the first request with `less-openui5` (Apache-2.0), then kept in memory. `/ui/`
  serves the generated application.
- **Why**: the OpenUI5 CDN is not always reachable (it is not from the development environment
  of this project) and a standalone application must not depend on it; npm is enough, without
  UI5 tooling on startup. The first load requested about 400 modules one by one, until the
  preload bundles of D129. Since D166, OpenUI5 comes from its CDN by default; the packages,
  prepared at build time, with `UI5_CDN=off`.

## D28 — OIDC sessions without an additional dependency

- **Decision**: the "authorization code" flow with PKCE is written with `jose` (already used for
  the bearer tokens): sign-in state and session in signed cookies (HMAC-SHA256, HttpOnly,
  SameSite=Lax), without storage on the server; CSRF token bound to the session; discovery
  possible on an internal URL (`OIDC_DISCOVERY_URL`) distinct from the public issuer. The tests
  use an OIDC provider written for them (discovery, authorization, token, JWKS).
- **Adjustment of PLAN.md**: `openid-client`, `@fastify/secure-session` and `oauth2-mock-server`
  are not added. `openid-client` requires the issuer to be the discovery URL, which does not suit
  Keycloak in docker-compose (the browser sees `localhost:8180`, the container of the
  application `keycloak:8080`).
- **Consequence**: the session lasts 8 hours (`maxAge`); there is neither token refresh nor
  revocation on the server before expiry (KNOWN_GAPS.md).

## D29 — End-to-end test and CI

- **Decision**: the e2e test (`packages/runtime/test/e2e.test.ts`) starts from the compiled CLI:
  `rapt build` of the fixture, `npm install` of the generated application, `node server.mjs` on a
  real PostgreSQL (the one of `RAPT_E2E_DATABASE_URL`, otherwise a server started for the test,
  otherwise PGlite), then the OData service and the UI in Chromium. The CI provides a
  PostgreSQL 16 service and Chromium. A second job builds the image and starts the generated
  `docker-compose.yml` (`--wait`, HTTP checks of the service and of the UI). Also checked in the
  development environment: image built, PostgreSQL and application started by compose, creation,
  creation by association, action and UI served by the container.
- **Why**: it is the delivered artifact that is tested, not the sources of the runtime.
- **Note**: TypeScript 7.0.2 compiles `new (x as T).Builder()` without the parentheses; only the
  compiled JavaScript (dist) shows it, Vitest compiling the sources differently. The e2e test,
  which runs the dist, revealed it; the code avoids this form.

## D30 — Additional and unmanaged save in a managed BO

- **Decision**: `managed with additional save` and `managed with unmanaged save` (header of the
  BDEF, or `with additional save` / `with unmanaged save` per entity, `with full data` accepted)
  are supported, with the local saver class of the behavior pool (`lsc_…` inheriting from
  `cl_abap_behavior_saver` or `cl_abap_behavior_saver_failed`): `save_modified` (mandatory) and
  `cleanup`. Additional save: the runtime writes the persistent tables, then calls
  `save_modified`. Unmanaged save: the entity has no persistent table, the runtime reads and
  locks the instances through the CDS view and `save_modified` writes them.
- **Implementation**:
  - derived types `TYPE TABLE FOR CHANGE`, `TYPE REQUEST FOR CHANGE` and
    `TYPE REQUEST FOR DELETE`; the rewriting pass declares `save_modified` with its parameters
    (`create`, `update`, `delete`, `reported`, and `failed` for `cl_abap_behavior_saver_failed`);
    `adjust_numbers` (late numbering) is refused (ABP007);
  - ABAP SQL writes are only allowed in the saver class (ABP007 elsewhere) and, at runtime,
    during `save_modified` only. The RAP-specific forms
    (`… FROM [TABLE] @source [INDICATORS SET STRUCTURE %control] MAPPING FROM ENTITY`), which the
    transpiler does not know, are lowered to the kernel, which applies the mapping of the BDEF
    and writes with the types of the database, exact values;
  - the other writes go through the transpiler and the views of the `rapt_abap` schema (D26): an
    `INSTEAD OF` trigger per table writes the table, values converted back from their ABAP form
    (functions `rapt_abap.to_date`, `to_uuid`, `to_timestamp`…);
  - the rows of `update` carry all the values (like `with full data`), `%control` the changed
    fields; `delete` also contains the compositions deleted in cascade;
  - a `failed` of the saver (`cl_abap_behavior_saver_failed`) rolls back the LUW, like a
    validation; the messages of `reported` are returned to the client;
  - all the transparent tables of the project enter the model (database and types of the
    transpiler), not only those of the CDS views and of the persistent tables: a log or control
    table can be read and written by ABAP SQL. A table no entity uses and that cannot be built is
    left aside (information DDIC005).
- **Transpiler defect worked around**: `DELETE dbtab FROM @wa` makes it lose the row, and the
  query would delete the whole table: refused at compile time (ABP007) and, for safety, a
  `DELETE` without a condition is refused at runtime.
- **Why**: it is the RAP way to write existing tables or to log the changes of a BO, frequent in
  real projects; the ABAP SQL of the saver reuses the views of D26.

## D31 — Consuming remote APIs in the ABP (HTTP, OData client proxy, SCM and SCM2)

- **Decision**: a behavior pool can call remote APIs with the APIs of ABAP Cloud, rewritten in
  clean-room from their public signatures:
  - HTTP client: `cl_http_destination_provider` (`create_by_url`,
    `create_by_comm_arrangement`, `create_by_cloud_destination`), `cl_web_http_client_manager`,
    `if_web_http_client`, `if_web_http_request` (path, query, headers, text or binary body, form,
    basic or bearer authentication), `if_web_http_response`, `if_web_http_header`,
    `if_a4c_cp_service`;
  - OData client proxy of the service consumption model: `/iwbep/cl_cp_factory_remote` and
    `cl_web_odata_client_factory` (`create_v2_remote_proxy`, `create_v4_remote_proxy`); list read
    (`create_by_range` of the filters combined with `and`/`or`/`not`, `$select`, `$orderby`,
    `$top`, `$skip`, `request_count`, `request_no_business_data`), read by key
    (`navigate_with_key`), create, update (`PATCH`/`PUT`, provided properties, `set_if_match`),
    delete;
  - exceptions `cx_http_dest_provider_error`, `cx_web_http_client_error`,
    `cx_web_message_error`, `/iwbep/cx_gateway`, `/iwbep/cx_cp_remote` (`http_status_code`,
    `http_error_body`), with the text of the error for `get_text( )`.
- **Destinations**: on SAP, they come from the destination service of SAP BAIP or from a
  communication arrangement; the generated application reads them from its environment:
  `DESTINATION_<NAME>_URL`, then `_USER` and `_PASSWORD` (basic), `_TOKEN` (bearer) or
  `_HEADERS` (JSON object: API key…). `<NAME>` is the name of `create_by_cloud_destination`, or
  `<SCENARIO>_<SERVICE_ID>` then `<SCENARIO>` for `create_by_comm_arrangement`
  (`comm_system_id` ignored). The credentials stay in the kernel: the ABAP only sees the URL.
  `rapt build` lists the destinations named by literals in the `.env.example` and the README of
  the application.
- **Service consumption model**:
  - SCM2: the consumption model class (`INHERITING FROM /iwbep/cl_v4_abs_pm_model_prov`) is kept
    for its types (`tys_…`, `tyt_…`) and its constants (`gcs_entity_set`, `gcs_entity_type`); the
    rewriting pass removes the definition of the model (`define`, `def_…`), written with the
    `/iwbep/if_v4_pm_*` interfaces of SAP Gateway;
  - SCM: the generated abstract entities (`_vc` value control fields included) type the data;
    they are structures for the ABAP (shadow DDIC). The service definition generated for the
    client proxy has no binding: when there are several definitions, the one with a binding is
    built (SRVD007);
  - the proxy reads the `$metadata` of the remote service once: entity sets, keys, types of the
    properties. The internal ABAP names (`TRAVEL_ID`, `'TRAVEL'`) are matched with the EDM names
    ignoring case and `_` (`TravelID`). The values are converted according to the EDM type and
    the ABAP type: dates, times, timestamps (`/Date(ms)/` in V2, ISO in V4 with the precision of
    the property), UUIDs, exact decimals as text (`IEEE754Compatible=true` in V4), booleans,
    binary; the trailing blanks of the `c` fields are not sent; the ETag (`@odata.etag`,
    `__metadata.etag`) fills the `etag` component of the SCM2 classes;
  - modifying requests: CSRF token requested with `HEAD` on the root of the service
    (`X-CSRF-Token: Fetch`, can be disabled with `iv_do_fetch_csrf_token`), session cookies
    kept, retry with a new token after `403` + `X-CSRF-Token: Required`, as SAP Gateway requires.
- **Implementation**: the ABAP keeps the state of the objects (request, headers, filters); the
  kernel (`ZRAP_EML`) makes the network calls (`fetch` of Node.js, 60 s by default or
  `i_timeout`), reads the `$metadata` (fast-xml-parser, already used by the compiler) and
  converts the values.
- **Why**: calling an API from an action, a determination or a validation is a common need
  (side-by-side extension, enrichment, check against another system); the developer keeps the
  code they write on SAP. The SAP Gateway classes do not exist outside an SAP system: they are
  reimplemented, without SAP code.
- **Tests**: `rap-variant-remote.test.ts` (REST API: destination with basic auth, headers,
  status, missing destination, refused connection; OData V4 with an SCM2 class to the
  application of the fixture served on a port: filter, `$select`, `$orderby`, `$top`, `$count`,
  read by key; V4 writes to a simulated service: CSRF, cookies, ETags, token renewal, 409 error;
  OData V2 with the abstract entity of an SCM: `d.results`, `__count`, `/Date()/`),
  `http-client.test.ts`, `app-scaffold.test.ts`.

## D32 — Dependent ETag and ETag in a change set

- **Decision**: an `etag dependent by _Assoc` entity has the ETag of its master: the ETag is the
  value of the ETag field of the master instance reached through the `by` associations (one or
  several, up to an `etag master`). The service exposes it (`@odata.etag` of the instances,
  `ETag` header, `Core.OptimisticConcurrency` with the path `_Travel/LocalLastChangedAt`) and
  checks `If-Match` on the changes of the dependent entity (428 without the header, 412 when
  stale).
- **The master changes with its dependents**: the SAP rule is that the ETag field is updated on
  each change of the instance it covers; when a dependent instance is created, changed or
  deleted, the runtime updates the ETag field of the master when it manages it (administrative
  timestamp `localInstanceLastChangedAt` or `lastChangedAt`, master written by the runtime), once
  per LUW, at save time. A master with unmanaged save or with another ETag field must be updated
  by the application.
- **`If-Match` in a change set**: it is compared with the ETag of the instance at the beginning
  of the LUW, the state the client read. The requests of a change set carry the ETags read before
  it: an earlier change in the same change set (the previous request, or a determination that
  recomputes the travel when a booking changes) does not make them stale. The changes of the
  other clients are still detected: the LUW locks the instances it changes.
- **Why**: without it, the Object Page of a non-draft BO that saves a travel and its bookings in
  one change set would fail with 412 as soon as a determination touches the travel; and a
  dependent entity would have no concurrency protection.
- **Implementation**: OData model (`etagPath`), CSDL, read (scalar subqueries along the
  navigations, in the lists, the single reads and `$expand`), write check
  (`Transaction.etagValue`), update of the master (`refreshEtagMasters`, before the write).
  Tests: `rap-variant-etag.test.ts`.

## D33 — PGlite and Keycloak proven end to end

- **PGlite** (`PGLITE_DIR`): the e2e test starts the generated application on its embedded
  database, creates a travel, stops it and starts it again: the schema is applied again
  (idempotent) and the data is there. The test revealed that the application did not start on
  PGlite: the schema was sent as one query of several statements, which the extended protocol of
  PGlite refuses (`cannot insert multiple commands into a prepared statement`). It is now split
  into statements (`splitStatements`: literals, identifiers, `$f$…$f$` bodies and comments
  respected) and applied in a transaction.
- **Keycloak**: `keycloak.test.ts` plays the browser against a real Keycloak with the generated
  realm: redirect to Keycloak, submission of the sign-in form of `alice`, return to
  `/auth/callback` (authorization code with PKCE), session on the UI and on the OData service
  (CSRF token, creation attributed to `ALICE`), sign-out to the end-session endpoint of Keycloak;
  then a bearer token issued by Keycloak (public client created through the admin API, password
  grant) verified by the JWKS, and a forged token refused. Run against the Keycloak 26.8.2
  distribution (Maven Central, Java 21) in the development environment, and in CI against the
  image of the generated `docker-compose.yml` (`--profile oidc`).
- **CI**: the health check of the PostgreSQL service uses `pg_isready -U postgres`.

## D34 — Authorizations: authorization objects, OIDC roles, AUTHORITY-CHECK

- **Problem**: the ABAP environment splits the authorizations between the IAM (IAM apps,
  business catalogs, business roles with their restrictions, assigned to business users) and the
  code (`AUTHORITY-CHECK` in the handlers, DCL access controls). Outside SAP, there is no IAM;
  OIDC authenticates and carries roles, but does not say which values of authorization objects a
  role grants. The transpiler translates `AUTHORITY-CHECK` into a call to a kernel class
  `KERNEL_AUTHORITY_CHECK` the application did not provide: the statement compiled but failed at
  runtime (500).
- **Decision**:
  - the authorization objects come from the abapGit sources (SUSO: fields `FIEL1…`, activities
    `TACTZ`), or from the `objects` section of the roles file;
  - the roles are in `rapt/authorizations.json`, at the root of the abapGit project, versioned
    with the sources (outside the `src/` folder, abapGit ignores it): name of the role of the
    IdP → authorizations, instances of objects with their values, like a business role and its
    restrictions;
  - values in the PFCG way: value, pattern `07*`, `*`, range `{ "from", "to" }`, and values from
    a claim of the token (`{claim:agency}`: the agency of the user, attribute of the IdP), so as
    not to create one role per value;
  - `AUTHORITY-CHECK` is evaluated by the kernel on the roles of the user of the request:
    `sy-subrc` 0 when an authorization of the object accepts all the checked fields (`DUMMY` is
    not checked), 4 otherwise, 12 without an authorization for the object, 40 for `FOR USER` of
    another user; the ABAP code stays the one of SAP;
  - the IdP (Keycloak, Entra ID, SAP Cloud Identity Services…) assigns the roles to the users
    (`OIDC_ROLES_CLAIM`) and carries the attributes; the application keeps the claims read by the
    roles (session included); `OIDC_REQUIRED_ROLE` stays the right to access the application;
  - in development (`AUTH_MODE=none`), the user has all the authorizations (like SAP_ALL in a
    development system), unless `DEV_ROLES` (and `DEV_ATTRIBUTES`) are given;
    `AUTHORIZATIONS_FILE` replaces the roles on deployment;
  - the compiler checks the roles against the objects (AUTH001…AUTH004) and the
    `AUTHORITY-CHECK`s of the code (ABP010, ABP011); the generated Keycloak realm contains the
    roles (given to `alice`), a user attribute declared in the profile and a mapper to the token
    for each claim read.
- **Why**: the same behavior pool runs on SAP and here; the definition of the roles stays
  reviewed and versioned like the IAM objects; the administration of the users stays in the IdP.
- **Fixture**: the reference BO checks the `ZAO_TRAVL` object (activity, agency) in its global
  and instance authorizations, like the /DMO/ reference scenario of SAP; roles `travel_manager`,
  `travel_agent` (agency from the `agency` claim), `travel_viewer`.
- **Tests**: `rap-authorizations.test.ts` (locally signed tokens), `authorizations.test.ts`
  (semantics of `sy-subrc`), `authorizations.test.ts` of the compiler (diagnostics),
  `keycloak.test.ts` (an agent created in Keycloak with their agency attribute).

## D35 — Access controls (DCL) on the reads

- **Decision**: the CDS roles of the abapGit sources (DCLS objects: `define role R { grant select
  on E where … ; }`) restrict the rows the OData service returns to the user of the request, in
  the lists, `$count`, the single reads, `$expand` and the navigations. A row is granted when a
  condition of a role of the entity is true; an entity without a role is fully readable (as in
  ABAP CDS).
- **Evaluated conditions**: `( E1, E2 ) = aspect pfcg_auth( OBJ, F1, F2, ACTVT = '03' )` on the
  authorizations of the user (D34: values, patterns, ranges, claims; no authorization → no row),
  `E ?= aspect user` / `= aspect user` (ABAP name of the user), comparisons with literals (ABAP
  format: dates `YYYYMMDD`), `like`, `is [not] null`, `and`, `or`, `not`, parentheses, paths of a
  to-one association (`_Travel.AgencyID`, read by a subquery on the target view) and
  `inheriting conditions from entity B`: a projection takes the conditions of its base view, its
  elements renamed as it exposes them.
- **Security**: what cannot be evaluated (other aspects, longer paths, element not exposed by the
  projection) grants nothing (deny by default), with a diagnostic (DCL002, DCL003). A read outside
  a request grants nothing. The development user without `DEV_ROLES` is not restricted.
- **What is not filtered**: the EML and the ABAP SQL of the behavior pool (like
  `WITH PRIVILEGED ACCESS`); the changes go through the instance authorization, as in RAP.
- **Implementation**: DCL parser (`dcl/parser.ts`), resolution for the exposed entities
  (`ir/access-controls.ts`, conditions in `model.accessControls`), SQL condition computed per
  request (`odata/access.ts`, user carried by an `AsyncLocalStorage`) and added to the `WHERE` of
  the read engine.
- **Fixture**: roles `ZRT_R_TRAVEL` (agency through
  `pfcg_auth( ZAO_TRAVL, ZAGENCY, ACTVT = '03' )`), `ZRT_C_TRAVEL` (inherits from the base view),
  `ZRT_C_BOOKING` (agency of the travel, `_Travel.AgencyID`).

## D36 — Authorizations in the consumer hints (UI)

- **Decision**: like RAP, which presents the feature control and the authorization check as
  consumer hints, the entities whose BO has authorization handlers (master with a global or
  instance handler, or entity dependent on such a master) expose `__EntityControl` (`Updatable`,
  `Deletable`) and `__OperationControl` (instance actions, create by association); their values
  combine, for the user of the request, the feature controls and the global and instance
  authorizations. The `$metadata` announces them (`UpdateRestrictions`, `DeleteRestrictions`,
  `NavigationRestrictions` per path, `Core.OperationAvailable`), usable by a Fiori elements
  application as well.
- **Creation**: it depends on no instance; the service answers `GET <root>$permissions` (creations
  allowed per entity set: global authorization and global feature control) and the generated UI
  hides Create when it is refused.
- **Create by association**: for the master entity, it has its own indicator
  (`%assoc-_Booking`), as on SAP; for a dependent entity, the update authorization of the master
  applies. The fixture grants the creation of bookings with the update of the travel. Corrected
  by D85: SAP has no `%assoc` in the authorization types, the creation by association is
  authorized as an update of its source.
- **Tests**: `rap-authorizations.test.ts` (checks per profile, `$permissions`, creation of
  bookings), `ui-authorizations.test.ts` (browser: a viewer does not see Create, Edit, Delete and
  the action are disabled).

## D37 — Launchpad of the applications (OpenUI5)

- **Decision**: `rapt launchpad <launchpad.json> --out <folder>` generates a launchpad, the
  equivalent of the SAP Fiori launchpad built with OpenUI5. The SAP shell (`sap.ushell`) only
  exists in SAPUI5, under an SAP license, and the rule of the project excludes it. The launchpad
  is made of a `sap.f.ShellBar` (home, tile search, user menu with sign-out) and of groups of
  `sap.m.GenericTile`. A dynamic tile (`NumericContent`) shows the `$count` of an entity set,
  with an optional filter. Navigation is by intent (`/#Travel-manage`, `/go/Travel-manage?…`).
- **Content**: `launchpad.json` is versioned with the sources, like the content of the launchpad
  (catalogs, groups, tiles, target mappings). It lists the applications (folder generated by
  `rapt build`, internal URL) and the groups of tiles. A tile is assigned to roles of the IdP, the
  equivalent of the business catalog of a business role; without a role, every user sees it. The
  compiler resolves the service paths and checks the entity sets of the counters, the intents and
  the roles (`LPD001` to `LPD007`); it takes the roles and the claims of the applications for the
  realm and the session.
- **Architecture, a single origin**: the SAP front-end server serves the launchpad, the
  applications and their services under one domain. Here, the server of the launchpad mounts the
  UI of each application under `/apps/<id>/` and relays its services at their own paths
  (`/sap/opu/odata4/…`, unique per service); the redirects of the applications are rewritten
  under their mount point. The browser sees a single origin: no CORS, the UI reads the counters
  directly, the cookies are shared.
- **Single sign-on**: the launchpad opens the OIDC session (code + PKCE). The applications behind
  it have the same `SESSION_SECRET` (and the client and `PUBLIC_URL` of the launchpad) and read
  this session: user, roles, claims read by their authorizations. Each application keeps its
  authorizations (D34), its access controls (D35) and its required role, now checked on each
  request: a session opened by the launchpad for a user without this role receives a 403. The
  bearer tokens of the API clients are relayed as is.
- **Sign-out**: the ID token of the sign-in is kept in a separate HttpOnly cookie (`rapt_idt`)
  and passed as `id_token_hint` to the end-session endpoint. The provider then ends its session
  without a confirmation page, even with an expired token, as OIDC RP-Initiated Logout provides
  (checked with Keycloak). This also applies to a standalone application.
- **Why not the relayed token (BFF)**: relaying the access token of the user would have required
  keeping the tokens on the server and refreshing them (5 minutes by default with Keycloak). The
  shared signed session stays stateless, like the one of the applications (D28).
- **In the applications**: the generated UI, served behind a launchpad (`/launchpad/config`
  answers), shows the shell bar of the launchpad above its pages (home, user, sign-out). Alone,
  it is unchanged. Each application stays deployable on its own.
- **Operations**: the generated folder contains `server.mjs`, a Dockerfile and a
  `docker-compose.yml`: the launchpad, each application built from its folder with its PostgreSQL
  database, and Keycloak in the `oidc` profile (client `rapt-launchpad`). Plus `.env.example`
  (`APP_<ID>_URL`) and a README.
- **Tests**: `runtime/test/launchpad.test.ts` covers the tiles per role and the sign-in against a
  test OIDC provider, then the reading of the session by the application. It also checks,
  through the gateway, the DCL, the authorizations, the CSRF and the bearer tokens, as well as
  the intents, the rewriting of the redirects, the 502 and the required role.
  `runtime/test/launchpad-ui.test.ts` tests in the browser the tiles of a viewer, the counter,
  the search, the application opened with the shell bar, the way back and the intent.
  `compiler/test/launchpad.test.ts` covers the diagnostics, the generated files and the CLI.

## D38 — Development loop (`rapt dev`)

- **Context**: building, installing and starting the generated application takes four commands
  (`rapt build`, `npm install`, a PostgreSQL database, `npm start`) at each change of a source.
  The standalone application is the target: the editing loop must be immediate.
- **Decision**: `rapt dev <src>` builds the application without its scaffold (no `vendor/`, no
  `package.json`, no Docker) into `<src>/.rapt/dev`, starts it, watches the sources and starts
  again on each change (grouped over 150 ms, one build at a time).
  - **Dependencies**: the `node_modules` of the build is a link (a junction on Windows) to the one
    of the `@open-rap/runtime` package, which contains the abaplint runtime, PGlite and
    OpenUI5. The transpiled ABAP module and the runtime thus load the same `@abaplint/runtime`. No
    npm installation.
  - **Child process**: the server runs in a separate process (`dev-server.mjs`), stopped by an
    IPC message (PGlite closes its files) then started again. The transpiled ABAP code sets a
    global state (the `abap` object) and ES modules cannot be unloaded: a restart in the same
    process would keep the old behavior pool.
  - **Errors**: a build in error does not touch the running application; the diagnostics keep the
    format of `rapt check`.
  - **Database**: PGlite in `.rapt/dev/data`, kept between builds. The applied schema is
    remembered; when it changes, the database is deleted and created again (development data, no
    migration). With `DATABASE_URL`, the given database is used as is. Since D140, the tables are
    adjusted (`SCHEMA=convert`) and the database is deleted only when they cannot be.
  - **Watching**: one `fs.watch` per folder, not the recursive mode. On Linux, the recursive mode
    of Node.js loses the files replaced by a rename, which most editors do on save. Folders
    starting with a dot and `node_modules` are ignored, except `.abapgit.xml`.
  - **Defaults**: `AUTH_MODE=none`, `HOST=127.0.0.1`, `LOG_LEVEL=warn`; each environment
    variable overrides them.
- **Tests**: `compiler/test/dev.test.ts` covers the build, the behavior pool run, the data kept,
  the build in error, the reset on a schema change and the watching of a file replaced by a
  rename.

## D39 — JSON output of the CLI and VS Code extension

- **Context**: everything must be possible on the command line, or visually in VS Code. Two
  implementations of the compiler would diverge.
- **Decision**: the CLI stays the only engine; the VS Code extension
  ([packages/vscode](../packages/vscode)) calls it and shows its results.
  - **`--json`**: `rapt check` and `rapt build` write a JSON object (`command`, `ok`, `root`,
    `counts`, `diagnostics` with, in addition to `file`, the absolute path `path`); `rapt build`
    adds `out` and `files`. `rapt dev` writes one JSON event per line (`building`, `changed`,
    `diagnostics`, `ready`, `failed`, `database-reset`, `server-failed`, `server-stopped`,
    `error`, `log` for the logs of the server). The text of `rapt dev` is derived from the same
    events (`formatDevEvent`).
  - **Extension**: diagnostics in the Problems tab (on each save, or from `rapt dev` when it runs
    on the project), commands *Check the BO*, *Build the application*, *Start / Stop rapt dev*,
    *Open the application*, state in the status bar, menus of the explorer and of the title bar.
    A project is the folder of `.abapgit.xml` (otherwise, the parent of `src`).
  - **Standalone extension**: the `.vsix` (~31 MB, ~9,100 files) contains `rapt/`: the packages
    of the repository (`pnpm pack`) installed by npm, flat, with their production dependencies
    and what `rapt dev` serves (OpenUI5, `less-openui5`, PGlite, at the versions of the runtime),
    without source maps, types, documentation, tests of the packages, OpenUI5 design time nor
    PGlite extensions (`scripts/stage-rapt.mjs`). A download on first start would have made the
    `.vsix` lighter, but required access to the npm registry (often filtered in companies) and
    cache code; the `.vsix` goes through VS Code, offline once installed, and rapt always has the
    version of the extension.
  - **Node.js of VS Code**: rapt runs on the executable of VS Code with `ELECTRON_RUN_AS_NODE=1`
    (Node.js 22 since VS Code 1.101, minimum version of the extension); the server of `rapt dev`
    inherits the variable. Checked with Electron 37: `check`, `dev`, PGlite, behavior pool, stop
    of the server when `rapt dev` is killed.
  - **`rapt dev` installed flat**: the `node_modules` linked in `.rapt/dev` is the first folder,
    from the runtime to the root, that contains `@abaplint/runtime` (the one of the runtime in
    the pnpm repository, the one of `rapt/` in the extension).
  - **CLI found**: `rapt.cliPath` setting, otherwise the bundled rapt, otherwise an Open RAP Runtime
    clone or a `node_modules` of the workspace, otherwise `rapt` from the PATH; Node.js from
    `rapt.nodePath`, otherwise the one of VS Code.
  - **CI**: the `test` job builds the `.vsix`, checks the fixture with the bundled rapt and
    publishes the `.vsix` as an artifact (`open-rap-runtime-vscode`).
  - **Stopping `rapt dev`**: SIGINT. On Windows, where this signal terminates the process, the
    server stops when its IPC channel with `rapt dev` closes (D38).
  - **Build**: ESM sources checked by `tsc`, delivered as one CommonJS file by esbuild
    (`dist/extension.cjs`, `vscode` external), without a runtime dependency; `.vsix` by
    `vsce package`.
- **Tests**: `vscode/test/rapt.test.ts` covers the search of the project and of the CLI, the
  reading of the JSON lines, `rapt check --json` and `rapt dev --json` really started.
  `compiler/test/cli.test.ts` and `dev.test.ts` cover the JSON output and the events. The
  interface of the extension (commands, status bar) is not tested in VS Code.

## D40 — ABAP Cloud utility classes in the behavior pool

- **Context**: after the HTTP client (D31), the behavior pools need the other commonly used
  released classes: JSON for the APIs, encodings, numbering, dates, application log, hashing,
  random numbers, regular expressions, RTTS. Without them, ordinary ABAP Cloud code does not pass
  the check.
- **Decision**: a clean-room implementation in ABAP of these classes
  (`gen/abap/framework-utils.ts`), written from the public signatures documented by SAP, with
  methods of the `ZRAP_EML` kernel for what ABAP cannot do alone (`runtime/src/abap/utils.ts`).
  Guide: [UTILITIES.md](UTILITIES.md).
  - **Closure**: only the objects named by the sources of the project, then those they name, are
    given to the transpiler. A project that uses none of them keeps the same build and the same
    check time; an object of the project with the same name wins.
  - **The kernel**: JSON (parser that keeps the numbers as written, traversal of the data of
    `@abaplint/runtime` by type, names of the members according to the mode), code pages, base64,
    gzip (zlib), hashing and HMAC (crypto), random seed, regular expressions (RegExp with `d` for
    the submatches, extended mode and POSIX classes translated), calendar and timestamps in
    tenths of a microsecond (BigInt), description of a data object for the RTTS. The RTTS are
    built in ABAP, one level at a time: `ASSIGN COMPONENT` for the structures,
    `CREATE DATA … LIKE LINE OF` for the tables.
  - **Numbering**: intervals of `rapt/number-ranges.json` (diagnostic NR001), inserted by
    `db/schema.sql` without touching the current number; table `rapt_number_range`, written in the
    LUW (the LUWs are serialized: no conflict). An interval that is not configured starts at 1, to
    develop without configuration.
  - **Application log**: tables `rapt_application_log` and `rapt_application_log_item`, in the
    LUW; read by filter.
  - **Tables**: generated only when the code uses `cl_numberrange_runtime` or `cl_bali_*`
    (`model.services`), so as not to change the schema of the other applications.
  - **Global types**: `string_table`, `xstring_table`, `match_result(_tab)`,
    `submatch_result(_tab)` as DDIC objects (TABL, TTYP), and an `ABAP` type pool
    (`abap_compdescr_tab`, `abap_component_tab`…), which the analysis of abaplint resolves.
  - **Class constructors**: they run when the modules are loaded, before the kernel; those of the
    utilities therefore do not call `ZRAP_EML` (`cl_abap_char_utilities` writes its control
    characters as literals).
- **Tests**: `runtime/test/utilities.test.ts` runs a self-test written in ABAP in a behavior pool
  (`test/utilities/selftest.abap`: more than seventy checks on all the classes, including the
  reference values of SHA-256, MD5 and HMAC), draws numbers until an interval is exhausted and
  writes then reads a log. `compiler/test/utilities.test.ts` covers the closure, the check of all
  the classes and `rapt/number-ranges.json`.

## D41 — Background processing (bgPF) and e-mail

- **Context**: `cl_bgmc_process_factory` and `cl_bcs_mail_message` are commonly used in RAP BOs
  (deferred work after the save, notifications). Both rely on the LUW: the process only starts
  and the mail only leaves after the `COMMIT WORK`.
- **Decision**: the runtime keeps, for each LUW, the work to do after its commit
  (`LuwContext.afterCommit`). A rolled-back LUW forgets it; a committed LUW starts it after the
  response (`setImmediate`), each item in a LUW of its own, serialized with the others.
  - **bgPF**: `save_for_execution` writes the process (`rapt_background_process`, `NEW`) in the
    LUW and keeps the reference of the ABAP operation. The execution calls `execute` in a LUW
    marked "background": controlled (`if_bgmc_op_single`), the EML is saved at the end and ABAP
    SQL writes after `cl_abap_tx=>save( )`; uncontrolled, ABAP SQL always writes,
    `COMMIT ENTITIES` starts the save sequence (once) and `ROLLBACK ENTITIES` rolls back the LUW.
    Outside the background, `COMMIT ENTITIES` stays refused in a behavior pool. The final state
    (`SUCCESSFUL`, `ERRONEOUS` with the text of the exception) is written in a separate LUW, to
    survive the rollback of the one of the operation.
  - **Why in memory**: SAP serializes the operation object to run it later, elsewhere.
    Serializing an object of the abaplint runtime (references, nested objects) would require a
    general mechanism; the application being a single process, the reference is enough. Limit: a
    process not run at shutdown is not resumed.
  - **E-mail**: `send( )` composes the MIME message with nodemailer (MIT-0), keeps it in
    `rapt_mail` (`WAITING`), then sends it after the commit through the server of
    `MAIL_SMTP_URL` (`SENT` / `ERROR`). Without a server, the mail stays in the table (`STORED`)
    with its complete message: development needs no server. `MAIL_FROM` gives the default sender;
    both variables are in the `.env.example` of the applications that send mails.
  - **Tables**: generated only if the code uses `cl_bgmc_process_factory` or
    `cl_bcs_mail_message` (`model.services`, D40).
- **Tests**: `runtime/test/background.test.ts`: an action starts three processes (controlled
  with EML, uncontrolled with `COMMIT ENTITIES`, failing) and checks their states and effects;
  another sends a mail (HTML, copy, text and binary attachments), kept without a server, sent to
  a test SMTP server with `MAIL_SMTP_URL`, and nothing is sent when the LUW is rolled back.

## D42 — Writing only ABAP: tables as source, `rapt abapgit`, `rapt new`, initial data

- **Context**: an abapGit export requires, for each object, an XML metadata file, and the tables
  only exist as XML (DD02V, DD09L, DD03P). Writing these files by hand discourages a developer
  who wants to write their BO in VS Code without an SAP system.
- **Decision**:
  - **Tables as source**: `name.tabl.astabl`, with the syntax of the table editor of the ABAP
    Development Tools (`define table … { key client : abap.clnt not null; … }`, annotations
    `@EndUserText.label`, `@AbapCatalog.*`, `@Semantics.amount.currencyCode` /
    `@Semantics.quantity.unitOfMeasure` for the references, `include`, `define structure`).
    `loadProject` derives the abapGit XML from it in memory: the rest of the compiler only reads
    the XML, and the diagnostics of the tables carry the line of the field in the source. The
    source wins over an XML next to it. Foreign keys (`with foreign key`) are reported (TABL002)
    and not carried over.
  - **`rapt abapgit <src>`** writes what is missing for abapGit to import the repository into an
    SAP system: `.abapgit.xml` (which ignores `*.astabl`, unknown to abapGit),
    `package.devc.xml`, the XML of the tables written as source (regenerated each time), and the
    missing XML of the CDS entities (source type derived: view, projection, abstract entity,
    custom entity…), metadata extensions, access controls, BDEF, SRVD, classes and interfaces
    (description from `@EndUserText.label` or from the ABAP Doc short text). An existing XML is
    never changed. `--check` only reports what is missing (exit code 1), for the CI.
  - **`rapt new <src> <Entity> [--prefix ZRT] [--description …]`** writes a complete managed BO,
    activatable on SAP: table as source, root view and projection, metadata extension (List
    Report and Object Page), BDEF and projection, behavior pool (global authorization, one
    determination), SRVD and SRVB OData V4, `rapt/seed.json`, `.gitignore` (`.rapt/`,
    `node_modules/`), then the XML files of `rapt abapgit`. Existing files are never overwritten.
    Command *RAP: New business object* in the extension.
  - **Initial data**: `rapt/seed.json` (table → rows, field names of the dictionary, in lower
    case, without the client) and `rapt/seed.sql`, checked at compile time (SEED001, SEED002) and
    copied into `db/` of the application. With `SEED=auto` (default of `rapt dev`), the
    application loads them on its first start, when all its tables are empty: a missing UUID key
    is drawn at random, a NUMC receives its leading zeros. Without `SEED=auto` (in production by
    default), nothing is loaded.
- **Why not a "source-less" XML**: abapGit can only serialize tables as XML; the `.astabl` source
  is what an ADT developer already reads and writes, and the conversion to XML is deterministic.
  Keeping both files in the repository (the XML regenerated by `rapt abapgit`) allows the import
  into SAP without a tool.
- **Tests**: `compiler/test/authoring.test.ts` (the source of `zrt_booking` gives the same XML
  and the same model as the fixture; positioned errors; `rapt abapgit` recreates the XML files
  removed from the fixture identically; `rapt new` produces a BO that compiles without a
  diagnostic) and `runtime/test/seed.test.ts`.

## D43 — Custom entities (unmanaged query) and managed BO on a custom entity

- **Context**: the data of a BO sometimes comes from APIs, not tables. ABAP Cloud exposes it with
  a custom entity (`define custom entity`) whose query class
  (`@ObjectModel.query.implementedBy: 'ABAP:<class>'`, interface `if_rap_query_provider`)
  provides the rows.
- **Decision**:
  - **Custom entity** (activatable on SAP): the model keeps it without an SQL view, with its
    query class, its typed elements and its associations (`_X : association … to … on …`). The
    OData reads (collection, instance, navigation, `$count`, one-level `$expand`, to or from a
    custom entity) call `select` with the request of ABAP Cloud: filter as an ABAP SQL string
    (`get_as_sql_string`) and as ranges (`get_as_ranges`, `cx_rap_query_filter_no_range` when the
    filter does not fit), sorting, paging (`get_paging`), requested elements,
    `is_total_numb_of_rec_requested`, `is_data_requested`, search. `set_data` and
    `set_total_number_of_records` give the result back to the runtime (kernel
    `zrap_eml=>query_data`, `query_total`). As in SAP, the class applies the filter, the sorting
    and the paging itself; the runtime only guarantees the keys and the navigation conditions
    (extra rows dropped) and cuts the page at `$top`. The interfaces and classes of the query are
    written from their public signatures (D24).
  - **Managed BO with unmanaged save on a custom entity** (specific to Open RAP Runtime, warning
    BDEF027): the RAP runtime reads the instances (READ ENTITIES, existence check, ETag,
    associations) through the query class, with a filter on the keys, in the current LUW;
    `save_modified` writes the changes to the API. No database lock: the LUWs of the application
    are serialized. On SAP, the same need is handled by an unmanaged BO.
- **Why**: it is the ABAP Cloud way to read an API; the managed BO on the custom entity avoids
  writing by hand the transactional buffer of an unmanaged BO, at the price of an accepted and
  reported gap.
- **Tests**: fixture `fixtures/custom-entity` (products read from an "API" simulated by a table,
  reviews as constants); `runtime/test/custom-entity.test.ts` (ranges, sorting, paging, count,
  navigation, `$expand`, refused filter, creation, duplicate, validation, change, deletion) and
  `compiler/test/custom-entity.test.ts`.

## D44 — SAP standard views (I_Currency…) and value helps

- **Context**: on SAP (ABAP Cloud as well as S/4HANA), the released CDS views `I_Currency`,
  `I_UnitOfMeasure`, `I_Country`, `I_Language` and their text views exist in every system, with
  content delivered and maintained by SAP (ISO currencies, units, countries, languages). A RAP BO
  uses them for its value helps (`@Consumption.valueHelpDefinition`) and its associations.
  Without them, a source activatable on SAP failed here (CDS005) and the value help was ignored.
- **Decision**:
  - **Standard views**: a source of the project that names one of these views without defining
    it receives it, with its text view (`_Text`, category `#TEXT`) and its tables
    (`rapt_currency`, `rapt_currencyt`, `rapt_uom`, `rapt_uomt`, `rapt_country`,
    `rapt_countryt`, `rapt_language`, `rapt_languaget`). The elements have the SAP names; the
    tables are specific to Open RAP Runtime (ABAP Cloud code does not read the SAP tables). A view
    defined by the project wins. The files are virtual (`<standard>/…`): `rapt abapgit` never
    writes them.
  - **Reference data**: ISO 4217 currencies (with their decimals), ISO 3166 countries
    (three-letter code, currency, EU membership), common units (SAP code, ISO code, dimension),
    languages (one-character SAP key, ISO code); texts in English. `db/schema.sql` inserts them
    (`ON CONFLICT DO NOTHING`): a row added or changed by the application stays. The standard
    tables do not count for "all the tables are empty" of the initial data (D42).
  - **Value helps**: as in RAP, the entity of a value help and its text view are exposed
    implicitly by the service, read-only, without a page in the UI. `$metadata` carries
    `Common.ValueList` (`CollectionPath`, `InOut` parameter, `DisplayOnly` columns). The UI opens
    a selection dialog (search on the text columns and on the descriptions) from the fields of the
    Object Page and the filters of the List Report.
- **Answer to the question "must the currencies be maintained as on SAP BAIP?"**: on SAP BAIP, the content
  of these views is delivered by SAP and is not to be entered; here it is delivered with
  Open RAP Runtime the same way. The other released views useful next: `I_Region`,
  `I_CalendarDate` (calendar), `I_Timezone`, `I_BusinessUserBasic` (users, to link to the IdP),
  `I_ExchangeRate` (exchange rates, to link to a source of rates).
- **Views added afterwards**: `I_Region` and `I_RegionText` (regions of the United States,
  Canada, Germany and Australia), `I_CalendarDate` (calendar from 1990 to 2060 computed by
  `generate_series`: year, quarter, month, ISO week, day of the week), `I_TimeZone` and
  `I_TimeZoneText` (common IANA time zones), `I_BusinessUserBasic` (a user of the IdP is recorded
  in it on each authenticated request: identifier, name, e-mail) and `I_ExchangeRate` (empty
  table `rapt_exchrate`: the rates are data of the application). A service definition that
  exposes a standard view receives it too.
- **Tests**: `compiler/test/standard.test.ts`, `runtime/test/standard-views.test.ts` (read,
  texts, read-only, value help in the browser, calendar, users).

## D45 — `standard` and `enhanced` modes

- **Decision**: `rapt/config.json` (`{ "mode": "enhanced" }`) or `--mode` chooses the mode of
  the project. `standard` (default): the sources behave as on SAP and what SAP refuses is
  refused; a project that builds in this mode imports and activates on SAP. `enhanced`: the
  extensions of Open RAP Runtime, which do not exist on SAP:
  - managed BO with unmanaged save on a custom entity (D43): error BDEF027 in `standard`,
    information in `enhanced`;
  - `field ( mandatory )` checked on save without a validation: each created or changed instance
    with an initial mandatory field fails, with one message per field (`%element`). In
    `standard`, as in RAP (D20), only `mandatory : create` is checked.
- **Why a file**: the mode is a property of the project, versioned with its sources; the CLI,
  `rapt dev` and the VS Code extension (command *Choose the project mode*) read it.
- **Tests**: `compiler/test/config.test.ts`, `runtime/test/custom-entity.test.ts`.

## D46 — `rapt generate`: one object at a time, derived from the existing objects

- **Decision**: `rapt generate <src> <type> <name> [--from X] [--for Y] [--expose A,B] [--root]`
  writes an object with the file names of abapGit, then its XML: table, view (from a table,
  elements in CamelCase, administrative annotations), projection (associations redirected by the
  same renaming: `ZC_Travel ← ZR_Travel` gives `ZC_Booking`), metadata extension, access control,
  BDEF (managed with its compositions: locks, authorizations and ETag of the children, UUID
  numbering, read-only administrative fields, mapping; or projection BDEF), behavior pool (one
  handler per entity, global authorization), abstract entity, custom entity and its query class,
  class, interface, service definition and binding. An existing file is never overwritten.
- **Why**: the creation wizards of ADT derive an object from the previous one; `rapt new` writes
  a whole BO, `rapt generate` accompanies the construction step by step.
- **VS Code**: *New RAP object…* (type, source object picked in a list, proposed name).
- **Tests**: `compiler/test/generate.test.ts` (a complete BO built command by command, without a
  diagnostic), `vscode/test/rapt.test.ts`.

## D47 — MCP server of the service

- **Decision**: `rapt mcp <src>` writes `rapt/mcp.json`, one tool per operation of the service
  (`<Set>_list`, `_get`, `_create`, `_update`, `_delete`, `_create<_Composition>`, `_<action>`),
  each with a description to complete to explain to an agent what the tool does and when to use
  it; `false` removes a tool. Running the command again keeps the written descriptions, adds the
  new tools and removes those the service no longer has. The application built with this file
  serves the tools on `/mcp` (Model Context Protocol, "Streamable HTTP" transport, JSON
  responses, without an SSE stream).
- **Execution**: each call is an OData request run by the service, for the user of the MCP
  request: authorizations, DCL, feature control, validations and messages are those of the
  OData. The errors of the BO come back as text (`isError`), the result as `structuredContent`.
- **Authentication**: bearer token (OIDC) or development user; never the session cookie of the
  browser (a web page could otherwise call the tools on behalf of the user).
- **Tests**: `compiler/test/mcp.test.ts`, `runtime/test/mcp.test.ts` (protocol, read, write with
  messages, actions, create by composition).

## D48 — Spaces and pages of the launchpad

- **Decision**: `launchpad.json` accepts `spaces` (title, roles) → `pages` → `sections` of tiles,
  like the SAP Fiori launchpad in spaces mode. A user sees the spaces of their roles as tabs, the
  pages of a space in a list; the last space is remembered (local storage of the browser); the
  search covers all the spaces. A file with `groups` only gives a space of one page. `groups` of
  the model stays the list of all the sections (intents, search).
- **Tests**: `compiler/test/launchpad.test.ts`, `runtime/test/launchpad-ui.test.ts`.

## D49 — Development launchpad and documentation application

- **Decision**: `rapt dev` serves at `/` a development launchpad: the application (with the
  number of instances of its list), the documentation of Open RAP Runtime, the `$metadata` and,
  with `rapt/mcp.json`, the MCP server. The application and the documentation show the shell bar
  there. The documentation is an OpenUI5 application (list of the pages, search, links between
  pages) whose pages are rendered from the Markdown of the repository at build time (our own
  renderer, without a dependency); it is copied next to the compiler (`packages/compiler/docs`)
  so that the packaged rapt (npm, VS Code extension) has it too. None of this is in
  `rapt build`: it is a development tool.
- **Tests**: `compiler/test/docs.test.ts`, `compiler/test/dev.test.ts`.

## D50 — Deployment outside localhost

- **Decision**: the generated application and launchpad deploy as is anywhere Node.js 22 or a
  container runs. In addition to the Dockerfile, they have a Cloud Foundry `manifest.yml` (SAP
  SAP BAIP) and a `.cfignore`. The runtime reads the environment of Cloud Foundry: `PUBLIC_URL` from
  the route (`VCAP_APPLICATION`), `DATABASE_URL` and `DATABASE_CA` from a bound PostgreSQL
  service (`VCAP_SERVICES`); a variable given explicitly wins. `DATABASE_CA` gives the
  certificate of the PostgreSQL server (verified TLS connection). `rapt dev --host 0.0.0.0` opens
  the development server to the network. Guide: [DEPLOYMENT.md](DEPLOYMENT.md).
- **Tests**: `runtime/test/platform.test.ts`, `compiler/test/app-scaffold.test.ts`.

## D51 — UI: filter bar, user variants, refresh

- **Filter bar**: the *Go*, *Clear* and *Adapt Filters* buttons are aligned with the fields. Each
  filter accepts conditions as in SAP Fiori (`=x`, `!=x`, `>x`, `>=x`, `<x`, `<=x`, `a...b`,
  `*x*`, `x*`, `*x`; a single value: "contains" for a text, "equal" otherwise), several per field
  (tokens: included values combined with OR, exclusions with AND); a string of digits (NUMC) is
  entered without its leading zeros; dates as ranges, date-times by whole days (UTC). *Adapt
  Filters* adds the columns of the list as filters. The "Filtered By" summary shows when the
  header is collapsed.
- **Variants**: `sap.m.VariantManagement` (OpenUI5): filters, visible filters, visible columns
  and sorting (*table settings*) saved per user by the service (`$variants?page=…`, table
  `rapt_ui_variant` created on first use), default variant, favorites, renaming and deletion; in
  the local storage of the browser when the service does not keep them.
- **Refresh**: the list reloads when you come back to it after a change saved on an Object Page
  (deletion, save, action); the title of the table gives the number of rows.
- **Object Page**: breadcrumbs to the list; unsaved changes are discarded (with a confirmation)
  when leaving the page, and are no longer sent with the next save.
- **Tests**: `compiler/test/ui.test.ts` (conditions), `runtime/test/ui.test.ts` (in the browser).

## D52 — `$apply`: aggregation in the OData runtime

- **Context**: the Analytical List Page and the Overview Page (D53) need totals and groups;
  Fiori Elements requests them with `$apply` (OData Data Aggregation).
- **Decision**: the runtime reads `$apply` with `filter(…)`, then a `groupby((P,…))`,
  `groupby((P,…),aggregate(…))` or `aggregate(…)` transformation; methods `sum`, `min`, `max`,
  `average`, `countdistinct` and `$count as Alias`. The SQL query is a `GROUP BY` on the view of
  the entity, with the access controls (DCL) of the user; `$orderby` on the dimensions and the
  aliases, `$top`, `$skip`, `$count`. The other transformations (`topcount`, `compute`, a
  transformation after the grouping…) answer 501.
- **Why**: it is the part of OData Data Aggregation the floorplans use; the rest requires the
  `@Aggregation` annotation transactional BOs do not have.
- **Tests**: `runtime/test/odata-apply.test.ts`.

## D53 — Floorplans: Worklist, Analytical List Page, Overview Page, Form entry

- **Context**: Fiori Elements chooses the floorplan in the descriptor of the application; the
  RAP sources say nothing about it. The floorplan is therefore a setting of the project.
- **Decision**: `ui` of `rapt/config.json`:
  `{ "floorplans": { "<EntitySet>": "listReport" | "worklist" | "analyticalListPage" | "formEntry" },
  "overview": { "title": "…", "cards": [ … ] } }`.
  - *Worklist*: list without a filter bar, one tab per qualified `@UI.selectionVariant` of the
    entity, with the number of instances of each tab;
  - *Analytical List Page*: the first `@UI.chart` of the entity (dimension, measures, `#COLUMN`,
    `#BAR`, `#LINE`, `#PIE`, `#DONUT`) above the table, read with `$apply` (D52); a value chosen
    in the chart filters the table; chart view, table view or both;
  - *Form entry*: the Object Page for creation only; after the save, a new empty form;
  - *Overview Page*: home page of cards (`kpi`: aggregate of a measure or count; `list`,
    `table`: filtered and sorted instances; `chart`: a `@UI.chart`), each card opens the list or
    the instance.
  The chart is our own OpenUI5 control in SVG (`sap.viz` only exists in SAPUI5).
- **Why**: the same annotations as Fiori Elements (`UI.chart`, `UI.selectionVariant`), without a
  proprietary library; a checked setting (CFG003) rather than a descriptor to write.
- **Tests**: `compiler/test/config.test.ts`, `compiler/test/ui.test.ts`,
  `runtime/test/ui-floorplans.test.ts` (browser).

## D54 — Draft (`with draft`)

- **Context**: draft is the standard way to edit in Fiori Elements V4; a managed RAP BO declares
  it with `with draft;` and one `draft table` per entity.
- **Decision**:
  - **BDEF**: `with draft`, `draft table`, `total etag`, `draft action Edit`, `Activate
    optimized`, `Discard`, `Resume`, `draft determine action Prepare`; an entity without a
    `draft table`: BDEF028.
  - **Database**: one draft table per entity (the elements of the entity, `DraftUUID`,
    `HasActiveEntity`, dates of the draft) and `rapt_draft_admin` (user, creation, last change);
    a `<projection>_all` view combines active instances and drafts.
  - **OData**: `IsActiveEntity` key, properties `HasActiveEntity`, `HasDraftEntity`, navigation
    `DraftAdministrativeData`, actions `Edit`, `Activate`, `Prepare`, `Resume`, `Discard`,
    `Common.DraftRoot` / `DraftNode`. A user only reads their own drafts.
  - **Runtime**: creation, change and deletion in the draft without determinations nor
    validations; `Edit` copies the instance and its compositions (one draft per instance,
    exclusive lock of 15 minutes as SAP); `Activate` replays the draft in the managed runtime in
    the LUW of the request (determinations, validations, saver), keys kept, then deletes the
    draft; an active instance that has a draft cannot be changed directly (409).
  - **UI**: Create opens a draft, each field is saved in it when leaving it, Save activates,
    Cancel and *Discard Draft* discard; the list shows the editing status.
- **Why**: the observable behavior of SAP (URLs, keys, actions, lock) so that the sources and the
  clients stay those of an SAP system.
- **Tests**: `runtime/test/draft.test.ts`, `runtime/test/ui-draft.test.ts` (browser),
  `compiler/test/ir.test.ts` (BDEF028).

## D55 — Table entities, CDS simple types and enumerated types

- **Context**: recent ABAP Cloud adds CDS table entities (`define table entity`: a table and its
  entity in one object, persistence of a RAP BO) and CDS types (`define type`, DRTY objects):
  simple types and enumerated types (`enum`). SAP does not expose enumerated types in RAP OData
  services ("Development Constraints" of RAP).
- **Decision**:
  - **CDS types** (`<name>.drty.acds`, read by Open RAP Runtime: abaplint knows the object without
    parsing it): a simple type is worth its base type (built-in type, data element or another CDS
    type), with its label; an enumerated type has a base type (`abap.int1`, `int2`, `int4`,
    `char(1..8)`, `numc(1..8)`), exactly one `initial` constant, unique constants and values
    (TYPE001 to TYPE003). A type typed by an enumerated type takes its constants. They type the
    elements of the table entities, of the abstract and custom entities.
  - **Table entity**: a table with the same name (elements in lower case; `NOT NULL` unless
    `null`; keys first; `abap.string` declared `null`, CDS019-CDS020) and a view entity on this
    table. A managed BDEF on the table entity does not write `persistent table`: the table entity
    is its persistence. Views and projections read it as an entity; the ABAP SQL of the behavior
    pool reads and writes its table.
  - **Enumerated values**: stored in the database with their base value. In the behavior pool,
    the type is given to the transpiler as a data element of its base type and each
    `type-constant` constant becomes the literal of its value (same line, same meaning).
  - **OData**: in `standard` mode, an enumerated element in an exposed entity is an error
    (CDS021), as on SAP. In `enhanced` mode, it becomes an `EnumType` of the `$metadata`: members
    named like the constants, integer value (the base value when it is an integer, the position
    otherwise), label as `Core.Description`. The JSON carries the name of the member
    (`"Status": "OPEN"`); `$filter` accepts `Status eq 'OPEN'`, `Ns.Type'OPEN'` and the integer
    value; a value outside the type is refused (400). The UI shows the labels and offers a choice
    list (OpenUI5 cannot write enumeration literals: the filter goes through `$filter`).
  - `rapt generate tableentity|type|enum`, DDLS of type `T` for `rapt abapgit`. A CDS type is an
    object in the AFF format of abapGit (SAP/abap-file-formats repository): the source
    `<name>.drty.acds` and its metadata `<name>.drty.json` (`formatVersion`, description,
    language), written by `rapt abapgit` (`.drty.asdrty` is still read).
- **Why**: the table entity is a complete BO in two files; enumerated types give named values to
  the API without changing the storage. The `standard` mode stays activatable on SAP, the
  exposure as an enumeration is an extension (D45).
- **Tests**: `compiler/test/table-entity.test.ts`, `runtime/test/table-entity.test.ts` (OData,
  ABAP, browser), fixture `fixtures/table-entity`.

## D56 — Value helps: bindings, validation, fixed values, action parameters

- **Context**: D44 gave the simple value help (`entity: { name, element }`); RAP BOs also use
  `additionalBinding`, `useForValidation` and drop-down lists.
- **Decision**:
  - `additionalBinding: [{ localElement, element, usage }]`: `#FILTER` restricts the list by the
    local value (`Common.ValueListParameterIn`), `#RESULT` copies the element of the chosen row
    into the local element (`ValueListParameterOut`), without a usage both (`InOut`);
  - `useForValidation: true`: `Common.ValueListForValidation`; the UI reports an entered value
    missing from the list (error state of the field);
  - `@ObjectModel.resultSet.sizeCategory: #XS` on the entity of the value help:
    `Common.ValueListWithFixedValues`, and a drop-down list (value and description) in the UI;
  - the action parameters (abstract entity) have their value help in the dialog, if its entity is
    exposed by the service (as in RAP, which does not add it implicitly).
- **Why**: they are the value help forms of common RAP BOs, and Fiori Elements interprets them
  from the `$metadata`.
- **Tests**: `compiler/test/table-entity.test.ts` (CSDL), `runtime/test/table-entity.test.ts`
  (drop-down list that fills the currency, validation, in the browser),
  `runtime/test/standard-views.test.ts`.

## D57 — Display annotations: criticality, texts, header, links, filters

- **Context**: the generated UI followed the structure annotations (`lineItem`,
  `identification`, `facet`…) but not the common display annotations of RAP BOs; the complete
  table is in [ANNOTATIONS.md](ANNOTATIONS.md).
- **Decision**:
  - `criticality` (line item, identification, data point): colored `ObjectStatus` or
    `ObjectNumber` (1 negative, 2 critical, 3 positive);
  - `@ObjectModel.text.element` + `@UI.textArrangement`: "Text (ID)" (default, as in Fiori
    Elements), "ID (Text)", text only, separate;
  - `@UI.dataPoint` (`UI.DataPoint`, qualified by its `qualifier` or the name of the element) and
    `@UI.facet` purpose `#HEADER` (`#DATAPOINT_REFERENCE`, `#FIELDGROUP_REFERENCE`): header of
    the Object Page, progress bar (`#PROGRESS`, `targetValue`), rating (`#RATING`), number;
  - `@UI.multiLineText`: text area; `@Semantics.email.address`, `@Semantics.telephone.type`:
    `mailto:` / `tel:` links (`Communication` vocabulary); `#WITH_URL` line item: link;
  - `@Consumption.filter.defaultValue` (initial filter, applied by the standard variant),
    `mandatory` (mandatory filter, `FilterRestrictions`), `selectionType` /
    `multipleSelections` (one value);
  - `@Consumption.hidden`: element not exposed, except a key or the element of an association.
  - Fix: `@UI.facet: […]` then `@UI: { … }` on the same element keep both (the second
    annotation replaced the first one).
- **Why**: they are the annotations the SAP examples (RAP100, Flight) use on each BO; they change
  what the user sees without changing the BO.
- **Tests**: `compiler/test/table-entity.test.ts` (CSDL), `runtime/test/table-entity.test.ts`
  (browser), fixture `fixtures/table-entity`.

## D58 — Draft UI as in Fiori Elements

- **Context**: the first draft UI (D54) edited and activated, but without the landmarks of Fiori
  Elements: the list showed the active instance even when the user had a draft, without an
  editing status filter nor a saving indicator.
- **Decision**:
  - **List Report**: *Editing Status* filter (*All*, *Own Draft*, *Locked by Another User*,
    *No Changes*); *All* shows the drafts of the user instead of their active instances
    (`IsActiveEntity eq false or HasDraftEntity eq false or
    DraftAdministrativeData/InProcessByUser ne '<user>'`, like `SiblingEntity` at SAP); *Draft*
    and *Locked by X* markers (`ObjectMarker`). The active instance points to the administrative
    data of its draft (`DraftUUID`), as at SAP.
  - **Object Page**: *Draft* marker in the header, *Locked by X* on an instance another user is
    editing, `DraftIndicator` in the footer ("Saving draft…", "Draft updated"); *Discard Draft*
    asks "Discard all changes?"; leaving the page in draft offers *Keep Draft* / *Discard Draft*
    (the draft stays in the list).
  - The current user is given to the UI by `$permissions` (`$user`).
- **Why**: a Fiori Elements user finds the same gestures; no SAP library (OpenUI5 controls
  `ObjectMarker`, `DraftIndicator`).
- **Tests**: `runtime/test/ui-draft.test.ts` (browser).

## D59 — Collaborative draft

- **Context**: `with collaborative draft;` and `draft action Share;` (ABAP Cloud) let several
  users edit the same draft; the users invited with `Share` or who join the draft change it,
  activate it or discard it.
- **Decision**:
  - BDEF: `with collaborative draft;` in the header, `draft action Share;` mandatory (BDEF029),
    `use action Share;` in the projection.
  - Database: `rapt_draft_user` (draft, user, role `O` owner / `E` editor).
  - OData: action `Share(Users: Collection(DraftAdministrativeUserInput{UserID, UserAccessRole}),
    ShareAll)`, `Common.DraftRoot/ShareAction`, entity `DraftAdministrativeUser` (navigation
    `DraftAdministrativeData/DraftAdministrativeUser`).
  - Runtime: the creator is the owner; `Edit` of an instance whose draft another user has makes
    the user join the draft (instead of 409); every user of the draft reads it, changes it,
    activates it, discards it; the others receive 409 / 404 as for an exclusive draft.
  - UI: in draft, the users (avatars) and *Invite* (`Share`); the page reads the draft again
    every 5 seconds to show the changes of the others.
- **Why**: the behavior of SAP (actions, entities, annotation) so that Fiori Elements and the
  OData clients find their way; the periodic refresh replaces the WebSockets (ABAP Channels) of
  SAP.
- **Tests**: `runtime/test/draft-collaborative.test.ts` (OData, browser, BDEF029).

## D60 — Web APIs: OData V4 - Web API binding, OAuth 2.0 (client credentials, PKCE)

- **Context**: a RAP service is also exposed as an API for other systems (*OData V4 - Web API*
  binding). The callers authenticate with OAuth 2.0: *client credentials* (machine to machine)
  or *authorization code* with PKCE (application on behalf of a user).
- **Decision**:
  - **Binding**: `BINDING_TYPE_CATEGORY` 1 of the SRVB, or `--binding-type webapi`, or
    `rapt generate binding … --binding-type webapi`. As at SAP: no `UI.*` annotation, nor value
    help, nor side effects, nor feature control (`__EntityControl`…) in the service (the checks
    are still applied by the runtime); no generated UI; a draft BO only exposes its active
    instances (direct writes, without `IsActiveEntity`).
  - **Production** (`AUTH_MODE=oidc`): the service accepts the tokens of the IdP (Keycloak, SAP
    Cloud Identity Services, Entra ID…) obtained with either flow; a *client credentials* token
    without `preferred_username` designates its client (`client_id`) as a technical user; its
    roles can come from `scope` (`OIDC_ROLES_CLAIM=scope`). The browser sessions already used the
    PKCE flow.
  - **Development**: `rapt dev` (and an application started with `AUTH_MODE=none` and
    `DEV_OAUTH=on`) serves a development authorization server under `/oauth`: OIDC discovery,
    JWKS, `/oauth/token` (`client_credentials` with `rapt-client` / `rapt-secret`,
    `authorization_code` with S256 PKCE verification), `/oauth/authorize` (page to choose the user
    and their roles); configurable clients (`DEV_OAUTH_CLIENTS`). Its tokens (RS256, key generated
    on start) give a development user.
- **Why**: test an API exactly as its clients will call it (Postman, Bruno, another system)
  without installing an IdP; in production, the IdP stays the only source of tokens.
- **Tests**: `runtime/test/web-api.test.ts` (binding, client credentials, PKCE),
  `runtime/test/auth.test.ts` (client token).

## D61 — Guided creation of the objects, floorplan, CLI / extension parity

- **Context**: ADT guides the creation of an object (*New ABAP Repository Object*: types by
  category, description, reference object); the extension only offered a series of quick picks,
  and the floorplan of the UI could only be chosen by editing `rapt/config.json`.
- **Decision**:
  - **Catalog**: `authoring/catalog.ts` describes each object type (category, label,
    description, files, length of the name, fields: source object, exposed entities, binding type,
    built-in type); `rapt generate <src> --json` without a type returns it. The extension builds
    its wizard from it: the CLI stays the only source.
  - **Wizard** (*New RAP object* webview): filter, types by category, form of the type (the
    objects of the project offered as source), *Create* runs `rapt generate` (or `rapt new` for a
    complete BO) and opens the file. New types: data element and domain (`--type`).
  - ***RAP Objects* view**: the objects of the project grouped like the project explorer of ADT.
  - **Floorplan**: `rapt floorplan <src> [<EntitySet> <floorplan>]` reads and writes
    `ui.floorplans` of `rapt/config.json`; the VS Code command describes each floorplan (use,
    required annotations).
  - **Parity**: each command of the CLI has its VS Code command (`check`, `ir`, `build`,
    `launchpad`, `dev`, `new`, `abapgit`, `mcp`, `generate`, `floorplan`).
- **Why**: an ABAP developer finds the gestures of ADT; the choice of the floorplan becomes
  explicit and documented at the moment it is made.
- **Tests**: `vscode/test/rapt.test.ts` (catalog, arguments of the wizard, `rapt floorplan`,
  groups), wizard checked in Chromium.

## D62 — Website of the project and download of the extension

- **Decision**: `site/` (static HTML and CSS, without a dependency nor a build tool) presents the
  project; the `site.yml` workflow publishes it on GitHub Pages with the screenshots of
  `docs/images` and the `.vsix` built from the same commit (*Download* button). The tagged
  versions are still published by `release.yml` (GitHub Release, Marketplace and Open VSX when
  their tokens are configured). To enable once: *Settings → Pages → Source: GitHub Actions*.
- **Why**: one address to share, always up to date, without a server to maintain.
- **Tests**: rendering checked in Chromium (desktop, mobile without horizontal scrolling, dark
  mode).

## D63 — English everywhere; documentation pages on the website

- **Context**: the project was documented in French, and the website linked to pages of the
  GitHub repository, which is private: visitors could not read the guide.
- **Decision**:
  - **English**: documentation, website, VS Code extension (commands, wizard, settings), object
    and floorplan catalog, messages and comments are in English (AGENTS.md rule 8). The documents
    with French names were renamed (`DEPLOYMENT.md`, `UTILITIES.md`, `REMOTE_APIS.md`).
  - **Documentation on the website**: `scripts/build-site.mjs` renders each Markdown document of
    the documentation app (same list and order as `rapt dev`, D49) into a static page
    `docs/<name>.html` of the website, with the Markdown renderer of the compiler, a navigation
    between the pages and the style of the website. Links between documents point to the rendered
    pages; links to files of the repository that are not published (sources, fixtures) are shown
    as plain text. The `site.yml` workflow runs the script after `pnpm build`. The website no
    longer links to GitHub.
- **Why**: a private repository cannot be the documentation of a public website; rendering from
  the same Markdown keeps a single source, already shown in `rapt dev`.
- **Tests**: `compiler/test/docs.test.ts` (rendering of the links for the website), website
  checked in Chromium (pages, navigation, mobile, dark mode).

## D64 — rapt for AI coding agents: `rapt agent`, `rapt` in the terminals of VS Code

- **Context**: AI agents (GitHub Copilot in agent mode, Claude Code, Cursor…) write more and more
  of the RAP sources. With a shell, they can run `rapt check --json`; but in VS Code `rapt` was
  only inside the extension (not on the PATH), and the documentation of Open RAP Runtime (codes,
  annotations, known gaps and their workarounds) is not in the project of the user, so an agent
  could not find it. Also, the `.vsix` lost this documentation: the staging of the extension
  removed the `docs` folders and the `.md` files of the packages, and the documentation app of
  `rapt dev` was empty when started from the extension.
- **Decision**:
  - **`rapt agent [<workspace>]`**: an MCP server over stdio (newline-delimited JSON-RPC) with the
    tools `rapt_projects`, `rapt_check` (diagnostics, without writing), `rapt_object_types` (the
    catalog of D61), `rapt_generate`, `rapt_new_business_object`, `rapt_floorplan`,
    `rapt_abapgit`, `rapt_docs_search` (sections of the documentation by relevance) and
    `rapt_docs_read` (a page or a section, as Markdown), and instructions given on
    `initialize` (check after each change, standard mode, read the documentation). The paths are
    relative to the workspace; a path outside it is refused. The project is given, or the only
    one of the workspace. Distinct from `rapt mcp` (D47), the MCP server of a *service*.
  - **VS Code**: the extension registers `rapt agent` for the agent mode of VS Code
    (`vscode.lm.registerMcpServerDefinitionProvider`, contribution `mcpServerDefinitionProviders`,
    one server per workspace folder, setting `rapt.agent.enabled`); and it puts `rapt` on the
    PATH of its integrated terminals (`environmentVariableCollection`): shims `rapt` (sh) and
    `rapt.cmd` (Windows) in the storage of the extension start the CLI the extension uses, with
    the Node.js of VS Code (setting `rapt.terminal.addToPath`). An agent of the terminal (Claude
    Code) then runs `rapt` or `claude mcp add rapt -- rapt agent .` without installing anything.
  - **Documentation in the `.vsix`**: the staging keeps `@open-rap/compiler/docs` and fails
    when it is missing; the documentation app shows "Documentation not found" instead of an empty
    list if the documentation is ever missing.
- **Why an MCP server and not only the CLI**: the CLI with `--json` and the AGENTS.md of the
  project are enough for an agent with a shell; the MCP server adds what the CLI does not give:
  discovery without configuration in VS Code, typed inputs (the catalog of the objects as enums),
  and the documentation of Open RAP Runtime, searchable, wherever the extension or the npm package
  is installed. It reuses the functions of the CLI: one engine (D39).
- **Tests**: `compiler/test/agent.test.ts` (protocol, business object created, checked, object
  generated, floorplan, abapGit, paths outside the workspace, several projects, documentation,
  stdio of the built CLI), `vscode/test/rapt.test.ts` (shims run `rapt check` through the PATH,
  server definitions), `compiler/test/docs.test.ts` (empty documentation); `.vsix` built and its
  `rapt dev` checked to serve the 14 documentation pages.

## D65 — npm package `open-rap-runtime`

- **Context**: outside VS Code (CI pipelines, a terminal agent, another editor), rapt needed a
  clone of the repository.
- **Decision**: the package `open-rap-runtime` (`packages/cli`) gives the `rapt` command
  (`npm install -g open-rap-runtime`, `npx open-rap-runtime check .`, or a `devDependency` of the
  project and `npx rapt …`). It depends on `@open-rap/compiler` and
  `@open-rap/runtime` and on what `rapt dev` serves (OpenUI5, PGlite, less-openui5, at the
  versions of the runtime, checked by a test), like the `rapt/` of the extension (D39). Its
  `dist/rapt.js` calls `main` of `@open-rap/compiler/cli` (new export); `cli.js` runs
  itself only when it is the program (`isEntryPoint`: real paths compared, symbolic links and
  Windows paths included), so the command runs once. The compiler no longer declares a `bin`:
  one package gives `rapt`. `COMPILER_VERSION` is read from the `package.json` of the compiler.
  Each package has a README for npm; `@open-rap/model`, `compiler` and `runtime` are also
  usable as libraries.
- **Release**: the `npm` job of `release.yml` sets the version of the tag on the four packages,
  builds them, packs them (`pnpm pack`), installs the archives with npm in an empty folder and
  runs `rapt --help`, `rapt check` and `rapt build` of the fixture; then, when the secret
  `NPM_TOKEN` is set, publishes them (`workspace:*` becomes the version of the tag). npm
  provenance is added when the repository is public. Once: create the `open-rap-runtime`
  organization on npmjs.com and the `NPM_TOKEN` secret ([DEPLOYMENT.md](DEPLOYMENT.md)).
  *Since D77 and D78: the version is the committed one, and npm trusts the workflow by trusted
  publishing, without `NPM_TOKEN`.* The name
  `rapt` is taken on npm, hence `open-rap-runtime`.
- **Why**: the same CLI everywhere; CI can check RAP sources without VS Code; a terminal agent
  can install it in one command.
- **Note**: publishing makes the compiled code public on npm, as the `.vsix` of the website
  already does.
- **Tests**: `cli/test/package.test.ts` (dependencies, a single run), `cli/test/cli.test.ts`
  (`rapt check`, `rapt agent` in the help), `compiler/test/cli.test.ts` (`isEntryPoint`); the four
  packages packed and installed with npm in an empty folder: `rapt check`, `rapt dev` (UI,
  OpenUI5, OData, documentation) work; `pnpm publish --dry-run`.

## D66 — Menus of the extension: two ways to create, greyed-out commands, required floorplan

- **Context**: the right click of the explorer showed three creation entries (*New business
  object*, *New RAP object (wizard)…*, *New RAP object… (table, view…)*), all the commands were
  active even outside a project, and the application was generated as a List Report without the
  floorplan having been chosen.
- **Decision**:
  - **Create**: two entries. *New complete business object…* (`rapt new`, possible in an empty
    folder) builds the whole BO; *New RAP object…* (the wizard, D61) creates object by object.
    The quick picks of D46 (`rapt.generate`) stay a command, outside the menus and the palette.
  - **Groups** of the menu: create, project (check, abapGit), application (floorplan, rapt dev,
    build); the *RAP Objects* view offers the same on a project, and a *New complete business
    object* button when the workspace has no project.
  - **Greyed out**: the extension computes the folders of the projects (`rapt.projects`) and
    those of the projects that have a service definition (`rapt.apps`) from the sources of the
    workspace, updated when a file is created or deleted. The commands have an `enablement`:
    `resourcePath in rapt.projects` (or `rapt.apps`) in the explorer, a project (or a service) in
    the workspace elsewhere; *Stop* and *Open the application* when rapt dev runs.
  - **Required floorplan**: *Build the application…* and *Start rapt dev* ask for the floorplan
    of each root entity set that has none; cancelling writes nothing and builds nothing.
    `rapt floorplan --json` gives `chosen` per entity set, and `rapt floorplan . Set listReport`
    writes the List Report in `rapt/config.json` (instead of removing it) to keep the choice. The
    CLI keeps the List Report as the default.
- **Why**: one way to do each gesture, an impossible command is not offered, and the floorplan is
  a design choice of the application, not a default one suffers.
- **Tests**: `vscode/test/rapt.test.ts` (folders of the projects and of the applications,
  `chosen`, List Report kept).

## D67 — Expressions in the elements of the CDS views

- **Context**: a calculated element of the select list (`CASE`, `CAST`, calculation, function,
  literal) was refused (CDS002), while RAP views often have some (status text, total amount,
  duration).
- **Decision**: the adapter turns the expression parsed by abaplint into a tree; the IR resolves
  and types it (`FieldModel.expression` instead of `column`); the SQL generator translates it to
  PostgreSQL in the view (`CAST(… AS type)` around the result, for a stable column type).
  - **Supported**: literals (string, integer, decimal, `abap.xxx'…'`), columns of the source,
    `$projection.Element`, `+ - * /` and parentheses, simple and searched `CASE`
    (`= <> < > <= >=`, `[NOT] LIKE`, `IS [NOT] NULL`, `AND`, `OR`, `NOT`), `CAST( x AS abap.xxx )`
    or to a data element, functions `concat`, `concat_with_space`, `substring`, `upper`, `lower`,
    `length`, `left`, `right`, `ltrim`, `rtrim`, `replace`, `coalesce`, `div`, `division`, `mod`,
    `abs`, `round`, `ceil`, `floor`, `dats_days_between`, `dats_add_days`, and
    `$session.system_date` (`current_date`). A projection takes the calculated elements of its
    view and accepts expressions itself on the elements of the projected entity.
  - **Typing**: the explicit `CAST` wins; otherwise, calculation on numbers (integers: the
    largest; decimals: precision and scale combined, 31 digits at most; `/`: `decfloat34`),
    string for `concat` (lengths added), common type of the branches of a `CASE`. When the type
    cannot be derived (`NULL` alone, `+` on a string), CDS022 asks for a `CAST`.
  - **ABAP semantics**: `CHAR` strings lose their trailing blanks in `concat` and `length`; `div`
    is an integer division, `division( a, b, d )` rounds to `d` decimals; `/` gives a decimal (no
    integer division of PostgreSQL).
  - **Read-only**: a calculated element cannot be a key (CDS022; changed by D214); it is neither in the mapping of
    the BDEF, nor in the draft table, nor in the writes. In OData, it is `Core.Computed` and
    ignored in the body of the requests (OData convention of computed properties).
  - **Drafts**: the draft view computes the expression on the values of the draft; a column of
    the source that the entity does not expose is `NULL` there. In the behavior pool (EML), the
    value read is the one of the active view: it reflects the last save, not the current changes
    of the transaction; a draft instance has the initial value there.
  - **Still CDS002** (message naming the construct): `$session.user`, `$session.client`,
    `$session.system_language` (the SQL views do not have the session of the request),
    association paths (`_Assoc.field`), associations in an expression, `BETWEEN`, aggregates, SQL
    functions not listed, parameters and path filters. Joins and `WHERE` unchanged.
- **Why**: PostgreSQL computes on read, like the HANA database: `$filter` and `$orderby` on a
  calculated element work without code at runtime, and the value stays consistent with the data.
- **Tests**: tree of the adapter, inferred types and diagnostics (CDS002, CDS004, CDS022), schema
  applied on PGlite and values read in the view and the projection, `$metadata`
  (`Core.Computed`), OData read, `PATCH` ignored and values computed on a draft then after
  activation.

## D68 — Filter value help: *Search and Select* and *Define Conditions*

- **Context**: the filter fields of the List Report (and of the ALP) accepted typed conditions
  (D51) and opened, for a field with a value help, a list of values (D44); the dialog of SAP
  Fiori elements where conditions are composed (operator, values, exclusions) next to the
  selection in the value help was missing. The dialog of `sap.ui.comp` / `sap.ui.mdc` is SAPUI5
  only.
- **Decision**:
  - the icon of each token filter field (all but booleans and enumerated types, which stay choice
    lists) opens a dialog built with `sap.m` (`controller/conditions.js`): a *Search and Select*
    tab (when the field has a value help: search, table with multiple or single selection,
    descriptions of the text view), a *Define Conditions* tab (one row per condition: operator,
    value(s), value help on the value, *Add*), and at the bottom the *Selected Items and
    Conditions* tokens;
  - operators as in Fiori elements: *equal to*, *contains*, *starts with*, *ends with*,
    *between*, *less than*, *less than or equal to*, *greater than*, *greater than or equal to*,
    *empty*, and their exclusions (*not equal to*, *does not contain*, *not between*, *not
    empty*…), filtered by type: text all of them, numbers and NUMC comparisons, dates and times
    comparisons and *empty* (date / time picker), UUID equal / not equal;
  - `$filter`: included conditions of a field with `or`, exclusions with `and not`, fields with
    `and`; *empty* of a text = `''` or `null`; date-time by whole days (UTC);
  - tokens written as in Fiori elements: value alone (with its description: "Euro (EUR)"),
    `!(=x)`, `*x*`, `a...b`, `<empty>`, `!(…)`; the key of the token is the condition (`=x`,
    `!(*x*)`) read again for the search and kept in the variants (earlier variants are still
    read, including the date ranges `{ from, to }`);
  - direct input: `!(…)`, `<empty>` and `a - b` (dates) in addition to D51; a single value is
    *contains* for a free text, *equal to* for a key or a field with a value help; dates are
    entered in the format of the language or in ISO;
  - `@Consumption.filter.selectionType` (`AllowedExpressions` already in the CSDL, D57):
    `#SINGLE` equal only, `#INTERVAL` comparisons and ranges (without patterns), a single
    condition when `multipleSelections: false` (without exclusions for `SingleRange`).
- **Why**: it is the "match code" of the Fiori elements filters; keeping the selection in the
  value help and the conditions in the same dialog avoids two different gestures for one field.
- **Limits**: no relative date operators (*today*, *last week*…); booleans and enumerated types
  keep their choice list; a value entered without a value help is shown without a description.
- **Tests**: `compiler/test/ui.test.ts` (reading and writing of the conditions, operators by type
  and `selectionType`, `$filter`), `runtime/test/table-entity.test.ts` (dialog in Chromium:
  selection in the value help, exclusion, typed conditions, filtered rows).

## D69 — One launchpad per workspace, applications added when they are created

- **Context**: `launchpad.json` was written by hand (D37) and only referenced applications
  already built (`build`). In a workspace of several applications (`rap-apps/helpdesk-tickets`,
  `rap-apps/project-tracker`…), you had to write it, build each application then the launchpad,
  and nothing said that only one was needed.
- **Decision**:
  - **One launchpad per workspace**, titled "Launchpad". The CLI looks for `launchpad.json` in
    the folder of the project then its parents (4 levels, stopping after a folder that contains
    `.git`, never in the root of the disk, the home folder or the temporary folder); without it,
    it creates it in the **parent folder of the project** (the workspace), or in the project when
    it is the root of a git repository or when its parent is one of these system folders.
    `--launchpad <file>` designates another file. The extension always passes `--launchpad`: next
    to the saved `.code-workspace`, otherwise in the **first folder** of the workspace — a single
    launchpad, even for a multi-root workspace.
  - **Added on creation**: `rapt new` (complete BO) and `rapt floorplan <src> <Set> <floorplan>`
    (choosing the floorplan creates the Fiori application) add the application; `--no-launchpad`
    refrains from it; `rapt launchpad add <src>` adds it on demand (`--json`). The `apps` entry
    references the **sources** (`"source": "helpdesk-tickets"`, relative to the launchpad.json),
    its `id` comes from the name of the folder, its `url` (local start) takes the first free port
    from 8081. The tile goes into the "Applications" group (or the "Applications" section of the
    first page of the first space): title of the application, intent `<EntitySet>-manage`
    (`process` for a Worklist, `analyze` for an Analytical List Page, `create` for a Form Entry),
    icon and counter of the starting entity set. **Idempotent**: an application already present
    (same sources, or same id without sources) is not changed, nothing the user wrote is
    rewritten; an unreadable file is not overwritten.
  - **Build**: `rapt launchpad launchpad.json --out out/launchpad` also builds each application
    referenced by `source` in `out/launchpad/apps/<id>`; `docker-compose.yml` builds them from
    this folder (one PostgreSQL each) and the image of the launchpad ignores it. `source` and
    `build` together are refused (LPD009); `build` stays possible for an application built
    separately.
  - **Two deployment modes**: the **launchpad with all its applications** (`rapt launchpad`), or
    **one application alone** (`rapt build`), which does not depend on the launchpad: its shell
    bar only shows if `/launchpad/config` answers. The extension asks for the mode in *Build the
    application…* ("Launchpad (all the applications)" / "Application alone (standalone)");
    *Build the launchpad…* builds the one of the workspace (`rapt.hasLaunchpad`). `rapt dev` keeps
    its development launchpad (D49).
- **Why**: the user creates applications, not configuration files; a single entry point per
  workspace, like the Fiori Launchpad of a system, and the choice of shipping one application
  alone stays open.
- **Tests**: `compiler/test/launchpad.test.ts` (creation titled "Launchpad", idempotent addition
  without rewriting a changed tile, two projects of one folder in the same launchpad, `rapt new`,
  `--no-launchpad`, `--launchpad`, build of the applications with the launchpad, LPD009);
  `vscode/test/rapt.test.ts` (file of the workspace, `rapt floorplan` and `rapt launchpad add` in
  JSON).

## D70 — Name: Open RAP Runtime

- **Context**: "rap-transpiler" described one step of the tool (abaplint transpiles the ABAP);
  the project is a runtime for RAP business objects outside SAP (OData V4, RAP managed runtime,
  UI, launchpad, MCP), with a compiler and a VS Code extension around it.
- **Decision**: the project is named **Open RAP Runtime**. The npm package of the command line is
  `open-rap-runtime`, the libraries `@open-rap/model`, `@open-rap/compiler`, `@open-rap/runtime`
  (npm organization `open-rap`), the VS Code extension `open-rap-runtime-vscode` ("Open RAP
  Runtime"). Unchanged, so that existing projects keep working: the `rapt` command, the `rapt/`
  folder of the projects, the `.rapt/` build folder, the `rapt_*` tables, the `ZRAP_*` ABAP
  objects. The URL of the website follows the name of the GitHub repository, renamed
  `Open-Rap-Runtime` (https://clementringot.github.io/Open-Rap-Runtime/).
- **Why**: "Open" says open source and without proprietary SAP libraries; "RAP Runtime" says
  what the application runs. The website states that the project is not affiliated with SAP SE.
- **Tests**: the whole suite (package names, generated applications with `vendor/open-rap-*`,
  extension), the `.vsix` built and its `rapt dev` checked.

## D71 — Feedback: a public feedback repository and a form on the website

_The issues moved to the repository itself once public: see D74._

- **Context**: the repository is private, so its issues are not open to the users; bug reports
  and feature requests had no place.
- **Decision**: a public repository, `ClementRingot/open-rap-runtime-feedback`, holds the issues,
  with GitHub issue forms (`bug_report.yml`: component, description, steps, logs, version,
  environment; `feature_request.yml`: area, description, why, example, version; blank issues
  disabled). The website has a `feedback.html` page: a form (type, component, title,
  description, steps or use case, version, environment) that opens a new issue of the right form
  with its fields filled in (GitHub fills an issue form field from the query parameter of its
  id); the author reviews it and submits it on GitHub. The page reads `kind`, `version`,
  `environment`, `component`, `title` and `description` from its own query string: the VS Code
  command *RAP: Report a bug or request a feature…* opens it with the version of the extension
  and the environment (VS Code, operating system). The help of `rapt` and the footer of every page
  of the website link to it.
- **Why**: no server to run (a static page and GitHub), issues that everyone can follow and
  answer, and reports that come with the version and the environment.
- **Tests**: `vscode/test/rapt.test.ts` (URL of the form); the page checked in Chromium (required
  fields, prefill from the query string, URL of the issue with the fields of the bug form,
  fields of the feature form, mobile without horizontal scrolling).


## D72 — Extension builds: progress, floorplan prompts; the website serves the released .vsix

- **Context**: in VS Code, *Build the application* kept its progress notification spinning after
  the build: the message of the result (with its *Open folder* button) was awaited inside the
  progress, so the progress ended only once the message was answered; the user saw a build that
  never ended. Building the launchpad asks the floorplan of each application that has none, but
  the prompt named only the entity set, not the application. The website served a `.vsix` built
  from `main`, whose version (that of `packages/vscode/package.json`) was not the released one.
- **Decision**: the progress covers the call of `rapt` only; the result is shown after it, without
  being awaited. Every application of the VS Code workspace (each project with a service
  definition) goes into the one launchpad of the workspace when the launchpad is built: they are
  added to `launchpad.json` (what is there is kept) before the build; only an application built
  alone (standalone) stays out of it. The choice reads "Launchpad of the workspace (3
  applications)" with the names of the applications, never the name of a folder that could be
  taken for one of them, and "<application> alone (standalone)". The floorplan prompt names the
  application: the name of its workspace folder,
  with the folder when they differ ("Helpdesk (Worklist) (helpdesk) — Ticket"); building the
  launchpad still asks, application by application, the floorplan of every root entity set
  without one (all of them when no application has a floorplan). The website serves the `.vsix`
  of the latest GitHub release under its stable name, with its version shown on the page
  (`%VSIX_VERSION%` of `scripts/build-site.mjs`); the Release workflow runs the Site workflow once
  the release exists (a release created with the `GITHUB_TOKEN` does not trigger the `release`
  event). Without a release, the `.vsix` is built from the commit. The website and the links of
  the project follow the name of the repository, `Open-Rap-Runtime`.
- **Tests**: `vscode/test/rapt.test.ts` (name of a project in the prompts, applications of the
  workspace, URL of the feedback form); a launchpad of three projects (one already built, two without floorplan) under a folder
  with an accent built by `rapt launchpad` in 2 s.

## D73 — The missing abapGit files are written before a build in VS Code

- **Context**: a project written by hand or by an AI agent can lack its abapGit files
  (`.abapgit.xml`, the XML of the objects): `rapt build` does not need them, but the sources then
  do not import into an SAP system with abapGit, which is the purpose of the project.
- **Decision**: *Build the application* (standalone or launchpad) and *Build the launchpad* run
  `rapt abapgit` on each application before building it: the missing files are written, the
  existing ones are kept. The written files are listed in the log of the extension and announced
  in a message; the objects that cannot be completed (a table without source) are logged; a
  failure does not stop the build. The command line (`rapt build`, `rapt launchpad`) writes
  nothing into the sources: in a terminal or a CI, `rapt abapgit` is run explicitly.
- **Why**: the build of the extension is the moment the user hands the application over; the
  sources that go with it must be importable as they are.
- **Tests**: `vscode/test/rapt.test.ts` (missing files written, existing files kept, a second run
  writes nothing).

## D74 — The repository is public: feedback goes to its own issues

- **Context**: the repository `ClementRingot/Open-RAP-Runtime` becomes public, so its issues are
  open to the users; the separate feedback repository of D71 is no longer needed.
- **Decision**: the feedback form of the website (and so the VS Code command *RAP: Report a bug
  or request a feature…*) opens a pre-filled issue in the repository itself, with the same issue
  forms, now in `.github/ISSUE_TEMPLATE` (bug report, feature request; blank issues disabled).
  The npm packages give the repository and its issues (`repository`, `bugs`). The repository
  `open-rap-runtime-feedback` points to the new place; its issues stay readable. The rest of D71
  holds (fields filled from the query string, version and environment from the extension).
- **Tests**: `compiler/test/docs.test.ts` (no link to the former name of the repository).

## D75 — The launchpad of the workspace in development

- **Context**: `rapt dev` runs one application with its development launchpad (D49); with several
  applications in a workspace (D69), the launchpad with all of them only existed as a build
  (`rapt launchpad`, then Docker). The commands of the extension were also active when they could
  not work (open the application before it serves, stop without a session).
- **Decision**: `rapt launchpad dev <launchpad.json> [--port 8090] [--host] [--json]` starts a
  `rapt dev` session for each application with `source`, on the port of its `url`, and serves the
  launchpad (its configuration resolved from the models of the sessions) on port 8090. The
  launchpad waits until every application is built, then follows their rebuilds; a change of
  `launchpad.json` adds, removes or restarts the sessions and regenerates the launchpad. Checks
  (LPD010): an application with `build` is not started (warning); a URL that is not local or
  without a port, a port taken twice or by the launchpad, no application with sources are errors.
  The files go to `.rapt/launchpad` next to `launchpad.json`. In VS Code, *RAP: Start the
  launchpad (rapt dev, all the applications)* (palette, context menu and title bar of
  `launchpad.json`, view of the RAP objects) asks for the missing floorplans then runs it. The
  extension keeps a single session: starting an application or the launchpad stops the other,
  since both use the same `.rapt/dev` and ports. Context keys `rapt.devRunning`, `rapt.devReady`
  and `rapt.devMode` grey out *Open the application* until the session serves and *Stop* without
  a session; the launchpad commands need an application or a `launchpad.json`
  (`rapt.hasApp || rapt.hasLaunchpad`). The roots of the sessions are real paths (no Windows 8.3
  short name, which `fs.watch` does not support). The regenerations run one at a time; one that
  throws (a file that cannot be written) is reported (`launchpad-failed`) and the next change of
  `launchpad.json` or of an application tries again.
- **Why**: the launchpad is how the applications of a workspace are used together (navigation,
  counters); developing them one at a time hides the result, and Docker is too slow for each save.
- **Tests**: `compiler/test/launchpad-dev.test.ts` (plan and LPD010, an application behind the
  launchpad, regeneration on a change of `launchpad.json`, ports freed on close, a launchpad that cannot be
  written then generated on the next change),
  `vscode/test/rapt.test.ts` (context keys, arguments of the sessions).

## D76 — A Web API or a Fiori application: chosen at the creation, kept out of the launchpad

- **Context**: what makes a service a Web API is the type of its service binding (*OData V4 -
  Web API*, `BINDING_TYPE_CATEGORY` 1, D60). `rapt new` and *New complete business object…* only
  created UI bindings; a Web API was made by hand (`rapt generate binding --binding-type
  webapi`) and was then added to the launchpad like an application: a tile with no UI behind it,
  and a floorplan asked for nothing. A service with both a UI and a Web API binding, common on
  SAP, built the first one found (SRVD002).
- **Decision**: the type of the binding stays the only source of truth, as on SAP; it is chosen
  at the creation and respected everywhere.
  - **Creation**: `rapt new <src> <Entity> --binding-type webapi` (VS Code: *New complete
    business object…* asks "Fiori application (UI)" or "Web API" first; `rapt agent`:
    `bindingType` of `rapt_new_business_object`) writes the service and binding with the names
    of SAP for an API (`ZRT_API_TRAVEL`, `ZRT_API_TRAVEL_O4`, category 1), no metadata extension
    (nor `@Metadata.allowExtensions`), and does not add the project to the launchpad.
  - **Launchpad**: `rapt launchpad add` (and the extension, which adds the applications of the
    workspace before building or starting the launchpad) leaves a Web API out: `webApi: true`,
    `added: false`, no error, `launchpad.json` not created for it. A tile of `launchpad.json` on
    a Web API is left out of the launchpad with the warning **LPD011**; the application itself
    can stay in `apps` (built and served behind the launchpad, at its service path).
  - **Floorplan**: `rapt floorplan` lists no entity set for a Web API (`webApi: true`), and
    refuses to set one; the extension says so instead of asking.
  - **Two bindings**: `--binding <name>` designates one of the bindings of the service (its type
    with it); without it, the UI binding is preferred over the Web API ones, with SRVD002 as an
    info naming the other one; several UI bindings remain a SRVD002 warning.
  - **RAP Objects view**: each service binding shows its kind, `UI` or `Web API`.
  - **A binding alone**: the catalog of `rapt generate` gives each value of `--binding-type` its
    meaning (`labels`: "UI: a Fiori application, in the launchpad", "Web API: for other systems,
    without UI, not in the launchpad"), shown by the wizard *New RAP object…*, whose *Complete
    business object* also asks it (*Service*). The quick picks (*New RAP object (quick
    picks)…*) ask the type of a binding too. The proposed name follows the service definition
    and the type, as SAP names them (`ZRT_UI_TRAVEL` → `ZRT_UI_TRAVEL_O4` or
    `ZRT_API_TRAVEL_O4`, `ZUI_ORDER` → `ZAPI_ORDER_O4`), until the user types one.
- **Why**: the choice is made where the developer thinks about it (what is the service for?),
  the result activates on SAP as is, and the launchpad never shows a tile that cannot open.
- **Tests**: `compiler/test/web-api-app.test.ts` (names, files, model, floorplan, rapt new and
  rapt launchpad add, LPD011, the choice between two bindings), `compiler/test/agent.test.ts`
  (`bindingType`), `vscode/test/rapt.test.ts` (arguments of rapt new and of the wizard, names of
  a binding, kind of a binding, notice), `vscode/test/wizard.test.ts` (the page of the wizard in
  a browser: labels, proposed names, answers).

## D77 — Versions and releases by Changesets

- **Context**: a release meant changing the version by hand in seven files (the five
  `package.json`, `RUNTIME_VERSION`, the generator of the reference snapshot), then running the
  Release workflow with the same version; nothing tied a change to its version, and there was no
  changelog. LISA, another repository of the maintainer, releases with Changesets.
- **Decision**: [Changesets](https://github.com/changesets/changesets) (`@changesets/cli`, MIT),
  as in LISA, with one version for the five packages (a `fixed` group; the VS Code extension is
  private: versioned, never published to npm by Changesets).
  - **Each pull request** that changes what ships adds a changeset (`pnpm changeset`). What
    ships (`scripts/lib/versions.mjs`): the sources of a package (not its tests), the grammars
    and build scripts of the extension, `docs/` (copied into the compiler), the installed fields
    of a published `package.json` (dependencies, `bin`, `exports`, `contributes`…). The CI
    refuses a pull request without one (`scripts/require-changeset.mjs`); `pnpm changeset add
    --empty` declares a change that must not be released; the Version packages pull request,
    and a pull request that bumps the version itself, are exempt.
  - **On `main`**, the *Changesets* workflow (`changesets/action`) keeps the *Version packages*
    pull request up to date: `pnpm changeset:version` bumps the packages, writes their
    `CHANGELOG.md`, copies the version into the files that carry it
    (`scripts/sync-versions.mjs`), updates the lockfile and checks the result.
  - **Its merge releases**: without pending changesets, `scripts/release-version.mjs` tags the
    committed version `vX.Y.Z` on the merge commit (when not tagged yet, nor being released) and
    runs `release.yml` on the tag. Unlike LISA, no GitHub App is needed for that: the tag is
    created with the `GITHUB_TOKEN` (it does not start the tag trigger, so no second run) and the
    `workflow_dispatch` it sends does start the workflow. An optional App gives the CI to the
    Version packages pull request.
  - **One version everywhere**: `pnpm check:version` (CI) fails on a drift; `release.yml` checks
    that the tag is the committed version instead of writing the version at release time. The
    notes of the GitHub release are the sections of the version in the changelogs, merged
    (`scripts/release-notes.mjs`).
- **Why**: the only human step of a release is merging a pull request that shows the version and
  its changelog; a change cannot be merged without saying whether and how it is released; the
  version can no longer differ between the files.
- **Tests**: `scripts/lib/versions.test.mjs` (the files of the version, `sync-versions.mjs` and
  `check-version-sync.mjs` with a tag, what ships, changesets, the notes merged from several
  changelogs); `changeset version` checked on a copy of the repository (the five packages bumped
  together, the mirrors copied).

## D78 — Publishing without tokens: trusted publishing

- **Context**: `release.yml` published with three long-lived secrets (`NPM_TOKEN`, `VSCE_PAT`,
  `OVSX_PAT`). A stolen token publishes anything, until someone revokes it; the tokens also
  expire and have to be renewed. LISA already publishes to npm by trusted publishing.
- **Decision**: every registry trusts the workflow `release.yml` of this repository by OIDC;
  the jobs have `id-token: write` and no secret.
  - **npm**: npm 11.21.1 (trusted publishing needs 11.5.1 or later; Node.js 22 comes with npm
    10), without `registry-url` in `setup-node` (it writes an `.npmrc` waiting for a token).
    The four archives already checked (`pnpm pack`: `workspace:*` replaced by the version) are
    published by `npm publish <archive>`: npm exchanges the identity token, pnpm does not. The
    provenance is attested automatically. A version already on npm is skipped.
  - **Visual Studio Marketplace**: `vsce publish --oidc` (`@vscode/vsce` 4.1.0, which also builds
    the `.vsix`), with `--skip-duplicate`; the publisher declares a Trusted Publishing policy. The
    extension is published by the publisher `abaper` of the maintainer (it was `clementringot`
    in `package.json`, a publisher that does not exist on the Marketplace): its ID becomes
    `abaper.open-rap-runtime-vscode`.
  - **Open VSX**: `ovsx publish --trusted-publishing` (`ovsx` 1.3.0, run by `npx` in the CI
    only: EPL-2.0, never distributed), with `--skip-duplicate`; the namespace `abaper` declares
    its trusted publisher.
  - The Marketplace and Open VSX steps run when the repository variables
    `PUBLISH_VS_MARKETPLACE` and `PUBLISH_OPEN_VSX` are `true`, so that a release does not fail
    before their trusted publisher is declared. npm and the GitHub release always run.
  - The only stored credential left is the private key of the GitHub App of the release train
    (D77), which only opens the Version packages pull request.
- **Why**: nothing to steal nor to renew; a version can only come from this workflow on this
  repository, which the npm provenance shows; the release can be re-run (each registry skips a
  version it has).
- **Tests**: the `.vsix` built with `@vscode/vsce` 4.1.0 (the embedded `rapt` checks the
  fixture); the options `--oidc` (`vsce`) and `--trusted-publishing` (`ovsx`) checked in the help
  of the pinned versions; the workflow runs on the next release (npm needs its trusted publisher
  declared first, [DEPLOYMENT.md](DEPLOYMENT.md)).


## D79 — SAP Fiori elements protocol conformance, without SAPUI5

- **Context**: Open RAP Runtime aims at the experience of RAP with SAP Fiori elements, but
  nothing showed which requests of Fiori elements the service answers. `sap.fe`, `sap.ovp` and
  the flexible programming model are part of SAPUI5, under the SAP Developer License: it does not
  clearly allow running them in the public CI of the project (the software is used on devices
  the licensee owns or controls; no publication of information on SAP software without written
  consent; no reverse engineering). The OData V4 protocol (OASIS) and the vocabularies of SAP
  (`Common`, `UI`…, Apache-2.0) are public.
- **Decision**: test the protocol, that is our server, not SAPUI5.
  - **Protocol cases**: `packages/runtime/test/fe-protocol/cases/*.json`, replayed by
    `fe-protocol.test.ts` against the fixtures (`travel`, `travel-draft`) on PGlite, without
    network: requests (single or in a multipart `$batch`), `{{name}}` placeholders (seeded keys
    `T1`…, the namespace `NS`, values captured from a response), and the **structure** of the
    responses: status, properties present, control annotations, headers, severity and target of
    `sap-messages`. Values (`match`) are only checked by the cases written by hand, on the data of
    the fixtures. A case that cannot pass yet names the decision that will fix it (`"fails":
    "D81"`): it runs with `it.fails`, so a case that starts passing fails the test until its marker
    is removed.
  - **First cases**, written from the specification and the public vocabularies (`source:
    "specification"`): the draft List Report (Editing Status filters, `SiblingEntity`) and the
    draft Object Page (CSRF, Edit/Prepare/Activate, `SiblingEntity`, `Prepare` running the
    validations, `SAP__Messages`, determinations and actions on a draft). 4 of the 13 cases passed, 9 waited for D81 (8 pass after D81 a);
    the filters of the Editing Status are marked `confirm`, to check with a HAR.
  - **Cases from the SAP BAIP trial**: the user records a HAR of the Fiori elements preview of a
    fixture on their own SAP BAIP trial (SAP backend, SAPUI5 under the license of SAP). The HAR stays
    with them: `scripts/fe-har-to-cases.mjs`, run locally, writes the shape of its requests (method,
    path, system query options, OData headers, batch structure, request bodies; keys as
    placeholders) and the structure of its responses; never cookies, tokens, host names, message
    texts nor response values. `source: "har"` with the SAP BAIP release.
  - **The real `sap.fe`**: only run by the user, locally, under their own license.
    `rapt dev --fe-check` prints the URLs to point a Fiori elements application to (the service
    path is the one of SAP BAIP, `/sap/opu/odata4/…`); `rapt dev` serves no SAPUI5 and the project
    publishes no result obtained with it.
  - With a written agreement of SAP, a CI job running `sap.fe` (pinned version, test applications
    written by the project) could be added; the agreement would go to LICENSES.md.
- **Why**: the protocol is what an application of Fiori elements needs from the service; testing
  it measures Open RAP Runtime without loading, distributing or publishing anything of SAPUI5.
  The failing cases turn the gaps of the draft into tests, and order the work (phase 0 of
  [ROADMAP.md](ROADMAP.md)); their rate feeds the conformance metrics (D100).
- **Tests**: `fe-protocol.test.ts` (the case files are checked: fixtures, unique ids, `fails`
  naming a decision, one request or batch per step); `scripts/lib/fe-har.test.mjs` (a synthetic
  HAR: service root, multipart, placeholders, captures, nothing secret kept, the command line);
  `dev.test.ts` (`--fe-check`: one event per session, URLs that answer).

## D80 — The gaps of abaplint fixed in our layers, without patch nor upstream issue

- **Changed by D215**: the fixes stay in our layers, and each new workaround is now also proposed
  to abaplint as a pull request.
- **Context**: KNOWN_GAPS.md listed gaps of `@abaplint/transpiler` and `@abaplint/runtime`. Each
  one was reproduced again on the latest versions (2.14.33, core 2.120.107, to which the project
  moved first) with a minimal program run on the database client of abaplint: the packed
  arithmetic through JavaScript numbers; the classic SQL writes passing packed values as
  JavaScript numbers (`12345678901234567000` for `12345678901234567890.12`); `DELETE dbtab FROM
  @wa` sent without condition (every row deleted); the inline declaration of `SUM`, `AVG`,
  `COUNT( DISTINCT … )` typed void; `SELECT … ENDSELECT` with a field list filling the target with
  the whole row; an `int8` bound of `LOOP AT … FROM/TO` ("Cannot mix BigInt"); an enumerated
  object converted to text giving its base value (`1` instead of `M`). The maintainer chose not to
  report them upstream, and to fix what can be fixed in the project, without patching abaplint.
- **Decision**: the fixes go in our own layers; rule 3 of AGENTS.md says it.
  - **Classic SQL writes** (`INSERT|UPDATE|MODIFY|DELETE dbtab FROM @wa`, `FROM TABLE @itab`,
    `INSERT INTO dbtab VALUES @wa`, in the saver): the rewriting pass calls the kernel
    (`sql_write_table`), which reads the rows by the columns of the table with their exact value
    and writes them like `MAPPING FROM ENTITY` (same code: sy-subrc 4 for a missing or duplicate
    row, a duplicate in `FROM TABLE` is a runtime error, sy-dbcnt). `DELETE dbtab FROM @wa` deletes
    the row of its key. `UPDATE … SET`, `DELETE FROM … WHERE`, a subquery or a dynamic table stay
    with the transpiler.
  - **Aggregates in an inline declaration**: `SUM` gets the type of the column, `AVG` `f`, `COUNT`
    `int8`, like `MAX`/`MIN` already (D26); the other untyped results keep ABP009.
  - **`SELECT … ENDSELECT` with a field list**: `INTO TABLE` of a table declared `LIKE STANDARD
    TABLE OF target`, then `LOOP AT … INTO target`, its `ENDSELECT` written `ENDLOOP`; an inline
    target, a list of targets, `PACKAGE SIZE` and `APPENDING` are refused (ABP007).
  - **`LOOP AT … FROM/TO`**: the bounds become `CONV i( … )`.
  - **Enumerated objects as text**: after the rewrite, the syntax of the transpiler's registry (the
    clean-room base makes the check run through the behavior pools) finds the operands that are
    enumerated objects (variables by their type; constants, which abaplint types as their base type,
    by their declaration) converted to text: an embedded expression of a string template, an
    operand of `&&`, `CONV string|c( … )`, an assignment to a character-like variable. They become
    `zrap_eml=>enum_text( value = CONV <base>( x ) members = … )`: the name of the constant, upper
    case, `<illegal enum value>` for another value, as in ABAP.
  - Left as known gaps: the packed arithmetic of the runtime (it would need every arithmetic
    expression rewritten), `UPDATE … SET` of packed values, the cursors (not ABAP Cloud).
- **Why**: the gaps are fixed now, for the users, without waiting for releases of abaplint nor
  forking it; each fix is local, tested, and goes away by removing its rewrite if abaplint fixes
  the gap one day. Patching published packages would make each version upgrade a merge.
- **Tests**: `abap-generate.test.ts` (the rewrites: kernel writes, typed aggregates, the SELECT
  loop, the bounds, the enumerated objects, the forms still refused); `rap-variant-sql-writes.test.ts`
  (a 30-digit amount and a 7-decimal stamp written exactly, `DELETE … FROM @wa` deleting one row,
  a duplicate refused with sy-subrc 4); `rap-variant-sql.test.ts` (`SUM` inline, a SELECT loop with
  a field list, an `int8` bound, enumerated objects as text, run).

## D81 — Complete draft protocol (a): `SiblingEntity`

- **Context**: SAP Fiori elements finds the draft of an active instance, and the other way
  round, with the navigation `SiblingEntity` of the draft protocol, and filters the List Report
  with it (Editing Status *All*: `IsActiveEntity eq false or SiblingEntity/IsActiveEntity eq
  null`). The service had no such navigation: the protocol cases of D79 failed, and the OpenUI5 UI
  filtered on `DraftAdministrativeData/InProcessByUser` with the name of the user (D58).
- **Decision**: D81 is delivered in parts; part (a) is `SiblingEntity`.
  - Each exposed entity of a draft BO gets the to-one association `SiblingEntity` to itself: the
    ON pairs are its keys without `IsActiveEntity`, and a flag `sibling` adds the condition
    `IsActiveEntity` opposite. Its target is read with the visibility of the drafts of the user
    (D54, D59): the sibling of an active instance is the draft of the user, none when another
    user edits it.
  - Supported in a path (`Travel(…,IsActiveEntity=true)/SiblingEntity`), in `$filter` and
    `$orderby` (`SiblingEntity/IsActiveEntity eq null`) and in `$expand`.
  - A single-valued navigation without target answers 204 No Content, as OData V4 says (it was
    404).
  - The OpenUI5 UI filters the Editing Status with `SiblingEntity` (*All*, and *Locked by another
    user*: `HasDraftEntity eq true and SiblingEntity/IsActiveEntity eq null`), without the name of
    the user.
- **Why**: the filter of the List Report of Fiori elements works as on SAP BAIP, and the UI uses
  the protocol instead of a workaround; the visibility rule of the drafts is the one of the reads.
- **Tests**: `draft.test.ts` (sibling of the active instance and of the draft, the view of another
  user, the *All* and *Locked* filters); the protocol cases `metadata-sibling-entity`,
  `editing-status-all`, `sibling-entity-of-active`, `sibling-entity-expand` pass (8 of 13);
  `ui-draft.test.ts` in the browser.

## D81 — Complete draft protocol (b): the logic of the BO on the draft

- **Context**: the draft was written in its tables without the logic of the BO (D54): the
  determinations ran on activation only, `Prepare` returned the draft without a check, an action
  of the application on a draft answered 501. SAP Fiori elements expects the draft to behave like
  the BO: a total recomputed while typing, `Prepare` that validates before activation, an action
  on the draft being edited.
- **Decision**: the logic of the BO runs on the draft, in the managed runtime itself.
  - **A transaction of its own whose buffer holds the draft.** For each request on a draft, a
    transaction is created on the connection of the LUW (`RapRuntime.shadow`), and the draft tree
    is put in its buffer without change events: each draft instance as a change of its active
    instance (its image in the database), or as a creation; the active children the draft removed
    as deletions. The handlers called by the kernel see this transaction (the context of the LUW),
    so their EML reads and changes the draft.
  - **The change, then the determinations.** The change of the request is recorded in this buffer:
    a PATCH as an update event of its fields, a creation (root, child, inline children) as a
    create event, the deletion of a child and an instance action by the managed runtime itself
    (`delete`, `execute`). The determinations on modify follow, by rounds, as in any LUW.
  - **`Prepare`** runs the determinations (on save) and validations that `draft determine action
    Prepare { … }` names (`Alias~name` for a child entity), for the instances of the draft changed
    since their active image or created; their messages, errors included, come back in
    `sap-messages` with status 200, and the draft is kept. The compiler reads the list; a name the
    entity does not define is BDEF030.
  - **The buffer is written back** to the draft tables (changed fields, created and removed
    instances); what the handlers did in the database is rolled back (a savepoint): only the draft
    tables change, the active instances never.
  - Activation is unchanged: the managed runtime applies the draft in the LUW of the request, with
    the whole save sequence.
- **Why**: the same handlers, the same buffer and the same trigger rules on the draft and on the
  active instances, without a second implementation of RAP; the draft tables stay the store.
- **Tests**: `draft.test.ts` (determinations on create and change of the draft and of its children,
  `Prepare` with its message, an action on a draft, the deletion of an active child in an edited
  draft, the active instance untouched); the protocol cases `prepare-runs-validations`,
  `determination-on-draft-change`, `action-on-draft` pass (11 of 13).

## D81 — Complete draft protocol (c): state messages

- **Context**: SAP Fiori elements shows the messages of the validations of a draft next to its
  fields, and keeps them while the user corrects the draft: they are state messages, read in the
  property `SAP__Messages` that the annotation `Common.Messages` points to. They were only
  returned as transition messages.
- **Decision**:
  - The draft entity types of a service with a UI have the property `SAP__Messages`, a collection
    of the complex type `SAP__Message` (`code`, `message`, `target`, `additionalTargets`,
    `transition`, `numericSeverity`, `longtextUrl`), and the annotation `Common.Messages`. Like the
    feature control, the property is computed by the runtime: an active instance has none.
  - `Prepare` stores the messages of the validations it ran (table `rapt_draft_message`, per
    draft, instance, validation and `%state_area`): they replace the previous messages of the same
    validation on the same instance; a reported entry with a `%state_area` and no message removes
    the messages of its area. The target is relative to the instance (`BeginDate`).
  - The messages go with the draft: removed with an instance of the draft, its discard or its
    activation.
- **Why**: the state messages of RAP, with their invalidation rules, on the store of the draft.
- **Tests**: `draft.test.ts` (a message stored by Prepare with its target, none on an active
  instance, removed when the validation runs again without error, the annotation); the protocol
  cases `metadata-messages` and `state-messages-on-draft` pass: the 13 cases of D79 pass.

## D82 — Nested `$expand`, `any` and `all`

- **Context**: SAP Fiori elements expands several levels (a child and its own associations) and
  filters on collections (`_Booking/any(b: …)`); the service answered 501. The subquery of a
  `$filter` on a to-one navigation also read its target without its access controls (a known gap
  of D35).
- **Decision**:
  - **`$expand`** is recursive: one query per navigation and per level for all the rows of the
    page (no N+1), with the options of each level; at most 5 levels (400 beyond), not on a custom
    entity.
  - **`any` and `all`** on a collection navigation of the query: `EXISTS` (any) and
    `NOT EXISTS (… AND NOT predicate)` (all, true for an empty collection) on the view of the
    target, with the join of the navigation, the drafts of the user and the access controls of the
    target; a member that starts with the variable is the instance of the collection, the others
    the instance of the query (`$it`); `any()` without lambda.
  - The subqueries of a `$filter` or `$orderby` on a to-one navigation apply the access controls of
    their target too.
  - JSON batch and `$value` stay for later (part of the provisional D83).
- **Why**: the requests of Fiori elements on lists and Object Pages, translated to SQL without
  reading the instances one by one, and the access controls applied wherever a target is read.
- **Tests**: `odata-read.test.ts` (two and three levels, five levels and refusal beyond, `any`
  with and without lambda, `all` on empty collections, `$it`, `not` and combination, refusal on a
  to-one navigation). The access controls of the subqueries are not isolated by a test: in the
  fixture, the DCL of the bookings follows their travel, so both sides of a navigation filter the
  same rows.

## D83 — Recording the Fiori elements protocol on the SAP BAIP trial: guided, on a renamed copy

- **Context**: the cases of D79 were to come from HAR files recorded by hand in the DevTools, on the
  SAP BAIP ABAP trial. Before building on it, the option was weighed against the others (a
  specification only, replaying a `.http` file, a browser driving SAP Fiori elements alone, a
  recording guided by a script). Two facts weigh: the trial is a system shared by its users, whose
  objects need a suffix of their own (the SAP tutorials name them `…_###`), and a trial account
  lasts 30 days by default, so the recording is done again with each account and each release. A
  raw HAR also holds cookies, tokens and the code of SAPUI5.
- **Decision**: keep the trial as the oracle (what Fiori elements sends and what SAP answers), with
  a recording guided by a script, on a copy renamed for the shared system.
  - **`rapt abapgit <src> --suffix XYZ --out <dir>`** writes a copy of the abapGit files whose
    objects (Z, Y) all end with the suffix, in their file names and in every reference (CDS, BDEF,
    ABAP, XML), in the case of each reference. A name too long for its type (16 characters for a
    table, 20 for a message class, 10 for an authorization object, 30 otherwise) keeps its start;
    a collision is an error. The project is not changed.
  - **`scripts/fe-record-trial.mjs`**, run by the user on their machine (Playwright, Apache-2.0,
    their own browser session kept in `~/.rapt/`): it opens the preview, the user signs in, then
    plays each scenario the terminal describes and presses Enter. Each scenario is recorded in its
    own HAR, limited to `/sap/opu/odata4/` while recording (no SAPUI5 resource is written), turned
    at once into a case file (`trial-<scenario>-har.json`) and deleted. The user drives the UI: the
    script never drives SAP Fiori elements itself (fragile, and closer to what its license
    restricts).
  - The namespace of the service, which changes with the suffix, becomes the placeholder `{{NS}}`
    of the cases.
  - `scripts/fe-har-to-cases.mjs` stays for a HAR recorded by hand; replaying the known requests of
    a `.http` file against the trial is left to the round trip (D99).
- **Why**: the same scenarios, recorded the same way at each release, with as little sensitive data
  on the disk as possible; the cases keep the shape of standard OData requests, re-expressed on
  the fixtures of the project.
- **Not yet possible**: the scenarios need the draft variant of the fixture on the trial, which
  only exists in the tests (its draft tables are not DDIC objects), and the authorization object
  `ZAO_TRAVL` of the fixture names the field `ZAGENCY`, which the repository does not define: both
  are for the round trip (D99).
- **Tests**: `rename.test.ts` (names, lengths, case, collisions, a copy that compiles, the project
  unchanged); `fe-record.test.mjs` (a headless browser on a local page that plays the preview: one
  case file, the service only, no cookie nor resource, the HAR deleted); `fe-har.test.mjs` (the
  namespace placeholder).

## D84 — Round trip to the SAP BAIP trial (a): the repository for the trial

- **Context**: D99 of the plan compares Open RAP Runtime with SAP BAIP on the same sources, and D83
  records the protocol of Fiori elements on the trial. Three things kept the fixtures from being
  imported there: the draft variant only existed in the tests; its draft tables are created by
  Open RAP Runtime and are not DDIC objects; and a trial user cannot be granted authorizations of
  their own (the SAP tutorials replace the access conditions by `true`), while the Travel fixture
  checks the authorization object `ZAO_TRAVL` in its handlers and its access controls. The field
  `ZAGENCY` of this object is also not defined by the fixture.
- **Decision**:
  - **`fixtures/variants.json`**: the variants needed both by the tests and on SAP, as exact
    replacements per file (`null` removes a file). `draft` is the draft BO of D54 (the tests build
    `DRAFT_CHANGES` from it); `trial` leaves the authorizations out: `AUTHORITY-CHECK` becomes
    `sy-subrc = 0.` on the same line, the access conditions an unconditional `grant select`, and the
    authorization object is removed.
  - **Draft tables for SAP**: `rapt abapgit --suffix --out` adds to the copy the draft tables the
    BDEFs name and the project does not define, as the ABAP keyword documentation asks: the client
    first, a field per element of the CDS entity with its name and type (its data element, else the
    built-in type), the currency or unit reference of the amounts, and the admin include
    `SYCH_BDL_DRAFT_ADMIN_INC` (group `%ADMIN`). The project itself is not changed: Open RAP Runtime
    keeps creating its draft tables.
  - **`scripts/btp-roundtrip.mjs --suffix CR1 --out <dir>`** copies a fixture (default
    `fixtures/travel`), applies variants (default `draft,trial`), writes the renamed repository
    with its draft tables, an `expected.json` (variants, objects and their new names, the service
    path) and a `README.md` of the steps on the trial (abapGit for ADT, activation, preview,
    recording with D83, `$metadata`).
  - Still to come (D99 b): the activation results and the `$metadata` of SAP kept in
    `conformance/btp/<release>/`, the sources SAP must refuse (`fixtures/negative/`), the requests
    of reference in a `.http` file, and their comparison with Open RAP Runtime.
- **Why**: one definition of each variant, for the tests and for SAP; the user only pushes,
  pulls and activates.
- **Tests**: `roundtrip.test.mjs` (the variants: order, removal, text not found, unknown variant,
  applied to the fixture; the repository: renamed files, draft tables with client, elements,
  reference fields and admin include, no authorization, `expected.json`, `README.md`, an existing
  folder refused); the draft tests run on the variant read from `fixtures/variants.json`. The
  repository is not activated on SAP by the tests: the first activation on the trial will confirm
  or correct the draft tables and the `trial` variant (KNOWN_GAPS.md).

## D85 — First pull and activation on the SAP BAIP trial: abapGit XML, `total etag`, authorizations

- **Context**: the first pull of the Travel fixture on the SAP BAIP ABAP trial (2611, D84) imported
  20 objects of 23. The two metadata extensions failed with `The description is missing for …`
  and the service binding with `Object description is missing`, then `Import of object … failed`.
  Their XML put the fields directly under `<DDLX>` and `<SRVB>`. The abapGit of SAP BAIP writes
  them in sub-structures (`SAP-samples/abap-platform-rap-workshops`,
  `SAP-samples/abap-partner-reference-application`): a DDLX has `METADATA` (`NAME`,
  `DESCRIPTION`, `MASTER_LANGUAGE`); a SRVB has `METADATA` (`NAME`, `TYPE` `SRVB/SVB`,
  `DESCRIPTION`, `LANGUAGE`, `MASTER_LANGUAGE`) and `CONTENT` (`BIND_TYPE`, `BIND_TYPE_CATEGORY`
  1 for a Web API only, `BIND_TYPE_VERSION`, and per service its definition in
  `SERVICE_CONTENT/item/SRVD_REF`). The flat XML of BDEF and SRVD is the one SAP writes, and they
  imported.
- **Decision**:
  - `ddlxXml` and `srvbXml` (`authoring/abapgit.ts`) write this format, for `rapt abapgit`,
    `rapt new` and `rapt generate … binding`. A binding is written unpublished, without
    `ABAP_LANGU_VERSION` (that of the package applies).
  - `readSrvbXml` reads both formats; the VS Code extension reads both categories.
  - The DDLX and SRVB of `fixtures/` are rewritten in this format.
  - `rapt abapgit --suffix` (D83) renames a name in a path too, as the `URI` of `SRVD_REF`
    (`…/srvd/sources/zrt_ui_travelcr1`); a name after a namespace (`/DMO/ZRT_X`) is still left
    alone.
- **Context (activation)**: once pulled, the draft and trial variants of the fixture did not
  activate:
  - BDEF: `"( | changedocuments | early | extensible | late | with | {" was expected, not
    "total".` on `total etag LastChangedAt` written on its own line: in BDL `total etag` is an
    addition of `lock master` (`lock master total etag LastChangedAt`);
  - behavior pool: `Only reads can be performed on the field "SY-SUBRC" in the current ABAP
    language version.` on the six `sy-subrc = 0.` of the `trial` variant;
  - behavior pool: `No component exists with the name "%ASSOC-_BOOKING".`, `The data object
    "REQUESTED_AUTHORIZATIONS" does not have a component called "%ASSOC-_BOOKING".` and the same
    for `RESULT`: the authorization types of SAP have no `%assoc` for the to-child association
    `_Booking { create; }`; its creation is authorized as an update of the travel (*RAP -
    Authorization* of the ABAP keyword documentation).
  - warning: `Validation "validateMandatory" is not assigned to any determine action (not even
    "Prepare").` for the booking.
- **Decision (activation)**:
  - **BDEF031**: `total etag` anywhere but right after `lock master` is an error; the `draft`
    variant writes `lock master total etag LastChangedAt`.
  - The `trial` variant replaces each `AUTHORITY-CHECK` and the `COND #( WHEN sy-subrc = 0 … )`
    after it by `if_abap_behv=>auth-allowed`: it no longer writes `sy-subrc`.
  - The authorization types (`ts_eN_gauth_req`, `ts_eN_iauth_req`, `ts_eN_iauth_r`) no longer
    have `%assoc` (the failed responses keep it); the runtime asks the authorization of a creation
    by association as an update of its source (`%update`). The behavior pool of the fixture no
    longer names `%assoc-_Booking`. Open RAP Runtime has no `authorization:` addition per
    association (`create ( authorization : … )`), which would give it its own indicator.
  - The `Prepare` of the `draft` variant also runs `Booking~validateMandatory`.
- **Not done**: `rapt abapgit` still never changes an existing XML file: a project written by an
  earlier version keeps its flat DDLX and SRVB until they are deleted and written again. The
  warnings of the secondary key `entity` (`READ TABLE … WITH KEY TravelUUID = …`) are left.
- **Tests**: `abapgit-format.test.ts` (both writers, the Web API category, the flat binding still
  read, no flat DDLX or SRVB left in `fixtures/`); `web-api-app.test.ts`, `web-api.test.ts`,
  `rapt.test.ts` on the new category; `rename.test.ts` (the path renamed, the namespace not);
  `ir.test.ts` (BDEF031); `abap-generate.test.ts` (no `%assoc` in the authorization types);
  `roundtrip.test.mjs` (the variants: `lock master total etag`, no `sy-subrc` written, no
  `%assoc-_Booking`); `rap-authorizations.test.ts` (the creation of bookings by the update
  authorization of the travel).

## D86 — `use side effects` and the value help of the draft fixture for the scenarios of Fiori elements

- **Context**: in the Fiori elements preview of the draft fixture on the SAP BAIP trial (D85), the
  scenario `value-help` could not be played: no field has a value help. In the scenario
  `side-effects`, Total Price was updated only on Save, not when Booking Fee was left. Both follow
  from the sources: the fixture has no `@Consumption.valueHelpDefinition` and no `side effects`.
  On SAP a projection BDEF exposes the side effects of its base only with the header
  `use side effects;`. Open RAP Runtime ignored this header (BDEF003) and wrote the side effects
  of the base in the `$metadata` of every projection.
- **Decision**:
  - `use side effects;` of a projection BDEF is read (`BehaviorModel.useSideEffects`); without
    it the `$metadata` of a projection has no `Common.SideEffects`, as on SAP.
  - The `draft` variant of `fixtures/variants.json` (the BO of the scenarios, on the trial and in
    the draft tests) adds `side effects { field BookingFee affects field TotalPrice; field
    CurrencyCode affects field TotalPrice; }` to the travel, `use side effects;` to its
    projection, and a value help on `CurrencyCode` (`I_Currency`, a standard view of SAP and of
    Open RAP Runtime, D44). The reference fixture itself is not changed.
  - The scenario `value-help` opens the value help of Currency instead of Agency: the fixture has
    no agency entity.
- **Tests**: `csdl.test.ts` (no side effect without `use side effects`, the side effect with it,
  no warning); `roundtrip.test.mjs` (the draft variant); `rap-variant-features.test.ts` (its
  variant says `use side effects`).

## D87 — The administrative data of the drafts as on SAP BAIP

- **Context**: the scenarios recorded on the SAP BAIP trial (D84, release 2611) replay in
  `fe-protocol.test.ts`; the first difference of most of them is the administrative data of the
  drafts. On SAP the navigation `DraftAdministrativeData` of a draft entity leads to the entity set
  `I_DraftAdministrativeData` (type `I_DraftAdministrativeDataType`, keys `DraftUUID` and
  `DraftEntityType`, 17 properties: the users, the dates, `DraftAccessType`,
  `DraftIsKeptByUser`, `DraftIsCreatedByMe`, `DraftIsLastChangedByMe`, `DraftIsProcessedByMe`, the
  descriptions of the users), and every draft entity has `DraftEntityCreationDateTime` and
  `DraftEntityLastChangeDateTime`. Fiori elements selects them (the List Report reads
  `DraftAdministrativeData($select=DraftUUID,InProcessByUser,…,DraftIsCreatedByMe,…)`). Open RAP
  Runtime had an entity set `DraftAdministrativeData` with 6 properties, the table
  `rapt_draft_admin` itself.
- **Decision**:
  - The entity set is `I_DraftAdministrativeData`, its properties those of SAP, on the view
    `rapt_draft_admin_v` of the table (unchanged): `DraftEntityType` the root entity in upper case,
    `DraftAccessType` empty, `DraftIsKeptByUser` false, `ProcessingStartDateTime` the creation of
    the draft, `EnqueueStartDateTime` its last change, the descriptions the full names of
    `rapt_bususer` when the project has the table (D63), empty otherwise.
  - `DraftIsCreatedByMe`, `DraftIsLastChangedByMe` and `DraftIsProcessedByMe` depend on the user
    of the request: a field of the model may be `currentUserIn` a column, read as
    `column = <user>` in `$select`, `$expand`, `$filter` and `$orderby` (not stored).
  - The draft entities have `DraftEntityCreationDateTime` and `DraftEntityLastChangeDateTime`
    (`timestampl`, the columns of the draft table that the runtime already kept; `null` for an active instance
    in the `_all` view), hidden in the UI.
  - The navigation keeps its name `DraftAdministrativeData`; the UI and `SiblingEntity` (D81)
    are unchanged.
  - With D87 the recorded scenario `list-report` passes; the others are marked `"fails": "D88"`
    (`Prefer`, `Preference-Applied`, `Location`, 201 for `Edit`) or `"D89"` (advertised actions,
    `__CreateByAssociationControl`).
  - The round trip (D84) reads a working copy with CRLF line endings as LF (an older checkout with
    `core.autocrlf`), writes the fixture as a POSIX path in `expected.json`, warns when a name is
    cut before the suffix (16 characters for a table: `ZRT_D_BOOKING` with `CRG1`), and its
    step 4 records the cases to `results/cases` of the repository for the trial.
- **Tests**: `draft.test.ts` (the entity set, its properties, the `…ByMe` booleans for two users,
  in `$expand` and `$filter`, the dates on a draft and `null` on an active instance);
  `fe-protocol.test.ts` (`trial-list-report-har.json` passes); `roundtrip.test.mjs` (CRLF, the
  POSIX path, `--out` in step 4, a cut name).

## D88 — The answers of the requests as on SAP BAIP: preferences, ETag, Location

- **Context**: the scenarios recorded on the SAP BAIP trial (D84) give the status and the headers of
  each answer of SAP. After D87 their first differences were there: a `PATCH` with
  `Prefer: return=minimal` answers `204` with `Preference-Applied: return=minimal` and the new
  `ETag`; an action called with `Prefer: handling=strict` (every action of SAP Fiori elements)
  answers `Preference-Applied: handling=strict`; `Edit` and `Activate` answer `201 Created` with
  the `Location` of the draft or of the active instance; `Prepare` answers `204`, its messages in
  `sap-messages`. Open RAP Runtime answered `200` to the three actions, no `Preference-Applied`,
  no `ETag` on a `204`.
- **Decision**:
  - `Preference-Applied` names the preferences applied: `return=minimal` when the entity is not
    returned, `handling=strict` when it was asked (D88 does not refuse an action on a warning: the
    `412` of strict handling is a gap).
  - A `204` of `return=minimal` carries the `ETag` of the instance, read after the commit.
  - `Edit` answers `201` and the `Location` of the draft (also when the user resumes the draft or
    joins a collaborative draft); `Activate` answers `201` and the `Location` of the active
    instance; `Prepare` answers `204`. `Resume`, `Discard` and `Share` are unchanged (`Discard`
    `204` as recorded; `Resume` and `Share` were not recorded).
  - The cases written by hand in D79 (`draft-list-report.json`, `draft-object-page.json`) follow
    the recordings: `201` for `Edit` and `Activate`, `204` for `Prepare`.
  - With D88 the recorded scenarios `edit`, `discard` and `action` pass; `create`, `child`,
    `validation-error`, `side-effects` and `value-help` wait for D89 (advertised actions,
    `__CreateByAssociationControl`).
- **Tests**: `draft.test.ts` (Edit and Activate `201` with their `Location`,
  `Preference-Applied`, the `ETag` of a `204`, no preference applied without `Prefer`, Prepare
  `204`); `fe-protocol.test.ts` (the recorded scenarios); the status of `Edit` and `Activate` in
  `draft-collaborative.test.ts` and `cds-expressions.test.ts`.

## D89 — The controls of the instances as on SAP BAIP: creation by association, `Edit`, advertised actions

- **Context**: after D88 the recorded scenarios `create`, `child`, `validation-error`,
  `side-effects` and `value-help` (D84) still differed from SAP BAIP: SAP reads
  `$select=__CreateByAssociationControl/_Booking` before it offers the creation of bookings, and
  answers the creation of a draft with the actions advertised, `#<namespace>.acceptTravel: {}`
  and so on. Its `$metadata` (2611) has a property `__CreateByAssociationControl` of the complex
  type `<Entity>CbAControl` (one boolean per composition), the `InsertRestrictions` of the
  navigation on `__CreateByAssociationControl/_Booking`, and `Edit` in `__OperationControl` with
  `Core.OperationAvailable`. Open RAP Runtime put the compositions in `__OperationControl` and
  had no `Edit` there.
- **Decision**:
  - The compositions whose creation is under instance feature control or authorization (D36)
    go to `__CreateByAssociationControl` (`ODataEntityType.createByAssociationControl`), no
    longer to `__OperationControl`; in a draft they are `true`.
  - `Edit` of a draft root is under operation control when the update is (instance features or
    authorization): `__OperationControl/Edit`, `Core.OperationAvailable`, computed as the update
    of the active instance; `false` on a draft.
  - A full representation (no `$select`) advertises each action under operation control,
    `"#<namespace>.<action>": {}`, as SAP does (also `Edit` on a draft, as recorded).
  - The case files name the namespace of an advertised action `#{{NS}}.<action>`
    (`scripts/fe-har-to-cases.mjs`, the runner replaces the placeholder in the names).
  - With D89 the nine scenarios recorded on the trial pass. `SAP__Messages` on the entity types
    without draft (on SAP every entity type of a UI service has it) stays a gap (D81).
- **Tests**: `draft.test.ts` (`Edit` and `_Booking` controlled, the actions advertised on a new
  draft); `odata-write.test.ts` (`__CreateByAssociationControl`, advertised in a full
  representation only); `rap-authorizations.test.ts`; `csdl.test.ts` (snapshot);
  `fe-har.test.mjs` (`#{{NS}}.Edit`); `fe-protocol.test.ts` (the nine recorded scenarios).

## D90 — The `$metadata` compared with the one of SAP BAIP

- **Context**: the round trip (D84) brought back the `$metadata` SAP BAIP generated for the draft
  fixture (`conformance/btp/2611/metadata.xml`). Read by hand, it showed differences the
  recorded scenarios of SAP Fiori elements do not exercise (qualifiers of the side effects, value
  help service, `OnDelete`, labels of the data elements…). The plan (provisional D99, part b)
  asks for `rapt conformance compare`, so that each difference is listed, and its fix measured.
- **Decision**:
  - `rapt conformance compare <src> --sap <metadata.xml> [--suffix XYZ] [--out file] [--json]`
    generates the `$metadata` of the project and compares it with the one of SAP BAIP. Both are
    turned into facts: the key, properties (type, `Nullable`, `MaxLength`, `Precision`, `Scale`),
    navigations (`Partner`, `OnDelete`, constraints), complex types, actions and functions
    (binding, parameters, return type), entity sets and their bindings, and one fact per
    annotation (target, term, qualifier: the canonical text of its value), inline or in an
    `Annotations` block.
  - Names are normalized: a vocabulary by its short name whatever its alias (`SAP__common` and
    `Common` are `Common`), the schema of the service `self` (namespace or alias), the entity
    container `self.Container`, and the suffix of a renamed copy (D83) removed from the names on
    both sides (the project may be the fixture or the renamed copy). The type of a record that is
    the type of its term (`Capabilities.InsertRestrictionsType`) is optional and SAP leaves it
    out: it is ignored; a derived type (`UI.DataFieldForAction`) is kept. The order of the
    property values of a record does not matter, the order of a collection does.
  - The report (Markdown) counts the facts the same, only on SAP BAIP, only in Open RAP Runtime,
    and different, for the structure and the annotations, then lists the differences per target.
    It is a measure: the command always succeeds.
  - `conformance/btp/2611/metadata-diff.md` is the report of the draft fixture (variants `draft`
    and `trial`) against the trial 2611, kept up to date by `conformance.test.ts`
    (`toMatchFileSnapshot`): a change that removes a difference updates it with `vitest -u`.
    First measure: 237 facts the same, 209 differences. Step 5 of the README of the round trip
    runs the comparison.
  - D90 changes no output of Open RAP Runtime: the differences are fixed by later decisions, in
    the order of their effect on SAP Fiori elements.
- **Tests**: `conformance.test.ts` (normalization: aliases, namespace, container, suffix, record
  type; the report of the trial 2611; `rapt conformance compare --json`, refused without `--sap`).

## D91 — Sources SAP BAIP must refuse: `fixtures/negative`, system fields, function modules

- **Context**: the plan (provisional D99) asks for sources that SAP must refuse, so that the
  `standard` mode refuses what SAP BAIP refuses. Trying candidates on `rapt check` showed that
  Open RAP Runtime accepted two sources ABAP for Cloud Development refuses: `sy-subrc = 0.`
  (refused by the trial 2611 with `Only reads can be performed on the field "SY-SUBRC" in the
  current ABAP language version.`, D85) and `CALL FUNCTION` (no function module of the project,
  and almost none released on SAP BAIP). abaplint, configured for the Cloud version, accepts both.
- **Decision**:
  - `fixtures/negative/cases.json`: one case per source, each the business object of `rapt new`
    with exact text replacements and a prefix of its own (`ZRNA`…`ZRNK`), so that one pull on the
    trial tries them all independently. `control` has no change and must activate. Each case
    gives the diagnostic of `rapt check` (`expect.code`), the outcome on SAP BAIP (`sap`, `null`
    until the trial is tried) and, when unsure, what the trial must settle (`confirm`).
  - `node scripts/btp-roundtrip.mjs --negative --suffix XYZ --out <dir>` writes the cases for the
    trial, each prefix followed by the suffix of the user (3 characters at most: the table names
    have 16), with `expected.json` and the steps.
  - ABP012 (error), in the rewriting pass of the behavior pools: a system field written (`sy-xxx
    = …`, `CLEAR sy-xxx`), with the message of SAP BTP; `CALL FUNCTION`, whatever the function
    module (the released ones are not known before D94).
  - Two cases are refused by Open RAP Runtime but may be accepted at activation by SAP
    (`missing-handler`, `database-write-in-handler`), one accepted by Open RAP Runtime may be
    refused by SAP (`commit-in-handler`): the trial decides, and Open RAP Runtime follows SAP.
- **Tests**: `negative.test.mjs` (each case and its diagnostic, the repository for the trial).

## D92 — The `$metadata` closer to the one of SAP BAIP

- **Context**: the first comparison with the trial 2611 (D90) gave 237 facts the same and 209
  differences. Many are cheap to remove and follow what SAP BAIP generates for the same sources.
- **Decision**, each as in the `$metadata` of SAP BAIP:
  - Structure: a composition navigation has `<OnDelete Action="Cascade"/>`; a UUID property is
    not nullable (`Nullable="false"`, its initial value), except `DraftUUID` of an active
    instance; `PreserveChanges` of `Edit` is not nullable; `Prepare` and `Resume` have no return
    type (`Resume` now answers `204`, as `Prepare` since D88).
  - The controls of the instances (`__EntityControl`, `__OperationControl`,
    `__CreateByAssociationControl`): `Core.Computed`, `UI.HiddenFilter`, `UI.Hidden`. A
    composition navigation: `Common.Composition`.
  - The draft fields `IsActiveEntity`, `HasActiveEntity`, `HasDraftEntity`,
    `DraftEntityCreationDateTime`, `DraftEntityLastChangeDateTime`: `UI.HiddenFilter` (from
    `@Consumption.filter.hidden`, now read for every field); labels `Is active`, `Has active`.
  - A draft node: `Common.DraftNode` without record and `Common.DraftActivationVia` the entity set
    of its root (instead of a `PreparationAction`).
  - The side effects of a field: qualified `SAP__Field_<field>`, one per source field (the
    targets of several side effects of the same field merged), instead of `<field><n>`.
  - `UI.DataFieldForAction`: the action named with its binding parameter
    (`<namespace>.acceptTravel(<namespace>.TravelType)`) and `InvocationGrouping` `Isolated`
    unless the source says otherwise. `UI.PresentationVariant` no longer adds `Visualizations`.
  - `Common.CreatedBy`, `CreatedAt`, `ChangedBy`, `ChangedAt` on the entity type, from
    `@Semantics.user.*` and `@Semantics.systemDateTime.*` of its fields (or of its base).
  - `I_DraftAdministrativeData`: labels of SAP (`Draft Administration Data`, `Draft Entity ID`,
    `Draft (Technical ID)`), every element hidden but the users and the dates, the users with
    `Common.Text` to their descriptions.
  - After D92: 298 facts the same, 145 different (`conformance/btp/2611/metadata-diff.md`); the
    remaining differences are listed in KNOWN_GAPS.md.
- **Tests**: `conformance.test.ts` (the report of the trial 2611); `csdl.test.ts` (the entity
  annotations, the action with its binding, no `Visualizations`, `SAP__Field_BookingFee`;
  snapshot); `rap-variant-features.test.ts`.

## D93 — The identifiers of the interfaces of SAP are kept

- **Context**: to behave as SAP BAIP, the generated services use names that start with `SAP` or
  `sap`: the property `SAP__Messages` (D81), the qualifiers `SAP__Field_<field>` of the side
  effects (D92), the aliases `SAP__self`, the header `sap-messages`, the parameter `sap-client`,
  the paths `/sap/opu/odata4/…`, the namespaces `com.sap.vocabularies.*` and
  `com.sap.gateway.srvd.*`. The question was whether neutral names should replace them, since
  the project takes nothing proprietary from SAP (AGENTS.md, rule 2).
- **Decision**: they are kept.
  - They are identifiers of interfaces, not software of SAP: rule 2 and LICENSES.md are about
    the libraries the project uses (SAPUI5, `sap.fe`, CAP…), none of which is taken.
  - The vocabularies of SAP (`Common`, `UI`, `Communication`…, with `Common.Messages` and
    `Common.SideEffects`) are published by SAP under the Apache-2.0 license; the OData
    vocabularies of OASIS too.
  - Several cannot change without breaking the clients: OpenUI5 reads the header
    `sap-messages`; SAP Fiori elements understands only the namespaces `com.sap.vocabularies.*`;
    the requests SAP Fiori elements sends to SAP BAIP (the cases recorded on the trial, D83)
    select `SAP__Messages` by name. Renaming only the others (a qualifier, an alias) would not
    change the picture and would add differences with SAP BAIP.
  - The name SAP appears only to designate the system the services are compatible with; the
    project does not present itself as a product of SAP.
- **Tests**: none (no change of behavior).

## D94 — State messages on every entity of a business object; the capabilities of SAP BAIP

- **Context**: on SAP BAIP, `SAP__Messages` is a property of the entity types of the business
  objects of a UI service (`TravelType`, `BookingType`; not `I_DraftAdministrativeDataType`), and
  the entity sets carry capabilities Open RAP Runtime did not write (D90:
  `FilterRestrictions`, `SortRestrictions`, `DeepUpdateSupport`, details of
  `UpdateRestrictions`, of `SearchRestrictions` and of `NavigationRestrictions`).
- **Decision**:
  - Every entity type of a business object (an exposed entity with a behavior, or a draft
    entity) has `SAP__Messages` and `Common.Messages` in a service with a UI; without draft the
    property is an empty collection (no state message is stored outside a draft, D81).
  - Entity sets, as on SAP BAIP: no `InsertRestrictions` when insertable (the default);
    `UpdateRestrictions` with `DeltaUpdateSupported`, the `NonUpdatableNavigationProperties` (every
    navigation, those of the draft first) and `QueryOptions/SelectSupported`;
    `DeepUpdateSupport/ContentIDSupported` on an updatable set; `SearchRestrictions` of a
    searchable set with `UnsupportedExpressions` (`AND`, `NOT`, groups: the terms of `$search` are
    all required) and the `SearchSyntax` of SAP; `FilterRestrictions` with `Filterable`, the
    controls of the instances in `NonFilterableProperties` and the dates of a draft
    (`DraftEntity*DateTime`, `CreationDateTime` and `LastChangeDateTime` of the administrative
    data) filtered by a single interval; `SortRestrictions` with the controls in
    `NonSortableProperties`; `ReadRestrictions/Readable` false on `I_DraftAdministrativeData`
    (read through the navigation of an instance; the entity set itself stays readable).
  - `NavigationRestrictions` lists the compositions (insertable or not), the association to the
    parent (not insertable, no deep update) and `SiblingEntity` (no deep update, not insertable
    on the root), the navigations of the draft first; its records have no `Type`.
  - After D94: 312 facts the same, 129 different with the trial 2611.
- **Tests**: `conformance.test.ts` (the report of the trial 2611); `csdl.test.ts` (`SAP__Messages`
  on an entity without draft; snapshot); `odata-write.test.ts` (`SAP__Messages` empty without
  draft).

## D95 — JSON batch, single properties and `$value`

- **Context**: KNOWN_GAPS listed the JSON batch of OData 4.01 and `$value` as answered 400 or
  501 (phase 1 of the roadmap, provisional D83). SAP BAIP declares on its entity container that
  it accepts both batch formats (`Capabilities.BatchSupport`) and the functions of `$filter`
  (`Capabilities.FilterFunctions`).
- **Decision**:
  - `POST $batch` with `Content-Type: application/json` reads `{ "requests": [...] }`: each
    request has an `id`, a `method`, a `url`, optional `headers` and `body`; the requests of an
    `atomicityGroup` (next to each other, 400 otherwise) form a change set, one LUW (D23); the id
    of a request is its Content-ID, referenced as `$<id>` (letters, digits, `_.~-`) by the later
    requests, in a group or not. The answer is `{ "responses": [...] }` (`OData-Version: 4.01`):
    `id`, `atomicityGroup`, `status`, `headers`, `body` (JSON when the content is JSON); a failed
    group answers each of its requests with its error. `dependsOn` and `if` are not read: the
    requests run in order.
  - `GET Travel(…)/Description`: the value of a property, `{ "@odata.context": …, "value": … }`;
    `…/Description/$value`: its raw value as `text/plain` (a decimal with its scale); `204` for a
    null value. `$value` elsewhere: 400 (no media entity).
  - The entity container carries `Capabilities.BatchSupport` (`application/json`,
    `multipart/mixed`) and `Capabilities.FilterFunctions` (the list of SAP BAIP, all supported).
- **Tests**: `odata-write.test.ts` (JSON batch: atomicity group, `$id` reference, a read, a
  failed group, a group split; a property, raw values of a string, a decimal, a navigation);
  `conformance.test.ts`.

## D96 — The value help of the users of the drafts

- **Context**: on SAP BAIP, `CreatedByUser` and `LastChangedByUser` of
  `I_DraftAdministrativeData` have a value help (`I_DraftAdministrativeUserVH`, through a value
  help service, D90). Open RAP Runtime had none.
- **Decision**: a draft service exposes `I_DraftAdministrativeUserVH` (`UserID`, key, with its
  text `UserDescription`), a view of the runtime (`rapt_draft_user_vh`) over the users of the
  drafts (creators, last changers, users in process), named with `rapt_bususer` when the project
  has it (D63). `CreatedByUser` and `LastChangedByUser` of the administrative data have it as
  value help, inline (`Common.ValueList`) as every value help of Open RAP Runtime (D44), not
  through a value help service.
- **Tests**: `draft.test.ts` (the user of a draft in the value help, its `Common.ValueList`).

## D97 — `minchar`, and the number range intervals as on SAP

- **Context**: KNOWN_GAPS listed `cl_abap_char_utilities=>minchar` as missing, and a number range
  interval that `rapt/number-ranges.json` does not configure was created on the first
  `number_get`, where SAP BAIP raises `cx_nr_object_not_found` (D40).
- **Decision**:
  - `cl_abap_char_utilities=>minchar` is the null character (U+0000), below every other one.
  - In `standard` mode `cl_numberrange_runtime=>number_get` on an interval that is not configured
    raises `cx_nr_object_not_found` ("… not found (configure it in rapt/number-ranges.json)"); the
    `enhanced` mode (D45) keeps creating it from 1, a convenience of development.
- **Tests**: `utilities.test.ts` (the self-test checks `minchar`; `cx_nr_object_not_found` without
  configuration).

## D98 — Counts of the tiles read again; mandatory fields marked while editing

- **Context**: two gaps of KNOWN_GAPS: the counts of the dynamic tiles of the launchpad were read
  on load only (D37), and a mandatory field left empty was only reported by the save (D45).
- **Decision**:
  - A tile with a `count` may have `refresh`, in seconds (at least 10, LPD006 otherwise or
    without a count): the count is read again at that interval while the launchpad is visible,
    as the refresh interval of the dynamic tiles of SAP. Every count is also read again when the
    launchpad is shown again (`visibilitychange`).
  - In edit mode, the Object Page marks a mandatory field (`required`, from `field ( mandatory )`
    or `Common.FieldControl`) left empty when it is left: value state `Error`, "Fill in this
    field"; the mark goes when a value is entered. The service still checks on save (enhanced
    mode, D45).
- **Tests**: `launchpad.test.ts` (`refresh`, LPD006); `launchpad-ui.test.ts` (counts read again
  when the launchpad is shown again); `ui.test.ts` (a mandatory field emptied, then filled).

## D99 — Round 2 on the SAP BAIP trial: observed values, the `strict` variant

- **Context**: several behaviors of SAP BAIP cannot be guessed from the documentation nor from the
  first round (D84 to D86): what an action with a warning answers to `Prefer: handling=strict`,
  the value of `DraftEntityType`, whether a disabled action is advertised, `SAP__Messages` on the
  entities of a service without draft, and three negative cases (D91). The case files of the
  recordings keep the structure of the responses only (D79, D83), so they cannot answer the
  questions about values.
- **Decision**:
  - `responseShape` of `scripts/lib/fe-har.mjs` keeps, when asked (`observe`: property names,
    `Name*` for a prefix, `error`, `sap-messages`), the values of those properties in an
    `observed` member of the expectation, read by people and not compared by the runner. The
    users and their names (`…User`, `…UserDescription`) become `{{user}}`, the UUIDs `{{uuid}}`,
    the namespace `{{NS}}`. `scripts/fe-har-to-cases.mjs --observe a,b`.
  - The scenarios of `scripts/lib/fe-scenarios.mjs` name what they observe (`list-report`: the
    administrative data; `create` and `action`: the advertised actions and the controls) and the
    variants they need; a new scenario `strict-handling` plays an action that reports a warning.
  - `fixtures/variants.json`: variant `strict`, `acceptTravel` reports its message as a warning.
  - `conformance/btp/round-2.md`: the questions, what Open RAP Runtime does today, and the steps
    of the session (draft service with `strict`, recordings, `$metadata` of the draft service and
    of a service without draft, negative cases).
  - Static and factory actions on a draft instance stay answered 501: a factory action that
    creates a draft needs `%is_draft` in the derived types of EML (complete EML, phase 4).
- **Tests**: `fe-har.test.mjs` (observed values without user nor key, `error`, `sap-messages`);
  `fe-record.test.mjs` (the variants of the scenarios exist); `roundtrip.test.mjs` (the `strict`
  variant applies).

## D100 — Elements of to-one associations in the select list

- **Context**: `_Travel.TravelID as TravelNumber` in a view entity, or `_Agency.Name` in a
  projection, is among the most frequent constructs of RAP projections; Open RAP Runtime refused
  every path (CDS002). Phase 4 of the roadmap (provisional D86) starts with it.
- **Decision**:
  - A path of to-one associations ending with an element is an element of the entity, in a view
    entity (its own associations) or a projection (the associations of the projected entity),
    alone or inside an expression (D67). It is typed by the element it reaches and keeps its
    label; like a calculated element it is read-only (`Core.Computed`) and ignored in the bodies.
  - The model holds it as an expression `{ kind: "path", from: "self" | "source", associations,
    element }`; the PostgreSQL view computes it with nested correlated subqueries on the views of
    the targets (`(SELECT p0_0."TravelID" FROM "zrt_r_travel" p0_0 WHERE p0_0."TravelUUID" =
    "TravelUUID" LIMIT 1)`), so it is filtered and sorted like any element and `NULL` without a
    target; the views read by a path are created first. In the `_all` view of a draft, the path
    starts from the values of the draft and reads the active instances of its targets.
  - A to-many association in a path (no single value), an unknown association or element: CDS002,
    CDS004. Filters in a path (`_X[ … ]`) are not parsed yet.
  - The targets a path reads are part of the model whether the service exposes them or not (an
    aggregate view behind `_Stats.NoShows`, as on SAP): their views are built, hop after hop, from
    the calculated elements, the WHERE condition and the join conditions of the entity. Before
    0.9.2 a target that was not exposed was left out of the model and the path compiled to `NULL`
    without a diagnostic.
- **Tests**: `ir.test.ts` (type and expression of a path, CDS004, to-many refused; the view of an
  aggregate reached only through a path is built and read by the subquery);
  `cds-paths.test.ts` (a view entity, an expression and a projection; `$filter`; a draft; a body
  ignoring it; the label and `Core.Computed`).

## D101 — The WHERE condition of view entities

- **Context**: a view entity with a WHERE clause was compiled without it (warning CDS002): its
  view returned rows SAP does not return.
- **Decision**:
  - The CDS parser keeps the condition of the WHERE clause (the condition grammar of CASE WHEN,
    D67); the IR resolves it with the names of the select list: the columns of the source,
    `$projection` elements, to-one association paths (D100). `EntityModel.where` holds it.
  - The PostgreSQL view of the entity has the condition (`WHERE …` on its source); the views of
    the ABAP SQL of the behavior pools (D26) and of the projections read it.
  - The draft part of the `_all` view applies the conditions of the entity and of the views below
    it to the values of the draft: a draft instance is read through the same views as an active
    one.
  - What the condition grammar does not parse (`BETWEEN`, `IN`) and a WHERE in a projection:
    CDS002, an error (no longer a warning: the rows would differ from SAP).
- **Tests**: `ir.test.ts` (the condition resolved; CDS004 on an unknown name); `cds-where.test.ts`
  (a travel excluded, read by key: 404; bookings filtered on an element and through `_Travel`).

## D102 — `BETWEEN`, `IS INITIAL` and the WHERE of projections

- **Context**: D101 left `BETWEEN` and the WHERE of projections out. The ABAP keyword
  documentation of ABAP Cloud (`cds_cond` of CDS view entities) lists the relational expressions
  of a condition: comparisons, `BETWEEN`, `LIKE`, `IS NULL`, `IS INITIAL`; there is no `IN` list
  (abaplint does not parse it either). A projection view may have a WHERE condition on the
  elements of its projected entity.
- **Decision**:
  - `x [NOT] BETWEEN a AND b` is parsed as `x >= a AND x <= b` (negated with NOT), in a WHERE
    condition and in `CASE WHEN`.
  - `x IS [NOT] INITIAL` compares with the initial value of the type of `x`: `''` for the
    character types, `0` for the numbers, `'0…0'` for NUMC, `FALSE` for booleans, `NULL` for the
    types stored NULL when initial (dates, times, time stamps, UUIDs, D8).
  - The WHERE of a projection is parsed and resolved on the elements of the projected entity and
    its to-one associations; the view of the projection and the draft part of the `_all` view
    apply it (D101). Before, it was silently ignored.
  - `IN ( … )` stays refused (CDS001, the source cannot be parsed), as on SAP.
- **Tests**: `ir.test.ts` (BETWEEN, IS INITIAL, IN refused); `cds-where.test.ts` (a projection
  with BETWEEN and IS NOT INITIAL on top of a filtered view entity).

## D103 — `$session.user`, `system_language` and `client`

- **Context**: the PostgreSQL views of the CDS entities are shared by every request, so only
  `$session.system_date` was supported (D67); `$session.user` is common in RAP views (the
  instances of the user, a "created by me" flag).
- **Decision**:
  - `$session.user` (`char(12)`), `$session.system_language` (`lang`) and `$session.client`
    (`clnt`) are expressions of the select list and of the WHERE conditions (D101).
  - The views read `current_setting('rapt.user', true)` and `current_setting('rapt.language',
    true)`; the client is `'100'` (one client, D9). In a CDS view entity the client handling is
    implicit (SAP filters with `$session.client`): no client field is exposed (D9), but
    `$session.client` stays an operand. `sy-mandt` of the ABAP code is `100` too (the runtime of
    abaplint set `123`), so that both agree.
  - The other built-in session variables of CDS view entities: `user_timezone` is `UTC` (the user
    time zone of Open RAP Runtime, D40, also `sy-zonlo`), `user_date` the system date (`sy-datlo`,
    `sy-timlo` set like `sy-datum`, `sy-uzeit`). Since D131, the time zone of the user and the date
    there. The application session variables
    (`$session.bs_…`) stay CDS002.
  - Every LUW sets `rapt.user` (the ABAP name of the user) and `rapt.language` (the one-letter
    ABAP language of `Accept-Language`, as `sy-langu`) on its transaction, so that the ABAP SQL of
    the behavior pools reads them. The reads of the OData layer run in a transaction that sets
    them, only when a view of the model reads `$session.user` or `system_language`; otherwise
    nothing changes.
- **Tests**: `ir.test.ts` (`$session.user` accepted, another session variable refused);
  `cds-session.test.ts` (the user, the language of `Accept-Language`, the client, a flag computed
  with the user and filtered).

## D104 — Joins of view entities

- **Context**: a view entity with a join was refused (CDS002). Joins are less frequent than
  associations in RAP, but common in the read-only views of an application.
- **Decision**:
  - The CDS parser keeps the joins of the data source (kind, source, alias, ON condition);
    `inner join` and `left outer join` of tables and CDS entities are supported, `right outer`
    and `cross` joins stay CDS002 (an unknown joined source: CDS003).
  - An element `alias.column` of a joined source, or a column found in a single joined source,
    is an expression `{ kind: "column", source: alias }`: read-only like a calculated element,
    possibly a key element. The ON conditions are resolved like the WHERE (D101).
  - The PostgreSQL view joins the sources (`FROM primary AS t INNER JOIN … AS b ON …`), every
    column qualified by its alias; the views of the joined entities are created first. In the
    draft part of an `_all` view, a joined column is a correlated subquery on the joined source
    from the values of the draft (first match).
  - A left outer join without match gives `NULL`, read as the initial value, as ABAP SQL does.
- **Tests**: `ir.test.ts` (the joins of the model, a column without alias, a key of a joined
  source, right outer join and unknown source refused); `cds-joins.test.ts` (inner join of two
  tables, left outer join of an entity with a condition on it, a filter on a joined column,
  `Core.Computed`).

## D105 — Aggregate expressions, GROUP BY and HAVING

- **Context**: aggregate expressions were CDS002. The ABAP keyword documentation of ABAP Cloud
  (aggregate expressions of CDS view entities) fixes them: `MAX`, `MIN`, `SUM`,
  `AVG( [DISTINCT] arg AS dtype )` (the type is mandatory: DEC, CURR, QUAN, D16N, D34N or FLTP),
  `COUNT( DISTINCT arg )` and `COUNT(*)` (INT4); no STRING or RAWSTRING operand; an aggregate in
  the select list needs a `GROUP BY` that lists every non-aggregated field; `HAVING` follows a
  `GROUP BY`.
- **Decision**:
  - The CDS parser reads the aggregate expressions, `GROUP BY` and `HAVING`; the IR types them
    as above (`MAX`, `MIN`, `SUM`: the type of the operand) and checks the rules with CDS022:
    an aggregate without `GROUP BY`, a field outside the aggregates not listed in `GROUP BY`
    (its columns, also inside a calculated element), `AVG` without type or with another type,
    `COUNT` of a value without `DISTINCT`, an aggregate in an aggregate, a string operand.
  - The PostgreSQL view groups and filters (`GROUP BY …`, `HAVING …`); `COUNT` is cast to
    `integer` (INT4). The aggregated elements are read-only, like calculated elements.
  - Aggregates may appear inside another expression (a CASE, a CAST, a function), as SAP allows.
- **Tests**: `ir.test.ts` (the rules, with the messages); `cds-aggregates.test.ts` (COUNT(*),
  COUNT(DISTINCT), SUM, AVG, MAX per travel and currency, HAVING, Edm types, `Core.Computed`).

## D106 — UNION and UNION ALL of view entities

- **Context**: a view entity with a union was compiled as its first SELECT only (the other
  branches were not read). The ABAP keyword documentation of ABAP Cloud (`UNION` of CDS view
  entities) gives the rules: the same number of elements, the same element names and key
  elements in each branch, element annotations in the first branch only, the types of the first
  SELECT and a matrix of compatible types, no STRING or RAWSTRING without `ALL`, and the
  annotation `@Metadata.ignorePropagatedAnnotations: true` mandatory.
- **Decision**:
  - The CDS parser reads each branch (a nested SELECT after `UNION [ALL]`) like the first one
    (source, joins, WHERE, GROUP BY, elements); the IR builds each branch as a view entity and
    keeps them in `EntityModel.union`, the entity being the first branch.
  - The rules above are CDS022 errors; the type matrix is simplified to families (numbers,
    character-like types, the same type otherwise, CURR only with CURR of the same decimals) and
    its warnings are not reported. Associations in a union view: CDS002.
  - The PostgreSQL view is `SELECT … UNION [ALL] SELECT …`, the columns of the other branches
    cast to the types of the first SELECT; the sources of every branch are created first.
- **Tests**: `ir.test.ts` (the rules, with their messages); `cds-unions.test.ts` (UNION ALL of
  travels and bookings, a filter on it, UNION removing duplicates).

## D107 — Parameters of view entities

- **Context**: views `with parameters` were CDS002. A PostgreSQL view has no parameters, and
  the views of Open RAP Runtime are shared by every request.
- **Decision**:
  - The CDS parser reads `with parameters name : type` (with `@Environment.systemField`) and the
    actual parameters of a data source, `select from View( p: value )` (abaplint reads it as a
    function call when the value is a literal, as a name with parameters otherwise).
  - The IR types the parameters (built-in types, data elements; CDS014 otherwise); `$parameters.p`
    is an expression of the select list and the conditions, read by the view from the setting of
    the transaction `rapt.p_<view>__<parameter>`. An actual parameter is a literal, a parameter
    or a session variable; an unknown one is CDS004, a missing one without system field CDS022.
  - OData: the entity set of a parameterized view is of the type `<Set>Parameters` (keys: the
    parameters, non-nullable) whose contained navigation `Set` gives the results; the results
    type has the navigation `Parameters`. `GET View(p=…)/Set` (with `$filter`, `$select`…) sets the
    parameters on the transaction of the read, a system field defaulting to the date, the user,
    the language or the client of the request; a view reading a parameterized view with the
    values it gives sets them the same way. `View` or `View/Set` without the parameters: 400.
  - Not yet (CDS002): a projection of a parameterized view, a join or an association to one.
    Not supported: the ABAP SQL of the behavior pools on a parameterized view. The form of the
    `$metadata` follows the parameterized entity sets of SAP Fiori elements for OData V4 and is
    to confirm on SAP BAIP (round 2, D99).
- **Tests**: `ir.test.ts` (the parameters, `$parameters`, missing and unknown actual parameters,
  an unknown type); `cds-parameters.test.ts` (`View(p=…)/Set`, a system field from the session or
  given, 400 without parameters, a view passing a literal, the `$metadata`).

## D108 — CDS hierarchies and the OData recursive hierarchy

- **Context**: `define hierarchy` was CDS002, and a tree table of SAP Fiori elements (RAP
  treeview, read-only) needs the recursive hierarchy of OData V4 (`Aggregation.RecursiveHierarchy`,
  `Hierarchy.RecursiveHierarchy`, the transformations of `$apply`).
- **Decision**:
  - The CDS parser reads `define hierarchy … [with parameters] as parent child hierarchy( source …
    child to parent association … [directory … filter by …] [start where …] siblings order by …
    [depth …] [multiple parents …] [orphans …] [cycles …] )` and its element list (elements of the
    source, `$node.<attribute> as Alias`, associations of the source).
  - The IR checks it as SAP does: the source is a view entity exposing the hierarchy association,
    a self association compared with `=` only (CDS022, CDS004); START WHERE is implicit (the parent
    is initial) only when the parent node is numeric; SIBLINGS ORDER BY is mandatory and on no
    string; DEPTH (a literal or an integer parameter) only with ORPHANS IGNORE; CYCLES BREAKUP only
    with MULTIPLE PARENTS ALLOWED. `$node.hierarchy_rank`, `hierarchy_tree_size`,
    `hierarchy_parent_rank`, `hierarchy_level`, `hierarchy_is_cycle`, `hierarchy_is_orphan`,
    `node_id`, `parent_id` are typed as SAP documents them. PERIOD and GENERATE SPANTREE: CDS002;
    LOAD, CACHE and NODETYPE only tune the database or inform analytical engines: ignored.
  - SQL: the view of a hierarchy is a recursive query on its source view: the root nodes (START
    WHERE; with ORPHANS ROOT, the nodes whose parent is missing, flagged), then the children
    through the ON condition, each with the sibling ranks from its root (`$path`): their order is
    the preorder, which gives the hierarchy attributes. DIRECTORY … FILTER BY filters the source.
    The exceptions SAP raises — a cycle (CYCLES ERROR, the default), a node with several parents
    (MULTIPLE PARENTS NOT ALLOWED, the default; LEAVES ONLY for an inner node), an orphan (ORPHANS
    ERROR) — are raised by the view (`rapt_hierarchy_error`), cycles first. Every hierarchy of the
    project is in the model with its source, for the ABAP SQL of the behavior pools.
  - OData: an exposed entity annotated `@OData.hierarchy.recursiveHierarchy: [{ entity.name: … }]`
    has both annotations of the qualifier of the hierarchy (its name), NodeProperty the node
    element, ParentNavigationProperty its to-one self association, and the properties
    LimitedDescendantCount, DistanceFromRoot, DrillState, LimitedRank (computed, hidden), with the
    vocabularies Aggregation and Hierarchy. `@UI.presentationVariant` gives RecursiveHierarchyQualifier
    and InitialExpansionLevel. A hierarchy with parameters, or whose association compares several
    elements: CDS002; a missing node element or parent association: CDS022.
  - The runtime serves the requests of the OData V4 model of OpenUI5 for a tree table:
    `ancestors(…, filter(…)/search(…), [n,] keep start)`, `descendants(…, filter(…), n)`,
    `orderby(…)` (the siblings), `Hierarchy.TopLevels(…, Levels=n, ExpandLevels=[…], Show=[…])`,
    then `$skip`, `$top`, `$count`, `$select`, `$expand`. It reads the nodes the user may read
    (access controls, drafts), the preorder of the hierarchy view, and computes the result in
    preorder; a node whose parent cannot be read is left out with its descendants. DrillState and
    DistanceFromRoot follow the unlimited hierarchy of the Hierarchy vocabulary (the sub-hierarchy of
    `descendants`).
  - To confirm on SAP BAIP (round 2, D111): the qualifier, the names of the four properties, the
    distance of a node read by `descendants`.
- **Tests**: `ir.test.ts` (the checks of SAP); `cds-hierarchies.test.ts` (preorder and attributes,
  DEPTH by parameter, siblings descending, CYCLES BREAKUP and ERROR, ORPHANS ROOT and ERROR,
  multiple parents; `$metadata`, TopLevels with Levels, ExpandLevels, orderby, paging, descendants,
  ancestors with filter and search, another qualifier).

## D109 — Late numbering

- **Context**: `late numbering` was BDEF002 and `adjust_numbers` ABP007: a BO whose keys are drawn
  gaplessly at the end of the transaction (numbers of documents, items) could not run.
- **Decision**:
  - The BDEF accepts `late numbering [in place]` on the entities of a managed BO (not in a projection
    BDEF, which reuses it: BDEF012). As on SAP, the direct children of an entity with late
    numbering have it too, and it excludes early numbering (BDEF032). The saver class must redefine
    `adjust_numbers` (ABP002), declared `CHANGING mapped TYPE RESPONSE FOR MAPPED LATE reported
    TYPE RESPONSE FOR REPORTED LATE` (and `failed` with `cl_abap_behavior_saver_failed`); its
    `cleanup` is called after the save. MAPPED LATE of such an entity has `%pre` (`%pid`, and the
    preliminary key `%tmp`) and `%key`.
  - Interaction phase: a created instance gets a `%pid`, returned in `mapped` and accepted in the
    keys of the next EML statements, and a preliminary key in its initial key fields, which no
    instance has (negative integers, the highest NUMC values, `#`-prefixed texts, new UUIDs): the
    buffer, the locks and the content IDs of a changeset use it.
  - Late save phase: after the determinations and validations on save, `adjust_numbers` gets one
    row per created instance (`%pid`, `%tmp`) and fills `%key`; the instances take their final keys,
    the foreign keys of their children follow; then the managed write and `save_modified`. A
    created instance left without final key is a runtime error, as on SAP.
  - OData: the response of a create, its `Location` and the parts of a changeset are rendered with
    the final keys.
  - With draft: D240. `CONVERT KEY` came with D150. Different from SAP: during the interaction phase the key fields hold the
    preliminary values instead of initial ones.
- **Tests**: `ir.test.ts` (the model, BDEF032 on a child without late numbering, ABP002 without
  `adjust_numbers`); `rap-late-numbering.test.ts` (a deep create numbered by `adjust_numbers`, the
  `Location`, a new item of an existing order, a changeset with content IDs).

## D110 — The draft indicator `%is_draft` in EML

- **Context**: the derived types of a draft BO had no `%is_draft`: ABAP code of SAP using it (`%tky`
  with the indicator, `%is_draft = if_abap_behv=>mk-on` in a creation, `%is_draft = key-%is_draft`
  in a copy) did not compile, and a factory action on a draft answered 501.
- **Decision**:
  - The derived types of the entities of a draft BO have `%is_draft` (ABP_BEHV_FLAG) in `%tky` and
    in the rows of the creations.
  - The rows the runtime gives the handlers carry the indicator of their instance: on in the
    transaction of a draft (D81), off in a transaction on the active instances. EML reads it back,
    as SAP: a key without it (off) names the active instance.
  - A read of the other image goes to it: the draft table from an active transaction, the active
    table from the transaction of a draft. Changing the other image is a runtime error (not yet).
  - A creation with `%is_draft` on in a transaction on the active instances creates a new draft
    (administrative data of the user, the draft tables; the children created by association with
    it are drafts of it), written by the save; `mapped` carries `%is_draft`.
  - OData: a factory action answers the draft its handler created (`IsActiveEntity` false). A
    factory action on a draft instance runs in the transaction of the draft; a root it creates is a
    draft of its own (its DraftUUID), apart from the draft it was called on. Static actions stay on
    the collection (G1d).
  - Not yet: changing the other image in EML; the determinations on modify of a draft created by
    EML in an active transaction (they run on its first change).
- **Tests**: `eml-draft.test.ts` (a factory action creating a draft from an active instance and
  from a draft, its administrative data); the draft and variant tests run with the indicator.

## D111 — Round 2 on the trial: the CDS of D100 to D110

- **Context**: the CDS features of D100 to D108 follow the documentation of SAP; their `$metadata`
  and their answers (the recursive hierarchy above all) are to confirm on SAP BAIP, like the
  protocol of D99.
- **Decision**:
  - `fixtures/cds` holds views on the tables of the Travel fixture: a join, a path, `$session`,
    BETWEEN and IS NOT INITIAL (`ZRT_I_CdsBooking`); COUNT, SUM, MAX with GROUP BY and HAVING
    (`ZRT_I_CdsBookingStats`); UNION ALL (`ZRT_I_CdsDates`); a parameter (`ZRT_I_CdsTravelByStatus`);
    a table entity, a view with `@OData.hierarchy.recursiveHierarchy` and its hierarchy
    (`ZRT_CDSNODE`, `ZRT_I_CdsNode`, `ZRT_I_CdsNodeHier`); a class that fills the nodes on the
    trial (`ZRT_CL_CDS_FILL`). The variant `cds` adds them (`add`, a new member of the variants)
    and exposes them in the service.
  - `scripts/btp-read-trial.mjs` reads, with the session of the browser of the recordings, the
    `$metadata` and the reads of `scripts/lib/cds-reads.mjs` on the trial, and writes the answers
    without user name, key, namespace or suffix.
  - `cds-round2.test.ts` builds the variant, reads each view, and replays the reads of the
    hierarchy: when the answers of the trial are in `conformance/btp/<release>/cds/`, Open RAP
    Runtime must give the same rows and count.
  - `fixtures/negative` gets two CDS cases: COUNT(*) without GROUP BY (CDS022) and
    `$session.bs_system_id` (CDS002, which SAP documents: to settle).
  - Late numbering (D109) and `%is_draft` (D110) are not in round 2 yet (no draft BO with late
    numbering on SAP, and the factory action of the fixture creates an active copy).
- **Tests**: `cds-round2.test.ts`, `roundtrip.test.mjs` (the variant `cds`), `cds-reads.test.mjs`
  (the URLs, the neutral answers), `negative.test.mjs` (the two cases).

## D112 — The command line is `@open-rap/cli`, a package of the npm organization

- **Context**: `open-rap-runtime` (D65) has no scope: an unscoped package belongs to user accounts,
  so it appeared on the account of the maintainer, not in the organization `open-rap` that holds
  `@open-rap/model`, `@open-rap/compiler` and `@open-rap/runtime`.
- **Decision**: `packages/cli` is published as `@open-rap/cli` (`npm install -g @open-rap/cli`,
  `npx @open-rap/cli check .`); the command stays `rapt` (D65). The four npm packages are packages
  of the organization, with the same trusted publisher (D78). Once, by hand: publish
  `@open-rap/cli` for the first time (the trusted publisher of a package is declared on its page,
  so the package must exist), declare `release.yml` as its trusted publisher, then deprecate
  `open-rap-runtime` (`npm deprecate open-rap-runtime "moved to @open-rap/cli"`) and unpublish it
  if npm allows it.
- **Tests**: `packages/cli/test` (the package and its command); the release workflow installs the
  packed `@open-rap/cli` and runs `rapt`.


## D113 — The MCP server as an OAuth 2.0 protected resource

- **Context**: an MCP client that supports the authorization of the protocol (Claude, VS Code)
  connects to a server it only knows by its URL: on a `401`, it looks for the metadata of the
  protected resource (RFC 9728), which name the authorization server, then signs the user in
  there (PKCE, dynamic client registration or a client given by hand). `/mcp` answered a bare
  `Bearer realm="open-rap-runtime"`: the client did not know where to sign in, the server could
  only be used with a token obtained by other means.
- **Decision**: in OIDC mode, the application is the resource server and the identity provider
  stays the only authorization server (the application never issues tokens):
  - `GET /.well-known/oauth-protected-resource/mcp` (and `/.well-known/oauth-protected-resource`
    for the clients that do not insert the path) returns, without authentication: `resource`
    (`<PUBLIC_URL>mcp`), `authorization_servers` (`OIDC_ISSUER`), `bearer_methods_supported`,
    `scopes_supported` (`OIDC_MCP_SCOPES`, when given) and `resource_name` (the name of the MCP
    server);
  - a refused request gets `WWW-Authenticate: Bearer realm="open-rap-runtime",
    resource_metadata="…"`, with `error="invalid_token"` when a token was given and refused,
    `error="insufficient_scope"` with a `403` (required role missing), and `scope="…"` when the
    scopes are configured;
  - the token is verified as before (issuer, signature, `OIDC_AUDIENCE`, `OIDC_REQUIRED_ROLE`):
    the audience of the tokens of an MCP client is the resource, `OIDC_AUDIENCE=<PUBLIC_URL>mcp`;
  - in development (`AUTH_MODE=none`), nothing changes: no metadata, the development user.
- **Why**: an agent signed in as a user of the IdP acts with that user's authorizations, access
  controls and messages, as in the UI; no secret to paste into the agent. The registration of the
  clients and the consent stay with the IdP (Auth0, Keycloak, Entra ID…), which already does it.
- **Tests**: `runtime/test/mcp-oauth.test.ts` (metadata, challenges, audience, required role,
  environment).

## D114 — Unique ABAP user names

- **Context**: ABAP knows a user by a name of at most 12 characters: `sy-uname`, the
  administrative fields (`abp_creation_user`, `abp_lastchange_user`), `aspect user` of the
  access controls, the owner of a draft. The runtime gave the identifier of the identity provider
  cut to 12 characters in upper case. Two identifiers with the same beginning
  (`jean.dupont@acme.com`, `jean.dupont@acme-consulting.com`: `JEAN.DUPONT@`) became the same ABAP
  user, without any message: each one read the documents of the other through `aspect user` and
  passed the checks of the owner in the behavior pool. SAP BAIP does not derive the name from the
  e-mail: a business user gets a user ID of 12 characters (`CB9980000123`), the e-mail being an
  alias of the sign-in.
- **Decision**:
  - each identifier of the identity provider (`OIDC_USER_CLAIM`, the development user, a client of
    the *client credentials* flow) gets its own ABAP name, given at its first request and kept in
    `rapt_abap_user` (`idp_id`, `abap_name` unique), created at the first use like the views of the
    UI (D51), outside the schema of the business objects;
  - the name is the identifier in upper case when it fits in 12 characters and no other identifier
    has it; otherwise a generated name `CB` + 10 digits from the sequence `rapt_abap_user_seq`
    (from `CB9980000001`, the form of the user IDs of SAP BAIP); a name, once given, never changes;
  - several processes (instances, serverless functions) give the names through the unique
    constraints of the table (`ON CONFLICT DO NOTHING`, then read again): the first one wins, the
    others read its name;
  - the OData service and the MCP server resolve the name after the authentication, for every
    request; the names are kept in memory per process;
  - in every mode: it is a matter of security, not a difference with SAP.
- **Why**: the same ABAP code as on SAP (`CreatedBy = sy-uname`, `aspect user`) stays correct
  whatever the identifiers of the provider; the short identifiers (Keycloak usernames, `DEV_USER`)
  keep their readable name, as before.
- **Tests**: `runtime/test/abap-users.test.ts` (short identifier kept, two long identifiers with
  the same beginning, a name already taken, the names kept in the database, the administrative
  fields written through MCP).

## D115 — The user menu of a standalone application

- **Context**: the shell bar with the avatar, the user menu and *Sign Out* (D37) was shown only
  when the application is opened behind a launchpad. Deployed alone with browser sessions
  (`AUTH_MODE=oidc`), an application had no way to show who is signed in nor to sign out:
  testers sharing a demo under several users (a requester, an agent, a manager) had to type
  `/auth/logout`. They also could not tell which generated ABAP name (`CB…`, D114) is theirs in
  *Created By*. On the Object Page, the title of a section with a form was not shown: a section
  with one sub-section shows the title of the sub-section in place of its own (OpenUI5), and the
  sub-section was generated with `showTitle="false"`.
- **Decision**:
  - when `/launchpad/config` does not answer, the UI reads `/auth/me`; with a session, the shell
    bar of the application is shown with the avatar (initials), and its menu gives the name, the
    identifier, the ABAP name (`$permissions`, D114) when it differs, the roles and *Sign Out*
    (`/auth/logout`: the session and the IdP session);
  - `/auth/me` returns `initials` and `logout` as well (no cache);
  - without browser sessions (development, bearer tokens only), `/auth/me` does not exist: no
    shell bar, as before; behind a launchpad, its shell bar, as before;
  - a section of the Object Page with one form shows its title; a table keeps it in its toolbar.
- **Why**: SAP Fiori apps always show the user and the sign-out in the shell; the identity of the
  signed-in user matters as soon as authorizations differ by user.
- **Tests**: `runtime/test/ui-user-menu.test.ts` (browser: login at a test OIDC provider, avatar,
  menu with the identifier, ABAP name and roles, sign-out at the provider),
  `runtime/test/auth-session.test.ts` (`/auth/me`), `compiler/test/ui.test.ts` (section titles).

## D116 — The avatar of a standalone application in the title of the page

- **Context**: D115 showed, above the pages of a standalone application with browser sessions, a
  shell bar with the title of the application and the avatar. Under it, the title of the List
  Report repeats the same name: on a phone the two bars take a fifth of the screen for one
  title and one avatar.
- **Decision**:
  - standalone with browser sessions, no shell bar: `/auth/me` fills `ui>/me` (not `ui>/shell`),
    and the avatar is in the `navigationActions` of the title of the List Report, of the Object
    Page (`ObjectPageDynamicHeaderTitle`) and of the Overview Page, at the right of the title;
  - the user menu (names, ABAP name, roles, *Sign Out*) belongs to the component
    (`openUserMenu`): the avatar of a page and the one of the shell bar of a launchpad open the
    same menu;
  - behind a launchpad, its shell bar as before (D37); without browser sessions, no avatar.
- **Why**: a SAP Fiori elements application without a launchpad has no shell bar of its own; the
  title of the page is where its actions sit, and on a phone every line counts.
- **Tests**: `runtime/test/ui-user-menu.test.ts` (browser: no shell bar, the avatar in the title,
  its menu and the sign-out), `runtime/test/launchpad-ui.test.ts` (the shell bar behind a
  launchpad).

## D117 — Exact packed arithmetic from `@abaplint/runtime` 2.14.41

- **Context**: since M4 the arithmetic of the abaplint runtime on packed numbers (`p`) went
  through JavaScript numbers (D8, KNOWN_GAPS.md): `12345678901234567.89 + '0.01'` lost its last
  digits, and D90 of the roadmap considered rewriting every arithmetic expression of the behavior
  pools to fix it. `@abaplint/runtime` 2.14.41 (with `@abaplint/transpiler` 2.14.41 and
  `@abaplint/core` 2.120.126) computes `+`, `-`, `*` and `MOD` exactly when one operand is a `p`
  and the other one a `p`, an `i` or an `int8`, on scaled `BigInt` values. Checked again on the new
  versions: the division (`/`) still goes through a JavaScript number (with an `f` operand the
  calculation type is `f`, as on SAP); the `int8` bounds of `LOOP AT … FROM … TO` still mix `BigInt` and numbers (the rewriting
  pass keeps its `CONV i( … )`, D80); an enumerated object converted to text still gives its base
  value (the kernel keeps its conversion, D80); abaplint now types the existence check
  `SELECT SINGLE @abap_true … INTO @DATA(x)` (`c LENGTH 1`), the other inline `SELECT` targets
  of D80 are still `void`. `@abaplint/core` 2.120.126 also types a field of a table whose
  built-in type is `UTCLONG` as `utclong` (it was `c LENGTH 27`), and the database schema that
  `@abaplint/transpiler` 2.14.41 builds in every run (not used here: D9) rejects that type, so a
  project with a `utclong` column (`abap.utcl`, `abp_lastchange_utcl`) no longer transpiled.
- **Decision**: the project moves to these versions and relies on the abaplint runtime for the
  exact addition, subtraction, multiplication and `MOD` of packed numbers; nothing is rewritten in
  our layers (rule 3 of AGENTS.md). The division and `UPDATE dbtab SET col = @value` stay known
  gaps; the rest of D80 is unchanged (the declaration of the existence check by the
  rewriting pass is kept: it gives the same type, `abap_boolean`). The shadow tables given to the
  transpiler (D19, D26) declare a `utclong` column as `CHAR 27`, the type abaplint gave it so far:
  the ABAP code sees the same type as before and the kernel converts it as before; the data
  elements of type `UTCLONG` (`utclong` in ABAP) are unchanged.
- **Why**: the most common calculations of a behavior pool on amounts and quantities (totals,
  price × quantity, discounts as a difference) become exact without a rewriting pass of our own;
  the remaining gap is smaller and documented precisely.
- **Tests**: `runtime/test/rap-variant-sql-writes.test.ts` (`( x + 1 ) * 3 - x - x` and `MOD 7`
  on a packed number of 29 digits, written by the kernel and read back exactly from PostgreSQL),
  `compiler/test/abap-generate.test.ts` (a table entity with an `abap.utcl` column read by ABAP SQL
  transpiles).

## D118 — The copy action of an instance hierarchy

- **Context**: SAP released the RAP copy action with ABAP 9.16 / SAP BAIP, ABAP Environment 2508
  ([feature table](https://help.sap.com/docs/ABAP_Cloud/abap-cloud-docs_abap-keyword-documentation_abap-for-cloud-development/abenrap_feature_table.html)).
  `rapt check` answered `BDEF003 unknown statement ignored: copy action …`, and the BO had no such
  action. What SAP documents:
  - [`copy action`](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENBDL_COPY_ACTION.html):
    `copy action [( features : instance | global, precheck, authorization : none | update |
    global | instance, lock : none )] Name [external 'Name'];`, a RAP hierarchy action that
    duplicates a node of an editable treeview; it is written only in the curly brackets of
    `instance hierarchy`; it is an instance-bound factory action (`%cid` of the result instance),
    implemented by the application in a handler `FOR MODIFY` of the behavior pool; managed and
    unmanaged BOs; a projection or interface BDEF reuses it with `use action`
    ([glossary](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENRAP_COPY_ACTION_GLOSRY.html)).
  - [`instance hierarchy CDSHierarchy { … }`](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENBDL_INSTANCE_HIERARCHY.html):
    the CDS hierarchy of the entity, and in brackets the optional copy action and reorder action
    ([`reorder action`](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENBDL_REORDER_ACTION.html),
    with `field ( hierarchy-index )`, `ascending association`, `descending association … { with
    cascading delete; }`); not allowed in a projection or interface BDEF, whose hierarchy actions
    are reused with `use action`.
  - The [factory actions](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENBDL_ACTION_FACTORY.html):
    for each `%key` of an instance-bound factory action, the created instances are in `mapped`.
  - OData: the vocabulary Hierarchy of SAP names the copy action of a recursive hierarchy in
    [`Hierarchy.RecursiveHierarchyActions/CopyAction`](https://github.com/SAP/odata-vocabularies/blob/main/vocabularies/Hierarchy.md#RecursiveHierarchyActionsType):
    a bound action without parameter returning the copy of the node (`Template_CopyAction`); the
    parent of the copy is then set by a PATCH of the parent navigation property.
- **Decision**:
  - The BDEF parser reads `instance hierarchy Name { … }` and its `copy action` with the
    additions and `external`; the other statements of the block are kept as text (`instance`,
    `hierarchy` and `copy` stay usable as names).
  - The IR makes the copy action an instance-bound factory action of one instance (`factory`,
    cardinality `[1]`, `copy: true`) of the entity, so that everything a factory action has
    applies: derived types with `%cid` and `%tky`, the handler `FOR MODIFY … FOR ACTION`
    (ABP002 when it is missing), feature control, precheck, authorization, the run in the
    transaction of a draft (D81, D110), `use action` in a projection, EML `EXECUTE`. The entity
    behavior keeps `instanceHierarchy` (the CDS hierarchy, the copy action).
  - Checks as SAP: BDEF034 for a copy action outside `instance hierarchy`, a second copy action,
    or a name taken by another action; BDEF033 when `instance hierarchy` names something that is
    not a CDS hierarchy (D108) whose source is the entity, or appears twice; BDEF012 in a
    projection BDEF. The other statements of the block (reorder action, hierarchy index field,
    ascending and descending associations), `lock : none`, `authorization : …` and `external` are
    BDEF003 warnings: not supported yet.
  - OData: the copy action is a bound action returning the entity type, like a factory action;
    an exposed entity with a recursive hierarchy (D108) whose behavior exposes a copy action gets
    `Hierarchy.RecursiveHierarchyActions` with the qualifier of its hierarchy and `CopyAction`, the
    action qualified by the namespace of the service.
  - The generated UI: no button of its own; annotated `@UI.lineItem` or `@UI.identification`
    `#FOR_ACTION`, it is a button like a factory action: the copy opens. The UI has no tree
    table (D108).
- **Why**: SAP defines the copy action as an instance-bound factory action implemented by the
  application, so the runtime of the factory actions is its exact semantics; nothing of it is
  managed by the framework. The checks are those the documentation states.
- **Assumptions** (SAP is silent, to confirm on SAP BAIP 2508+): the cardinality of the result is
  one instance (the Template_CopyAction of the vocabulary returns the copy of the node); the source
  of the CDS hierarchy is the entity of the behavior; the `$metadata` of SAP carries the copy
  action in `Hierarchy.RecursiveHierarchyActions` with the namespace of the service (not the alias);
  whether the descendants are copied is the choice of the handler (the vocabulary says the
  descendants are copied, the BDEF leaves the implementation to the application).
- **Tests**: `compiler/test/bdef-parser.test.ts` (the example of the keyword documentation with
  every statement of the block and the additions, a copy action outside the block, the names
  `instance`, `hierarchy`, `copy`); `compiler/test/ir.test.ts` (the model of the action and its
  handler, ABP002, BDEF033, BDEF034, BDEF003, BDEF012); `runtime/test/rap-copy-action.test.ts`
  (a BO of nodes: `$metadata`, the copy by the behavior pool and the recursive hierarchy that
  shows it, its feature control; a draft BO of folders through projections: the copy of a folder
  of the draft is a draft, kept by the activation).

## D119 — RAP change documents

- **Context**: `changedocuments` was ignored (BDEF003) and listed ❌: a managed BO of SAP that logs
  its changes (ABAP 9.16, SAP BAIP, ABAP Environment 2508) built, but recorded nothing. The roadmap
  planned "change documents written by the managed runtime" in phase 4 (provisional D89).
- **SAP semantics** (read in full):
  [RAP - `changedocuments`](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENBDL_CHANGE_DOCUMENTS.html),
  [RAP - `changedocuments`, Options](https://help.sap.com/doc/abapdocu_cp_index_htm/CLOUD/en-US/ABENBDL_CHANGEDOCS_OPTIONS.html),
  the [feature table](https://help.sap.com/docs/ABAP_Cloud/abap-cloud-docs_abap-keyword-documentation_abap-for-cloud-development/abenrap_feature_table.html),
  the RAP guide [Integrating Change Documents](https://help.sap.com/docs/ABAP_PLATFORM_NEW/fc4c71aa50014fd1b43721701471913d/0dd9323b464244538295fc7457c39d8f.html)
  and [Evaluating Change Document Data](https://help.sap.com/docs/ABAP_Cloud/f055b8bf582d4f34b91da667bc1fcce6/f076e967e58f40008d2f396feff44926.html),
  [Reading Change Documents](https://help.sap.com/docs/BTP/65de2977205c403bbc107264b8eccf4b/c34f02daa1824f96a9a9e2cb2017d80f.html)
  and [Writing Change Documents](https://help.sap.com/docs/BTP/65de2977205c403bbc107264b8eccf4b/bf7a980559e44ddf91cbf6a0f6696387.html),
  the sample of `SAP-samples/abap-platform-reuse-services` (a change document object, data
  elements with *Change Document Logging*, a custom entity reading through `cl_chdo_read_tools`).
  In short: managed BOs only, strict mode and a persistent table required; one change documents
  master per BO with its change document object (only its name matters: the options of the object
  are not evaluated), dependents below it forming a tree, `by _Assoc` to the master or the ancestor
  association; options `create`/`delete` `none|key|data`, `update` `none|data`, each once, at
  least one, defaults `create : key, update : data, delete : key`; relevant fields typed with a
  data element with the change document flag or a CDS simple type with
  `@AbapCatalog.typeSpec.changeDocumentRelevant: true`; no code in the behavior pool; the active
  persistence is logged (an instance created and changed in a LUW is a creation with its last
  values); actions are logged by the standard operations they run; a projection or an interface
  reuses the documents of its base; `asynchronous` writes with the background processing framework
  the data determined at save; `utc` records the time in UTC rather than the system time zone; `for
  persistent tables` is not available in ABAP Cloud. Released on SAP BAIP (Cloudification
  Repository): `CL_CHDO_READ_TOOLS`, `CL_CHDO_WRITE_TOOLS`, `CL_CHDO_DELETE_TOOLS`,
  `CL_CHDO_OBJECT_TOOLS_REL` and their exceptions; `I_ChangeDocument_2` and `C_ChangeDocument_2`,
  named by the RAP guide for a Fiori display, are not in the SAP BAIP set.
- **Decision**:
  - The BDEF parser reads `changedocuments master [asynchronous] [utc] ( Object )`, `changedocuments
    dependent [by _Assoc]` and the body statement `changedocuments ( … );`; the IR checks them as SAP:
    BDEF035 (strict mode, persistent table, one master, dependents below it and forming a tree, `by`
    leading to the master, `for persistent tables`, unknown additions), BDEF036 (logging options),
    BDEF037 (change document object not in the sources), DDIC011 (unreadable `.chdo.xml`). A
    projection BDEF that writes them gets BDEF012, as SAP reuses the base.
  - The change document object is read from its abapGit file (`<CHDO>`; tables and text kept);
    `LOGFLAG` of a DTEL and the annotation of a DRTY make a field relevant. The model has
    `EntityBehaviorModel.changeDocuments` (kind, object, `by`, `asynchronous`, `utc`, logging
    options, relevant elements) and `services.changeDocuments`.
  - The generated database has `rapt_change_document` (as CDHDR: object class, object ID, change
    number from `rapt_change_number_seq` on 10 digits, user, date, time, change indicator, `utc`)
    and `rapt_change_document_item` (as CDPOS: CDS entity, key, element, label, indicator, old and
    new value).
  - The managed save, after the late numbering and before the write, gathers per instance of the
    master the items of each created, changed or deleted instance it writes (not those of an
    unmanaged save, nor drafts): `key` → a `KEY` item `I` or `D`; `data` → the `KEY` item and one
    `J` or `E` item per relevant field with a value; `update : data` → one `U` item per relevant
    field whose value changed; the header indicator is `I`, `D` or `U` after the master instance;
    no document without items. They are written in the same database transaction as the instances.
  - `cl_chdo_read_tools=>changedocument_read` (clean room, public signature, DDIC structure
    `CDREDADD`, `cx_chdo_read_error`) reads them, with the kernel method `chdo_read`; the
    database filters them (the object class, the period of change on the index of the table, the
    range tables of the object IDs, users and change numbers translated to SQL by
    `runtime/src/abap/ranges.ts`, the items left out with `only_headers`), so that a read does
    not load every document of the object class.
  - Assumptions where SAP is silent: object ID = key of the master instance, table key = key of the
    changed instance, in character form; TABNAME the CDS entity and FNAME the element, upper case;
    the items of `data` as the classic field documentation (`J`, `E`). `asynchronous` is written in
    the commit (same result after the commit); `utc` changes nothing (UTC is the system time zone,
    D40). See KNOWN_GAPS.md.
- **Why**: change logging is declarative in RAP: the BO of SAP must log the same changes here
  without code, and the read API released on SAP BAIP keeps the behavior pools portable. Writing in
  the save transaction keeps the documents consistent with the data (a rolled back save writes
  none).
- **Tests**: `bdef-parser.test.ts` (the syntax and its positions); `ir.test.ts` (the model, the
  relevance of a data element and of a CDS simple type, BDEF035, BDEF036, BDEF037, DDIC011);
  `rap-change-documents.test.ts` (variant of the Travel fixture: an update with old and new
  values, a field not relevant, `update : none`, an action, a deep create, a cascading delete, the
  read through `cl_chdo_read_tools` in a function, with a period and the headers only);
  `abap-ranges.test.ts` (every option of a range table, the signs, the patterns, on PostgreSQL).

## D120 — `dependsOn` of a JSON batch

- **Context**: D95 read the JSON batch of OData 4.01 but not `dependsOn` nor `if`: the requests
  ran in their order and a request ran even when the one it needed had failed. Since release
  2608, the ABAP environment of SAP BAIP supports `dependsOn` ("Operation Dependency Management
  in JSON $batch", SAP Help, ABAP Cloud): inside an atomicity group, the RAP runtime then
  serializes the phases of the dependent operations, and the group is still one commit; S/4HANA
  Cloud APIs document `$<id>` references to the result of a previous request (`$100`,
  `$100/_BillingPlanItem`, also for a `PATCH`). SAP leaves out the references to an ETag and to
  a value of the response body (sections 19.3 and 19.4 of OData JSON 4.02) and asynchronous
  batches; it says nothing of `if`. It announces the JSON batch with `Capabilities.BatchSupport`
  (`SupportedFormats`), which D95 already writes. OData JSON 4.01, section 19: `dependsOn` lists
  the ids or atomicity groups of preceding requests (no forward reference), a request whose
  dependency failed (a status other than 2xx) is not executed and answers `424 Failed
  Dependency`, a `$<id>` reference must be listed in `dependsOn`, a service without `if`
  answers 424 for the request and for each request of its atomicity group; the response
  carries the `atomicityGroup` of its request.
- **Decision**:
  - parsing (400 for the whole batch, nothing executed): `dependsOn` is an array of names, each
    the id of a preceding request or a preceding atomicity group; an unknown name, a forward
    reference (so any cycle), the own atomicity group of the request, a `$<id>` reference to a
    later request, an id used twice, or an id that is also an atomicity group is rejected with
    a message naming the request;
  - a `$<id>` reference at the start of a URL is a dependency even when `dependsOn` omits it
    (D95 accepted it without, and a failed creation now answers 424 rather than an unknown
    reference); `$<id>` is the entity created by a `POST` or updated by a `PATCH`/`PUT`;
  - execution, in the order of the requests (dependencies always point backwards, so it is a
    valid order): a request whose dependency failed is not executed, 424 with the code
    `FAILED_DEPENDENCY` and the name of the failed dependency; an atomicity group with such a
    request, a dependency outside the group, is not executed: 424 for each of its requests; a
    failed group fails all its ids and its name; dependencies inside a group are already met by
    the order of the LUW (D23), the group failing as one;
  - `if` stays out, as on SAP: the request (and its atomicity group) answers 424, as OData 4.01
    requires of a service without request dependency conditions, rather than being run without
    its condition;
  - the response of a request of an atomicity group carries the name of its group (D95 named
    them `g1`, `g2`…).
- **Why**: the dependent requests of a client (update then create, create then act) must not
  run when what they need failed, and the order of SAP is the one of the dependencies. Running
  the requests in their order keeps the change set of D23: SAP's restrictions (only RAP
  entities in a group with dependencies, navigation paths resolved before the change set) do
  not arise, every writable entity of the runtime has a behavior definition and the paths are
  resolved request after request; `continue-on-error` needs nothing more, every request is
  processed according to its dependencies, the default of OData 4.01.
- **Tests**: `runtime/test/odata-write.test.ts` (a chain through an atomicity group and a `$<id>`
  reference; 424 for a failed request, a failed dependency of a dependency, a group depending on
  a failed request; a dependency on a failed group and on one of its requests; a failed `$<id>`
  without `dependsOn`; `if`; `$<id>` of a `PATCH`; the 400 of an unknown name, a forward
  reference, a cycle, the own group, a later `$<id>`, a wrong `dependsOn`, a duplicate id, an id
  that is a group).

## D121 — OpenUI5 1.154

- **Context**: the UI, the launchpad and the documentation (D10, D27, D37) ran on OpenUI5 1.136,
  a long-term maintenance line whose maintenance ended in Q3/2026 (version overview of
  OpenUI5, `versionoverview.json`, 2026-11-30). 1.154 is the latest version on npm, in
  maintenance (mid-term support until Q3/2027, cumulative patches until Q3/2028); the current
  long-term line is 1.148, maintained until the same quarter. The deprecations from 1.136.22 to
  1.154.0 (`sap.m.ActionSheet`, `JSONModel#getObject`, `sap.m.NotificationList*`,
  `sap.m.PDFViewer` events, `IAccessKeySupport`, analytical and V2 tree bindings…) touch no API
  of the generated UI; the bootstrap (async, `compat-version="edge"`, `sap_horizon`) and
  `less-openui5` 0.12.0 compile and run as before.
- **Decision**:
  - the runtime and `@open-rap/cli` pin the `@openui5/*` packages at 1.154.0 (Apache-2.0, no new
    transitive dependency);
  - `/resources/sap-ui-version.json` is served from the `package.json` of the packages (name and
    version of each library), as a UI5 build would write it: the theming of the 1.154 core
    requests it on every start, and its absence logged an error and a 404;
  - the generated code keeps `minUI5Version` 1.136.0: it uses no newer API.
- **Why**: a maintained version, the latest one, with the same end of maintenance as the
  long-term line; nothing to rewrite in the generated UI.
- **Tests**: `runtime/test/ui-resources.test.ts` (version info, sources, Horizon theme compiled
  with less-openui5), `runtime/test/ui.test.ts` (`sap/ui/VersionInfo` loads in the browser), and
  the browser tests of the UI, the launchpad and the floorplans unchanged on 1.154.

## D122 — OAuth 2.0 client credentials for the destinations

- **Context**: a destination (D31) authenticated with basic, a fixed bearer token or headers.
  Many APIs, those of SAP BAIP (XSUAA, IAS) and most cloud APIs, want an OAuth 2.0 access token of
  a short lifetime: a fixed `_TOKEN` stops working after a few minutes. On SAP, an outbound
  communication user or a destination of SAP BAIP (`OAuth2ClientCredentials`) gets the token
  itself.
- **Decision**:
  - variables `DESTINATION_<NAME>_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_AUTH`
    (`basic`, the default: HTTP basic with the form-encoded ID and secret of RFC 6749 section
    2.3.1; `post`: in the body), `_SCOPE` and `_TOKEN_PARAMS` (a JSON object of further
    parameters, `audience` or `resource`); with `_TOKEN_URL` the kernel asks for a token
    (`grant_type=client_credentials`) and sends it as `Authorization: Bearer`, over the
    authorization of `_USER` and `_TOKEN`;
  - the token is kept in memory per client, one token request at a time, until 30 seconds before
    the end of its lifetime (a tenth of a short one; without `expires_in`, until refused); a
    `401` answer to a kept token forgets it and tries once more with a new one;
  - the HTTP client and the OData client proxy both go through `exchangeWith`; a request whose
    ABAP code sets its own `Authorization` header is sent as is;
  - a wrong variable (`_TOKEN_URL` without `_CLIENT_ID`, an unknown `_CLIENT_AUTH`, a
    `_TOKEN_PARAMS` or `_HEADERS` that is not a JSON object) raises
    `cx_http_dest_provider_error` (`/iwbep/cx_cp_remote` for the client proxy) when the
    destination is created; an error of the authorization server is the text of the exception
    of the call.
- **Why**: the client credentials grant is the one of a server calling an API without a user,
  the only authentication of SAP outbound communication users besides basic and certificates.
  The authorization code grant (and PKCE) needs a user in a browser, the password grant is
  deprecated by the OAuth 2.0 Security BCP; user propagation (SAML bearer, token exchange) and
  client authentication by certificate or `private_key_jwt` stay in KNOWN_GAPS.md.
- **Tests**: `runtime/test/http-client.test.ts` (the variables and their errors, basic and post
  client authentication, further parameters, lifetime of the token with a fake clock, concurrent
  calls, errors of the authorization server, the 401 retry, an own `Authorization`),
  `runtime/test/rap-variant-remote.test.ts` (the OData V2 client proxy of a behavior pool behind
  a mock authorization server: the token request, its reuse, a revoked token, a wrong secret),
  `compiler/test/app-scaffold.test.ts` (the `.env.example` and the README of the application).

## D123 — OAuth 2.0 refresh tokens for the destinations

- **Context**: many APIs (energy, home automation, the consumer APIs of the cloud) give no client
  credentials (D122): the owner of the account consents once in a browser (authorization code
  grant) and the application holds a refresh token. Many providers replace the refresh token at
  each use and invalidate the previous one: a refresh token kept only in memory, or only in the
  environment, is lost at the next restart.
- **Decision**:
  - `DESTINATION_<NAME>_REFRESH_TOKEN`: the refresh token grant (`grant_type=refresh_token`) with
    the variables of D122; without `_CLIENT_SECRET`, a public client (its ID in the body);
  - a new refresh token of the provider is used at once (the memory of the process is the
    reference) and kept in the table `rapt_oauth_refresh_token` (destination, SHA-256 of the
    refresh token of the environment, refresh token encrypted), created at the first use; it is read in
    the transaction of the running LUW and written when that LUW ends, committed or rolled back
    (`afterEnd` of the LUW context), on a connection of its own;
  - a new refresh token in the environment (a new consent) has another SHA-256: it starts again
    from it;
  - an `invalid_grant` answer: the table is read once more (another instance may have replaced
    the refresh token), else the text of the exception says to set a new refresh token.
  - the refresh token of the table is encrypted (AES-256-GCM, `v1.<iv>.<cipher text>.<tag>`)
    with a key derived (HKDF-SHA256) from the refresh token of the environment, the destination
    and the SHA-256 of the row bound as additional data: the database alone, a backup or a copy of
    it, does not give the refresh token, and no other variable is needed. A value that cannot be
    decrypted (kept in clear text before, changed in the table) is ignored with a warning: the
    refresh token of the environment is used.
- **Why**: written in the transaction of the LUW, the new refresh token would be lost with a
  rollback although the provider has invalidated the previous one; written during the LUW on
  another connection, it would wait for the end of the LUW with PGlite (one connection). The
  authorization code grant itself needs a user in a browser: the first refresh token comes from a
  consent done outside the application. The key comes from the secret the row already belongs to:
  whoever reads the environment holds the refresh token anyway, whoever reads only the database
  does not.
- **Tests**: `runtime/test/http-client.test.ts` (the grant, the store, a public client, the
  refresh token of another instance, a new consent, the encryption and its binding, a value that
  cannot be decrypted), `runtime/test/rap-variant-remote.test.ts`
  (a behavior pool behind a mock provider that replaces the refresh token at each use: the row of
  the table, a restart that reads it, a revoked refresh token),
  `compiler/test/app-scaffold.test.ts`.

## D124 — The outbound authentication methods of ABAP Cloud for the destinations

- **Context**: a user of outbound communication of a communication system of ABAP Cloud
  authenticates with a user and a password, an X.509 client certificate, OAuth 1.0 or OAuth 2.0
  (client credentials), whose client authenticates with a secret (*Basic*), mTLS, a JWT or
  nothing (*None*). D31, D122 and D123 covered basic, a bearer token, headers and OAuth 2.0 with
  a secret.
- **Decision**:
  - `_CLIENT_CERT`, `_CLIENT_KEY`, `_CLIENT_KEY_PASSPHRASE` (PEM, the PEM itself with `\n`
    allowed, or the path of a file) and `_CA` (authorities trusted for the server, added to the
    ones of Node.js); checked when the destination is created (`cx_http_dest_provider_error`);
  - the certificate is shown to the API, unless the OAuth client authenticates with it:
    `_CLIENT_AUTH=mtls` (RFC 8705, the client ID in the body) or `_CLIENT_AUTH=jwt` (RFC 7523
    `private_key_jwt`: a JWT signed with the key, RS256, ES256 to ES512 or EdDSA by the type of the
    key, 5 minutes, audience the token endpoint, `x5t` and `x5t#S256` of the certificate or
    `_CLIENT_KEY_ID` as `kid`, signed by `jose`); `_CLIENT_AUTH=none`: the client ID only;
  - OAuth 1.0 (RFC 5849): `_OAUTH1_CONSUMER_KEY`, `_OAUTH1_CONSUMER_SECRET`, `_OAUTH1_TOKEN`,
    `_OAUTH1_TOKEN_SECRET`, `_OAUTH1_SIGNATURE_METHOD` (`HMAC-SHA1`, `HMAC-SHA256`),
    `_OAUTH1_REALM`; each request signed with a new nonce, the query and a form body in the
    signature; it excludes OAuth 2.0;
  - a request with a certificate or `_CA` goes through `node:https` (the `fetch` of Node.js takes
    no client certificate without the `undici` package): redirects on the same origin only, the
    certificate is not shown to another server; the outgoing proxy is not used (KNOWN_GAPS.md).
- **Why**: the same configurations as the communication systems of SAP, without a new
  dependency. User propagation (SAML bearer assertion) needs a signed SAML assertion and the trust
  of the target: a decision of its own.
- **Tests**: `runtime/test/destination-auth.test.ts` (certificates made by openssl: a client
  certificate shown to a TLS server, the authority of a destination and the refusal without it,
  redirects, mtls and jwt client authentication checked by the server, an EC key with `kid`,
  none, the OAuth 1.0 reference request of the Twitter documentation, a signed request with its
  query), `runtime/test/http-client.test.ts` (the values of `_CLIENT_AUTH`),
  `compiler/test/app-scaffold.test.ts`.

## D125 — Freestyle SAPUI5 applications

- **Context**: when neither a floorplan of SAP Fiori elements nor its extensions (D126) give the
  screen (a planning, a counter screen on a tablet…), SAP's answer is a freestyle SAPUI5
  application on the OData V4 service of the business object, started from the *Basic* template of
  the SAP Fiori tools. The generated UI of Open RAP Runtime (D10) is driven by annotations only: a
  hand-written application had nowhere to live, and a tile could only open it through an external
  URL, outside the single origin and the single sign-on of the launchpad (D37).
- **Decision**:
  - a project may hold freestyle applications in `webapps/<name>/` (lower-case letters, digits,
    `-`): each one a UI5 `webapp` folder (manifest.json, Component.js, views, controllers, i18n…),
    or a whole project of the SAP Fiori tools (package.json, ui5.yaml, `webapp/`), the user's own
    code, never written again by rapt;
  - the compiler checks its manifest.json (`sap.app.id`, unique: WAPP001), warns when an OData data
    source is not the service of the project (WAPP002, the application does not serve it), when
    index.html is missing (WAPP003), when a library of `sap.ui5/dependencies/libs` (not lazy) is not
    among the OpenUI5 libraries the application serves (WAPP004): those of the generated UI, and
    `sap.ui.table` and `sap.ui.fl` (`flexEnabled`, set by the SAP Fiori tools) for these
    applications,
    and describes it in `model.json` (`webapps`: name, id, title and description of the
    manifest, `{{key}}` resolved from i18n/i18n.properties, path);
  - `rapt build` and `rapt dev` copy the `webapp` folder as it is (binary files included) to
    `ui/webapps/<name>/`: the application serves it at `/ui/webapps/<name>/index.html`, the
    OpenUI5 resources next to it at `/ui/webapps/<name>/resources/` as the UI5 tooling does (the
    index.html of the SAP Fiori tools, `src="resources/sap-ui-core.js"`, runs as it is), its
    service at its own path. Behind a launchpad, the same page is
    `/apps/<id>/ui/webapps/<name>/index.html`: same origin, same session;
  - a tile of `launchpad.json` opens it: `{ "app": "<id>", "webapp": "<name>" }` (LPD012 when
    the application has no such freestyle application); its title defaults to the one of the
    manifest; a Web API (D76) may have one, the tile is then kept;
  - the development launchpad of `rapt dev` (D49) shows a tile per freestyle application; the
    root of a Web API without generated UI opens its first freestyle application;
  - `rapt freestyle <src> <name> [--title t] [--namespace ns]` writes a new one as the *Basic*
    template of the SAP Fiori tools writes it (an App view with a router, an empty Main view, the
    device model, the i18n model, the OData V4 model on the service of the project; manifest
    version 2, `minUI5Version` 1.136 since D130), once (an existing folder is refused), and adds its tile to the
    launchpad of the workspace (D69; `--no-launchpad`). No template of Open RAP Runtime's own: what
    the application shows is the user's code.
- **Why**: the screen stays an ordinary SAPUI5 application, as on SAP: one generated by the SAP
  Fiori tools can be put in `webapps/` as it is, and the one rapt writes is the one the SAP Fiori
  tools would write; its business rules stay in the RAP layer, since it changes the business
  object through the service only. Templates of our own (a planning calendar…) would have been
  inventions without a counterpart at SAP.
- **Tests**: `compiler/test/freestyle.test.ts` (the model, the copy with a binary file, a project
  of the SAP Fiori tools, the diagnostics WAPP001 to WAPP004, the development launchpad,
  `rapt freestyle` and its refusals, the tiles of the workspace launchpad, LPD012),
  `runtime/test/e2e.test.ts` (the resources next to a freestyle application).

## D126 — Extensions of the generated UI (flexible programming model)

- **Context**: on SAP, a Fiori elements application is extended without leaving its floorplan:
  custom sections of an object page, custom columns of a table, custom actions and a controller
  extension, written as XML fragments and JavaScript modules and placed by the manifest
  (`template`, `position` with `placement` and `anchor`, `press`), the *flexible programming
  model*. The generated UI of Open RAP Runtime (D10) had no such entry point: a screen that needed
  one more block had to become a freestyle application (D125) as a whole.
- **Decision**:
  - the extension files live in the `ext/` folder of the project (the user's own code: XML
    fragments `*.fragment.xml`, JavaScript modules `sap.ui.define`); `rapt build` and `rapt dev`
    copy it to `ui/ext/`, where the application loads them as `rapt/app/ext/…` (modules) and
    `rapt.app.ext.…` (fragments);
  - `ui.extensions` of `rapt/config.json` places them, with the vocabulary of the manifest of
    SAP Fiori elements, per entity set: `objectPage` (`sections`, `actions`, `controller`) and
    `listReport` (`columns`, `actions`, `controller`; root entity sets only). A section or a column
    has a `template` (`ext/fragment/X`, without `.fragment.xml`) and an optional `position`
    (`placement` `Before` or `After`, `anchor`: the id of a facet, nested ones included, the
    property of a line item, or the key of another extension; without anchor, at the start or the
    end); an action has a `text` and a `press` (`ext/controller/Module.function`), and
    `requiresSelection` in a list report;
  - the handler of an action is called as in SAP Fiori elements, `this` being the extension API,
    with the context (the instance, or the first selected row) and the selected contexts. The
    extension API offers `getView`, `getModel`, `byId`, `getBindingContext`,
    `getSelectedContexts`, `isEditMode`, `refresh` and `invokeAction(name, context, parameters)`;
    the controller extension, a module with `onInit` and `onAfterBinding(context)`, gets the same
    `this`;
  - the compiler checks it: UIX001 for malformed settings, a Web API, an unknown entity set or a
    list report of a child entity set; UIX002 for a fragment or a module missing from `ext/`;
    UIX003 (warning) for an unknown anchor, the extension being then placed at the start or the
    end;
  - pages without extensions are generated exactly as before.
  - **enhanced mode only** (D45): in standard mode, `ui.extensions` is UIX004. The flexible
    programming model of SAP is `sap.fe` (the `ExtensionAPI`, `editFlow`, building blocks), part
    of SAPUI5 and licensed by SAP, not of OpenUI5: these extensions can only be those of Open RAP
    Runtime, and a Fiori elements application on SAP does not take them as they are (the handlers
    and the controller extension are to be rewritten for `sap.fe`). The standard mode keeps its
    promise, what is written there runs as it is on SAP: a screen the annotations do not give is a
    freestyle SAPUI5 application (D125).
- **Why**: the same concepts, the same names and the same files as on SAP: a developer who knows
  the flexible programming model needs nothing new, and the XML fragments move to the
  `webapp/ext/` folder of a Fiori elements application with few changes (the extension API of
  Open RAP Runtime is a small subset of the `ExtensionAPI` of SAP Fiori elements, which stays
  proprietary). As a deliberate difference from SAP, it belongs to the enhanced mode (rule 1 of
  AGENTS.md). The generated views keep their ids, so the browser tests and the extensions
  do not depend on each other.
- **Tests**: `compiler/test/ui-extensions.test.ts` (placement of sections, columns and actions in
  the views, `layout.json`, the copy of `ext/`, UIX001 to UIX004, the placement rules, the views
  unchanged without extensions).

## D127 — Texts of the generated UI and of the launchpad in English and French

- **Context**: the generated UI (D10) and the launchpad (D37) wrote their own texts in English in
  the views and the controllers ("Go", "Adapt Filters", "Save", "Discard Draft", the messages of
  the UI…), while the controls of OpenUI5 already speak the language of the browser through their
  message bundles: a French user saw a mix of both. On SAP, the texts of SAP Fiori elements and
  of the launchpad follow the logon language.
- **Decision**:
  - the texts of the generated UI and of the launchpad are written once, in English and French, in
    `gen/ui/texts.ts`, and generated as `i18n/i18n.properties` (English, the fallback) and
    `i18n/i18n_fr.properties` (non-ASCII characters as `\uXXXX`) of each component;
  - the views read them through the `i18n` model (`{i18n>save}`, also in expression bindings);
    the controllers through a `texts` module (`texts("deleteObject")`, `texts("filteredBy",
    [labels])`); the operators of *Define Conditions* by key (`op_EQ`…), with the terms of
    OpenUI5;
  - the component loads the bundle before creating its views (`createContent` awaits it, then
    creates them in its scope with `runAsOwner`), so every controller has its texts from
    `onInit`;
  - the language is the one OpenUI5 determines: the browser, or `sap-ui-language` in the
    address; the OData model sends it with each request (`$session.system_language`, D103);
  - the section of an object page without facets is translated ("General Information"); the
    labels and titles of the annotations are not: they stay as written in the sources, as on SAP
    without translation.
- **Why**: the mechanism of UI5 (resource bundles, `supportedLocales`, `fallbackLocale`) rather
  than a dictionary of our own: a language is one more file, and the same keys serve the views
  and the controllers. Loading the bundle asynchronously before the views avoids the synchronous
  loading OpenUI5 deprecates.
- **Tests**: `compiler/test/ui-texts.test.ts` (the files in both languages with the same keys,
  every key the views and the controllers use defined, the operators, no English text left in the
  views, the bundle awaited, the launchpad); checked in Chromium with the `en-US` and `fr-FR`
  locales.

## D128 — Intent parameters in the generated UI

- **Context**: the launchpad (D37) passes the query string of an intent to its application
  (`/go/Travel-manage?TravelID=2`, `#Travel-manage?…`), but the generated UI ignored it: a link
  could not open one travel, nor a tile show the open travels only. In SAP Fiori elements, the
  parameters of the navigation fill the filter bar of the list report, and those giving the key
  of one instance open its object page directly.
- **Decision**:
  - the component reads the parameters of its address once, when the application opens on its
    start page (no route in the address), leaving out those of UI5 (`sap-…`);
  - the start list report, once its default variant applied, opens the object page of one
    instance (replacing the history entry) when the parameters give each property of the key
    (`IsActiveEntity` aside) or of `@ObjectModel.semanticKey` once (`layout.json` gives it per
    page): it reads the instance with `$filter` and `$top`; a draft and its active instance count
    as one, the active one; no instance or several: the parameters are filters;
  - the other parameters that are filter fields of the page (shown or in *Adapt Filters*) fill
    the filter bar with `=` conditions (the value of a boolean or an enumeration), over the default
    variant, which shows as modified; the unknown ones are ignored
    (D203: with a warning in the log of UI5);
  - a tile of `launchpad.json` gives fixed parameters with `parameters` (names and text, number or
    boolean values), added to its target, then followed by those of the intent (LPD013 when
    malformed).
- **Why**: the behavior of SAP Fiori elements, which an SAP user expects from a link or a tile,
  without a new notation: the address keeps the names of the properties. Reading the parameters
  once only keeps the back navigation and the variants of the user as they are.
- **Tests**: `compiler/test/intent-parameters.test.ts` (the semantic key in the layout, the
  generated code that reads the parameters once, opens an instance or fills the filters, the
  parameters of the tiles and LPD013); checked in Chromium: `?TravelID=…` with a semantic key
  opens the travel, `?CustomerID=1` fills the filter, an unknown key gives an empty filtered list.

## D129 — Preload bundles of the UI, computed from the npm packages

- **Context**: the OpenUI5 sources served one by one (D27) made each start of a UI request about
  700 files (the generated UI), 450 to 500 (the launchpad, a freestyle application), the first
  ones synchronously, one after another: 2 seconds on the same machine, 13 to 15 seconds with
  40 ms of latency (a server in a data center). An application deployed on SAP starts from the
  bundles that the UI5 tooling builds (`ui5 build`): `sap-ui-core.js`, the `library-preload.js`
  of the libraries, the `Component-preload.js` of the application.
- **Decision**: the runtime serves the same bundles, computed on the first request from the
  sources of the npm packages, without a build step:
  - `resources/sap-ui-core.js`: the loader, its configuration, the core and what it needs to start
    and show a component (`Core`, `ComponentSupport`, `UIComponent`, `XMLView`…), preloaded, then
    the start of the core; it sets `sap-ui-optimized`, as a UI5 build does, so OpenUI5 loads the
    libraries and the components with their preloads;
  - `resources/<lib>/library-preload.js`: what the `library.js` of the library needs, but the
    modules of `sap-ui-core.js`;
  - `Component-preload.js` of an application (the generated UI, a freestyle application, the
    launchpad, the documentation), computed from its folder on each request (it changes while
    `rapt dev` runs) unless the folder holds one: its files (JavaScript, views, fragments,
    manifest, `.properties`) and the OpenUI5 modules they need: the controls of the views, the
    `core:require` modules, the dependencies and the `sap.ui.require` of the controllers, the models
    and the router of the manifest; neither those of `sap-ui-core.js` nor those of the preloads of
    its libraries (the lazy dependencies of a library aside);
  - the modules are found from the dependencies of `sap.ui.define` and the synchronous requires; a
    module that a bundle misses is loaded on its own, as before. A module is preloaded as its
    source text, which the loader evaluates as when it loads it on its own (the debugger shows
    each module under its name);
  - the text resources are compressed with gzip when the browser accepts it (the OpenUI5 resources
    once, kept in memory);
  - `sap-ui-debug=true` loads the sources one by one, as with a UI5 build (`sap-ui-core-dbg.js`,
    the `-dbg.js` sources served from the sources); `UI_BUNDLE=off` serves the sources only.
  - The generated UI waits for `layout.json` before it initializes its router: with the
    preloads, a page could start before the data of that JSON model.
- **Why**: the start of a UI as on SAP, from the bundles of a UI5 build, without the UI5 tooling
  nor a build step in the runtime (the sources of the npm packages are enough, D27): about 40
  requests instead of 450 to 700, 2 to 3 seconds instead of 13 to 15 with 40 ms of latency, 1.2
  instead of 2 on the same machine. The bundles are not minified (no minifier among the
  dependencies): gzip divides their size by about 5.
- **Tests**: `runtime/test/ui-bundle.test.ts` (dependencies, closure, controls of the views,
  classes of the manifest, lazy libraries, `sap-ui-core.js`, `library-preload.js`, the
  `Component-preload.js` of a freestyle application, gzip, debug sources, the application's own
  `Component-preload.js`, `bundle: false`); `ui.test.ts` (the generated UI starts from the bundles
  in Chromium, no module loaded on its own); measured in Chromium with 40 ms of latency: generated
  UI 725 → 44 requests, 14.5 → 2.9 s; freestyle application 491 → 31, 12.6 → 2.2 s; launchpad 455
  → 32, 13 → 2.1 s.

## D130 — The UI5 linter on the SAPUI5 code of a project

- **Context**: the SAPUI5 code written by hand (the freestyle applications of D125, the extensions
  of D126) runs on OpenUI5 1.154 here and on SAPUI5 on SAP; the UI5 linter of SAP (`@ui5/linter`,
  Apache-2.0) finds what UI5 deprecates (APIs, global variables, synchronous loading, manifest
  entries) before it breaks. It depends on `@sapui5/types`, published under the SAP Developer
  License Agreement, which is not a permissive license (rule 2 of AGENTS.md).
- **Decision**:
  - `rapt ui5lint <src> [--fix] [--json]` runs the linter of the user, found in the node_modules of
    the project or a folder above (`node_modules/.bin/ui5lint`), else on the PATH, on each freestyle
    application (a project of the SAP Fiori tools in place; a `webapp` folder as the `webapp/` of a
    temporary UI5 project) and on the `ext/` folder (in a temporary project of the namespace of the
    generated UI, only its files checked);
  - its findings become diagnostics UI5L001 positioned in the files of the project (the rule in
    parentheses, the severity of the linter); `--fix` copies the fixes back to the files of the
    project; a missing linter is UI5L002 (how to install it), a failure UI5L003;
  - the VS Code command *RAP: Check with the UI5 linter* (its own collection of problems) and the
    tool `rapt_ui5lint` of `rapt agent`;
  - the code that rapt writes gives no finding: the manifests of the generated UI, the launchpad,
    the documentation and the template of `rapt freestyle` are of version 2 (`_version` 2.0.0,
    without the `async` flags, `minUI5Version` 1.136, without `viewPath`, refused by UI5 with
    version 2).
- **Why**: the linter of SAP rather than rules of our own, and the user's, as the SAP Fiori tools
  propose it: Open RAP Runtime does not ship a package under a non-permissive license. The
  manifest version 2 is the one of SAPUI5 1.136, the current long-term maintenance release.
- **Tests**: `compiler/test/ui5lint.test.ts` (with a stand-in for the linter: the folders, the
  positions, `--fix`, UI5L002 and UI5L003; with the real linter when installed, `UI5LINT` or found:
  no finding on the generated UI, the launchpad, the documentation and a new freestyle
  application); `freestyle.test.ts` (manifest version 2); `agent.test.ts` (`rapt_ui5lint`);
  `runtime/test/ui-bundle.test.ts` (an application of `rapt freestyle` in Chromium); checked with
  `@ui5/linter` 1.23.10.

## D131 — The time zone of the user

- **Context**: the time zone of every user was UTC (D40, D103): `sy-zonlo`, `$session.user_timezone`,
  `xco_cp_time=>time_zone->user`; `user_date` and `sy-datlo` were the system date. On SAP BAIP,
  the system time zone is UTC and each user has their own time zone, which the ABAP code reads and
  in which the Fiori launchpad shows the dates and times. A café in Paris saw its time stamps one
  or two hours off, and its "today" change at 1 or 2 a.m.
- **Decision**:
  - the time zones are those of I_TimeZone (19 SAP keys with the IANA time zone whose rules they
    follow, `packages/model/src/time-zones.ts`, shared by the compiler and the runtime);
  - the time zone of a user is the `zoneinfo` claim of their token (OpenID Connect: an IANA name;
    one of another name becomes the SAP time zone with the same offsets in January and July,
    `Europe/Berlin` → `CET`), else `USER_TIME_ZONE` (a SAP key or an IANA name, checked at start),
    which is also the one of the development user, else UTC; it is kept in the browser session;
  - ABAP: `sy-zonlo`, `sy-datlo` and `sy-timlo` (the date and time of the user, also after
    `GET TIME`; `GET TIME STAMP` changes no system field, as on SAP, where the runtime of abaplint
    set them to UTC: `abap/time-zones.ts`),
    `cl_abap_context_info=>get_user_time_zone( )` (with `cx_abap_context_info_error`),
    `xco_cp_time=>time_zone->user` read at each call, and `xco_cp=>sy->date( )`, `time( )`,
    `moment( )` in the time zone of the user by default, as on SAP (`unix_timestamp( )` stays UTC);
    `sy-datum`, `sy-uzeit` and `GET TIME STAMP` stay those of the system (UTC);
  - `CONVERT TIME STAMP`, `CONVERT DATE` and `CONVERT UTCLONG` with a SAP key of the table convert
    with its IANA time zone: the runtime of abaplint takes the IANA time zone of the same name, whose
    rules can differ (the IANA `EST` has no daylight saving time). Our runtime wraps its `convert`
    when it loads the ABAP code (rule 3 of AGENTS.md: no patch of abaplint);
  - the views: `$session.user_timezone` and `$session.user_date` read `rapt.timezone` and `rapt.tz`
    (IANA), set with `rapt.user` on the transaction of each read that needs them and of each LUW;
  - the UI: `$permissions` gives `$timeZone` (IANA) and `/auth/me` `timeZone` when the user has
    one; the generated UI sets it in `sap/base/i18n/Localization` before its first view, so the
    `Edm.DateTimeOffset` values are shown in it. Without one, the UI keeps the time zone of the
    browser, as before.
- **Why**: the behavior of SAP BAIP, without a personal setting of our own: the identity provider
  knows the user (the standard `zoneinfo` claim), and one time zone for every user covers a team in
  one place. The table of I_TimeZone keeps `sy-zonlo` a key of 6 characters, as on SAP.
- **Tests**: `model/test/time-zones.test.ts` (keys, IANA names, same rules); `runtime/test/
  user-time-zone.test.ts` (the claim and `USER_TIME_ZONE`; `sy-zonlo`, `sy-datlo`,
  `get_user_time_zone`, `xco_cp=>sy->date( )` with and without `time_zone->utc`, `CONVERT TIME
  STAMP` with `EST` in summer and `sy-zonlo`; `user_timezone`, `user_date`; `$timeZone`; the time
  zone of the generated UI in Chromium, the browser in another time zone); `cds-session.test.ts`
  (UTC without a time zone of the user).

## D132 — Intent-based navigation in the generated UI

- **Context**: a Fiori elements application that needs one more screen opens a freestyle
  application, or another application of the launchpad, by intent-based navigation: standard UI
  annotations, which SAP Fiori elements turns into buttons and links resolved by the launchpad. The
  generated UI had none (KNOWN_GAPS: "navigation between applications … not planned"), and the
  extensions of D126, which could have done it, are not portable to SAP (enhanced mode). Without
  it, a project needing a small extra screen had no standard way to reach it.
- **Decision**:
  - the compiler reads, in `@UI.lineItem`, `@UI.identification` and `@UI.fieldGroup`, the entries
    of type `#FOR_INTENT_BASED_NAVIGATION` and `#WITH_INTENT_BASED_NAVIGATION` with
    `semanticObject` (else the `@Consumption.semanticObject` of the element), `semanticObjectAction`,
    `label`, `requiresContext` (false by default, as in SAP Fiori elements) and
    `semanticObjectBinding` (`localElement` → `element`), `packages/model/src/intents.ts`; CDS023
    when the semantic object is missing;
  - the CSDL has, as on SAP BAIP, `UI.DataFieldForIntentBasedNavigation` and
    `UI.DataFieldWithIntentBasedNavigation` (`SemanticObject`, `Action`, `Label`, `RequiresContext`,
    `Mapping` of `Common.SemanticObjectMappingType`) and `Common.SemanticObject` on the property;
  - the generated UI: the buttons in the toolbar of the list report (enabled with a selected row
    when they require a context) and in the header of the object page; the links on the values in
    the tables, forms and cards (`#WITH_INTENT_BASED_NAVIGATION`, or `@Consumption.semanticObject`
    alone: the first application of the semantic object);
  - the intents are resolved by the launchpad: the Component reads the tiles of the user from
    `/launchpad/config` (the launchpad, or the development launchpad of `rapt dev`); a button is
    shown and a link enabled only for an intent of a tile, as SAP Fiori elements hides an intent
    the user cannot open; standalone, they stay hidden. The navigation opens the target of the tile
    (a new window for an external one) with the properties of the context as parameters in its
    query (renamed by the mapping; neither annotations, navigations nor draft state), which a
    generated application reads as intent parameters (D128);
  - a freestyle application declares its intents in `sap.app.crossNavigation.inbounds` of its
    manifest.json, as on SAP (WAPP005 for an inbound without semantic object or action):
    `rapt freestyle` writes one (`<Name>-display`), `rapt dev` gives a tile for each, and a tile of
    `launchpad.json` with `"webapp"` and no `"intent"` takes the first one, as does
    `rapt launchpad add`.
- **Why**: rule 1 of AGENTS.md: the standard annotations, the same buttons and links once the
  sources are on SAP, and a freestyle application in place of an extension for the screen Fiori
  elements does not give. The parameters in the address follow the launchpad of D37 (`/go/…?…`);
  `sap-xapp-state` would need a state service of the launchpad.
- **Tests**: `compiler/test/intent-navigation.test.ts` (the CSDL, layout.json and the views;
  CDS023; the inbounds, WAPP005 and the tiles of `rapt dev`; the inbound written by
  `rapt freestyle`); `runtime/test/ui-intent-navigation.test.ts` (Chromium: the list report button
  disabled without a selected row, then opening its application with the mapped parameter; a
  link disabled without an application of its intent, another one opening the first application
  of its semantic object, the hash of the target kept; the button of the object page).

## D133 — Attachments: stream properties of large objects

- **Context**: a management application keeps documents with its instances (a contract, a
  delivery note, a photo). In RAP, an element of type RAWSTRING with `@Semantics.largeObject` is an
  OData property of type `Edm.Stream`, read and written at its own URL, and SAP Fiori elements
  shows it as a link with *Upload* and *Remove*. Here a RAWSTRING was an `Edm.Binary` in base64 in
  the payload, read with every row, and the body of a request was read as UTF-8 text.
- **Decision**:
  - the model: `@Semantics.largeObject` (`mimeType`, `fileName`, `contentDispositionPreference`,
    `acceptableMimeTypes`) on a RAWSTRING gives an `Edm.Stream` property with its media settings
    (`packages/model/src/media.ts`); CDS024 on another type or an unknown element;
  - the CSDL as on SAP BAIP: `Core.MediaType` (path of the MIME type), `Core.ContentDisposition`
    (`Type`, `Filename`), `Core.AcceptableMediaTypes`, `Core.IsMediaType` on the MIME type element;
  - the reads: a row reads whether the stream has a content, not the content; the payload gives
    `@odata.mediaReadLink` and `@odata.mediaContentType` when it has one; `GET …/Attachment`
    answers the bytes with their `Content-Type`, `Content-Disposition` (inline or attachment, the
    file name in RFC 6266 form) and `X-Content-Type-Options: nosniff`, 204 without content;
  - the writes: `PUT …/Attachment` (the body kept as bytes when it is not JSON) and `DELETE` are a
    PATCH of the instance through the RAP runtime, with the content, the MIME type of the request
    and the file name of `Content-Disposition` (or `Slug`): its behavior, feature control, locks,
    validations, determinations and If-Match apply; 415 for a type not accepted; in a `$batch`,
    the content of a stream is not read (400);
  - the generated UI: a link (the file name) opening the content, an *Upload* button
    (`sap.ui.unified.FileUploader`, the accepted types in the file dialog) and *Remove*, which
    send the request with the ETag and the CSRF token of the model and read the instance again;
    in edit mode of a draft, in display mode of a non-draft instance (whose changes are sent on
    Save, which an upload in edit mode would outdate).
- **Why**: rule 1 of AGENTS.md: the annotations of RAP and the protocol of SAP BAIP; a write through
  the update of the business object keeps its rules (a determination can read the file name, a
  validation refuse a size) without a second path.
- **Tests**: `compiler/test/attachments.test.ts` (CDS024; the property, its settings with the
  names of the entity; the field of the UI); `runtime/test/attachments.test.ts` (the CSDL; PUT
  with a binary PDF and a UTF-8 file name, the payload, GET of the bytes and of the headers, 415,
  412, DELETE; Chromium: upload, open, remove and upload again from the object page).

## D134 — RAP business events

- **Context**: a management application reacts to what happens to its instances: a created order
  warns the stock, an accepted travel sends a mail, another system is told. In RAP, a BDEF
  declares `event Name [parameter P];`, the saver raises it with `RAISE ENTITY EVENT` in the late
  save phase, a RAP event handler class (`FOR EVENTS OF`) consumes it locally, asynchronously, and
  an event binding (EVTB) gives it a type for SAP Event Mesh. Here `event` was ignored (BDEF003)
  and `RAISE ENTITY EVENT` refused (ABP007).
- **Decision**:
  - the BDEF: `event Name;` and `event Name parameter AbstractEntity;` on any entity of a managed
    BDEF; `deep parameter` (BDEF002), a name taken by another event or an action, a parameter that
    is not an abstract entity (BDEF038), an unknown one (BDEF021), an event in a projection BDEF
    (BDEF012, as on SAP) are refused;
  - the derived types `TYPE TABLE|STRUCTURE FOR EVENT entity~event`: `%key` and `%param`;
  - `RAISE ENTITY EVENT entity~event FROM tab` is a call of the kernel: outside the late save phase
    (`save_modified`, `adjust_numbers`) it is the runtime error `BEHAVIOR_ILLEGAL_STATEMENT`, as on
    SAP; each instance is a row of the table `rapt_event` of the LUW (key, payload, state NEW), so a
    rolled back LUW raises nothing;
  - the local consumption: a global class `FOR EVENTS OF bdef` whose local classes inherit from
    `cl_abap_behavior_event_handler` and declare `METHODS m FOR ENTITY EVENT p FOR entity~event`
    (several events per method; one handler per event and class: ABP013; unknown event: ABP006).
    After the commit, each handler method is called with the instances of the statement, as the
    same user, in a LUW of its own: the interaction phase, the save phase after
    `cl_abap_tx=>save( )`, its EML changes saved at its end, as a bgPF operation (D41);
  - the event bindings: `<name>.evtb.json` (abap-file-formats): the type
    `<producerNamespace>.<boName>.<boOperation>.v<eventVersion>` (EVTB001 for a malformed file,
    EVTB002 for an unknown event); each instance is POSTed to `EVENTS_URL` as a CloudEvent 1.0
    (structured JSON: `id`, `source` = `EVENTS_SOURCE`, `type`, `time`, `data` = the key and the
    payload by their CDS names), with `EVENTS_AUTHORIZATION` as Authorization header; without
    `EVENTS_URL` the events stay in `rapt_event` (delivery STORED);
  - the row of the event ends PROCESSED, or ERROR with the first failure (a handler, the delivery).
- **Why**: rule 1 of AGENTS.md: the sources of SAP BAIP run as they are; the outbox in the LUW gives
  the transactional behavior of SAP (an event of a rolled back save does not exist); CloudEvents
  is what SAP Event Mesh and the brokers that replace it (Knative, Azure Event Grid, a webhook)
  accept.
- **Tests**: `compiler/test/events.test.ts` (the events of the model and their table; BDEF002,
  BDEF012, BDEF021, BDEF038 with their positions; TABLE FOR EVENT and the call of the kernel, line
  numbers kept; the handlers and the bindings of the model; ABP006, ABP013, EVTB001, EVTB002);
  `runtime/test/events.test.ts` (a created travel: its event consumed by a handler whose change
  is saved and sent as a CloudEvent to a local server; the change raises an event with its
  payload whose handler raises outside the late save phase: ERROR BEHAVIOR_ILLEGAL_STATEMENT; a
  refused creation raises nothing).

## D135 — Application jobs

- **Context**: a management application runs work nobody waits for: close the old orders every
  night, send the reminders of the week, recompute a stock. On SAP BAIP, ABAP Environment, this is
  an application job: a job catalog entry (SAJC) names the class and its parameters, a job
  template (SAJT) gives their values, the *Application Jobs* app or `cl_apj_rt_api` schedules it,
  once or periodically. Here none of these objects was read.
- **Decision**:
  - the catalog entries `<name>.sajc.json` (abap-file-formats): the class
    (`generalInformation.className`), its parameters (`name`, `title`, `mandatory`, `hidden`,
    `readOnly`). A class implements `if_apj_rt_run` (its public attributes are the parameters) or
    the older pair `if_apj_dt_exec_object` and `if_apj_rt_exec_object` (selnames of at most 8
    characters); SAJC001 for a malformed file, SAJC002 for a missing class or one that cannot run
    a job, SAJC003 for a parameter that is not a public attribute or a selname;
  - the templates `<name>.sajt.json`: the catalog entry (`generalInformation.catalogName`), the
    `singleValueParameters` and the `valueRangesParameters` (`include`/`exclude`, `equals`,
    `between`, `containsPattern`… or their codes EQ, BT, CP…); SAJT001 for a malformed file,
    SAJT002 for an unknown catalog entry, SAJT003 for an unknown parameter or option;
  - the clean-room API: `if_apj_rt_run`, `if_apj_dt_exec_object`, `if_apj_rt_exec_object`,
    `if_apj_dt_defaults`, `cx_apj_rt` (`get_bapiret2`), `cx_apj_rt_run`, `cx_apj_rt_content`,
    `cl_apj_rt_api` (`schedule_job`, `generate_jobkey`, `get_job_status`, `cancel_job`,
    `get_job_runtime_info`, the types and constants of SAP). `schedule_job` writes the job in the
    table `rapt_application_job` of the LUW (status S): a rolled back LUW schedules nothing. The
    values of the job are those of the template, each parameter given to `schedule_job` replacing
    its values; a mandatory parameter without a value, an unknown template or parameter, a start
    missing are `cx_apj_rt`;
  - the scheduler of the application runs the jobs whose start has come after the commit that
    schedules one and every `JOBS_POLL_SECONDS` seconds (`JOBS=off`: none in this instance). A job
    is claimed (status R) by an UPDATE of its row, so that two instances on the same database do
    not run it twice; it runs as the user who scheduled it, with the roles that user had then, in a
    LUW of its own, as a bgPF operation that is not controlled (D41): `COMMIT ENTITIES` allowed,
    the EML changes saved at its end. `zrap_cl_apj_runner` creates the class, sets its public
    attributes (a range table for a `RANGE OF`) or calls `get_parameters` for the defaults of the
    older interface, then `execute`. The job ends F, or A with the exception;
  - a periodic job (`periodic_granularity` MI, H, D, W, M) is a chain of runs with the same job
    name: when a run starts, the next one is scheduled; days, weeks and months are counted in the
    time zone of the scheduling (`timezone`, UTC by default), so that 04:00 stays 04:00 after a
    change of the daylight saving time; the end by number of runs (`NUM`) or by date (`DAT`). The
    runs missed while the application was stopped are not caught up;
  - `cancel_job` deletes the runs of the chain that have not started.
- **Why**: rule 1 of AGENTS.md: the job classes, catalog entries and templates of SAP BAIP run as
  they are; the table in the LUW gives the transactional behavior; a scheduler in the application
  needs no other process, and the claim of a row lets several instances share one database.
- **Tests**: `compiler/test/jobs.test.ts` (the catalog entries and templates of the model and their
  table; the job classes rewritten with cl_apj_rt_api; SAJC001, SAJC002, SAJC003, SAJT001, SAJT002,
  SAJT003 with their positions); `runtime/test/jobs.test.ts` (an action schedules a periodic job
  and a job of the older interface: the first runs after the commit as the same user, with the
  values of the template and those given, reads its status and saves its EML change, the next run
  of its chain is scheduled; the second fails with cx_apj_rt_content; cancel_job; a rolled back
  LUW schedules nothing; the periodicity across the change to summer time).

## D136 — E-mail templates

- **Context**: the mails of a management application (an accepted order, a reminder) have a
  layout and texts that change without code. On SAP BAIP, an e-mail template (SMTG, created in ADT
  or the *Maintain Email Templates* app) has a CDS view, a subject, an HTML and a plain text by
  language, with placeholders that are elements of the view; `cl_smtg_email_templ_renderer` fills
  them with the row of the keys and puts them into a `cl_bcs_mail_message`. Here the mails were
  composed in the code only (D41).
- **Decision**:
  - the templates `<name>.smtg.xml`, as abapGit serializes them (LCL_OBJECT_SMTG): HEADER (`ID`,
    `CDS_VIEW`, `IS_PLAINTEXT_AUTO_GENERATED`), HEADER_T (the description), CONTENT (by language
    `LANGU`: `SUBJECT`, `BODY_HTML`, `BODY_TEXT`); the CDS view joins the model (its view in the
    ABAP SQL schema). The placeholders are `{{Element}}`; SMTG001 for a malformed template (no
    view, no content), SMTG002 for an unknown view, SMTG003 for a placeholder that is not an
    element of the view;
  - the clean-room API: `if_smtg_email_template` (`tyt_template_keys`: name, value),
    `if_smtg_email_templ_renderer` (`render`, `render_email_message`),
    `cl_smtg_email_templ_renderer=>create_instance( iv_template_id )`, `cx_smtg_email_common`;
  - the rendering reads the row of the view whose elements have the values of `it_data_key` (as
    the ABAP code sees them; a UUID with or without hyphens), in the language asked, else the first
    of the template; the values are escaped in the HTML; dates YYYY-MM-DD, times HH:MM:SS, time
    stamps YYYY-MM-DD HH:MM:SS (UTC); with `IS_PLAINTEXT_AUTO_GENERATED`, the plain text is made
    from the HTML when the template has none. No data for the keys, an unknown key element or
    template are `cx_smtg_email_common`;
  - `render_email_message` sets the subject and the HTML body of the mail, its plain text as the
    alternative (multipart/alternative); the mail is sent as any other (D41).
- **Why**: rule 1 of AGENTS.md: the templates and the calls of SAP BAIP run as they are; the
  abapGit serialization is the file of the projects (AFF has only the header of an SMTG, its
  content being kept elsewhere).
- **Tests**: `compiler/test/mail-templates.test.ts` (a template in the model, its view in the model,
  the placeholders by their element names; SMTG001, SMTG002, SMTG003 with the line of the
  placeholder); `runtime/test/mail-templates.test.ts` (an action renders a template into a mail:
  subject, escaped HTML and plain text with the values of the travel, in English and in French; an
  unknown template is cx_smtg_email_common; the formatting of the values).


## D137 — Launchpad notifications

- **Context**: a management application tells its users that something needs them (an order to
  approve, a travel accepted) in the bell of the shell bar, with buttons to act at once. ABAP Cloud
  releases no notification API: the notification channel of SAP Gateway (`/IWNGW/CL_NOTIFICATION_API`,
  providers `/IWNGW/IF_NOTIF_PROVIDER`) is a classic API of S/4HANA (clean core level B), absent
  from the released objects of SAP BAIP and of SAP Cloud ERP Public (SAP S/4HANA Cloud Public Edition). On SAP BAIP, the
  standard way is the notification service of SAP Build Work Zone: a REST API (OData V2) reached
  through the destination `SAP_Notifications`, which publishes notification types
  (`POST /NotificationType.svc/NotificationTypes`: templates by language, actions, delivery
  channels) and notifications (`POST /Notification.svc/Notifications`: type, priority, properties,
  recipients by e-mail address, navigation target, `OriginId`). The launchpad shows them in its
  bell and posts the actions of the users to `<destination of the OriginId>/<NOTIF_SERVICEPATH>/ExecuteAction`
  (`{ NotificationId, ActionId }` → `{ Success, MessageText, DeleteOnReturn }`). ABAP Cloud code
  calls it with the released HTTP client (`cl_http_destination_provider`,
  `cl_web_http_client_manager`, D31). The generated launchpad (D37) had no notifications.
- **Decision**:
  - the application serves the notification service of SAP Build Work Zone: `NotificationTypes`
    (`GET`, `POST`, and `GET`/`DELETE` of one by its `NotificationTypeId`) and `Notifications`
    (`POST`), with the checks and the lengths of the documentation of SAP (mandatory fields, a type
    published once: 409, a notification of an unknown type: 400), the answers of OData V2
    (`{ "d": … }`, `{ "error": … }`). The types go to `rapt_notification_type`, the notifications
    to `rapt_notification`, one row per recipient;
  - the destination `SAP_Notifications` of the HTTP client is that service, in the process (no
    network, in the LUW of the caller), unless `DESTINATION_SAP_NOTIFICATIONS_URL` is set: then the
    requests go to that URL (SAP Build Work Zone itself, with its OAuth client). `.env.example`
    lists the destination as optional. The tables and the bell are generated when the code names
    the destination `SAP_Notifications`;
  - `<service path>$notifications`, next to `$permissions` (same authentication and CSRF token):
    `GET` gives the latest 100 notifications of the user (a recipient is its e-mail address, as on
    Work Zone, or its ABAP user name or identifier), the most recent first, and the number not
    read. The texts are the template of the type in the language of the reader (else English, else
    the first): `TemplateSensitive` (else `TemplatePublic`) as the title, `Subtitle`, whose
    placeholders get the properties of that language (else the English ones, the default
    language of the service): `{name}`, or `{{name}}` when `TemplateLanguage` is `Mustache`; the
    actions with their texts and natures. `POST` with `{ "operation": "read" | "dismiss" | "action", "id", "action" }`
    marks one (or, without id, all) as read, dismisses one, or runs an action as Work Zone does:
    `POST` to `DESTINATION_<ORIGIN>_URL` + `DESTINATION_<ORIGIN>_NOTIF_SERVICEPATH` + `/ExecuteAction`
    with the authentication of the destination; a success marks the notification as read, and
    `DeleteOnReturn` deletes it;
  - the bell of the shell bar (`showNotifications` of sap.f.ShellBar), in the launchpad and in an
    application opened behind it: `/launchpad/config` gives the `$notifications` of the
    applications of the user that have notifications (a tile of theirs is visible to the user);
    the popover lists them (sap.m.NotificationListItem: title, subtitle, date, priority, actor,
    unread); pressed, a notification is read and opens the application of its intent
    (`NavigationTargetObject`, `NavigationTargetAction` and `TargetParameters`, through the tiles
    of the launchpad, as D132); its buttons are the actions; closed, it is dismissed; *Mark All as
    Read*. The number of those not read is read again every minute and when the page is shown again.
- **Why**: rule 1 of AGENTS.md, and the clean core: the code that notifies uses released APIs only
  and runs unchanged on SAP BAIP, where the same requests reach SAP Build Work Zone. A first version
  of this decision gave a clean-room `/IWNGW/CL_NOTIFICATION_API` and its providers; it was removed
  before its release: that API is not released in ABAP Cloud, and a project using it would not
  pass the checks of SAP BAIP.
- **Tests**: `compiler/test/notifications.test.ts` (the tables when the code names the destination,
  none without, the optional destination of `.env.example`, the bell in the generated UI);
  `runtime/test/notifications.test.ts` (an action publishes two types and two notifications with
  the HTTP client; a notification of an unknown type gets 400 and the error of the service; the
  list in English and in French, a Mustache template, the properties of the language, priority,
  actor, navigation; read; dismiss; the actions posted to `ExecuteAction` of the destination of the
  origin, a failed one keeps the notification unread, a confirmed one deletes it; the notifications
  of another user are not listed; the `$notifications` the launchpad gives to a user);
  `runtime/test/ui-notifications.test.ts` (browser: the number of the bell, the popover, dismiss,
  open the application of the intent, the bell of the application).

## D138 — Administration apps of the launchpad

- **Context**: on SAP, an administrator manages the services of the framework with apps of the
  SAP Fiori launchpad: *Application Jobs* (F1240: schedule from a template, monitor, cancel,
  restart), *Display Application Logs* (F1241 and its successors), the e-mails sent by the system
  (transmission administration), the notification types and the events of the system. A launchpad
  of Open RAP Runtime run on its own (standalone, D37) had none: jobs (D135), application logs
  (D40), e-mails (D46, D136), notifications (D137) and business events (D134) were read in the
  tables of the database.
- **Decision**:
  - each application serves `<service path>$admin/<area>` (same authentication and CSRF token as
    `$permissions`) for the users with the role of the administrators, `rapt_admin` (`ADMIN_ROLE`;
    the development user with `*` is one); others get 403. Its areas are the services its code
    uses (`services` of model.json): `jobs`, `logs`, `mails`, `notifications`, `events`;
    `GET $admin` lists them. `GET` reads the latest 200 rows of an area, `POST` runs an operation
    (`{ "operation": … }`): jobs: the jobs and the templates, `schedule` (a template with its
    values, a description, a start, a periodicity: the checks of `cl_apj_rt_api=>schedule_job`),
    `cancel` (a job not started, with its chain), `restart` (a job with its values, now); logs: the
    logs with their number of messages and highest severity, `logs/<handle>` their messages; mails:
    the mails, `mails/<id>` the message as sent (MIME), `resend` (through `MAIL_SMTP_URL`);
    notifications: the types and the notifications of every user, `delete` and `deleteType`;
    events: the events with their state and delivery (read only);
  - `rapt launchpad` writes the areas of each application into `launchpad/config.json`
    (`apps[].admin`); `/launchpad/config` gives an administrator the administration apps (`admin`:
    the page, and for each application its title and `$admin`), whether or not they see a tile of
    the application; `rapt dev` does the same for the application (the development launchpad);
  - the launchpad shows an *Administration* space with a tile per area of the applications
    (*Application Jobs*, *Application Logs*, *Sent E-Mails*, *Notifications*, *Business Events*);
    a tile opens `admin/index.html#<area>` of the launchpad UI: an OpenUI5 app (sap.m, sap.f; the
    texts in English and French, D127) with a tab per area, a table per area whose rows are those
    of every application (with an *Application* column when there are several), the operations
    above as buttons, and dialogs for the messages of a log and the message of a mail;
  - the same in the `standard` and `enhanced` modes: the apps read the tables of the runtime and
    change nothing in the ABAP sources.
- **Why**: a management application run without SAP BAIP needs its administrator to see and act on
  what its code scheduled, logged, sent, notified and raised, as on SAP, without SQL. The data stay
  those of the application (one database each, D37): the apps call each application.
- **Tests**: `compiler/test/admin.test.ts` (the areas from the services, the role, the generated
  app and its texts, the tiles); `runtime/test/admin.test.ts` (the areas, the application logs and
  their messages, 403 without the role, the `admin` of `/launchpad/config` for the administrators
  only); the areas in `jobs.test.ts` (list, schedule from a template, cancel, unknown template and
  periodicity, restart), `mail-templates.test.ts` (list, show, resend without SMTP server),
  `notifications.test.ts` (types and notifications, delete), `events.test.ts` (list);
  `runtime/test/ui-admin.test.ts` (browser: the Administration space, the tile, the logs and the
  messages of a log).

## D139 — Business catalogs

- **Context**: in the ABAP environment, a developer gives access to a service with an IAM app
  (the service binding and the authorizations it needs, from the authorization default values),
  bundles IAM apps in a business catalog, and the administrator puts business catalogs in the
  business roles assigned to the users; the tiles of the SAP Fiori launchpad come with the
  catalogs, and each administration app (*Application Jobs*, *Display Application Logs*…) has its
  own catalog. D34 gave the authorizations to the roles of the identity provider directly, and
  D138 gave the administration apps to one role (`ADMIN_ROLE`).
- **Decision**:
  - `rapt/authorizations.json` may have `apps` (IAM apps: `services`, the service bindings or
    definitions they give access to, and `authorizations`) and `catalogs` (business catalogs:
    `apps`); a role (a business role: a role of the identity provider) has `catalogs`, its own
    `authorizations`, or both. A role has the authorizations of the IAM apps of its catalogs
    (`withCatalogAuthorizations` of the model, applied by the compiler and to an
    `AUTHORIZATIONS_FILE`): `AUTHORITY-CHECK`, the instance and global authorizations and the
    access controls read them;
  - a service an IAM app lists is for the users with a catalog of such an IAM app: the others get
    403 (`FORBIDDEN`) on every request of the service, `$admin` aside. A service no IAM app lists
    stays open to every signed-in user (D34). The development user without `DEV_ROLES` may call
    it;
  - each administration app (D138) has a catalog: `RAPT_BC_APPLICATION_JOBS`,
    `RAPT_BC_APPLICATION_LOGS`, `RAPT_BC_SENT_EMAILS`, `RAPT_BC_NOTIFICATIONS`,
    `RAPT_BC_BUSINESS_EVENTS`; a role may have them without declaring them. `$admin` gives a user
    the areas of its catalogs (403 for the others, and for an area whose catalog it lacks);
    `ADMIN_ROLE` has every one of them, as the business role template of the administrator;
  - the launchpad gets the catalogs of the roles of each application (`apps[].catalogs` of
    `launchpad/config.json`); a tile is assigned to the catalogs of the IAM apps that list the
    service of its application (on SAP, the IAM app lists the launchpad app descriptor item of the
    tile), its own `catalogs` replacing them, and is shown to a user with one of them, or one of its
    `roles`; the *Administration* space has the tiles of the areas whose
    catalog the user has, and the administration app the applications and areas of its catalogs;
  - diagnostics: AUTH005 (a role with an unknown catalog), AUTH006 (a catalog with an unknown IAM
    app), AUTH007 (an IAM app listing a service the project does not have), LPD014 (a tile with an
    unknown catalog).
  - The same in the `standard` and `enhanced` modes: the definition of the access, outside the
    ABAP sources.
- **Why**: rule 1 of AGENTS.md: the access is defined as on SAP, with the same three levels (IAM
  app, business catalog, business role), and a project moved to SAP BAIP has its IAM apps and
  catalogs written down. On SAP, the IAM apps and catalogs are development objects that stay in
  the system and travel with its transports, not in an abapGit repository (neither abapGit nor the
  ABAP file formats serialize them), and the business roles are configuration of the tenant:
  `rapt/authorizations.json` holds that state of the system, next to the sources. The administrator of the identity provider assigns business roles, as
  the administrator of SAP does, and the administration apps are given one by one.
- **Tests**: `compiler/test/catalogs.test.ts` (the authorizations of the IAM apps given to the
  roles, AUTH005 to AUTH007, a file without catalogs, the functions of the model, the tiles of
  launchpad.json, a tile taking the catalogs of the service of its app, and LPD014);
  `runtime/test/catalogs.test.ts` (tokens of business roles: the
  service with the authorizations of the IAM apps, 403 without a catalog of the service, the
  areas of `$admin` by catalog without the service, `ADMIN_ROLE`); `runtime/test/admin.test.ts`
  (the administration apps and the tiles of the launchpad by catalog).

## D140 — Adjustment of the database to a new schema

- **Context**: `db/schema.sql` created what was missing (`CREATE TABLE IF NOT EXISTS`): a new
  version of an application on a database with data kept its old tables, a new field of a table
  was missing and the views failed. `rapt dev` deleted the development database at each change of
  the schema. On SAP, the activation of a changed database table adjusts the database (the
  database utility): a new field is added with its initial value, a longer field keeps its values,
  and a change that needs a table conversion (a field removed, a shorter or other type, a changed
  key) converts the data, losing what no longer fits.
- **Decision**: at start-up, before the script, the runtime adjusts the tables that exist
  (`runtime/src/db/migration.ts`), in the same transaction as the script:
  - the `CREATE TABLE` statements of the script are run in a scratch schema
    (`rapt_schema_next`, dropped at once), and its tables are compared with those of the
    database (columns, `format_type`, `NOT NULL`, defaults, primary key): the description of the
    new schema is the one PostgreSQL gives, for the tables of the BO, the draft tables and the
    framework tables alike;
  - a new column is added with its default, the initial value of its type (a new key column gets
    the initial value of its type, then no default); a changed type is converted
    (`USING column::type`; NUMC, recognized by its default of zeros: right-aligned digits with
    leading zeros); a changed default or `NOT NULL` is set (the `NULL` values take the default);
    a removed column is dropped; a changed primary key is dropped (with the foreign keys on it,
    which the script adds again) and added after the columns;
  - the views that depend on a changed table are dropped first: the script recreates those of
    the application (CDS views, draft views, ABAP SQL schema);
  - a change that may lose data (a dropped column, a type that does not keep every value: shorter,
    fewer digits or decimals, another kind) is a conversion: with `SCHEMA=apply` (the default) the
    start stops with the list of such changes and nothing is changed; `SCHEMA=convert` applies
    them, as SAP does; `SCHEMA=skip` leaves the database to its administrator;
  - each change is written on the log (`schema: <table>.<column>: …`); a change PostgreSQL
    refuses (a new key on duplicate rows, a type without conversion) stops the start with its
    description;
  - the tables of the database that the schema no longer has are kept;
  - `rapt dev` starts the server with `SCHEMA=convert` (development data) and deletes the
    development database only when the tables cannot be adjusted.
  - The same in the `standard` and `enhanced` modes.
- **Why**: rule 1 of AGENTS.md: a changed table is adjusted as on SAP, and the conversion that may
  lose data is the one of the database utility. Comparing with what PostgreSQL creates, rather
  than with a description kept by the compiler, adjusts the databases of every earlier version,
  without a table of versions, and covers each table of the script. The conversion is refused by
  default because a production database has no transport to look at: the operator sees the list
  and decides.
- **Tests**: `runtime/test/migration.test.ts` (new columns and wider types with the data and the
  views kept, NUMC, a conversion refused then applied, a changed primary key with a new key
  column, the fixture with a longer and a new field read through the ABAP SQL schema);
  `compiler/test/dev.test.ts` (a schema change in `rapt dev` keeps the data).

## D141 — Backup and restore of the database

- **Context**: on SAP BAIP, SAP backs up the database of the ABAP environment; an application of
  Open RAP Runtime runs on a database its operator owns (a PostgreSQL server, a managed service,
  PGlite in development), and had no way to copy its data out and back, nor to move the data of a
  development database to a server.
- **Decision**: two commands of the generated application, `node server.mjs backup [file]` and
  `node server.mjs restore <file>` (`npm run backup`, `npm run restore`;
  `runtime/src/command.ts`, `runtime/src/db/backup.ts`), on the database of the start
  (`DATABASE_URL`, the bound service on Cloud Foundry, `PGLITE_DIR`):
  - a backup is a logical copy of every table of the schema of the application (the tables of
    the BO, the draft tables, the framework tables and those the runtime creates), read in one
    read-only repeatable read transaction (one snapshot), by pages of 1000 rows in the order of
    their storage (`ctid`), the referenced tables first;
  - the file: gzipped JSON lines, a header (`{"format":"rapt-backup","version":1,"created":…,
    "service":…,"tables":[…]}`), then for each table a line `{"$table":…,"columns":[…]}` and one
    line per row. PostgreSQL writes the rows (`row_to_json`) and reads them back
    (`json_populate_recordset`): the decimals, binaries and time stamps keep their exact form,
    with no conversion in JavaScript;
  - a restore applies the schema first (as the start: `SCHEMA`, D140), then, in one transaction,
    empties the tables of the backup that the database has (`TRUNCATE … CASCADE`) and inserts
    their rows by batches of 500, for the columns both have: a backup of an earlier version goes
    into the tables of the current one, a new column taking its default. A table of the backup the
    database does not have is reported and skipped; a table the backup does not have is left as
    it is. A file that is not a backup is refused before anything changes;
  - `-` is the standard output or input (`docker compose exec -T app node server.mjs backup - >
    backup.jsonl.gz`, `cf ssh`);
  - `server.mjs` without arguments starts the application as before.
  - The same in the `standard` and `enhanced` modes: an operation of the platform, not of the
    sources.
- **Why**: a logical copy is the same on PostgreSQL and PGlite and across versions of the schema,
  which `pg_dump` (a server tool, of the same major version) and a copy of the PGlite folder are
  not; letting PostgreSQL write and read the values keeps them exact. The tools of PostgreSQL stay
  the choice for very large databases and point-in-time recovery.
- **Tests**: `runtime/test/backup.test.ts` (every table with the exact values, several pages,
  the parents first, a restore that replaces the data, a backup of an earlier version restored
  into a new column, a file that is not a backup, the commands with a PGlite folder and with
  `-`); `compiler/test/app-scaffold.test.ts` (`server.mjs`, the npm scripts, the README).

## D142 — Built-in identity provider

- **Context**: the sign-in of the users needs an OpenID Connect provider (`AUTH_MODE=oidc`, D33):
  Keycloak in the generated docker-compose, SAP Cloud Identity Services or Entra ID in production.
  A small installation (a department, a workshop, a machine of the network) has none, and running
  Keycloak for a few users is a second server to operate. On SAP BAIP, the business users are
  maintained in the *Maintain Business Users* app, their identities in SAP Cloud Identity Services.
- **Decision**: `IDENTITY=on` makes the launchpad, or an application alone, an OpenID Connect
  provider at `/identity` (`runtime/src/identity/`), its users in the database of the host:
  - the endpoints: discovery, keys (RS256, the key created once and kept in
    `rapt_identity_key`, so that a restart keeps the sessions and tokens), the authorization code
    flow with PKCE S256 (a login page, then the code), the token endpoint (the public client
    `rapt-app`; the confidential clients of `IDENTITY_CLIENTS` with the client credentials flow and
    the roles of their technical user), userinfo and the logout (RP-initiated, back only to an
    allowed origin). The browser endpoints name `PUBLIC_URL`; the token endpoint and the keys
    answer at the address the server was called with, so that the applications reach them over an
    internal network (as `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` of Keycloak);
  - the tokens carry `sub` and `preferred_username` (the user name), `roles` (the business roles),
    `name`, `email`, `zoneinfo` (D131) and the claims of the user (`agency`: the values of
    `{claim:agency}` in the authorizations, D34);
  - the users (`rapt_identity_user`): the password hashed with scrypt (N=16384, r=8, p=1, a salt
    each), 10 characters or more with letters and other characters; a temporary password (a new
    user, a reset) asks for a new one at the next login; five failed logins in a row lock the user
    for five minutes, with the same answer as a wrong password; a locked user cannot sign in;
  - the first administrator: `IDENTITY_ADMIN` (default `admin`) with `IDENTITY_ADMIN_PASSWORD`,
    created when there is no user, with the role `ADMIN_ROLE`; the password is a temporary one;
  - the host signs its own users in with it: `AUTH_MODE=oidc`, `OIDC_ISSUER=<PUBLIC_URL>identity`,
    `OIDC_CLIENT_ID=rapt-app`, the discovery read at the local port, unless they are set; the
    applications behind a launchpad set them to the launchpad (`identity.env` and the `identity`
    profile of the generated docker-compose, with a database for the launchpad);
  - *Maintain Business Users*: an OpenUI5 app (`ui/users/`, generated with the launchpad and the
    applications) on `/identity/admin/users`: create a user (its temporary password shown once),
    change its name, e-mail, time zone, business roles and claims, lock and unlock it, reset its
    password, delete it. Its tile is in the Administration space of the launchpad (D138); the
    API needs the business catalog `RAPT_BC_BUSINESS_USERS` (D139), which `ADMIN_ROLE` has, takes
    JSON only (no form of another site can call it), and an administrator cannot lock or delete
    themself. On a phone, its table keeps the user and the actions in columns, the e-mail, roles,
    status and last login in the row (pop-in): the fixed widths of the status and the actions
    left the user a few pixels, a letter a line (0.8.2);
  - the same in the `standard` and `enhanced` modes: the platform, not the sources.
- **Why**: an OpenID Connect provider rather than a sign-in of its own keeps one way of signing in
  for every installation: the applications, the single sign-on of the launchpad (D37), the bearer
  tokens of the Web APIs and of MCP (D60, D113) work unchanged, and moving to an identity provider
  of the company later is a change of `OIDC_ISSUER`. scrypt is in Node.js (no dependency).
- **Tests**: `runtime/test/identity.test.ts` (passwords and their rules, the lock, the discovery
  and its back channel, the refused clients, redirect URIs and requests without PKCE, a temporary
  password then the code flow and the claims of the tokens, client credentials, the logout, the
  administration API and its refusals, an application with `IDENTITY=on` from its login to its
  service); `runtime/test/ui-users.test.ts` (the tile, the list, a user created with its
  temporary password, locked); `compiler/test/launchpad.test.ts`, `compiler/test/ui-texts.test.ts`
  (the files, the docker-compose profile, the texts).

## D143 — Export to spreadsheet

- **Context**: the tables of SAP Fiori elements have an *Export* button (the spreadsheet icon): the
  rows of the filters, the visible columns, an `.xlsx` file; *Export As...* asks for the file
  name and the filter settings. It is `sap.ui.export`, a library of SAPUI5 that OpenUI5 does not
  have.
- **Decision**: the same button in the generated UI, the file written by the service:
  - the toolbar of the List Report and of the tables of the Object Page (in display mode) has a
    split button *Export* (`sap-icon://excel-attachment`, before the table settings), its menu
    *Export* and *Export As...* (file name, *Include filter settings*); disabled on an empty list;
  - the controller (`controller/export.js`) takes the query of the table from its list binding
    (`requestDownloadUrl`: filters, search, sort order, `$select`/`$expand` of the cells) and its
    visible columns from the layout (label, kind, unit, text and arrangement, values of an
    enumeration; the decimals from `$Scale` of the metadata), and posts them to `$export`, under
    the service path like `$variants` (D51);
  - `$export` (`runtime/src/ui/export.ts`) reads the rows through the OData handler, with the
    user, the DCL (D35) and the catalogs (D139) of the request, page by page (5,000 rows), at
    most 100,000 (413 beyond), only under the service; the errors of the query are its answer;
  - the cells (`runtime/src/ui/xlsx.ts`, SpreadsheetML written by hand, deflated with
    `node:zlib`): numbers with their decimals and, in the format of the cell, their currency or
    unit; dates, times and instants as Excel dates (instants in the time zone of the user, D131);
    true and false as Yes and No in the language of the user; a value with its text as the
    arrangement shows it (`Text (ID)`…), an enumeration as the text of its value; a bold, frozen
    header with an auto filter; the filter settings in a second sheet;
  - in the `standard` mode: it is the behavior of SAP Fiori elements.
- **Why**: the rows of a table are often more than the browser has loaded (growing list): the
  server reads them all, with the rights of the user, without a second query language. A small
  writer of SpreadsheetML (about 200 lines) rather than a dependency: the format of the export is
  fixed and small.
- **Tests**: `runtime/test/export.test.ts` (the parts of the workbook, the cells of each type, the
  time zone, the texts, the URL of the rows, the paging and its limit, `$export` of a list and of
  a navigation, its refusals); `runtime/test/rap-authorizations.test.ts` (an agent exports the
  travels of their agency only); `runtime/test/ui-export.test.ts` (browser: Export, Export As
  with the filter settings, a child table); `compiler/test/ui.test.ts` (the buttons and the module).

## D144 — Mass import

- **Context**: the data of a new application often exists elsewhere (a spreadsheet, another
  system); typing it in the UI is not an option, and a SQL `INSERT` (or a restore, D141) skips the
  behavior of the BO: no numbering, no determinations, no validations, no change documents. On
  SAP, the data is migrated with the Migration Cockpit, or loaded by EML in a program.
- **Decision**: `node server.mjs import <EntitySet> <file>` (`runtime/src/db/import.ts`, the
  command next to backup and restore, an npm script `import`), in any mode:
  - the file: CSV (RFC 4180, the separator of its header: `,`, `;` or a tab, a BOM), Excel
    `.xlsx` (the first sheet: shared and inline strings, numbers, booleans; read with
    `fast-xml-parser`), JSON (an array, or an OData collection) or JSON lines;
  - the columns: the names of the properties, else their labels (`@EndUserText.label`, the labels
    of the columns of the UI in `ui/model/layout.json`), so that an *Export* (D143) imports back,
    its `Text (ID)` read as the ID; an unknown column stops the import before any row; the
    read-only and calculated properties are skipped and named;
  - the values: converted to the types of the properties (decimals with a decimal comma or point,
    Excel dates, `YYYYMMDD`, local times in `--time-zone`, yes/no/X for booleans); a wrong value
    refuses its row;
  - the rows: one request each to the OData service of the application, in process (no HTTP
    server, no job scheduler), as the user `--user` (default `RAPT_IMPORT`, a development user:
    every authorization): a create (the keys numbered by the BO left out); a draft BO: the draft
    created, then activated, else discarded; a child: created by its parent (create by
    association), whose keys the ON condition of its to-parent association reads from the row, in
    a draft BO through Edit and Activate of the root; `--update`: a row whose keys name an
    instance changes it (with its ETag; a draft: Edit, PATCH, Activate);
  - the result: created, updated, refused (the line and the messages of the BO on the standard
    error), exit code 1 when a row is refused.
- **Why**: through the service, the rows get exactly the behavior of the UI (and of the Web APIs):
  no second path to keep in line with the RAP runtime. One request per row rather than one
  transaction: a refused row reports its own messages and the others are saved, so that only the
  reported rows are corrected and imported again.
- **Tests**: `runtime/test/import.test.ts` (CSV, Excel with shared strings and rich text, JSON,
  JSON lines, their errors; the conversion of each type; the texts of an export; the command:
  labels as headers, managed numbering, a determination, a validation refusing a row, an update
  with its ETag, a booking created by its travel from an Excel file, an export of the List Report
  imported back); `runtime/test/import-draft.test.ts` (the draft variant: activation, a refused
  row leaving no draft, an update and a child through Edit and Activate);
  `compiler/test/app-scaffold.test.ts` (the npm script, the README).

## D145 — Print forms

- **Context**: business documents (a travel confirmation, an invoice) are printed from the data of
  a BO. In the ABAP environment of SAP BAIP, a print form is a form object (its data provider and
  an XDP layout designed in Adobe LiveCycle Designer); the RAP data services for print forms
  (`cl_fp_fdp_services`) read the data of a service definition, which needs no binding, as XML;
  `cl_fp_form_reader` reads the layout of a form; `cl_fp_ads_util=>render_pdf` sends both to the
  Adobe Document Services (the SAP Forms Service by Adobe), which return the PDF. The XFA format of
  the layouts is Adobe's: no library under a permissive license renders it.
- **Decision**:
  - the standard mode keeps the classes of SAP, with their public signatures
    (`gen/abap/framework-utils.ts`, kernel `runtime/src/abap/forms.ts`):
    - `cl_fp_fdp_services=>get_instance( iv_service_definition iv_root_node iv_max_depth )` gives
      an `if_fp_fdp_api` on a service definition of the sources: the service definitions other
      than the served one are form data providers (`model.formDataProviders`, their entities join
      the model); the root node is `iv_root_node`, else the entity of
      `@ObjectModel.leadingEntity.name`, else the only (root) entity; `get_keys` gives its key
      elements (upper case, with their type in `data_type`); `read_to_xml`/`read_to_xml_v2` read
      the instance of the keys in the ABAP SQL schema, then the instances of its compositions
      and associations to the other exposed entities (no cycle, `iv_max_depth` levels), as XML
      (`<Form>`, the element of the entity set of the root node, its elements, an element named
      after the association for each instance); `get_xsd`/`get_xsd_v2` give the XML schema of
      that data; errors are `cx_fp_fdp_error`;
    - a form is the folder `forms/<NAME>/` of the project, as a form object: `form.json`
      (`dataProvider`, `fontEmbed`, `dataOptimized`) and `layout.xdp`; `cl_fp_form_reader`
      (`create_form_reader`, `get_layout`, `get_fdp_name`, `get_font_embed`,
      `get_data_optimized`, `cx_fp_form_reader`) reads it from the model (`model.forms`);
    - `cl_fp_ads_util=>render_pdf` POSTs the layout and the data (base64) to the REST API of the
      SAP Forms Service by Adobe, `/v1/adsRender/pdf` of the destination `ADS`
      (`DESTINATION_ADS_URL` and its OAuth 2.0 client, D122), with the locale (`DE` →
      `de_DE`) and `TraceLevel`; `ev_pdf` is the decoded `fileContent`, `ev_pages` its pages;
      an error is `cx_fp_ads_util`; `render_4_pq` raises it (no print queues);
  - the enhanced mode adds templates of the application: `forms/<NAME>/layout.html`, HTML with
    placeholders on the XML of the data (`{{Element}}`, `{{_Assoc.Element}}`, `{{#each _Assoc}}`,
    `{{#if Element}}…{{else}}…{{/if}}`; `model/src/form-template.ts`), rendered by
    `render_pdf` itself into a PDF written by the application (`runtime/src/forms/`: headings,
    paragraphs, lists, tables split over pages with their header rows repeated, `header` and
    `footer` with `{{page}}` and `{{pages}}`, A4 or letter, the standard fonts Helvetica in
    WinAnsi): the same ABAP code prints with or without ADS;
  - FORM001 to FORM004 check the forms; an HTML template in the standard mode is FORM003.
- **Why**: the code of the behavior pools is the code of SAP: a form printed on SAP prints here
  with the same calls, through the same service of SAP BAIP. The application cannot render XFA, so
  the standard mode passes it through rather than approximate it; the enhanced mode gives the
  projects without ADS a way to print, with templates written as HTML (known by everyone, readable
  in a browser) and no dependency (the PDF writer is a few hundred lines). The XML is read from the
  ABAP SQL schema, as the e-mail templates (D136), so that a form reads any view of the sources.
- **Tests**: `compiler/test/forms.test.ts` (the form data providers and their entities in the
  model, the forms, FORM001 to FORM004, the framework classes in the closure);
  `runtime/test/forms.test.ts` (an action reads the XML of a travel and its bookings and its XSD,
  renders an HTML template into a PDF, sends an XDP layout to the ADS of a server of the test
  with its locale and trace level, `cx_fp_form_reader` for an unknown form; the templates:
  placeholders, blocks, checks, a table over several pages, the page sizes, the parser, WinAnsi
  and the widths, the values of the XML, the locales).

## D146 — Change history of the object page

- **Context**: a user of an object page asks who changed what, and when. The change documents of
  RAP (D119) record it, but SAP Fiori elements shows them only through an application of its own
  (on S/4HANA, the views `I_ChangeDocument_2` and `C_ChangeDocument_2`, not released on SAP BAIP):
  on SAP BAIP, a project that wants to show them writes a function of the BO with
  `cl_chdo_read_tools` and a screen of its own.
- **Decision**: an extension of the enhanced mode (D45):
  - the object page of an entity set whose entity (through its projection base) is a change
    documents master (`changedocuments master`) has a section *Change History* (`UiPage.changeHistory`,
    `gen/ui/layout.ts`; `section_changeHistory`, table `changeHistory` in `views.ts`), hidden while
    creating; the dependent entities have none: their items are in the documents of their master;
  - the controller of the object page reads `$changes/<EntitySet>(<key>)` of the service (the
    active instance, also from a draft) when the page opens, after a save and with the refresh
    button, and shows one row per item: date and time (in the time zone of the user, D131), user,
    object (the type name of the entity set of the item, its key as tooltip), field (the label of
    the property, else FTEXT), change (created, changed, deleted), old and new values formatted by
    their type;
  - the server (`app.ts`, `rap/change-history.ts`) first reads the instance through the OData
    handler with the rights of the user (access controls, D35; 404 when it cannot be read), then
    the documents of its object ID (the key in character form, as D119 writes it), newest first
    (at most 500), with the values of CDPOS turned back into the values of their type (dates,
    times, time stamps, booleans, UUIDs);
  - `ui.changeHistory: false` in `rapt/config.json` turns it off; in standard mode, the section is
    not generated, `$changes` is not served, and `ui.changeHistory: true` is ignored with the
    warning UIX005.
- **Why**: the history comes from the change documents the BO already writes as on SAP, with no
  annotation and no code of the project; it is an extension (SAP Fiori elements on SAP BAIP has no
  such section), so the enhanced mode only. Reading the instance through the OData handler first
  gives the history the rights of the instance itself, without a second authorization model.
- **Tests**: `compiler/test/change-history.test.ts` (the section of a master only, its view and
  controller, `ui.changeHistory: false`, the standard mode and UIX005, CFG003);
  `runtime/test/change-history.test.ts` (the documents of an instance newest first with their
  items, the items of a dependent in the documents of the master, 404 for an instance that cannot
  be read, a dependent or an unknown set, not served in standard mode, the values of CDPOS);
  `runtime/test/ui-change-history.test.ts` (browser: the rows of the section, the refresh button).

## D147 — KPI tiles of the launchpad

- **Context**: the dynamic tiles of the launchpad (D37, D98) show the `$count` of an entity set; a
  dashboard also needs amounts (revenue, highest price, average) and whether they are good or bad.
  The SAP Fiori launchpad shows them with KPI tiles, designed with the KPI apps of SAP (S/4HANA)
  or with a dynamic tile whose service gives a number and its state; the launchpad of Open RAP
  Runtime is described in `launchpad.json`, which is not a source of SAP.
- **Decision**: a tile of `launchpad.json` takes `kpi` (with `count`, LPD015):
  - `{ entitySet, measure, aggregation, filter, unit, decimals, criticality }`: the `sum` (default
    with a measure), `min`, `max` or `average` of a numeric property of an entity set of the service
    of its application (`?$apply=filter(…)/aggregate(<measure> with <aggregation> as Value)`), or
    its `count` (`/$count?$filter=…`, the default without a measure), resolved by `rapt launchpad`
    into `LaunchpadTile.kpi` (`model/src/launchpad.ts`);
  - the launchpad reads it as the counts, through the launchpad with the access controls of the
    user, on load, when shown again and every `refresh` seconds (D98), and shows it in a
    `NumericContent`: in the format of the locale (the short form from 10,000), the unit as scale,
    the color of `kpiState`: the criticality calculation of `@UI.dataPoint`
    (`improvementDirection` `maximize`, `minimize` or `target`, tolerance and deviation range
    values; positive, critical, negative);
  - the settings are checked: an entity set of the service, a numeric measure, an aggregation,
    0 to 6 decimals, an improvement direction with its range values, the deviation range outside
    the tolerance range.
- **Why**: the aggregation of the OData service (`$apply`, as the Overview Page cards, D53) gives the
  number with the authorizations of the user, so a KPI tile needs no code and no annotation; the
  names of the criticality are those of `@UI.dataPoint`, known to RAP developers. Not an extension
  of the sources: any mode.
- **Tests**: `compiler/test/launchpad.test.ts` (the paths of the KPI tiles, their settings,
  LPD015); `runtime/test/launchpad-kpi.test.ts` (`kpiState`; in a browser: a sum with its unit,
  a maximum and a filtered count, with the access controls of the user and their colors).

## D148 — An application to start from: `rapt new --template management`

- **Context**: `rapt new` (D42) writes one business object with a table, a status and a
  description: a skeleton. A RAP developer who discovers Open RAP Runtime, or starts a real
  application, needs more: several business objects that refer to each other, a draft with
  items, numbering, a status with its actions, amounts and quantities, value helps, messages,
  a start page, printing, export. Writing them takes days, and SAP has no such template for ABAP
  Cloud.
- **Decision**: `rapt new <src> --template management [--prefix ZMG] [--mode enhanced]`
  (`authoring/templates/management.ts`, `newFromTemplate` in `authoring/new.ts`; the VS Code
  command *RAP: New sales management application (template)…*; the tool
  `rapt_new_from_template` of `rapt agent`) writes a sales management application in standard
  mode, every object renamed with the prefix (Z or Y and at most 3 more characters: the number
  range objects have 10 characters):
  - customers and products (managed, without draft), numbered on save by
    `cl_numberrange_runtime=>number_get` with the number range objects `<P>_CUST` and `<P>_PROD`
    of `rapt/number-ranges.json`, with value helps on `I_Country`, `I_Currency` and
    `I_UnitOfMeasure`;
  - sales orders with their items (managed with draft, the draft tables SAP needs written as with
    `rapt abapgit --suffix`, D99): the customer as a value help, its name through the association
    path of the projection (D100), defaults (status new, today, euros), the item numbers, the
    price, unit and currency of the product and the amount of each item, the total of the order
    by an internal action, validations with the messages of the message class `<P>_SALES`,
    `confirmOrder` and `cancelOrder` with instance feature control, a status text and its
    criticality computed in the view;
  - `printOrder`: the form `forms/<P>_SALES_ORDER/` with the data of the service definition
    `<P>_FP_SALESORDER` (D145), its PDF kept in the large object `Document` of the order (D133);
    an XDP layout for the Adobe Document Services in standard mode, an HTML template with
    `--mode enhanced`;
  - an Overview Page (`rapt/config.json`, D53): revenue, new orders, latest orders, customers,
    products; seed data; a README.md and an AGENTS.md describing the application and its steps on
    SAP; added to the launchpad of the workspace as `rapt new`.
- **Why**: one command gives a complete application that runs at once (`rapt dev`), shows the RAP
  features together and imports into SAP BAIP with abapGit: the best demonstration and the best
  starting point. The sources stay ABAP Cloud as in ADT (standard mode), so nothing in the
  template depends on Open RAP Runtime but `rapt/` and `forms/`, which SAP does not import.
  Writing it found a defect of D100: in a projection, the subquery of an association path
  compared the column of the target with itself when both had the same name (the name of the
  first customer for every order); the columns of the view are now qualified by its relation.
- **Tests**: `compiler/test/new-template.test.ts` (the files, no diagnostic in both modes, the
  prefix in every object, the refused prefixes and templates, the CLI with the launchpad, the
  qualified path of D100); `compiler/test/agent.test.ts` (`rapt_new_from_template`);
  `runtime/test/management-template.test.ts` (the seed data with the names of the customers,
  numbering, a draft order with its items, prices and total, activation, confirmation, the
  validations, printing by the ADS of a test server); `vscode/test/rapt.test.ts` (the arguments).

## D149 — A tutorial from zero to production

- **Context**: the guide is a reference, section by section (sources, UI, launchpad, shipping,
  variables), and DEPLOYMENT.md details the servers; neither follows one application from the
  first command to users working in it. What a newcomer needs in between (the checks before SAP,
  the sign-in, authorizations, real data, backups, a new version) is spread over a dozen
  decisions (D42, D50, D140 to D145, D148).
- **Decision**: `docs/TUTORIAL.md`, *From zero to production*, the second page of the
  documentation (after the README, before the guide, in `rapt dev` and on the website): eight
  steps on the application of `rapt new --template management` (D148): install, create, develop
  with a change of the sources, check (`rapt check --warnings-as-errors`, `rapt abapgit --check`),
  build, run on a server with the built-in identity provider (D142) and what to settle before
  real users (authorizations, HTTPS, printing, the identity provider of the company), operate
  (import, backup, a new version and its schema), import into SAP. Each command and each output
  shown was run on the generated application; the README and the guide link to it.
- **Why**: one path, short and true, is the fastest way to trust the tool; the reference pages
  stay the place for the details, the tutorial links to them rather than repeating them.
- **Tests**: `compiler/test/docs.test.ts` (the page after the README, on the website, its links to
  pages of the site).

## D150 — Fidelity gaps: the ALPHA conversion exit, CONVERT KEY, `$value` of an entity

- **Context**: three differences with SAP were left in KNOWN_GAPS.md. A domain with the conversion
  exit ALPHA (customer, material or document numbers in CHAR fields) was exchanged in its internal
  format: `0000004711` where SAP's OData gives and takes `4711`. `CONVERT KEY` (late numbering,
  D109) did not compile, nor `COMMIT ENTITIES BEGIN … END` around it. `$value` on an entity
  answered that media entities were not supported, as if a source could make one.
- **Decision**:
  - ALPHA: the exit of a local domain (`CONVEXIT` of the abapGit XML) goes with the type of the
    data element (`AbapType.conversionExit`) and of the fields typed with it, and the Edm type
    of the property is flagged (`alpha`). At the OData boundary, as SAP's OData does: on output
    the leading zeros of a number are removed (CONVERSION_EXIT_ALPHA_OUTPUT), on input a value
    made of digits is right-aligned with zeros to the length of the field
    (CONVERSION_EXIT_ALPHA_INPUT): request bodies, key predicates and `$filter` literals; the
    keys of the links (`Location`, navigation) are written without the zeros. ABAP code, the
    database, the backups and the change documents keep the internal format. Applied in both
    modes: SAP's RAP services accept ALPHA (and ISOLA, CUNIT; other exits are refused when the
    service is published). Another exit, or ALPHA on a domain other than CHAR, is warning
    DDIC012 on the domain, its values exchanged as stored.
  - `CONVERT KEY OF entity FROM [TEMPORARY] pre_key TO final_key`: the final key that
    `adjust_numbers` gave to the instance of the `%pid` (with `TEMPORARY`: of the `%pre`, `%pid`
    or the preliminary key `%tmp`), into a key structure (an inline declaration is typed
    `STRUCTURE FOR KEY`) or the field of a single key. Allowed, as on SAP, in the saver methods
    (the late save phase) and in a transaction owner between `COMMIT ENTITIES BEGIN` (the save,
    with `RESPONSE OF`) and `COMMIT ENTITIES END`; elsewhere a runtime error. An entity without
    late numbering is ABP006; a dynamic name `(name)`, ABP005. A preliminary key the save did not
    number leaves the target initial. Found while testing it: the saver methods switched the
    writing right of an uncontrolled background operation off for the rest of the operation; it
    is now restored.
  - `$value` of an entity: 400, saying that an entity of a RAP service is not a media entity and
    that its streams are stream properties (D133). Late numbering in a draft BO stays BDEF002
    (KNOWN_GAPS.md).
- **Why**: these are the behaviors of SAP in `standard` mode (rule 1): an application with ALPHA
  numbers shows them as on SAP, and the code of a transaction owner with late numbering compiles
  and runs unchanged.
- **Tests**: `compiler/test/ir.test.ts` (the exit carried to the type, DDIC012); `compiler/test/
  abap-generate.test.ts` (the parser of `CONVERT KEY` and `COMMIT ENTITIES BEGIN`/`END`, ABP006);
  `runtime/test/values.test.ts` (ALPHA in and out); `runtime/test/alpha-conversion.test.ts` (a
  CHAR(6) agency with ALPHA: read, `$filter` in both formats, written with zeros, a value that is
  not a number); `runtime/test/rap-late-numbering.test.ts` (a background operation converting the
  keys of two creations, with and without `TEMPORARY`); `runtime/test/odata-write.test.ts`
  (`$value` of an entity).

## D151 — Fixes from the review of D125 to D150

- **Context**: a review of the features D125 to D150 before their pull requests found defects
  that a test did not show: data a restore left inconsistent, content an attachment could run in
  the browser, and endpoints that answered 500 or kept what they should not.
- **Decision**:
  - Restore (D141): the tables of the runtime that the schema does not create (ABAP users,
    users and keys of the identity provider, UI variants, refresh tokens) are created before the
    restore, so that a backup goes into a new database whole (`db/runtime-tables.ts`, one
    definition for the stores and the restore). The sequences continue after the restored
    numbers (change numbers of D119, `CB` names of D114), never going back. A table outside the
    backup whose foreign key refers to a restored table is emptied with it and named in the
    output of `restore` (`emptied`), instead of a `TRUNCATE … CASCADE` that emptied it unseen.
  - Stream properties (D133): the MIME type stored with the content is written by the client.
    A type that is not a valid media type is sent as `application/octet-stream`; a type that a
    browser runs or renders as a document (HTML, SVG, XML, JavaScript…) is sent with
    `Content-Disposition: attachment` and `Content-Security-Policy: default-src 'none'; sandbox`.
    Images, PDF, text, audio and video stay `inline`, with `X-Content-Type-Options: nosniff`.
  - The role `*` (every role and authorization) is the development user's: it is removed from
    the roles of a token or a session, the administration of the users (D142) refuses it, and
    the checks of the administrator of the users look at the development user, as
    `Authorizations.isUnrestricted` does.
  - Identity provider (D142): the password is checked before a user locked by an administrator
    is told so (the same work and answer as a wrong password otherwise). A body that is not a
    JSON object, or malformed client credentials, are an error of the request, never 500; the
    same for a malformed path of `$admin` (D138).
  - `rapt dev`: the development database is reset only when the start failed on the adjustment
    of the tables after a change of the schema (D140), not on any failed start; the schema of
    the database is remembered once the server has started.
  - Schema adjustment (D140): the foreign keys that the drop of a changed primary key takes with
    it, and that the script does not add again (a table of the project's own), are added again
    when they reference the columns of the new key; otherwise their loss is a destructive change
    (`SCHEMA=convert`).
  - UI5 resources (D129): the sources and library preloads that do not exist are not cached (the
    names come from requests).
  - Application jobs (D135): a failure to schedule the next run of a chain no longer leaves the
    current run "In Process"; a run that stays "In Process" because its application stopped can
    be canceled in the *Application Jobs* app (it becomes "Failed", restartable).
- **Why**: the integrity of the data and the security of the application come before the
  convenience of a feature; each of these was a way to lose data unseen or to run content on the
  origin of the application.
- **Tests**: `runtime/test/backup.test.ts` (a new database, the sequences, an emptied table);
  `runtime/test/attachments.test.ts` (HTML, SVG and a malformed type, a PDF inline);
  `runtime/test/auth.test.ts` and `identity.test.ts` (`*`, a locked user, malformed bodies);
  `runtime/test/admin.test.ts` (a malformed path); `compiler/test/dev.test.ts` (a failed start
  keeps the data); `runtime/test/migration.test.ts` (a foreign key added again, then refused);
  `runtime/test/ui-bundle.test.ts` (no cache of missing names); `runtime/test/jobs.test.ts` (the
  cancel of a run in process).

## D152 — Exact packed division from `@abaplint/runtime` 2.14.46

- **Context**: after D117 the division (`/`) was the last operator of the abaplint runtime that
  computed packed numbers (`p`) through JavaScript numbers: `123456789012345678901234567.90 / 7`
  gave `17636684144620812146363596.80`, and even `20261114123456.1234567 / 7` (21 digits, a
  `TIMESTAMPL`) lost its seventh decimal (`…779.4463` instead of `…779.4462081`).
  `@abaplint/runtime` 2.14.46 (with `@abaplint/transpiler` 2.14.46 and `@abaplint/core`
  2.120.136) divides in the calculation type `p` when one operand is a `p` and none is an `f`: the
  quotient is an exact decimal of 34 significant digits, and the assignment to the target rounds it
  to its decimals, half away from zero. Read in the code of the new versions: with an `f` operand
  the calculation type stays `f` (a binary float, as on SAP); the `int8` bounds of `LOOP AT … FROM
  … TO` still mix `BigInt` and numbers (the start index is computed as `from - 1`), so the
  rewriting pass keeps its `CONV i( … )` (D80); the conversion of an enumerated object to text
  did not change (the kernel keeps its conversion, D80); `UPDATE dbtab SET col = @value` was not
  checked again. The transpiler 2.14.46 also transpiles `TEST-SEAM`, `TEST-INJECTION` and
  `ENHANCEMENT` (for the ABAP Unit of the roadmap, D96, not used yet), and writes the table
  category and the delivery class of the tables it reads. `@abaplint/core` 2.120.136 refuses a data
  object declared after an expression that has a helper variable of the same name (`REDUCE …
  INIT text …` then `DATA(text)`: "Variable name already defined", ABP004), as the keyword
  documentation of `LET` says of the helper fields (no data object with their name can be
  declared after the expression); a variant of the tests used that form.
- **Decision**: the project moves to these versions and relies on the abaplint runtime for the
  exact division of packed numbers; nothing is rewritten in our layers (rule 3 of AGENTS.md). The
  packed-arithmetic row of KNOWN_GAPS.md is closed; `UPDATE … SET` and the seventh decimal of a
  `TIMESTAMPL` stored by PostgreSQL (D8) stay known gaps.
- **Why**: the calculations of a behavior pool on amounts (shares, averages, unit prices, rates)
  are exact as on SAP without a rewriting pass of our own; the change of the upstream runtime is
  covered by a test that fails on 2.14.41.
- **Assumptions**: the precision of the intermediate results of SAP in the calculation type `p` is
  not compared here: the abaplint runtime keeps 34 significant digits, which round as the exact
  quotient does unless the digits beyond the 34th decide the rounding; to compare on SAP BAIP with
  arithmetic cases of the round trip (D84).
- **Tests**: `runtime/test/rap-variant-sql-writes.test.ts` (a 29-digit amount divided by 7, a
  `TIMESTAMPL` of 21 digits divided by 7, a negative half rounded away from zero, written by the
  kernel and read back exactly from PostgreSQL; the test fails with `@abaplint/runtime` 2.14.41).

## D153 — `rapt agent` tests the behavior: `rapt_request`, `rapt_metadata`, `rapt_conformance`

- **Context**: with `rapt agent` (D64), an agent checks that the sources compile (`rapt_check`),
  but not what they do: a determination, a validation, an action or feature control is only seen
  by running the application, and the instructions of the server left `rapt dev` to the user. The
  agent could neither see the `$metadata` the sources give, nor compare it with SAP BAIP (D90)
  without a shell. `rapt_check` returned every diagnostic, the information ones too, which fills
  the context of the agent on a large project. And `rapt ir` without `--out` wrote the warnings
  to stdout before the model: `rapt ir <src> | jq` failed as soon as there was one.
- **Decision**:
  - **`rapt_request`**: one HTTP request to the application built from the sources: the
    development build of `rapt dev` (D38), in `.rapt/agent` (beside `.rapt/dev`, so that both run
    at the same time), its own PGlite database (whatever `DATABASE_URL` says), its seed data (D42),
    a free port of 127.0.0.1, the server in a child process as in `rapt dev`. Built on the first
    request, rebuilt when the sources changed (path, size and modification time of the files,
    not the dot folders): the data is kept, its tables adjusted to a changed schema (D140; the
    database is reset only when they cannot be, D151), and emptied with `reset: true`. `path` is relative to the service root, or absolute from the host; a JSON
    body is sent as `application/json`, a string as it is (a `$batch`); a write fetches its CSRF
    token and session cookie first. The result: the status, the headers an agent needs
    (`location`, `etag`, `sap-messages`, `odata-entityid`, `preference-applied`,
    `content-type`), the body (JSON parsed, cut at 20,000 characters) and the logs the server
    wrote during the request; when the sources do not build, the errors and warnings instead.
    One application per project; the applications stop with `rapt agent`.
  - **`rapt_metadata`**: the `$metadata` (`format: "csdl"`, the default) or the model without the
    transpiled ABAP (`format: "ir"`); with `entity` (a CDS entity or an entity set), only the
    entity type, its entity set and its bound actions and functions, or the entity and its
    behavior: about a tenth of the document for the Travel fixture.
  - **`rapt_conformance`**: `rapt conformance compare` (D90) for a `$metadata` of SAP saved in the
    workspace, with `suffix`; at most `limit` differences (100), `omitted` for the others.
  - **`rapt_check`**: `severity` (`error`, `warning` by default, `info`) and `limit` (50 by default,
    500 at most); the errors come first; `counts` keeps every diagnostic and `omitted` says how
    many are not listed.
  - **`rapt ir`** without `--out`: the diagnostics go to stderr, stdout is the model alone.
  - The instructions of `initialize` name `rapt_request` after `rapt_check`.
- **Why**: an agent writes, checks, tests and fixes without a person between the steps, and
  without a shell; with a shell, `rapt dev --json` and `curl` stay possible. The development build
  of `rapt dev` is reused rather than an in-process server: the transpiled ABAP sets global state
  and ES modules cannot be unloaded (D38). A hosted MCP server (compiling sources sent by anyone)
  is not part of it: it needs a sandbox per request.
- **Tests**: `compiler/test/agent-request.test.ts` (first build, a create and its determination,
  an action, a read, a validation error, a page of the UI, a change of the behavior pool rebuilt
  with the data kept, `reset`, a source that does not build then fixed, the fingerprint),
  `compiler/test/agent.test.ts` (severity and limit, `$metadata` and model of one entity and
  whole, comparison with a changed `$metadata`, paths outside the workspace, the JSON-RPC errors:
  unknown version, method and tool, notifications, string ids, a line that is not JSON and a
  batch over stdio), `compiler/test/cli.test.ts` (`rapt ir` with a warning parsed as JSON).

## D154 — Round 3 on the trial: the features of D112 to D153

- **Context**: the features since round 2 (D111) follow the documentation of SAP, and some
  assume what SAP does not say (the field names of the change documents, a job scheduled from a
  RAP action, the event handler's LUW). They were only tested with variants written in the test
  files, which cannot be imported on the trial; nothing listed what the next session on the trial
  must settle, so the checks were easy to forget while the trial was not available.
- **Decision**:
  - The variants of these tests move to `fixtures/variants.json` (`attachment`, `events`, `jobs`,
    `mail`, `changedocs`, `alpha`), their new files to `fixtures/variants/<name>/` (`add`, D111);
    the tests read them with `variantChanges`, so the trial gets the same sources as the tests. A
    variant `checks` adds the class `ZRT_CL_ROUND3_CHECKS`, run in ADT, which prints the packed
    division of D152 and the time zone of the user of D131.
  - `conformance/btp/round-3.md` lists the questions, what Open RAP Runtime does today and the
    steps: one draft repository with `draft,trial,attachment,events,jobs,mail,changedocs,checks`,
    one with `trial,alpha` (the type of a field of the table changes), and the application of
    `rapt new --template management`. What the trial cannot show is listed with the reason
    (notifications, print forms, intent navigation, business catalogs, `CONVERT KEY`).
  - Rule 4 of AGENTS.md: a behavior SAP must confirm adds its question to the open round.
- **Why**: the trial is the oracle of every decision (D99); a list in the repository, next to the
  sources it imports, is not forgotten while the trial is not available, and the weekly review
  reports how many questions are open.
- **Tests**: `scripts/lib/roundtrip.test.mjs` (the variants of round 3 applied together, and
  `alpha` alone); the tests of the features themselves now run on the variants of
  `fixtures/variants.json` (`attachments`, `events`, `jobs`, `mail-templates`,
  `rap-change-documents`, `change-history`, `ui-change-history`, `alpha-conversion`).

## D155 — The website moves to open-rap-runtime.abaper.app

- **Context**: the website of D62 and D63 had its own style and its own build (`site/`,
  `scripts/build-site.mjs`), apart from the other tools of the author (ADAM, LISA, ROSA), whose
  documentation is published by abaper.app. The `.vsix` it served was copied from the latest
  GitHub release by the `site.yml` workflow, and its command line section still installed the
  former npm package `open-rap-runtime`, which no longer exists (`@open-rap/cli`, D65).
- **Decision**:
  - The website is **https://open-rap-runtime.abaper.app/** (also **orr.abaper.app**, which
    redirects to it), built in the [Abaper](https://github.com/ClementRingot/Abaper) repository
    with the websites of the other tools, in the charter of abaper.app: home page (screenshots,
    how it works, features, getting started, FAQ), the documentation from this repository's
    README, `docs/` and `KNOWN_GAPS.md` (same order as `rapt dev`, D49; AGENTS.md and PLAN.md stay
    in the repository), the feedback form, `llms.txt` for AI assistants. Abaper's
    `scripts/sync-docs.mjs` copies the Markdown and the screenshots from the main branch.
  - The download links the `.vsix` attached to the GitHub release, the Visual Studio Marketplace
    and Open VSX; the `site` job of `release.yml` is removed.
  - `site/` and `scripts/build-site.mjs` are removed. `site.yml` now publishes on GitHub Pages
    the pages of `scripts/build-redirects.mjs`: each former URL (home, `feedback.html`,
    `docs/<name>.html`, screenshots, `.vsix`) redirects to the same page of the new website,
    keeping the anchor (`#anchor-<id>` → `#<id>`); the other paths go to its home.
  - The links of the code and of the documentation (`rapt --help`, the diagnostics of
    `rapt new`, the feedback form of the extension, the README of the generated applications and
    launchpads, the `homepage` of the npm packages, the issue templates) point to the new address.
- **Why**: one charter and one place for the documentation of every tool, a shorter address,
  and pages AI assistants read as Markdown; GitHub Pages cannot answer with a 301, so the
  redirection pages keep the former links working.
- **Tests**: `packages/vscode/test/rapt.test.ts` (feedback URL), `packages/runtime/test/launchpad.test.ts`;
  `node scripts/build-redirects.mjs` writes one page per former URL.

## D156 — No more GitHub Pages workflow

- **Context**: D155 kept the `site.yml` workflow and `scripts/build-redirects.mjs` to publish, on
  GitHub Pages, one redirection page per former URL of the website. They ran on every change of
  the documentation, for pages that no longer change.
- **Decision**: `site.yml` and `scripts/build-redirects.mjs` are removed. The redirection pages
  published on 2026-12-10 stay online on GitHub Pages: a deployment of GitHub Pages remains until
  the next one, or until Pages is disabled in *Settings → Pages*, which would make the former
  links answer 404.
- **Why**: the website is built in the Abaper repository; this repository no longer publishes
  anything on GitHub Pages, and a fork has no workflow to disable.
- **Tests**: none (no code).

## D157 — Several applications on one database, one schema each

- **Context**: the launchpad of a workspace deploys one PostgreSQL per application (D75). An
  operator who runs several applications (a business of its own with its reservations, its
  stocks, its purchases) wants one server, and one backup to plan, with each application in a
  schema of its own (`search_path` of `DATABASE_URL`). The tables already followed the current
  schema (the adjustment of D140 and the backup of D141 read `current_schema()`), but the views
  of the ABAP SQL of the behavior pools (D26) were written in the fixed schema `rapt_abap`, which
  the script drops and creates again at each start: on one database, the start of an application
  dropped the views of the others, and their ABAP SQL failed. The scratch schema of the
  adjustment (`rapt_schema_next`) was also shared by applications that start together.
- **Decision**:
  - the schema of the ABAP SQL of an application is named after its schema:
    `rapt_abap` in `public` (as before), `<schema>_rapt_abap` in any other one
    (`runtime/src/db/abap-schema.ts`). The compiler still writes `"rapt_abap"` in
    `db/schema.sql`; `applySchema` reads `current_schema()` in its transaction and renames the
    quoted identifier in the script before running it; the transpiled code
    (`abap.dbo.schemaPrefix`), the translation of the ABAP SQL (D26), the print forms (D145) and
    the e-mail templates (D136) read the resolved name. With `SCHEMA=skip` the start still resolves it;
  - the scratch schema of the adjustment is `<schema>_rapt_schema_next` outside `public`;
  - a `search_path` without an existing schema stops the start with a message that asks to
    create it: the runtime never creates the schema of the application;
  - the options of the URL (`?options=-c search_path=…`) are given to the session with
    `-c TimeZone=UTC`: pg reads the options of the URL instead of those of the pool, and the
    session would take the time zone of the database.
- **Why**: rule 1 of AGENTS.md has no SAP counterpart here (one system, one database), so the
  closest behavior is that each application keeps its own objects whatever shares the server.
  Naming the schema after the schema of the application needs no new variable and leaves every
  existing deployment in `public` unchanged. Renaming in the runtime rather than in the compiler
  keeps one build for every schema (the same image runs in `core` or in `stocks`). CDS views
  that read the tables of another application are not part of this decision: the compiler only
  knows the sources of the application (KNOWN_GAPS.md).
- **Tests**: `runtime/test/shared-database.test.ts` (the names, the fixture applied in two
  schemas of one database then again in the first one: two ABAP SQL schemas with the same views,
  no scratch schema left, the ABAP SQL reads its own schema only; on PostgreSQL, the schema of
  the URL in UTC on a database set to another time zone); checked by hand on PostgreSQL
  16 with the travel and table entity fixtures started together on one database, one restarted
  without touching the other, and a backup that lists the tables of its schema only.

## D158 — A UI and Web API bindings served together

- **Context**: on SAP, a service definition often has two bindings, *OData V4 - UI* for the
  Fiori application and *OData V4 - Web API* for other systems, and both are published. Since
  D76 the application served one of them only (the UI one, or the one of `--binding`): a web
  site that reads and writes the business objects through a backend for frontend needed a second
  deployment of the same sources, on the same database, whose RAP locks and drafts the first one
  did not see. A test of the shared case also showed that the exclusive lock of a draft was only
  checked by the OData layer of the UI (D54): a write that did not come through it changed an
  active instance while a user was editing it in a draft.
- **Decision**:
  - **Compiler**: without `--binding` nor `--binding-type`, a service whose bindings are one UI
    binding and Web API ones records them in `service.webApis` (binding name, path of the
    binding). `rapt build` builds the model of each one as `--binding` does (no UI annotations,
    value helps, side effects, feature control, no draft: D60) and writes it in
    `apis/<binding in lower case>/` (`model.json`, `metadata.xml`); the errors of that build only
    are added (its other diagnostics repeat those of the UI). SRVD002 stays an info and says that
    both are served. `--binding <name>` still builds one binding alone.
  - **Runtime**: `createApp` takes `apis` (the model and `$metadata` of each Web API); the server
    reads them from `apis/`. Each Web API has its own `ServiceRuntime`, reads (with the access
    controls) and write handler, on the RAP runtime and database of the application: one LUW
    model, one set of locks, one transpiled behavior pool. Its routes serve the OData of the
    service only (no `$permissions`, `$variants`, `$admin`, `$export`…, which belong to the UI);
    the authentication, the CSRF tokens and the business catalogs (D139, by the name of the Web
    API binding or of the service definition) are those of the application.
  - **Durable lock**: the lock of the lock master in the RAP transaction also fails (`locked`, an
    OData `409`) when the instance has a draft, for a request that is neither IN LOCAL MODE, nor
    in the LUW of the drafts, nor the activation of the draft (`keepKeys`). The OData layer of
    the UI keeps its own check and its messages (D54).
- **Why**: rule 1 of AGENTS.md: SAP publishes both bindings, and the exclusive lock of a draft is
  a lock of the BO (its durable lock), whatever the way in. One process for both bindings keeps
  one RAP runtime, whose kernel is global to the process (the transpiled code), and the locks of
  the drafts in one place. EML IN LOCAL MODE is left out of the new check: the determinations of
  an activation change the active instance in its own LUW, and SAP does not lock its own
  behavior pool out of the instance it is activating.
- **Tests**: `runtime/test/web-api-beside-ui.test.ts` (the Travel fixture with draft and the
  variant `webapi`: both `$metadata`, the reads, a write through the Web API read by the UI, a
  validation, the `409` while a draft is open and the write after its discard, no UI endpoints on
  the Web API); `compiler/test/web-api-app.test.ts` (`webApis`, SRVD002); `scripts/lib/
  roundtrip.test.mjs` (the variant in round 3). Checked by hand: `rapt build` of the fixture with
  the binding, started on PostgreSQL 16, a travel created through the Web API with a client
  credentials token and read through the UI. The lock of the Web API by a draft of the UI is the
  question of round 3 (`conformance/btp/round-3.md`, step 3f).

## D159 — Software components of a workspace (release check, SQL on one database, launchpad, API state)

- **Context**: on SAP, the applications of a business share one system: a CDS view of one
  software component reads the views another one releases for use in the system (contract C1),
  and the system refuses the objects that are not released. Here each application compiles its
  own sources (D157): a view of the stocks could not read the reservations of the core
  application, not even on one database. The design is in [ROADMAP.md](ROADMAP.md), in four
  steps: the check in the compiler, the SQL of the reads on one database, the restarts and the
  launchpad, then the API state of abapGit and the copy for the trial.
- **Decision**:
  - **Declaration**: `components` of `rapt/config.json` (`[{ "name": "core", "source":
    "../core" }]`), a name in lower case and the folder of another project of the workspace;
    a malformed declaration is CMP002. The components of a component are not loaded.
  - **Loading** (`input/components.ts`, `loadProject`): the views, tables, data elements,
    domains and CDS types of the component (DDLS, TABL, DTEL, DOMA, DRTY), not its behavior,
    classes, services, bindings nor metadata extensions, with `component` set and their path in
    `<component:core>/` for the diagnostics. An object the project defines too is CMP003, and the
    one of the project is kept. They are resolved by the CDS of the project like its own
    objects, but never added to its tables of their own accord (the other transparent tables and
    the table entities of the project), never written by `rapt abapgit` nor renamed for the
    trial.
  - **Release**: the API state *Use System-Internally (C1)* the component sets in ADT, as abapGit
    writes it (step 4, `input/api-state.ts`): an object APIS per released object, a file
    `<name>.apis.xml` whose element `APIS` holds the rows `API_STATES`, each with its
    `COMPATIBILITY_CONTRACT` and `RELEASE_STATE`. A row C1 `RELEASED` releases the object; C1
    `DEPRECATED` too, with a warning at each use (CMP006); any other state, or a C2 release
    only, does not. The object is the first name of the header that is a view or a type of the
    component, else the name of the file (a leading object type skipped). A file this reading
    does not understand is CMP005, a warning, and releases nothing. For an object without an
    API state, `released` of `rapt/config.json` of the component lists the CDS entities and CDS
    types it releases (sources written outside ADT); a table is never released. Every source of the project (CDS, metadata
    extension, access control, behavior definition, service definition, ABAP class or interface)
    that names an object of a component outside comments is checked: an object that is not
    released is CMP001 at the position of the name.
  - **What the application reads** (step 2, `ir/builder.ts`): the released entities its sources
    name, and those its service exposes, enter its model with `component` set, as they are
    (`root` false, their plain associations only: the compositions and the parent belong to the
    business object of the component). Their sources, tables and behaviors are not followed.
    An entity the database of the component does not hold for another application is CMP004 at
    the position of its name: a custom entity (its query class runs in the component), a CDS
    hierarchy, an entity with parameters, one the project cannot resolve. An abstract entity is
    a type and stays usable (an action parameter).
  - **SQL** (`gen/sql.ts`): for each such entity, a view of the application with the name of
    its SQL view and the released elements as columns, on `"rapt_component_core"."<view>"`;
    for a table entity, the same on its table, then its view as the component writes it. The
    views of the application, its ABAP SQL views (D26) included, read these views as their own:
    nothing else of the generator changes, and the placeholder appears once per entity.
  - **Start** (`runtime/db/component-schema.ts`, in `applySchema`): the placeholder schema of
    each component in the script is renamed as `RAPT_COMPONENT_<NAME>_SCHEMA`, else the schema
    named after the component, else `public`. The start refuses, with every problem in one
    message: a configured schema that does not exist; no schema of the component and no view in
    `public`; a view of the component that does not exist (the component starts first); the
    schema of the application itself, or a schema in its `search_path` (the application drops
    and creates its views by their bare name: it would drop those of the component); and the
    grants the database user lacks, written out (`GRANT USAGE ON SCHEMA …`, `GRANT SELECT ON …`),
    read from the catalog, which needs no grant.
  - **Restarts** (step 3, `viewRecovery`, `ReadEngine`): each start of the component drops and
    creates its views (`DROP VIEW … CASCADE` of its script; and D140 drops the views on a changed
    table), the views of the application on them too. A read of the application that fails with
    `42P01` (relation does not exist), outside a transaction, applies its schema again, once for
    all the requests that fail together, and runs again, once; the log says so. A failure inside
    a transaction (a save, an action) is the error it was: the next read recreates the views.
    A changed table of the component (D140) drops by their name only the views its database
    user may drop: a view of a consumer in a schema the user cannot use, or of another owner
    (a role per application, as in production), stays, as a new column leaves it valid; a
    change it blocks (a type) fails with its name, for its owner to drop it. Before 0.9.2 the
    start of the component failed on `permission denied for schema …`.
  - **Launchpad** (step 3, `launchpad/components.ts`): `rapt launchpad` links the applications of
    `launchpad.json` by the `components` of their `rapt/config.json` (the folder of the component
    is the `source` of an application). The linked applications share one PostgreSQL
    (`db-workspace`), each in its schema named after its id (`-` as `_`, in the `search_path` of
    its `DATABASE_URL`), created by a one-shot service (`db-workspace-schemas`); a consumer
    `depends_on` its components (`service_healthy`) and gets their `RAPT_COMPONENT_<NAME>_SCHEMA`.
    The other applications keep their own PostgreSQL. A component that is no application of the
    launchpad with sources, or a cycle, is LPD016.
  - **Copy for the trial** (step 4, `authoring/rename.ts`): `rapt abapgit --suffix` of a
    consumer renames its references to the objects of its components as it renames its own,
    and writes none of them: the component copied with the same suffix gets the same names, its
    API state included (its file and the names it holds).
  - **Development** (step 3, `rapt launchpad dev`): the linked applications run on the
    `DATABASE_URL` of the session, a schema each in its `search_path`, created by the runtime at
    the start (`DEV_CREATE_SCHEMA=on`, set by `rapt launchpad dev` only); without `DATABASE_URL` they are LPD016
    (PGlite is one database per process). The components start first; each rebuild of a
    component rebuilds its consumers once it is ready.
- **Why**: rule 1 of AGENTS.md, as far as it goes: the error comes where SAP gives it, on the use
  of an object that is not released, and nothing of the component is copied into the project. A
  list in `rapt/config.json` stands for the API state of ADT until its abapGit format is settled
  on the trial (round 3, step 7): it is the only assumption of step 1. Step 4 reads the format
  abapGit gives the API state in its sources (`ZCL_ABAPGIT_OBJECT_APIS`, the structure
  `ARS_S_API_ABAPGIT` of SAP, the columns of `ARS_W_API_STATE`): the element names other than
  `APIS`, `API_STATES`, `COMPATIBILITY_CONTRACT` and `RELEASE_STATE`, and the name of the file,
  are not documented, hence a reading by those four and a warning rather than a guess; the list
  of `rapt/config.json` stays for the sources written outside ADT. A deprecated API stays
  usable, as on SAP, where the ATC warns of it.
  A view of the application per released entity, rather than the schema in every reference,
  keeps the views, the OData reads, the paths and the ABAP SQL of the application unchanged, and
  pins the columns to the release: a column the component adds is not seen until the release
  of the consumer is built again, as a C1 contract is stable. The schema follows a convention
  rather than a setting because the launchpad of step 3 creates one schema per application,
  named after it; the variable is for the other deployments. Reading the grants from the catalog
  gives every missing grant at once, rather than the first `permission denied`. The scan
  of the names, rather than the references of each parser, covers every kind of source at once,
  ABAP included; a name of a component in a string literal is the price of it, rare with the
  names of ABAP objects. Recreating the views on `42P01`, rather than a notification from the
  component, needs no link between the processes and covers a component started by hand; a
  read only, as a write would replay its side effects. One database for the linked
  applications only keeps the others as isolated as before.
- **Not covered**: the access controls (DCLS) of the component are not loaded: a view of the
  application reads all the rows of the released view, as the views of the application on its
  own views do; an access control of the application protects what it exposes
  ([KNOWN_GAPS.md](../KNOWN_GAPS.md)).
- **Tests**: `compiler/test/components.test.ts` (the files loaded and left out, a view resolved
  on a released view, CMP001 on a view and on a table, CMP002, CMP003, the SQL of `rapt build`
  without the tables, abstract entities and behaviors of the component, CMP004 for a custom
  entity, nothing written by `rapt abapgit`); `runtime/test/workspace-components.test.ts` (a
  consumer and a component on one PGlite database, each in its schema: the messages of the
  start, a join of a released view and a released table entity read over OData and by the ABAP
  SQL schema, two starts of the consumer, its views recreated after a new start of the
  component; on PostgreSQL, a database user without grants, then with USAGE, then with SELECT);
  `runtime/test/migration.test.ts` (a role per application: the view of the consumer kept on a
  new column of the component, named when a change of type is blocked);
  `components.test.ts` also covers the `docker-compose.yml` of linked applications, LPD016 (a
  component outside the launchpad, a cycle, `rapt launchpad dev` without `DATABASE_URL`) and the
  order. Checked by hand: `rapt check` and `rapt build` of a workspace with the Travel fixture as
  component `core`; `rapt launchpad dev` of a core and a stock application on PostgreSQL (the
  schemas created, the stock reading the core, a change of the core rebuilding both); the
  `docker-compose.yml` of `rapt launchpad` checked by `docker compose config`. Step 4:
  `components.test.ts` (an API state C1 released, deprecated with CMP006, C2 only and C1 not to
  be released over a `released` list, the object named by the file only; CMP005; the copies of
  a component and of its consumer with one suffix).

## D160 — Business object interfaces, and EML across components in one LUW (steps 1 to 4: BO interfaces, reads and writes across components, release and save of the component)

- **Context**: on SAP, a business object is used by others through its BO interface: a BDEF
  `interface;` over projection views with `provider contract transactional_interface`, which
  `use` the operations, actions and associations of the business object. EML on the interface
  runs the business object behind it, with all its checks; released (C1), it is the way another
  software component writes it, in the LUW of the caller. The design, in four steps, is in
  [ROADMAP.md](ROADMAP.md); this decision covers the first three: BO interfaces within one
  application, the release of an interface by a component with `READ ENTITIES` on it from
  another application of the workspace, and `MODIFY ENTITIES`, actions and drafts on it in the
  LUW of that application.
- **Decision**:
  - **Interface BDEF** (`ir/behaviors.ts`, `ir/builder.ts`): `interface;` is read as a
    projection BDEF (`use create`, `use update`, `use delete`, `use action`, `use association`),
    with `implementationType` `interface` and `base`, the managed BDEF of the projected
    entities. Its root view has the provider contract `transactional_interface`, its child views
    none, as on SAP; one business object per interface; otherwise BDEF026. Its views enter the
    model with their business object, never exposed by a service.
  - **Names**: an element of an interface view keeps the name of the element it projects, and an
    interface entity the alias of its base entity: EML on the interface reads and writes the
    base under those names (BDEF026 otherwise).
  - **EML** (`gen/abap/rewrite.ts`, `interfaceBehavior`): the derived types of the interface come
    from its views (the fields it exposes) and from the behavior of the base restricted to what it
    uses; the statements run the base business object (`bdef` and `entity` of the base, the base
    association behind a redirected one). An operation, action, association or field the
    interface does not have is ABP006 at its position, and so is `IN LOCAL MODE` on an interface.
    The runtime is unchanged: the checks of the base (authorization, feature control, `precheck`,
    locks, `ETag`, determinations, validations, numbering) apply, and the changes join the
    transactional buffer of the caller: one LUW (D23).
  - **Release of an interface (step 2)** (`input/components.ts`): a BDEF is released like a view
    (API state C1 of its `.apis.xml`, else `released` of the `rapt/config.json` of the
    component); an object whose name is released for one of its types (the interface BDEF and its
    root view share it) is released. A component now also gives its behavior definitions, classes,
    interfaces and message classes to the projects that use it (never its services, UI, access
    controls nor authorization objects); EML on an interface that is not released is CMP001 at
    its position, as for a view.
  - **The business object of the component runs in the consumer (step 2)** (`ir/builder.ts`,
    `componentBusinessObjects`): when the sources name a released interface BDEF of a
    component, the consumer loads the interface and its base BDEF, and their entities become
    entities of its own model (not read-only, `component` left out), with their behavior pools
    and the classes they use. Their behaviors carry `component`; the other BDEFs of the component
    are never read, and a consumer of released views only (D159) is unchanged.
  - **Tables of the component (step 2)** (`gen/sql.ts`, `componentBoTables`): the persistent and
    draft tables of that business object are views of the consumer on the tables of the
    component in its placeholder schema (`CREATE VIEW "zrt_travel" AS SELECT … FROM
    "rapt_component_core"."zrt_travel"`, renamed at the start, D159): simple views, which
    PostgreSQL reads, writes and locks (`FOR UPDATE`) as the table. The views of the business
    object (its CDS entities and those of the interface) are built on them like those of the
    consumer. The consumer never creates those tables, nor their foreign keys (those of the
    component), and its seed (D42) neither waits for them to be empty nor fills them; the start
    checks the schema of the component and the grants on the tables as for the reads of D159.
    `READ ENTITIES` and ABAP SQL on the interface view read the data of the component, in the
    transaction of the consumer.
  - **Writes in the LUW of the consumer (step 3)**: `MODIFY ENTITIES` and actions on the
    interface of a component run its behavior in the transactional buffer of the consumer, as
    within one application (step 1): its authorization and feature control, `precheck`,
    determinations, `ETag`, then its validations and its savers in the save sequence of the
    consumer, in one PostgreSQL transaction (D23). A validation of the component that fails
    rejects the save of the consumer: neither business object is saved.
  - **Views the component reads (0.8.1)** (`input/component-uses.ts`, `componentInternalReads`):
    the classes of the component the consumer runs (its behavior pools and the classes they use)
    read its CDS views with ABAP SQL, released or not, as on SAP, where that code runs in the
    component: a value help it validates against, a view of its own data. The consumer builds
    those views too (read-only, D159, on the views of its schema on the component), whatever the
    component releases; before, only the views the consumer itself names were built, and the
    check of the pool of the component failed (ABP004 `Database table or view … not found`).
    The code of the consumer still reads only what the component releases (CMP001).
  - **Authorizations of the component (step 3)** (`ir/authorizations.ts`, `mergeAuthorizations`):
    its authorization objects (SUSO, now given by a component and releasable) and the
    authorizations of the roles of its `rapt/authorizations.json` join those of the consumer, a
    role of the same name getting both: a business role is one for the whole system, as on SAP,
    and the user behind the launchpad is the same. The AUTHORITY-CHECK of the behavior of the
    component then sees the roles of the user. Its IAM apps and catalogs stay its own.
  - **Locks and drafts of the component (step 3)**: the lock of an instance is the
    `SELECT … FOR UPDATE NOWAIT` of the consumer on the view of the table of the component, a
    lock of the row of the component; an instance the component holds in a draft (its draft
    table) is locked for the consumer. A draft the consumer creates with `%is_draft` on an
    interface that has `use draft` is written in the draft tables and the draft administration
    of the component (`rapt_draft_admin@core`, `rapt_draft_user@core`, `rapt_draft_message@core`:
    views of the consumer on the tables of the component, `componentRuntimeTable`).
  - **Number ranges of the component (step 3)**: the number range objects of the
    `rapt/number-ranges.json` of the component are its own (`componentNumberRanges` of the model,
    object → component): `cl_numberrange_runtime` reads and moves their intervals in the schema of
    the component (`rapt_number_range@core`), never in the one of the consumer.
  - **Grants to write (step 3)** (`db/component-schema.ts`, `componentWrites`): each view on a
    table the consumer writes follows a line `-- D160 writes "rapt_component_core"."<table>"`;
    the start checks `SELECT, INSERT, UPDATE, DELETE` on it and writes the missing grants
    (`cannot read and write the components: run as their owner …`).
  - **Release of the component (step 4)** (`input/components.ts`, `releaseFingerprint`): the
    fingerprint of a release is the SHA-256 of what a consumer reads of a project: its objects of
    the types of the components and of their saves, their API states (APIS), and its
    `rapt/config.json`, `rapt/authorizations.json` and `rapt/number-ranges.json`. An application
    that defines a BO interface writes it at each start in its table `rapt_release`
    (`BO_INTERFACES`); a consumer built on its sources keeps it (`componentReleases` of the model)
    and reads it through `rapt_release@core`: at its start (`-- D160 release …`, checked by
    `resolveComponentSchemas`), and at its first EML of a LUW on a business object of the
    component (`kernel.begin`), since a component started again from other sources leaves the
    views of the consumer in place. A component that runs another release refuses both: `the
    component core runs another release (…) than the one the application is built on: build the
    application again on the sources of the component, or start the component from the sources
    the application is built on`. On SAP the consumer and the component are in one system, where
    the activation of the component checks its consumers; two applications deployed apart need
    this check instead.
  - **What the component saves with (step 4)**: the objects of a component its business
    objects save with (`COMPONENT_SAVE_TYPES`: change document objects, event bindings,
    application job catalog entries and templates, e-mail templates) are read with the component,
    and used only for the components whose business objects the application runs:
    - its **change documents** are written in the tables of the component
      (`rapt_change_document@core`, `rapt_change_document_item@core`), with the change numbers of
      its sequence (the function `"rapt_change_number@core"()`, a view cannot give a sequence; the
      start checks the `USAGE` of the sequence), so that its change history stays whole;
      `cl_chdo_read_tools` reads the change documents of a change document object (CHDO) of the
      component in those tables too, whoever runs the code that reads them (the model maps each
      object to its component: `componentChangeDocuments`);
    - its **application jobs** are scheduled in its table (`rapt_application_job@core`) and run by
      the scheduler of the component, at its next poll; `cl_apj_rt_api` finds and cancels them
      there too; the administration of the consumer lists its own jobs only;
    - its **RAP business events** are raised in the LUW of the consumer (`rapt_event` of the
      consumer): its local consumers run after the commit, as within one application, and its
      event bindings publish them through the event destination of the consumer;
    - its **e-mails** are rendered with its templates and sent after the commit of the consumer,
      through the mail server of the consumer.
    The consumer creates no table of jobs nor of change documents for those of the component.
- **Why**: rule 1 of AGENTS.md: the BO interface is the stable contract of SAP for using a business
  object from outside its implementation, and the base of the cross-component EML of the next
  steps. Running the base rather than a copy of its behavior keeps one implementation of each
  check. Keeping the names is the price of a runtime that knows only the base: SAP allows a
  renamed element, which would need a mapping of every row, control structure and message.
- **Not covered**: renamed and calculated elements in an interface view, an alias other than the
  one of the base, `use event`, `augment` and the precheck of the interface itself
  ([KNOWN_GAPS.md](../KNOWN_GAPS.md)). Across components: the application log the behavior
  of the component writes goes to the tables of the consumer (Open RAP has no application log
  object, APLO, that would say whose log it is); its events and e-mails go through the destinations
  of the consumer, and its jobs wait for the next poll of the component.
- **Tests**: `runtime/test/bo-interface.test.ts` (the interface in the model; an action of the
  fixture written with `READ` and `MODIFY ENTITIES` on the interface, the determination of the
  base recalculating the total); `compiler/test/bo-interface.test.ts` (reads, reads by
  association and updates on the interface; ABP006 for an operation, a field and an action the
  interface does not have, and for the local mode; BDEF026 for a view that is not a
  transactional interface, a renamed element and another alias; across components: the business
  object of the component in the model of the consumer, its tables and draft tables as views on
  the schema of the component, CMP001 for an interface that is not released);
  `runtime/test/bo-interface-components.test.ts` (core releases the interface of the Travel
  fixture; a determination of the agency reads a travel of core with ABAP SQL on the interface
  view and `READ ENTITIES`, on one database, a schema each); `compiler/test/components.test.ts`
  (a consumer of released views runs no behavior of its component, nor gets its
  authorizations); step 3: `runtime/test/bo-interface-writes.test.ts` (an action of core from
  a determination of the agency, its determinations and its number range in the schema of core,
  saved with the note; a viewer of the travels refused by the AUTHORITY-CHECK of core; a
  validation of core that rejects the note too; on PostgreSQL, the grants to write asked at the
  start and a travel locked by a transaction of core), `runtime/test/bo-interface-drafts.test.ts`
  (a travel in a draft of core locked for the agency; a draft created through the interface in
  the draft tables and administration of core), `compiler/test/bo-interface.test.ts` (the roles
  and objects of core, its number range objects, the views on its draft administration); step 4:
  `runtime/test/bo-interface-components.test.ts` (the release of core written and kept; a core
  started from other sources refused at the first EML of a LUW, and at the start of the agency),
  `runtime/test/bo-interface-effects.test.ts` (core with the variants `events`, `jobs`, `mail` and
  `changedocs`: an update and two actions of core from the agency write its change document in
  its tables with its change number, schedule its jobs in its table, raise its event and queue
  its e-mail after the commit of the agency; a second LUW reads the history the first wrote with
  the function `changeDocs` of core, `cl_chdo_read_tools` in the tables of core),
  `compiler/test/components.test.ts` (the objects a
  component saves with, read for its business objects only; the fingerprint follows what the
  consumers read, not the service nor the UI of the component).

## D161 — `readonly : create` and `mandatory : update`

- **Context**: ABAP 9.19 (SAP BAIP 2605) adds two field characteristics to the BDEF,
  `field ( readonly : create )` and `field ( mandatory : update )`, next to `readonly : update`
  and `mandatory : create` (SAP Developer News of 2026-06-04; the BDEF cheat sheet of
  SAP-samples/abap-cheat-sheets). The keyword documentation only says that the first makes a
  field read-only on create and the second mandatory on update. Until now the compiler ignored
  both with a warning BDEF003, so a `readonly : create` field was written on create.
- **Decision**:
  - The IR reads them (`readonlyCreate`, `mandatoryUpdate`); the other characteristics are
    unchanged and an unknown one is still ignored with BDEF003. (D157 to D160 are taken by open
    pull requests, hence D161.)
  - `readonly : create`: on create, an OData consumer's value is not taken, like `readonly` (D25)
    and `readonly : update` on update: ignored without draft, `400` in a new draft (a draft
    without active instance), also on its `PATCH`; on update, and in the draft of an active
    instance, the value is taken. Local mode (`IN LOCAL MODE`, the handlers) writes it. The
    `$metadata` has no term for it: neither `Core.Computed` nor `Core.Immutable`. The generated
    UI makes the field editable outside create mode (`updateOnly` in `layout.json`); the tool of
    `rapt mcp` leaves it out of the properties of a create.
  - `mandatory : update`: a hint, like `mandatory` (D20): `Common.FieldControl` Mandatory in the
    `$metadata`, as for `mandatory : create`; no runtime check in `standard` mode. In `enhanced`
    mode (D45), the check on save applies to a changed instance (and `mandatory : create` to a
    created one).
  - Where SAP is silent (the `$metadata`, the answer to a value in a `POST`, a runtime check of
    `mandatory : update`), the behavior is an assumption: round 3 on the trial checks it, with the
    variant `fieldaccess` of `fixtures/variants.json` (`readonly : create` on BookingFee,
    `mandatory : update` on Description), step 3g.
- **Why**: a source written for SAP BAIP 2605 or later behaves as its BDEF says rather than with a
  warning; the runtime follows the closest documented characteristics (`readonly : update`,
  `mandatory`) until the trial settles the rest.
- **Tests**: `compiler/test/ir.test.ts` (IR, BDEF003), `compiler/test/ui.test.ts` (editable on
  update only), `runtime/test/rap-field-access.test.ts` (`$metadata`, create and update without
  draft, `enhanced` mode, draft), `scripts/lib/roundtrip.test.mjs` (the variant in round 3).

## D162 — What a component releases, and where the sources of a project name it

- **Context**: D159 and D160 check that a project names only the objects its components release
  (CMP001). Two gaps came out of the review of D157 to D160. Only CDS entities, CDS types, BO
  interfaces and authorization objects could be released: a project that used a data element, a
  structure, a class, an interface or a message class of a component had CMP001 with no way to
  fix it, although ADT releases those objects for contract C1 too. And a use was any identifier of
  a source equal to the name of an object of a component, outside comments: a data object, an
  alias, a component of a structure or a text with that name was a use as well, so a local name
  could raise CMP001; a `"` in an ABAP literal blanked the rest of its line as a comment.
- **Decision**:
  - A component releases (C1) its CDS entities, CDS types, BO interfaces, authorization objects,
    data elements, domains, structures, classes, interfaces and message classes, by their API state
    or the `released` list of its `rapt/config.json`. A database table is still never released
    (D159): a listed or stated table stays unreleased, and an API state that names one is CMP005.
  - A released class or interface of a component runs in the application, as on SAP in the LUW of
    its caller: it is transpiled with the behavior pools that call it.
  - The uses are found in the tokens of each source (`input/component-uses.ts`), its comments and
    ABAP string templates left out, by the context of each name: a name in a member position
    (after `-`, `~`, `->`, `=>`, `.`, `\`, `#`, `@`, `$`, `:`, `!`, `%`) is not an object; a name the
    source declares (in ABAP followed by `TYPE` or `LIKE`, `DATA(x)`, `FINAL(x)`, `VALUE(x)`,
    `REFERENCE(x)`, `BEGIN OF x`; in CDS, BDEF and service definitions an alias `as x`, `alias x`,
    a parameter or element `x :`) is the source's own, in every occurrence, except where it is
    used as a type (after `TYPE`, `REF TO`, `OF`, `as` in a `cast`, `:`) or a class (`x=>`); a
    string literal is a use when it is the whole name (a value help, a message class in
    `id = 'X'`); a message class is used only where ABAP names one (`e001(x)`, `MESSAGE ID`,
    `id =`, `msgid =`), and only a message class there (a message class and a table often share
    a name, as `ZRT_TRAVEL` in the Travel fixture).
- **Why**: the objects ADT releases are those a software component may use on SAP; a local name
  is no use of a global object on SAP either. A lexical reading stays predictable for every kind
  of source (CDS, BDEF, EML, ABAP) where the references of abaplint know neither CDS nor EML.
  What the API state of a data element or a class looks like in abapGit is to be confirmed on
  the trial (round 3, step 7).
- **Tests**: `compiler/test/component-uses.test.ts` (members, aliases, declared names, comments,
  literals, message classes, a declared name used as a type or a class),
  `compiler/test/components.test.ts` (a data element in a cast and a class in a behavior pool:
  CMP001, then released by an API state and by `released`, the class transpiled; a listed table
  still refused).

## D163 — One MCP server for the applications of a launchpad

- **Context**: each application serves its own MCP server at `/mcp` (D47, D113). Behind a
  launchpad, an agent had to be configured once per application, and `/mcp` of the applications
  was not even reachable through the launchpad, which forwards only their UIs and services. The
  launchpad is already the single origin and the single sign-on of the applications (D37): it
  should be the single MCP server too. SAP has no counterpart (an MCP server is not part of
  RAP), so nothing is to be confirmed on the trial.
- **Decision**:
  - The launchpad (`rapt launchpad`, `rapt launchpad dev`) serves `/mcp`: one MCP server with
    the tools of every application of `launchpad.json` that has one. `MCP=off` in its
    environment leaves it out.
  - It is a gateway (`runtime/src/launchpad/mcp.ts`): on `initialize` and `tools/list` it asks
    the MCP server of each application (`initialize` and `tools/list` in one JSON-RPC batch, in
    parallel), on `tools/call` it sends the call to the application of the tool. The name of a
    tool is the id of its application, `_` and its own name (`travel_Travel_list`): the ids of
    the applications have no `_`, so the name says the application without a table. Titles and
    descriptions start with the title of the application; the instructions list each
    application with its own. The result of a call is the application's, unchanged.
  - An application without MCP server (`404`), that refuses the user or does not answer has no
    tools, logged; a call to it answers an error result (`isError`), never a failure of the
    whole server.
  - The protocol, the authentication and the protected resource metadata of D113 are those of
    the MCP server of an application, shared (`registerMcpServer` with a backend; the
    application's backend runs the OData requests, the launchpad's forwards). The launchpad
    accepts a bearer token or, with `AUTH_MODE=none`, the development user, never its session;
    it forwards the `Authorization` header to the application, which checks the token again and
    runs the tool as its user, with its authorizations, access controls, validations and
    messages. In OIDC mode the launchpad is the protected resource (`<PUBLIC_URL>mcp`); the
    applications behind it accept the same audience (`OIDC_AUDIENCE`).
  - `rapt launchpad dev` prints the URL of the MCP server with the URL of the launchpad; the
    README of a generated launchpad tells how to connect an agent.
- **Why**: a gateway keeps one implementation of the tools, in the application that owns the
  business object: its descriptions (`rapt/mcp.json`), its checks and its version, and a
  launchpad of applications it did not build (`url` only) gets their tools as well. Asking the
  applications at each `tools/list` keeps the list right when an application is rebuilt or
  restarts (`rapt launchpad dev`), at the cost of one request per application, rare in an agent
  session. Forwarding the token, rather than a user asserted by the launchpad, keeps each
  application the judge of who calls it, as for its OData services behind the launchpad.
- **Tests**: `runtime/test/launchpad-mcp.test.ts` (the instructions and the tools of the
  applications named after them, a call run by the business object with its messages, an
  unknown tool, an application without MCP server and one that does not run, `MCP=off`; in OIDC
  mode the metadata of the launchpad, a `401` pointing to them, the token forwarded and the
  access control of the application applied to its user), `runtime/test/mcp.test.ts` and
  `mcp-oauth.test.ts` unchanged on the shared endpoint.

## D164 — Draft tables as SAP needs them, and the seed takes `'X'` for an ABAP_BOOLEAN

- **Context**: Open RAP Runtime creates the draft tables itself (D54), so a project names them in
  its BDEF without defining them; SAP needs them as DDIC tables. `rapt new` wrote them (D148) and
  `rapt abapgit --suffix --out` added them to its copy (D84), but a project written by hand, or
  whose BDEF gets `with draft` later, had none, and `rapt abapgit` did not report them: the pull
  into SAP failed on activation of the BDEF. And `rapt/seed.json` took an `abap_boolean` only as a
  JSON boolean: `"X"`, as ABAP writes it, failed on the first start of `rapt dev`.
- **Decision**:
  - `rapt abapgit` (and `--check`) treats a draft table the BDEFs name and the project does not
    define as a missing abapGit file: it writes `<name>.tabl.xml` beside the sources, as `rapt
    abapgit --suffix` writes it (D84: the client, a field per element of the CDS entity, the
    currency and unit references, the admin include `SYCH_BDL_DRAFT_ADMIN_INC`, group `%ADMIN`).
    Once written it is the project's: never rewritten, like a table the project defines; after a
    change of the entity, delete it and run `rapt abapgit` again. A project that does not build
    gets no draft table (`rapt check` tells why); the draft tables of a component are the
    component's (D160). `rapt new` writes them through `rapt abapgit`.
  - Open RAP Runtime still creates its own draft tables (D54); a draft table in the sources is
    not created in the database (info DDIC005, which names it a draft table).
  - **The draft tables are checked as SAP checks them** (BDEF039), from the ABAP keyword
    documentation (*draft table*) and the SAP Help page *Using Table Entities*: the draft table a
    BDEF names is defined in the sources, as a dictionary table (TABL) or a CDS table entity (D55);
    it has a field for each element of the CDS entity, named as the element, of the same type and
    length (a data element or the built-in type it stands for: an `abap_boolean` is a CHAR 1, a
    time stamp a packed number) and the same key, and no other field; the admin include
    `SYCH_BDL_DRAFT_ADMIN_INC` (in a table entity `include SYCH_BDL_DRAFT_ADMIN_INC.* signature
    only;`); a dictionary table has its client field first; with `late numbering`, the key field
    `DRAFTUUID` of type RAW 16, which `rapt abapgit` now writes too; a draft table entity has no
    annotations and no associations. Field order does not matter. In `standard` mode an error, in
    `enhanced` mode a warning (Open RAP Runtime does not need the table). Only the BDEFs of the
    project are checked: those of a component by the component (D160).
  - A table entity reads `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only;` (any other include
    is CDS025) and `key x : type not null;` (`not null` was read as `null`, CDS020 on the key).
    `rapt abapgit` writes no `.tabl.xml` for a draft table defined as a table entity.
  - The variant `draft` of `fixtures/variants.json` adds its draft tables
    (`fixtures/variants/draft`, written by `rapt abapgit`). The runtime tests change the entities
    of their draft variants: their helper `generatedVariant` writes the missing draft tables from
    the entities as `rapt abapgit` does (`missingDraftTables`, exported by `@open-rap/compiler`).
  - In `rapt/seed.json`, a field of type `abap_boolean` takes `"X"` (or `"x"`) as `true` and `""`
    or blanks as `false`, as well as a JSON boolean. Other strings go to the database unchanged.
- **Why**: the draft tables are part of what SAP needs to import the project, which is what `rapt
  abapgit` writes; writing them only once keeps a table the developer changed (a field, a data
  element) as it is, as for the other abapGit files. `'X'` and `' '` are the values of
  `abap_true` and `abap_false`: seed data copied from SAP (SE16, a test double) keeps them. SAP
  has nothing to confirm: the draft tables are those D84 already writes for the trial. The check
  follows SAP rule 1 of AGENTS.md: a draft BO without its draft table, or with one SAP refuses,
  passed `rapt check` and failed on activation; now it fails where the developer sees it. The
  messages of SAP for each case are to confirm on the trial (round 3).
- **Tests**: `compiler/test/abapgit-draft-tables.test.ts` (the draft tables reported by `--check`,
  written as `rapt new` writes them, then up to date; a draft table of the project left as it
  is), `new-template.test.ts` unchanged; `runtime/test/seed.test.ts` (`"X"`, `""`, `" "`, `true`
  and `false` for an `abap_boolean` column); `compiler/test/draft-tables-check.test.ts` (each
  BDEF039 case in standard mode, a warning in enhanced mode, the table entity accepted, an
  annotation and another include refused, `DRAFTUUID` with late numbering, `not null`).

## D165 — A component builds the views it releases, and a view what it joins

- **Context**: an application builds the CDS entities its service reaches (and those its
  behaviors, forms, e-mail templates and hierarchies need). A view released for the other
  applications of the workspace (D159), such as `ZBA_I_Slot` of a workshop app read by a booking
  app, is often exposed by no service of its own: the component did not create it in its schema,
  so the consumer stopped at its start (`the view ateliers.zba_i_slot of the component ateliers
  does not exist`), and `rapt check` of the component did not check it, its errors appearing
  only in the consumer.
- **Decision**: the views a project releases itself (its API states C1, else the `released`
  list of its `rapt/config.json`, as its consumers read them) are part of its model, with what
  their SQL reads: their data sources, joined entities and the targets of their associations.
  Their diagnostics are the project's own. A custom entity or an abstract entity released is
  still not built (a consumer cannot read it in the database, CMP004). The other views are built
  only when something reaches them, as before.
- **And**: a view with joins (D104) brings its primary data source and the entities it joins
  into the model, wherever it is reached from. Before, an exposed view joining a view that no
  service exposed got an empty relation (`LEFT OUTER JOIN "" AS …`, refused by PostgreSQL), and
  a view as its primary source was read as a table.
- **Why**: on SAP, a released view is activated with its software component, whether or not a
  service of the component exposes it; the consumer relies on it being there. Checking it where
  it is written gives its errors to the developer of the component, with the release.
- **Tests**: `compiler/test/components.test.ts` (a released view on a view and a table of the
  component, exposed by no service: built into the schema of the component and read by the
  consumer; an error in it reported by the component; not built once no longer released; an
  exposed view on a view joined with an aggregating view, neither exposed: both built, the join
  on their views).

## D166 — OpenUI5 from its CDN by default; prepared at build time otherwise (`UI5_CDN`)

- **Context**: D27 serves OpenUI5 from its npm packages: each process compiles the themes with
  `less-openui5` and computes the preload bundles (D129) on their first request, then keeps them
  in memory. On a small instance this is what the users wait for: on 0.15 CPU and 512 MB (a free
  web service of Render), the first start of a launchpad took 64 seconds, its first application
  99 (a theme 15 to 56 seconds, a message bundle 44), and the three processes of a launchpad with
  two applications ran out of memory. A UI deployed on SAP BTP, or bootstrapped as the SAP
  documentation shows, loads OpenUI5 from a CDN (`https://sdk.openui5.org/<version>/`, or
  `https://ui5.sap.com/` for SAPUI5), where the libraries, themes and bundles are built.
- **Decision**: OpenUI5 comes from its CDN by default; `UI5_CDN` of an application or of a
  launchpad says from where:
  - not set (or empty), or `openui5`: the OpenUI5 CDN at the version of the packages of the
    runtime (`https://sdk.openui5.org/1.154.0/`), so that the CDN and the code of the runtime
    stay in step when the runtime is upgraded; the http(s) URL of another CDN: a folder holding
    `resources/` of that version (a URL ending with `/resources/` is read as its folder). Another
    value stops the start (`UI5_CDN: "…" is neither openui5 nor an http(s) URL`).
  - With a CDN, the server rewrites, in the pages it serves (`.html` of `/ui/`), the `src` of
    `<script id="sap-ui-bootstrap">` when it is relative and ends with `resources/sap-ui-….js`:
    the generated UI (`../resources/`), the launchpad and its spaces (`../../resources/`), the
    freestyle applications (`resources/`, as the SAP Fiori tools write it) and the
    documentation. The files on disk do not change; a bootstrap from an absolute address is left
    as it is. The resource roots of the page (`data-sap-ui-resource-roots`, `./`) stay relative
    to the page, so the application loads its own files from the server. `Component-preload.js`,
    computed for an application without one of its own (D129), holds the files of the
    application only: the OpenUI5 modules come from the CDN, in its `library-preload.js`, and are
    never mixed with modules of the packages. `/resources/…` (and `/ui/webapps/<app>/resources/…`)
    redirect (302) to the same resource on the CDN. The CDN must let other origins read its
    resources (`Access-Control-Allow-Origin`), as the OpenUI5 and SAPUI5 CDNs do: the fonts of
    the themes and the message bundles are read with CORS.
  - `UI5_CDN=off`: OpenUI5 from the packages, as D27, for a network that does not reach the
    CDN. What a UI5 build writes is prepared once, at build time: the generated Dockerfiles (of
    an application and of a launchpad) run `prepareUi5(".")` of `@open-rap/runtime` after `npm
    install` and copy `ui5-build/` into the image: `sap-ui-core.js`, the `library-preload.js` of
    each library, the themes of the theme library (`sap_horizon`, `sap_horizon_dark`,
    `sap_horizon_hcb`, `sap_horizon_hcw`: CSS, RTL CSS and parameters), the modules of each
    bundle (`modules.json`, with the version of the packages) and the `Component-preload.js` of
    the applications of `ui/` (in `preloads/`, the compressed copy kept in memory). The server
    sends them as they are; what is not prepared (another theme, `rapt dev`, prepared files of
    another version) is computed on its first request, as before. `UI_BUNDLE=off` serves the
    sources, prepared or not.
- **Why**: on a small instance the CPU of the server is the cost of the first start, and the
  CDN has the built resources (minified, with their themes compiled) at the same version, as on
  SAP. D27 still answers the case of a network that cannot reach the CDN (the development
  environment of this project, whose tests run with `UI5_CDN=off`): there the work is done when
  the image is built rather than when the first user waits. The option is per process: the
  `docker-compose.yml` of `rapt launchpad` passes `UI5_CDN` to the launchpad and to all its
  applications. OpenUI5 is Apache-2.0 on the CDN as on npm. `openui5` rather than a version
  written by hand: the generated code is checked with the version of the packages (D121),
  another version on the CDN could break it.
- **Measured**: the launchpad of two RAP applications on 0.15 CPU and 512 MB. From the packages
  as before: first start of the launchpad 64 s, of its first application 99 s, out of memory.
  From a CDN (on another origin): 2.4 s and 3.6 s, 150 MB for the three processes. `UI5_CDN=off`
  with the prepared resources: 4.6 s and 11 s, then 1.2 s and 6 s, 200 MB (about 11 s and 29 MB
  more for the build of an image).
- **Tests**: `compiler/test/launchpad.test.ts` (`UI5_CDN` in the shared environment of the
  `docker-compose.yml`, the preparation in the Dockerfile), `app-scaffold.test.ts` (the
  preparation in the Dockerfile of an application, `ui5-build` left out of its context);
  `runtime/test/ui-cdn.test.ts` (the CDN by default, `off`, a URL, a value refused; the bootstrap
  of each kind of page rewritten, an absolute one or another script not; a page, the preload of
  an application with its files only, the resources redirected; the preparation of the bundles,
  the themes and the preload of an application, then served as they are, not with
  `UI_BUNDLE=off`, computed again for another version; in Chromium, an application of `rapt
  freestyle` started from a CDN on another origin, the theme and the core read from it, no
  request of `/resources/` to the server).

## D167 — The tile of an intent opens the list report of its semantic object

- **Context**: on SAP, a service with several root entities (a menu, opening hours, closures and
  prices of one site) is usually given one SAP Fiori elements application per business object,
  and each tile reaches its own through the target mapping of its intent (`Closure-manage`). An
  application generated by Open RAP Runtime is one per service: its start page is the list report
  of the first root entity set, and every tile on it, whatever its intent, opened that list. The
  routes of the other list reports existed (`#Closure`), but nothing led there; the breadcrumbs of
  their object pages and their *back* without history led to the start page as well.
- **Decision**: the semantic object of the intent of a tile chooses the list report, as a target
  mapping would:
  - the target of a tile of a generated application (`app` without `webapp`) whose semantic
    object is a root entity set with a list report, other than the start page, ends with its
    route: `/apps/contenu/ui/index.html#Closure`. The `parameters` of the tile go before it
    (`?Status=O#Closure`), as do those of `/go/<intent>?…` and of `#<intent>?…` in the launchpad.
    The other intents (`Travel-manage` on the start page, an entity set without a list report, a
    semantic object that is no entity set) keep the target of D128, the application itself.
  - the application reads the parameters of the intent (D128) when it opens on a list report
    route (`#Closure`, `#/Closure`), not only on its start page, and gives them to that list
    report; behind a launchpad, the shell bar then shows the title of that list report
    (`typeNamePlural`).
  - each page of `layout.json` names its list report (`home`): its own for a root entity set,
    the one of its root for a child (through the page that shows it in a table). The breadcrumbs
    of an object page and its way back without history lead there.
- **Consequences**: one application, one build and one process still serve the whole service; a
  tile per business object, with its own count, opens the right page. A freestyle application
  (D125) keeps its inbounds (D132).


## D168 — The singleton root of a business configuration

- **Context**: on SAP, a business configuration (a table of codes of delivery class C, maintained
  in the *Custom Business Configurations* app) is a RAP BO generated by the wizard *Generate ABAP
  Repository Objects → Maintenance Object* (SAP Help, *Generating a Business Configuration
  Maintenance Object…*, *Creating the Singleton Root Entity*). To edit all the codes in one draft,
  its root is a **singleton**: one instance read from `I_Language` with a left outer join on the
  table, a literal key (`key 1 as SingletonID`), the max of the change times
  (`max( t.last_changed_at ) as LastChangedAtMax`, the total ETag) without GROUP BY, and
  `where I_Language.Language = $session.system_language`; the entities of the table are its
  children (`1 as SingletonID`, `association to parent`). Its BDEF is `with draft`, the root
  `with unmanaged save` (it has no table), `lock master total etag LastChangedAtMax`,
  `authorization master ( global )`, `update; internal create; internal delete;` and
  `draft action ( features : instance ) Edit;`; the children have `field ( notrigger )`. Open RAP
  Runtime refused this pattern: a literal key and an aggregate without GROUP BY (CDS011, CDS022),
  a draft entity without a persistent table (BDEF028), the features of a draft action, and the
  draft of the root could not be read, edited, locked nor activated.
- **Decision**: the pattern is supported as the SAP generator writes it, step 1 of the business
  configurations (the `.smbc.json` object and the *Custom Business Configurations* app come next):
  - **CDS**: a literal may be a key element; an aggregate without GROUP BY is accepted when the
    other elements read no column (literals, associations), as SAP does for one row.
  - **Draft without a table**: BDEF028 asks for a persistent table only when the entity is not
    under `with unmanaged save`; its draft table holds the stored elements of the entity: those
    read from a column, the key, the literals and the aggregates (`storedInDraft`, in the model);
    the other calculated elements are computed on the draft as before (D67).
  - **The draft of the root**: its view reads the draft table; a WHERE of the active view on a
    column that the entity does not expose (`I_Language.Language`) does not filter the draft. A
    path from a child to a calculated key (`SingletonID`) is read through the view. The lock of
    the instance falls back on a PostgreSQL advisory lock of the transaction when the view cannot
    be locked `FOR UPDATE` (an aggregate).
  - **Edit**: `draft action ( features : instance | global ) Edit` is parsed; `%action-Edit` is in the derived types of the instance and global features and
    of the global authorization of every draft root (as on SAP: the generated
    `get_global_authorizations` sets `result-%action-Edit`). Edit is refused (`403`) when the
    update or the action Edit is disabled by features or not authorized; `__OperationControl/Edit`
    says the same, and the `$metadata` makes Edit dynamic.
  - **Draft children**: creating a draft child with the key of another one of the draft answers
    `409` (as an active key would). The generated UI asks the keys that the user gives (not
    computed, not set by the parent) in a dialog before creating a draft, in the list report and
    in a table of children, as SAP Fiori elements does.
  - `field ( notrigger[warn] )` is accepted without its check (that no determination or
    validation triggers on the field).
- **Assumptions** (round 3): `%action-Edit` in the authorization types of every draft root, the
  WHERE on columns that are not exposed not applied to the draft, and the dialog of the keys:
  to confirm on the trial with the variant `bcconfig`.
- **Tests**: `bc-singleton.test.ts` (compiler: the root, BDEF028, the derived types, the draft
  tables, the keys of the UI; runtime: one instance, Edit refused by the instance features,
  Edit, a child created, twice (`409`), changed, deleted, Activate, the table and
  `LastChangedAtMax` after it, Discard), on the variant `bcconfig` of `fixtures/variants.json`.
- **Step 2, the maintenance object and *Custom Business Configurations*** (SAP Help, *Business
  Configuration Maintenance Object*, *Custom Business Configurations App*):
  - `<name>.smbc.json` (abap-file-formats `smbc-v1`) is read and checked against the service of
    the application: `formatVersion`, `header` and `serviceConfiguration` with `serviceBinding`,
    `serviceName`, `serviceVersion`, `rootEntitySet` and `name` (SMBC001); the binding, service and
    version of the application (SMBC002); a root entity set of the service (SMBC003).
    `skipRootEntity` opens the object page of the one instance of a singleton root (its keys
    literals, `IsActiveEntity=true` in a draft BO); otherwise SMBC004 and the list.
    `configurationGroup` is shown; `appConfiguration` (the settings of the SAP Fiori elements app)
    and `transportObject` are not used.
  - The model has `businessConfigurations`; the launchpad gives each application its
    configurations, with the route of its generated UI that opens one and the catalogs of its
    service (D139).
  - The launchpad has the app *Custom Business Configurations* (`/ui/configurations/`, a tile of
    the Administration space): the configurations of every application whose service the user may
    call (no IAM app lists it, or a catalog of the user's roles in the application does), with a
    search; a row opens the application. The app needs the catalog
    `RAPT_BC_BUSINESS_CONFIGURATIONS`, which the role of the administrators (`ADMIN_ROLE`) has, as
    SAP gives the app with a business catalog of its own.
  - **Tests**: `bc-singleton.test.ts` (compiler: the object, its diagnostics, the launchpad model,
    the app and its tile); `business-configurations.test.ts` (runtime: the configurations of a
    user, by its catalogs).
- **Step 3, `rapt generate <src> bcobject <table>`**: the wizard *Generate ABAP Repository Objects
  → Business Configuration Management → Maintenance Object* of ADT with the transport selection
  *No Transport* (SAP Help, *Generating a Business Configuration Maintenance Object with the
  Generate ABAP Repository Objects Wizard*), on a table of the project:
  - its requirements are checked: a client key, the delivery class C, a field of the data element
    `ABP_LASTCHANGE_TSTMPL` (the total ETag); a field of `ABP_LOCINST_LASTCHANGE_TSTMPL` gives the
    entries their ETag (`etag master`), as with the wizard.
  - it writes the objects of the generated BO of SAP: the view of the table and the singleton root
    over `I_Language`, their projections (`provider contract transactional_query`) and metadata
    extensions, the BDEFs (managed, draft, the root `with unmanaged save`, `draft action
    ( features : instance ) Edit`, the keys `mandatory : create, readonly : update`), the pool
    (instance features, `get_global_authorizations` with `AUTHORITY-CHECK OBJECT 'S_TABU_NAM'`
    on the view, the empty `save_modified` of the root), the draft tables (D164), the service
    definition and UI binding, and the maintenance object (`skipRootEntity`). Names: `zbx_status`
    gives `ZBX_I_Status`, `ZBX_I_Status_S`, `ZBX_C_Status`, `ZBX_C_Status_S`, `ZBP_BX_I_STATUS_S`,
    `ZBX_UI_STATUS(_O4)`; the wizard of SAP proposes names the user may change.
  - `S_TABU_NAM` (fields `ACTVT`, `TABLE`) is declared in `objects` of `rapt/authorizations.json`
    (created when missing, its roles kept), which the roles then grant.
  - Not generated: the transport (the selection *Manual* and the transport API), the copy,
    deprecation and consistency check options, the additional and text tables of the wizard
    (foreign keys `#KEY` and `#TEXT_KEY`).
  - **Tests**: `bcobject.test.ts` (the names, the files, the application they build with its
    maintenance object, the roles kept, the tables refused).
  - **In an existing application**: a project of Open RAP Runtime serves one service (PRJ001), so
    when the project already has a service definition with a UI binding, the wizard exposes the
    configuration in it (`<P>_C_<Name>_S as <Name>All`, `<P>_C_<Name> as <Name>`) and the
    maintenance object names its binding, instead of writing a service and binding of their own
    as SAP does (several services serve one system there). An entity set of that name exposed by
    another entity is refused before anything is written, the message proposes to rename it.
    With a UI binding and a Web API binding of the service served together (D158), the object
    names the UI binding: the build of the Web API leaves it (SMBC002 when it names the Web API).
    Tests: `bcobject.test.ts`, `bc-singleton.test.ts`.
- **Step 3b, the text tables** (SAP Help, *Generating a Business Configuration Maintenance
  Object…*: a text table has a key field of the type `ABAP.LANG` and a foreign key `#TEXT_KEY`
  whose fields match the key of the base table; ABAP CDS, *localized*):
  - **Foreign keys of a table source**: `@AbapCatalog.foreignKey.keyType` (`#KEY`, `#TEXT_KEY`,
    `#NON_KEY`), `.label`, `.screenCheck` and `with foreign key [cardinality] <table> where …`
    are written to the abapGit XML as abapGit writes them from the DDL source: `CHECKTABLE` in
    `DD03P`, the fields in `DD05M`, the key in `DD08V` (`FRKART` `KEY`, `TEXT`, `REF`; the
    cardinality in `CARD`/`CARDLEFT`; `CHECKFLAG` `X` without screen check), and read back from
    it. TABL002 now only warns of `with value help`, which is not carried over.
  - **`localized`**: `_Text.Text : localized` in a projection view reads the text of the
    association in the language of the session (`$session.system_language`, the language of the
    request); the target must be a text provider (`@ObjectModel.dataCategory: #TEXT`, a key
    element `@Semantics.language`), so the to-many association gives one text. Elsewhere, or
    without a text provider, CDS002 (as SAP: *localized* is for projection views).
  - **Paths read from a draft**: a path from a draft reads the draft table of a target of the
    same managed draft BO when all its columns are there (the text of a code being edited shows
    its draft text, not the active one); other targets are read active (D100).
  - **Literal elements of a draft**: a new draft instance gets the value of its literal elements
    (`1 as SingletonID`), which the generated BDEF keeps read-only.
  - **The wizard**: when a table of the project has a foreign key `#TEXT_KEY` to the base table,
    `rapt generate bcobject` checks it as the wizard does (client key, delivery class C, a key
    field of `abap.lang`, the fields of the foreign key the keys of the base table) and writes the
    text entity: `<P>_I_<Name>Text` (`#TEXT`, the language `I_LanguageText`, `association to
    parent`), its projection (the name of the language, a value help on `I_Language`), the
    composition `_<Name>Text` and `_<Name>Text.<text> : localized` in the projection of the base,
    its BDEF (draft table, `etag master` when a field of `ABP_LOCINST_LASTCHANGE_TSTMPL`, the
    language `mandatory : create, readonly : update`), a *Texts* facet and the exposure in the
    service. One text table is taken (the first by name); additional tables (`#KEY`) are not.
  - **Assumptions** (round 3): the language is a one-letter key in OData (D150, as before); the
    draft of a path and the literal elements of a draft are to confirm on the trial.
  - **Tests**: `bc-singleton.test.ts` (compiler: the path with its language, the SQL of the
    active and draft views, the diagnostics of `localized`; runtime: texts maintained in a draft,
    `409` on a language given twice, the text by the language of the request, a draft text,
    a code deleted with its texts), `bcobject.test.ts` (the text table taken or refused),
    `authoring.test.ts` (the foreign keys in the XML).

## D169 — The built-in identity provider as the authorization server of MCP clients

- **Context**: the MCP server of an application or a launchpad is an OAuth 2.0 protected
  resource (D113, D163) whose authorization server, without an identity provider of the company,
  is the built-in one (D142). An MCP client (Claude, Claude Code, an IDE) follows the MCP
  authorization: it reads the metadata of the authorization server at
  `<origin>/.well-known/oauth-authorization-server/identity` first (RFC 8414 for an issuer with a
  path), registers itself (RFC 7591), signs the user in with PKCE and keeps the access with a
  refresh token. The built-in provider published its discovery document at
  `/identity/.well-known/openid-configuration` only (the launchpad answered the other paths with
  its login page, which a client reads as broken metadata), took the public client `rapt-app`
  only, with redirect URIs on its own origins, and gave no refresh token: an agent could not
  connect, or lost its access after an hour. SAP has no counterpart (an MCP server is not part of
  RAP; on SAP BAIP the identity provider is SAP Cloud Identity Services), so nothing is to be
  confirmed on the trial.
- **Decision**:
  - The metadata of the authorization server (the discovery document, with
    `registration_endpoint` and the `refresh_token` grant) are also served at
    `/.well-known/oauth-authorization-server/identity` and
    `/.well-known/openid-configuration/identity` (`IDENTITY_METADATA_PATHS`), without a session
    of the launchpad.
  - `POST /identity/register` (RFC 7591) registers a public client: `token_endpoint_auth_method`
    `none` (PKCE), the grants `authorization_code` and `refresh_token`, the response type `code`,
    1 to 10 redirect URIs, each on the loopback over `http` (`127.0.0.1`, `localhost`, `[::1]`:
    a client on the computer of the user, RFC 8252) or on an allowed origin (the public URL and
    `IDENTITY_REDIRECT_ORIGINS`, e.g. `https://claude.ai`). Its `client_id` (`dyn-…`), name and
    redirect URIs are kept in `rapt_identity_client`; 500 clients at most (then `503`).
  - A registered client is sent back to one of its redirect URIs only, the port aside on the
    loopback (RFC 8252 §7.3). The login page says which client asks (its name and the host of
    its redirect URI) to act with the authorizations of the user. The `form-action` of the pages
    of the login names the origin of the redirect URI: browsers check the redirection that
    follows a form against it.
  - The `resource` of RFC 8707, when it is on the origin of the public URL, is added to the
    audience of the access token (`aud`: the client and the resource), so that
    `OIDC_AUDIENCE=<PUBLIC_URL>mcp` accepts the tokens; another origin is refused.
  - A registered client gets a refresh token with its tokens: random, kept as its SHA-256 in
    `rapt_identity_refresh` with the client, the user, the scope and the resource, valid 30 days
    (`REFRESH_TOKEN_DAYS`). It is used once: the answer carries the next one (rotation). A new
    password, a lock or the deletion of the user removes the refresh tokens of the user. The
    applications and launchpads (`rapt-app`) keep their sessions and get none.
  - The tables are created with the other tables of the runtime (`db/runtime-tables.ts`), so a
    restore (D141, D151) creates them too.
- **Why**: the MCP authorization asks the client to find, register and refresh by itself; a
  client given by hand (`--client-id`) is a step for each user and each client, and an access of
  an hour is a new login in the middle of a conversation. Redirect URIs on the loopback or an
  allowed origin keep a registration from sending the code of a user to any site: the code still
  needs the verifier of the client that asked for it (PKCE). The rotation of the refresh tokens
  makes a stolen token usable once, and the use of the old one by its owner fails, visibly.
- **Tests**: `runtime/test/identity.test.ts` (the metadata at the paths of RFC 8414, the
  registration and its refusals, a registered client: its redirect URIs, the loopback on any
  port, a foreign resource, the page of the login, the audience, the refresh token used once,
  refused to another client and after a lock; no refresh token for `rapt-app`);
  `runtime/test/launchpad-mcp.test.ts` (the launchpad serves the metadata without a session).

## D170 — The shell header of the SAP Fiori launchpad, and a business configuration without its list report

- **Context**: a business configuration opened from *Custom Business Configurations* with
  `skipRootEntity` (D168) showed the object page of its singleton with a breadcrumb to the list
  report of the singleton entity set: one row, its `SingletonID`, which SAP never shows. The
  shell bar of an application had no back button, while the pages of the launchpad
  (*Administration*, *Custom Business Configurations*) had one; and it wrote the title of the
  application before the name of the launchpad, where the shell header of the SAP Fiori
  launchpad writes the logo, the name of the launchpad, a separator and the title of the
  application, with the back button first. The list of *Custom Business Configurations* showed
  every attribute of the objects as a column, the technical ones too.
- **Decision**:
  - A singleton root opened with `skipRootEntity` has no list report, as the option "skip root
    entity list report" of the SAP object: the layout of the UI marks its page (`skipTo`, the
    key of the instance); its object page and those of its codes have no breadcrumb to the list
    (the codes keep the one to the singleton); the route of its list (a tile, a link of D167)
    opens the object page of the instance in place of the list (`replace`, so that back does
    not come back to it). It is not the start page of the application unless the application
    has no other list report. Without `skipRootEntity`, the list report is generated as before.
  - The shell bar of an application has the back button of the SAP Fiori launchpad: the
    previous page of the application, else the page of the launchpad that opened it (a referrer
    of the same origin), else the home page of the launchpad.
  - The name of the launchpad comes before the title of the application, after a separator, on
    one line (`SHELL_BRAND_STYLE`, CSS only: `sap.f.ShellBar` writes its `secondTitle` after its
    `title`, the item of the second title is moved first). The pages *Administration* and
    *Custom Business Configurations* do the same.
  - *Custom Business Configurations* shows the name, the description (when one says more than
    the name: else the column is hidden) and the application; the configuration group groups the
    list (the grouping of the SAP app, the objects without one in *Not assigned*, last); the
    name of the maintenance object is the tooltip of the row and stays searchable.
- **Why**: SAP behavior first: the SAP app opens such an object on its singleton and never on
  its list, and the shell header is the same above every application. The order of the titles is
  a style, not a fork of `sap.f.ShellBar`: OpenUI5 has no shell header of the launchpad
  (`sap.ushell` is in SAPUI5 only).
- **Tests**: `compiler/test/bc-singleton.test.ts` (the layout of the singleton, its object page
  and the one of a code without the list, the start page, the list without `skipRootEntity`;
  the back button and the style of the shell; the columns, the grouping and the texts of
  *Custom Business Configurations*).


## D171 — The overflow button of a toolbar on a phone (a workaround of OpenUI5 1.154)

- **Context**: on a phone, the button "…" of a toolbar (the overflow of `sap.m.OverflowToolbar`:
  the actions of a table, of an object page) did nothing. On a phone, OpenUI5 1.154.0 (the latest
  version on npm) moves the shadow of the overflow popover in its `beforeOpen`
  (`_shiftPopupShadow`), which asks the position of the popover before the popover is rendered:
  `sap.ui.core.Popup` reads the bounding rectangle of a null element, the error stops
  `openBy`, and the popover never opens. A desktop, a tablet and a narrow window are not
  affected (no shift of the shadow).
- **Decision**: the module of the texts (`controller/texts.js`, D127), which every page of the
  generated UI and of the launchpad loads first, wraps `OverflowToolbar.prototype._shiftPopupShadow`:
  the shadow is moved only once the popover has its DOM element. The wrap is done once
  (`raptGuarded`), whatever the number of applications of the page. The first opening has the
  shadow of a popover without the shift (a style detail); the next ones have it.
- **Why**: the controls of OpenUI5 are not forked; the guard keeps the behavior of OpenUI5
  once its popover exists and does nothing else. It is removed when a version of OpenUI5 fixes it.
- **Tests**: `compiler/test/ui-texts.test.ts` (the module loads `sap/m/OverflowToolbar` and the
  guard, the guard waits for the popover and wraps once). Checked in Chromium on an emulated
  Pixel 7: the menu opens on a tap and on a click, three times in a row, without error.

## D172 — The footer of an object page on a phone: the draft indicator gives way

- **Context**: on a phone, once a field of a draft was saved, the footer of the object page wrote
  the state of the draft (*Version préliminaire mise à jour*, *Draft updated*) next to *Save* and
  *Discard Draft*, and *Save* was cut at the right edge of the screen. `sap.m.DraftIndicator`
  cannot move to the overflow of `sap.m.OverflowToolbar` (it is not one of the controls of its
  popover): it stays in the toolbar at the width of its text, and the buttons have only the rest.
- **Decision**: the draft indicator of the footer is shrinkable
  (`OverflowToolbarLayoutData shrinkable="true"`): the toolbar counts it at its minimum width, and
  its text is cut with an ellipsis (`raptDraftStatus` in `css/style.css`) before a button moves
  to the overflow. With enough room, the text is whole, as before.
- **Why**: the actions of the footer come first: the state of the draft is also in the header
  (the draft marker), and the indicator is a hint. The layout data and the style are those of
  OpenUI5; no control is forked.
- **Tests**: `runtime/test/ui-draft.test.ts` (in French, at 320 pixels: *Save* inside the footer,
  the text of the indicator with an ellipsis).

## D173 — The instance feature control of a field in a draft

- **Context**: `field ( features : instance )` made a field read-only on an active instance, but a
  draft always had the field editable (`__FieldControl` 3, D54) and took any change of it: the
  handler of the instance features was not called for a draft. In SAP Fiori elements, the field of
  the draft of an instance whose feature control makes it read-only is read-only, and RAP refuses
  its change in the draft.
- **Decision**: the `__FieldControl` of a draft is computed by the handler on the draft: a
  transaction on the draft (its buffer holds the draft tree, D81) calls `get_instance_features`,
  whose `READ ENTITIES … IN LOCAL MODE` reads the draft (`%is_draft`), so the control follows the
  values of the draft (a change of a field the control depends on shows in the next read). A
  `PATCH` of a draft that changes a field read-only by instance feature control is refused (400,
  *is read-only*), as on an active instance; in a `PUT`, the field is left as it is. What the
  handler does in the database is rolled back, as for the logic of a draft. The operations of a
  draft are unchanged (D54: its actions are those of the active instance after the activation).
- **Why**: SAP behavior first: the RAP runtime calls the instance feature control for drafts
  with `%is_draft` on, and Fiori elements reads it from the draft.
- **Tests**: `runtime/test/draft-field-features.test.ts` (the Travel draft: *Description*
  read-only once the travel is accepted in the draft, still editable on the active instance; the
  draft of an accepted travel; the refusal of the change in the draft).

## D174 — The filter bar of a list report as in SAP Fiori elements

- **Context**: next to SAP Fiori elements for OData V4, the filter bar of a generated list report
  had four differences. The standard view of the variant management was named after the page
  (*Réservations* under the title *Réservations*), where SAP Fiori elements names it *Standard*.
  The search field had a *Search* label above it, where the basic search of Fiori elements has
  none. Each filter field showed its operators as a placeholder (*=, a…b, \*x\*…*), where a field
  of Fiori elements is empty. The *Clear* button was always there, where Fiori elements hides it
  unless the manifest asks for it (`showClearButton`).
- **Decision**:
  - the standard view is *Standard* (`standardVariant`, translated in the languages of the UI);
  - the search field has no label, and the filter fields have no placeholder (the operators stay
    in the *Define Conditions* dialog, D68);
  - the *Clear* button is hidden by default. `ui.settings.<EntitySet>.listReport.showClearButton:
    true` in `rapt/config.json` shows it (*Effacer* in French, as in Fiori elements).
  - `ui.settings` is new: the page settings of the manifest of SAP Fiori elements, by entity set,
    in both modes. A Fiori elements application on SAP has them in its `manifest.json`
    (`controlConfiguration` of `@com.sap.vocabularies.UI.v1.SelectionFields`). This is unlike
    `ui.extensions` (D126), which are blocks written by hand and refused in standard mode
    (UIX004). CFG003 reports an unknown entity set, page or key, or a value that is not a boolean.
- **Why**: SAP behavior first. These were feedback items from a review of a generated application
  against the SAP Fiori design guidelines. The *Adapt Filters (n)* count was already shown as in
  Fiori elements (when a filter is set, D51), and the title of the variant management keeps the
  style of `sap.m.VariantManagement` (the link color of the theme).
- **Tests**: `compiler/test/config.test.ts` (`ui.settings` read in both modes, CFG003),
  `compiler/test/ui-extensions.test.ts` (the filter bar of the generated view, with and without
  `showClearButton`), `runtime/test/ui.test.ts` (the *Standard* view, filters removed without the
  *Clear* button).

## D175 — The actions of a list report and of an object page as in SAP Fiori elements

- **Context**: a review of a generated application against the SAP Fiori design guidelines found
  five differences from SAP Fiori elements for OData V4.
  - The rows of a list report were chosen one at a time (radio buttons). Fiori elements selects
    several (check boxes).
  - An action of the table toolbar under instance feature control was enabled with any selected
    row. Pressed on a row that does not allow it, it ended in the technical error of the service
    (*The action cancel is not possible for Booking(…)*).
  - The deletion was confirmed in a box *Confirmation* with *OK*. In Fiori elements the button is
    *Delete*.
  - The actions of the header of an object page stayed visible, greyed out, while it was edited or
    created. (This point said that Fiori elements hides them, without a source: D187 corrects it
    for the objects with draft.)
  - A text of the UI with an apostrophe and an argument was shown wrong: the MessageFormat of the
    resource bundle takes an apostrophe as a quotation, so the French *Nom d'utilisateur : {0}*
    lost its argument.
- **Decision**:
  - the table of a list report is `MultiSelect`. *Delete* deletes the selected rows. An action is
    called for each selected row, with its parameters asked once, in one batch. Intent-based
    navigation and custom actions (D126) get the selected contexts, as before.
  - an action under instance feature control (`action ( features : instance )`) is enabled when
    one of the selected rows allows it. The rows are read with its `__OperationControl/<action>`
    (in the `$select` of the table). Pressed with rows that do not allow it, a warning says on how
    many of the selected objects it can't be performed, and once the user agrees, the action is
    called for the others only, as in Fiori elements.
  - a static action applies to no row: its button is enabled and runs it without a selected row,
    also in an empty list. (0.10.4 to 0.14.4 ignored the press, without a message, when no row was
    selected.)
  - the deletion is confirmed in a warning box *Delete* with the buttons *Delete* and *Cancel*
    (*Delete the n selected objects?* for several rows), in the list report and on the object page.
  - the actions of the header of an object page (actions, intent-based navigation, custom actions)
    are hidden while it is in edit mode; the instance feature control still enables them. D187:
    only without draft.
  - the arguments of a text of the UI replace `{0}`, `{1}`... as they are, without the
    MessageFormat of the bundle. The message toast of an action is translated too.
- **Why**: SAP behavior first. The message of the service is still RAP's when an action is called
  for an instance that does not allow it (another client, the Web API): the UI no longer calls it.
- **Tests**: `runtime/test/ui.test.ts` (an accepted travel disables *Accept Travel*, an open one
  enables it, the action on both runs on the open one after the warning; the confirmation *Delete*;
  the header actions hidden while a travel is created), `runtime/test/ui-intent-navigation.test.ts`,
  `runtime/test/ui-static-action.test.ts` (a static action without a selected row).

## D176 — The display of the values as in SAP Fiori elements

- **Context**: a review of a generated application against the SAP Fiori design guidelines found
  these differences from SAP Fiori elements for OData V4:
  - a boolean was shown as a read-only check box, where Fiori elements writes *Yes* or *No*;
  - a criticality was shown by its color only, without the icon of Fiori elements
    (`criticalityRepresentation` is `WithIcon` by default);
  - an empty value was blank, where Fiori elements shows "–";
  - a list report with no row wrote *No data*, where Fiori elements shows an illustrated message;
  - the title of an object being created was empty;
  - the breadcrumbs ended with the current page, and the object page of a root with its own list
    report had a link to an object that shows it in a table (a *Customer* above a *Booking*
    opened from its list), which went back in the history.
- **Decision**:
  - a boolean in display mode is a `Text`: *Yes* for `true`, *No* for `false` (translated), empty
    for `null`;
  - an `ObjectStatus` with a criticality has the icon of its state: *error*, *alert*,
    *sys-enter-2*, *information* for 1, 2, 3, 5. `criticalityRepresentation: #WITHOUT_ICON` of the
    line item, identification or data point hides it. The criticality 5 (*Information*) has its
    state too;
  - `Text`, `ObjectStatus` and `ObjectNumber` in display mode have `emptyIndicatorMode="On"`;
  - the table of a list report has an `IllustratedMessage` *NoSearchResults* as its `noData`
    (*No data found*, *Try changing your search or filter criteria.*). The illustrations are those
    of OpenUI5 (`sap.m`);
  - an empty title of the object page is *New Object* while the object is created (a non-draft
    creation, or a new draft), else *Unnamed Object*;
  - the breadcrumbs have no current location: they show the list report and, for a child entity
    only, its parent object.
- **Why**: SAP behavior first. The texts are those of Fiori elements in English, translated in
  French.
- **Tests**: `compiler/test/ui.test.ts` (the controls of a boolean, a criticality with and without
  icon, an empty value; the title and the breadcrumbs), `runtime/test/ui.test.ts` (the illustrated
  message of a search without result, *New Object* on creation), `runtime/test/table-entity.test.ts`
  (the icon of a criticality).

## D177 — Drop-down lists and semantic dates in the filter bar

- **Context**: in the filter bar of a generated list report, every field other than a boolean or
  an enumeration was a `MultiInput` with a value help dialog and conditions. SAP Fiori elements for
  OData V4 differs for two kinds of field:
  - a field whose value help is a fixed value list (`Common.ValueListWithFixedValues`, from
    `@ObjectModel.resultSet.sizeCategory: #XS`) is a drop-down list of its values (a payment
    method, a status);
  - a date filtered on one value or one range (`@Consumption.filter.selectionType: #SINGLE`, or
    `#INTERVAL` without `multipleSelections`) is a `DynamicDateRange` with semantic dates
    (*Today*, *This Week*, *Last X Days*, a date, a range...).
  A review of a generated application against the SAP Fiori design guidelines found both.
- **Decision**:
  - a filter field with a fixed value list is a `sap.m.MultiComboBox` (a `ComboBox` for a single
    value filter). Its items are the rows of the value help, with their description
    (`showSecondaryValues`) when the value help has one. The selected values are the conditions
    "equal to" of the field (`=A`, `=X`), in the variants as before;
  - a date filter field (`Edm.Date`) on one value or one range is a `sap.m.DynamicDateRange`. Its
    options are the dates of one day (*Date*, *Today*, *Yesterday*, *Tomorrow*) for a single
    value, and also a range, *From*, *To*, the last and next days, the weeks, months and years for
    one range. Its value is resolved to a condition (`EQ`, `BT`, `GE`, `LE`) when the filter is
    applied: *Today* in a saved variant is the day the variant is used. A variant keeps it as
    `@` and its JSON value (`@{"operator":"TODAY","values":[]}`, the fixed dates as `yyyy-MM-dd`).
    A default value, an intent parameter or a variant saved before (`=2026-12-01`, `a...b`) is a
    fixed date or range;
  - the List controller reads and writes the conditions of a field in one place
    (`_conditionTexts`, `_setConditionTexts`), for the variants, the defaults (D57), the intent
    parameters (D128), the mandatory filters, the summary and the export (D143).
- **Why**: SAP behavior first. `MultiComboBox`, `ComboBox` and `DynamicDateRange` are controls of
  OpenUI5 (`sap.m`), and `sap.m.DynamicDateUtil` resolves the semantic dates in the time zone of
  the user, as in Fiori elements.
- **Tests**: `runtime/test/ui-filter-controls.test.ts` (a variant of the Travel fixture: the
  status in a drop-down list of several values, the begin date on one range with a range and
  *Today*, a variant applied again), `compiler/test/ui.test.ts` (the semantic dates kept and
  resolved by `controller/filters.js`).

## D178 — The filter bar of a phone, the back button and the help of the shell

- **Context**: on a phone the filter bar of a list report showed every filter field one below
  the other, above the table. The back button of the shell bar of an application (D170) was
  always shown, even when the application was opened by its address and had no page to go back
  to (it then went to the home page). The shell bar had no help.
- **Decision**:
  - On a phone (`sap.ui.Device.system.phone`), the filter bar keeps the search and a button
    *Filters* (*Filters (n)* with the number of filters with a value); the filter fields, the
    *Editing Status* included, are in a dialog it opens, with *Go*, *Close* and *Adapt Filters*
    (the fields to show). *Go* is not in the bar: the search starts it, as the *Go* of the
    dialog does. On a tablet or a desktop, the filter bar is unchanged.
  - The back button of the shell bar of an application is shown only when there is a page to go
    back to: a previous page of the application, or the page of the launchpad that opened it
    (same origin, history). It is computed again at each route of the application.
  - `help` of `launchpad.json` (an `http(s)` URL, or a path of the launchpad) is the page of help
    of the launchpad: a button *Help* (`sap-icon://sys-help`) in the shell bar of the launchpad
    and of the applications opens it in a new tab. Without it, no button. Any other value is
    refused (LPD017).
- **Why**: SAP behavior first. On a phone, the filter bar of SAP Fiori elements shows the basic
  search and the *Filters* button, which opens the filter fields. The SAP Fiori launchpad shows
  its back button only with a page to go back to. Its help (*Help*, in the shell bar or the user
  menu) is the one the customer configures; the launchpad of Open RAP has no help content of its
  own, so the address is given in its configuration.
- **Tests**: `runtime/test/ui-phone.test.ts` (an iPhone: the search and *Filters* in the bar, the
  fields in the dialog, a filter applied with *Go*, *Filters (1)*, *Adapt Filters*; a desktop
  unchanged), `runtime/test/launchpad-ui.test.ts` (help of the launchpad and of an application;
  no back button for an application opened by its address, a back button on its object page and
  from a tile), `compiler/test/launchpad.test.ts` (`help`, LPD017).

## D179 — The live mode of the filter bar

- **Context**: the filters of a list report apply with *Go* (the *Go* button mode of SAP Fiori
  elements, its default). SAP Fiori elements also has a live mode, set in the manifest, for
  applications with little data: there is no *Go*, and each change of a filter field refreshes
  the list.
- **Decision**: `ui.settings.<EntitySet>.listReport.liveMode` of `rapt/config.json` (the page
  settings of D174, allowed in both modes) turns the live mode on. The filter bar has no *Go*
  button. A change of a filter field (a token added or removed, a condition of the value help, a
  choice of a drop-down list or of the *Editing Status*) applies the filters, as the search and
  the *Enter* key of a field already did. *Go* button mode stays the default. A value other than
  `true` or `false` is refused (CFG003).
- **Why**: SAP behavior first: `liveMode` in the settings of the list report target of the
  manifest of SAP Fiori elements for OData V4, *Go* button mode by default. On SAP the list then
  loads at the start, as it already does in Open RAP.
- **Tests**: `runtime/test/ui-live-mode.test.ts` (a variant of Travel in live mode: no *Go*, a
  token applies the filter, its removal shows every travel again), `compiler/test/config.test.ts`
  (`liveMode` read in standard mode, CFG003), `compiler/test/ui-extensions.test.ts` (no *Go* in
  live mode).

## D180 — Bridges to the ABAP syntax abaplint does not know yet

- **Context**: SAP ships ABAP syntax in every release of the SAP BTP ABAP environment. 9.15 to
  9.21 (2505 to 2611) bring `DELETE DUPLICATES FROM itab`, a data object as a logical expression
  (`IF dobj.`), Boolean value expressions (`flag = a > 0.`) and new built-in functions
  (`factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`,
  `gamma_lower`). `@abaplint/core` 2.120.145 does not parse or type them, so `rapt check` refused a
  behavior pool that activates on SAP (ABP004). Open RAP Runtime does not patch abaplint (rule 3),
  and abaplint will learn them in time.
- **Decision**:
  - Temporary bridges in our own layers. The statements abaplint does not parse are written in
    the ABAP it knows **before** it parses the project (`abaplintRegistry`), so that every step
    reads the same classic ABAP: an unparsed `IF` would leave its `ENDIF` unmatched and hide the
    handlers of the class. The expressions it parses but does not type are bridged by the rewrite
    pass (D2). Each bridged statement keeps its first line and the line numbers after it.
  - `DELETE DUPLICATES` and the functions are methods of the kernel (`ZRAP_EML`): the first row of
    each value is kept, in place and in order, `sy-subrc` 0 or 4; the functions compute in type
    `f`, with `cx_sy_arithmetic_overflow` at a pole and `cx_sy_arg_out_of_domain` outside the
    domain. A data object as a condition becomes `IS NOT INITIAL`; a Boolean value expression
    becomes `xsdbool( … )`, for a target typed `c LENGTH 1`.
  - The forms a bridge does not cover are refused with ABP014, at their position: `USING KEY`,
    components named dynamically, a Boolean value expression declared inline or with a target of
    another type.
  - Each bridge, and each older workaround of an abaplint gap (EML forms, untyped `SELECT`
    targets, `int8` LOOP bounds), has a probe. The probe tests fail on purpose when the pinned
    abaplint accepts the construct, with the bridge to remove; the monthly review upgrades
    abaplint, runs them and removes the bridges (docs/ABAPLINT_BRIDGES.md). The probes found that
    `@abaplint/transpiler` 2.15.2 translates a host component after an alias (`@ls-comp`) right:
    its rewrite as `@( ls-comp )` is removed.
- **Why**: SAP behavior first: a behavior pool written for the current SAP release must pass
  `rapt check` and run the same. A bridge in our layers, watched by a probe, gives the syntax now
  and goes as soon as abaplint has it, without a fork of abaplint. Where SAP is silent (the
  target of a Boolean value expression of another type, `DELETE DUPLICATES` with an empty key,
  the exceptions of the functions), round 3 asks (`ZRT_CL_ROUND3_BRIDGES`, variant `bridges`).
- **Tests**: `compiler/test/abaplint-bridges.test.ts` (the probes, the statements bridged, a
  behavior pool with the constructs: no error and the lines kept, ABP014, the kernel calls),
  `runtime/test/rap-variant-bridges.test.ts` (an action runs them: `DELETE DUPLICATES` with
  `COMPARING`, the primary key and `table_line`, `IF dobj`, Boolean values, `COND`, `xsdbool`,
  `factorial`, `binomial`, `gamma`, `erf`, `gamma_lower`, the overflow of `factorial( 171 )`),
  `runtime/test/abaplint-probes.test.ts` (the `int8` LOOP bound).

## D181 — Confidential clients registered with the built-in identity provider

- **Context**: the built-in identity provider (D142, D169) publishes in its metadata the
  authentication methods `none`, `client_secret_basic` and `client_secret_post` at the token
  endpoint (`token_endpoint_auth_methods_supported`), but its registration endpoint (RFC 7591)
  refused every client that asked for a method other than `none` (`400 invalid_client_metadata`).
  An MCP client that chooses a confidential registration from these metadata could not register,
  so it could not start the connection; Claude's custom connector on a launchpad with the
  built-in provider showed "Couldn't start the connection" before the login page, which such a
  refused registration explains. SAP has no
  counterpart (an MCP server is not part of RAP; on SAP BAIP the identity provider is SAP Cloud
  Identity Services), so nothing is to be confirmed on the trial.
- **Decision**:
  - `POST /identity/register` accepts `token_endpoint_auth_method` `none`, `client_secret_basic`
    or `client_secret_post`. For the last two it creates a random secret of 32 bytes, gives it
    once in the answer (`client_secret`, `client_secret_expires_at: 0`: it does not expire) and
    keeps only its SHA-256 (`rapt_identity_client.client_secret_sha256`, a column added to the
    table of D169 by `ALTER TABLE … ADD COLUMN IF NOT EXISTS`). Other methods are still refused.
  - The token endpoint requires the secret of a confidential registered client for the
    authorization code and the refresh token, in the body or in the `Authorization: Basic`
    header, whichever method it registered with; it compares the hashes in constant time. A
    wrong or missing secret is `401 invalid_client`.
  - PKCE stays required for every registered client, public or confidential; the redirect URIs,
    the refresh tokens and their rotation are those of D169.
- **Why**: RFC 7591 lets the server refuse a requested method, but the metadata said the methods
  were supported, and a client may rely on them. Giving a secret costs nothing to the public
  clients and is how RFC 7591 registers a confidential client; keeping only its hash, as the
  refresh tokens, means a copy of the database does not give it away.
- **Tests**: `runtime/test/identity.test.ts` (a confidential registration: its secret given once,
  only its hash kept; the token endpoint refuses a missing or wrong secret, takes it in the body
  and in the Basic header, for the code and the refresh token; another method is refused).

## D182 — The activation of a draft and the instance feature control of its fields

- **Context**: a draft follows the instance feature control of its fields from its own values
  (D173): a change of the draft can make a field editable that is read-only on the active
  instance (the price of *bobine*: *Accroche* read-only for an *à la carte* price, editable once
  the type of the draft is *forfait*). The activation applied the draft to the active instance as
  an update of EML, which checked the feature control of the fields on the active instance,
  still *à la carte*: *Save* failed with *Highlight is read-only*, and the user had to save the
  type first, then the field.
- **Decision**: the activation of a draft (`Activate`, the access mode `ACTIVATION`) applies the
  draft without checking the instance feature control of the fields again: the draft did, at each
  change (D173). The other checks of the update stay (authorization, the feature control of the
  update operation, the lock, the validations and determinations of the save). An update of the
  active instance outside an activation (EML, a Web API) still checks the feature control of its
  fields.
- **Why**: SAP behavior first, as far as it is known: in SAP Fiori elements the field becomes
  editable in the draft (side effects or a reread), and the activation copies the draft to the
  active instance; a check on the active instance would make the field control of the draft
  pointless. SAP does not document the case: round 3 asks (variant `featuresdraft`, step 5b).
- **Tests**: `runtime/test/draft-activation-features.test.ts` (the variant `featuresdraft` with
  `draft`: Description read-only in the draft until the fee is raised, then changed and activated;
  the active instance keeps its control until the activation; the draft of an instance whose fee
  is under 50 still refuses the change); `scripts/lib/roundtrip.test.mjs` (the variant applies).

## D183 — The registered clients that never connect or no longer do

- **Context**: the clients of the built-in identity provider register themselves (RFC 7591,
  D169). Each attempt of a connection of an MCP client registers a new one (the Claude app at
  each try of its connector); a connection abandoned or failed left its client in
  `rapt_identity_client` for good, while the expired refresh tokens were removed. The table of
  *bobine* kept four dead clients after a failed connection (D181), and the 500 clients of D169
  could fill up with clients that never connect, which would refuse every new registration.
- **Decision**:
  - A registered client is dead when it has no valid refresh token an hour after its registration
    (`REGISTERED_CLIENT_GRACE_MINUTES`): a connection abandoned or failed, a connector unused for
    the lifetime of its refresh token (30 days, D169), a user whose tokens were revoked (new
    password, lock, deletion). It is removed with the expired refresh tokens, when a client
    registers and when a refresh token is created: no scheduled job.
  - At most 20 clients wait for their first token (`MAX_PENDING_CLIENTS`); the 500 clients at
    most of D169 stay. Beyond either, the registration is answered `503 temporarily_unavailable`
    with `Retry-After`: the seconds until the next client is dead, the end of the grace period of
    a client waiting, or the expiry of the last refresh token of a connected one.
  - The three limits are set in the environment: `IDENTITY_MAX_CLIENTS` (500),
    `IDENTITY_MAX_PENDING_CLIENTS` (20), `IDENTITY_CLIENT_GRACE_MINUTES` (60); a value that is not
    a whole number of at least 1 stops the start.
  - The clients of `IDENTITY_CLIENTS` are not registered clients: they stay.
- **Why**: a refresh token is renewed at each use, so a connector in use always has a valid one;
  a client without one cannot call `/mcp` anyway: its user has to connect it again, and the
  connection registers a new client (RFC 7591 lets the server forget a client; the MCP clients
  register at a new connection). An hour leaves the user the time to sign in, a new password included. A
  limit per address does not hold behind the proxy of a host (Render): the server sees the
  address of the proxy, and `X-Forwarded-For` comes from the client; the limit of the clients
  waiting does not depend on the address.
- **Tests**: `runtime/test/identity.test.ts` (20 clients waiting, the next refused with
  `Retry-After`; the limits of the environment, `Retry-After` the end of the grace period of the
  oldest client waiting, or the expiry of the first token to expire when all are connected; an
  invalid limit refused; a client with its token no longer waits; an hour later the clients without a
  token are removed and the connected one stays; a connector whose refresh token expired is
  removed; a client in its first hour stays).

## D184 — The public contract, recorded and tested, and the schemas of the project files

- **Context**: version 1.0 promises stability ([ROAD_TO_1.0.md](ROAD_TO_1.0.md), A1), but nothing
  said what a user may rely on, and nothing noticed when an option or a variable disappeared. The
  readers of the project files also left out in silence what they did not know: a tile of
  `launchpad.json` with `"role"` instead of `"roles"` was shown to everyone, without a word.
- **Decision**:
  - [PUBLIC_API.md](PUBLIC_API.md) says what is public and what is internal;
    `docs/public-api.json` records the entries: commands, options, settings of the files (with the
    values of the enumerations), environment variables, routes, exports, names of the `rapt_*`
    tables, diagnostic codes, format of the backups. A test compares them with the code. A missing
    entry fails; a new one fails until it is recorded; the update adds, never removes.
  - The public exports of `@open-rap/runtime` are those the generated servers use (`start`,
    `runCommand`, `startLaunchpad`, `prepareUi5`, `RUNTIME_VERSION`); the others stay exported but
    internal.
  - Each project file has a JSON schema (`packages/compiler/schemas/`, published with the
    compiler; VS Code uses them through `contributes.jsonValidation`). `rapt check`, `rapt build`
    and `rapt dev` report what the schema refuses as **warnings** with their line (CFG004; LPD018
    for `launchpad.json`), only when the readers report no error in the file: they keep the errors
    and the checks against the service. `$schema` is accepted in every file.
  - The validator is ours (`input/json-schema.ts`), limited to the keywords the schemas use.
  - An unknown command is refused before the sources are read.
- **Why**: a promise that no test holds is broken without anyone knowing. Freezing every export of
  the runtime would freeze its internals (the OData parser, the RAP engine) for the whole of 1.x,
  for no known user. A warning, not an error: a project that builds must still build. Ajv would add
  five packages to the compiler and gives no line; it checks our validator in the tests instead.
- **Tests**: `runtime/test/public-api.test.ts` (the record against the code, the usage, the guide
  and the diagnostics page; the routes of an application and of a launchpad; the exit codes);
  `compiler/test/json-schema.test.ts` (the same verdicts as Ajv, the positions, CFG004 and LPD018,
  no repetition of what the readers report, `$schema` in every file).

## D185 — ABAP Unit: `rapt test`, step 1 (the test classes and `cl_abap_unit_assert`)

- **Context**: ABAP Unit is the first thing an ABAP developer looks for, and an oracle: the same
  tests run on SAP and here (B4 of [ROAD_TO_1.0.md](ROAD_TO_1.0.md), D96 of the roadmap). The test
  doubles, the Test Explorer of VS Code and the tool of `rapt agent` follow, one pull request each.
- **Decision**:
  - `rapt test <src> [--filter text] [--json]` runs the test classes (`FOR TESTING`) of the test
    includes (`.clas.testclasses.abap`) and the global test classes. Exit code 0: they all pass, or
    there is none (a message says how to write one); 1: a test failed or ended in error, the
    sources do not compile, or `--filter` finds nothing.
  - The production code (`rapt build`, `rapt dev`, `rapt check`) is generated without the tests, as
    on SAP: `CLASS ltc DEFINITION DEFERRED FOR TESTING` and the test classes among the `FRIENDS` of
    a handler class are left out. An error in a test class is reported by `rapt test`.
  - The tests run in a process of their own, in `.rapt/test`, on an empty PostgreSQL in memory
    (PGlite) with the schema and the seed data of the project and of its components (D159), never on
    `DATABASE_URL`; the user is the one of `rapt dev` (`DEV_USER`, `DEV_ROLES`…).
  - Each test class runs in a database transaction, rolled back at its end; the changes of a test
    method are undone after its `teardown`, those of `class_setup` stay for all of them. In a test,
    `COMMIT ENTITIES`, `ROLLBACK ENTITIES`, `COMMIT WORK` and `ROLLBACK WORK` end a LUW as often as
    the test wants (savepoints); a commit that fails keeps the transactional buffer. What follows a
    commit (bgPF, events, e-mails, jobs) does not start. A test class may write the database (ABAP
    SQL), which ABP007 refuses elsewhere.
  - `cl_abap_unit_assert`, `if_abap_unit_constant` and `if_constraint` are ours, written from the
    SAP documentation. An assertion that fails ends the test (`quit`), and `CATCH cx_root` does not
    catch it. The report gives the first line of the statement in the ABAP source, the values, and
    the first differences of structures and tables; an exception is reported where it was raised.
  - The source maps of the transpiler give the lines; only `rapt test` writes them.
  - **Determinations on modify for EML consumers** (a fix the first test found): they ran at the
    end of an OData request only. They now also run at the end of a `MODIFY ENTITIES` made outside
    the handlers of the business object: a background operation, a job, an event handler, a test.
    Their `failed` and `reported` are those of the statement. Within a handler, they still run
    with the request (D21).
- **Why**: a process of its own keeps the static attributes and the output of the tests away from
  the command. Rolling back is faster than a new database per test, and gives each one the same
  data. Assumed until round 3 settles it: the rollback after each test method, `teardown` after a
  `setup` that fails, `assert_text_matches` on the whole text.
- **Limits**: [KNOWN_GAPS.md](../KNOWN_GAPS.md#abap-unit-d185-d186-d194).
- **Tests**: `runtime/test/unit.test.ts` (the variant `unit` of the fixture, also run on the trial
  in round 3; the LUWs, the fixture, `quit`); `compiler/test/unit-tests.test.ts` (the classes
  found, the production code without them, the command, the lines, a component);
  `runtime/test/background.test.ts` (a determination on modify in a background operation).

## D186 — ABAP Unit, step 2: the test doubles of the database

- **Context**: code that reads the database is tested on SAP with `cl_osql_test_environment` (ABAP
  SQL) and `cl_cds_test_environment` (CDS, EML), both released for ABAP Cloud. The templates of ADT
  and the RAP tutorials of SAP use them. Step 2 of B4 ([ROAD_TO_1.0.md](ROAD_TO_1.0.md)), after D185.
- **Decision**:
  - A double is a real, empty table with the columns and the key of the table or CDS entity (no
    foreign key), in a PostgreSQL schema of its environment (`rapt_double_<n>`), made in the
    transaction of the test class: nothing is left of it after the class.
  - `cl_osql_test_environment=>create( )`: the ABAP SQL (reads and writes) on the names of
    `i_dependency_list` goes to the doubles. A CDS entity that reads a doubled table still reads
    the table: only the names written in ABAP are redirected.
  - `cl_cds_test_environment=>create( )`: the entity under test is a copy of its view over the
    doubles: of its first-level data sources (unit test), of `i_dependency_list` (hierarchy test:
    the views between them and the entity stay), and with `i_select_base_dependencies` of the base
    tables the list does not cover. `test_associations` also doubles the targets of the
    associations. ABAP SQL on a dependency itself goes to its double after
    `enable_double_redirection( )`, which `create_for_multiple_cds( )` includes.
  - EML follows the same names: the managed runtime reads the CDS entity of the BO and writes its
    persistent and draft tables, so `READ ENTITIES` sees the doubles of the entity under test, and
    `COMMIT ENTITIES` writes the double of the table when it is redirected.
  - The newest environment that doubles a name wins; `destroy( )` gives the data back.
  - The test data stay after `ROLLBACK ENTITIES`, `ROLLBACK WORK` and the end of a test method, until
    `clear_doubles( )`; what the code under test wrote is undone as the rest (D185).
  - `insert_test_data( )` finds the double from the line type of the table; a type of the program
    for a table (`TYPES ty TYPE ztable`) by its components. A wrong name, a double that does not
    exist or a duplicate key ends the test in error, with the names.
- **Why**: real tables keep the semantics of the SQL (joins, aggregates, types, keys) that a
  mocked answer would lose, and PostgreSQL undoes their creation with the transaction. The views are
  copied from the catalog of the database (`pg_get_viewdef`), so the doubles need no second
  generator. The operations of the environments are done again after a rollback to a savepoint,
  as the rollback undoes them too.
- **Assumed** until round 3 settles it: the test data after the end of a method, a view over a table
  doubled for ABAP SQL, the EML without redirection.
- **Limits**: [KNOWN_GAPS.md](../KNOWN_GAPS.md#abap-unit-d185-d186-d194).
- **Tests**: `runtime/test/test-doubles.test.ts` (the variant `doubles` of the fixture, also run on
  the trial in round 3; line types, writes, rollbacks, hierarchies, the template of the RAP
  tutorials, the errors); `compiler/test/unit-tests.test.ts` (an entity of a component).

## D187 — The actions of the header of an object page while a draft is edited

- **Context**: D175 hid the actions of the header of an object page in edit mode, and said that
  SAP Fiori elements does so. Nothing confirms it for an object with draft, and three facts say the
  opposite. The recording of the preview of SAP Fiori elements on the trial (`trial-action-har`)
  has an action called on a draft, `Travel(…,IsActiveEntity=false)/….acceptTravel`, from the object
  page in edit mode. The SAPUI5 documentation of the extension points gives a header action
  enabled with `{= ${ui>/editMode} === 'Editable'}`, which would be pointless if it were hidden.
  The guides leave the hiding to `UI.Hidden`. Showing them brought out two defects in the runtime:
  - the `__OperationControl` of a draft was `false` for every action: the instance feature control
    of the actions was not computed on a draft, although the action called on it ran (D81);
  - a read-only field that an action changed in a draft (`acceptTravel` sets `OverallStatus`) was
    lost at the activation, which copied only the fields a consumer may write.
- **Decision**:
  - with draft, the actions of the application and the custom actions (D126) of the header stay in
    edit mode, also in a new draft. They run on the draft: the pending changes of the fields are
    sent first, the page stays in edit mode, and the active instance changes with *Save*. Without
    draft they are still hidden: the changes are only in the browser until they are saved.
    *Edit*, *Delete* and intent-based navigation, which leaves the page, are still hidden.
  - the `__OperationControl` of a draft is computed on the draft, as its `__FieldControl` (D173):
    the handler of the instance features reads it with `%is_draft`, the global features and the
    authorizations apply. `Edit` is `false`: it is for the active instance. In a list report, the
    own drafts of the user take part in the actions of the toolbar in the same way.
  - the activation copies every field of the draft that is stored in the draft table, the
    read-only ones too, except the administrative fields the runtime sets (`@Semantics.user.*`,
    `@Semantics.systemDateTime.*`). A consumer cannot change a read-only field in a draft, so
    its value comes from the logic of the business object.
- **Why**: SAP behavior first: in RAP an action runs on the instance it is called for, draft or
  active, and the activation replaces the active data with the draft. SAP documents neither the
  visibility in edit mode nor the read-only fields in so many words: round 3 asks (step 5c).
- **Tests**: `runtime/test/ui-draft.test.ts` (*Accept Travel* pressed right after a change of the
  description, in edit mode: the draft is accepted, the active travel is open until *Save*);
  `runtime/test/draft-field-features.test.ts` (the `__OperationControl` of a draft follows its
  values); `runtime/test/ui.test.ts` (without draft, hidden while a travel is created).

## D188 — The end of the lock of a draft, and the total ETag

- **Context**: the lock of a draft had no end for the changes that do not go through *Edit*: a
  Web API, the EML of another business object (D158) and a direct change were refused as long as the
  draft existed. A draft left open blocked the active instance for days. And when another user took
  the instance over after 15 minutes (D54), nothing compared the draft with the active instance.
  SAP describes two phases (SAP Help, *Pessimistic Concurrency Control (Locking)*, *Total ETag*,
  *Draft Runtime*; ABAP keyword documentation, `BDL - draft action`):
  - the exclusive lock *remains for a determined time, even if the ABAP session terminates*;
  - then the optimistic phase, in which the active instance may be *changed directly without using
    the draft*, which *invalidates the draft document*; `Resume`, *executed automatically whenever
    there is a modification on a draft instance whose exclusive lock has expired*, locks the active
    instance again and compares the total ETags: *only if the values coincide can the draft be
    resumed*.
- **Decision**:
  - **Lock** (`DRAFT_LOCK_MINUTES`, 15 minutes after the last change of the draft): after it, the
    active instance can be changed and deleted, whatever the way in (`checkNotLocked` of the OData
    layer, the lock of the lock master in the RAP transaction).
  - **Total ETag**: the field of `lock master total etag` is in the model (`totalEtag`); a BDEF
    without one, which SAP refuses, uses its `lastChangedAt` field. `Edit` keeps its value in the
    column `TotalETag` of `rapt_draft_admin`: the field of the draft itself changes with the draft
    when it is the ETag master too. A change of a child changes the total ETag of the root, when it
    is the `@Semantics.systemDateTime.lastChangedAt` field, which the runtime fills.
  - **Resume**, called by the user or implicitly by a change of the draft, an action on it,
    `Prepare` and `Activate`: locks the active instance (`FOR UPDATE NOWAIT`), then refuses a draft
    whose active instance was changed or deleted: `409`, `DRAFT_OUTDATED`. Such a draft can only be
    discarded. `Edit` with `PreserveChanges` false replaces it by a new draft; with
    `PreserveChanges` true it answers `409` as for any draft of the user.
    A user who joins a collaborative draft (D59) with `Edit` resumes it in the same way: a draft
    whose active instance changed is replaced by a new one.
  - `Edit` also takes the lock of the active instance before it copies it: a change under way in
    another transaction is no longer lost by the activation.
  - **Administrative data**: `InProcessByUser` (and its description) is empty once the lock has
    expired: the lists of SAP Fiori elements tell *Locked by Another User* from *Unsaved Changes by
    Another User* with it. The generated UI has both in *Editing Status*, and the marker
    *Unsaved Changes by …* beside *Locked by …*.
- **Why**: the rule of SAP. Without the end of the lock, one forgotten draft stops the processes
  that change the object; without the total ETag, resuming it would overwrite their changes.
- **Migration**: the column is added by the migration of the schema (nullable). A draft made before
  has no value: it is resumed without the comparison.
- **To confirm on the trial** (round 3): the status and the message of an outdated draft.
- **Tests**: `runtime/test/draft-lock.test.ts` (Web API, UI service, actions, a child, a deletion,
  a new draft, the lists), `runtime/test/bo-interface-drafts.test.ts` (EML of another component),
  `runtime/test/draft-collaborative.test.ts` (joining an expired draft).

## D189 — The end of a collaborative draft, for its other users

- **Context**: every user of a collaborative draft can save or discard it (D59). The object page of
  the others read the draft again every 5 seconds, did not find it any more, and stayed in edit
  mode with an empty form. The message of an invitation was also in English in every language.
- **Decision**:
  - The page first asks whether the draft still exists. When another user saved or discarded it,
    the page leaves the edit mode: it shows the active instance, or the list when there is none (a
    new draft that was discarded), and a message box says that another user ended the draft. What
    was typed since the last answer of the server is lost with the draft.
  - The message does not tell a save from a discard: the draft leaves no trace to tell them apart.
  - The refresh stops while the user saves or discards the draft, and starts again when that fails.
- **Why**: the draft belongs to all its users, so it ends for all of them. SAP documents that the
  users see the updates of each other in real time, not what the page of the others shows at the
  end of the draft: round 3 asks (step 5d), with the right to join a draft without an invitation.
- **Tests**: `runtime/test/draft-collaborative.test.ts` (browser: a draft saved by another user, a
  new draft discarded by another user).

## D190 — Versioned migrations of the runtime tables

- **Context**: 1.0 promises that a project runs with any later 1.x on the same database without a
  manual step ([ROAD_TO_1.0.md](ROAD_TO_1.0.md), A2). The tables of `db/schema.sql` (business
  objects, drafts, framework tables) are adjusted by comparison (D140). The tables outside it (ABAP
  user names, identity provider, UI variants, refresh tokens) were created at their first use by
  `CREATE TABLE IF NOT EXISTS` and `ADD COLUMN IF NOT EXISTS`, which only add. Neither can rename a
  column or convert its values.
- **Decision**:
  - The changes of the runtime tables are numbered migrations (`runtime/src/db/runtime-tables.ts`).
    `rapt_schema_version` (version, description, time) keeps those that ran in the schema of the
    application. Migration 1 creates the tables as they are in 0.12, and is idempotent: it takes
    over a database written before it.
  - They run at the start, in the transaction of the schema (D140) and before the comparison: a
    migration may also prepare a framework table of `db/schema.sql` (`rapt_draft_*`…), so that a
    renamed column is not seen as a loss of data. All of them run, or none. Applications started
    together on one schema wait for each other (advisory lock).
  - Where no schema is applied (the identity provider of the launchpad, `SCHEMA=skip`), they run at
    the first use of a runtime table, as its creation did. Nothing is written on a database up to
    date: its user needs no right to create tables.
  - A database that a later version migrated stops the start with a message that says what to do;
    `SCHEMA=skip` starts anyway. Most versions add no migration: going back is then possible.
  - `rapt_schema_version` describes the database, not its data: a backup leaves it out.
- **Why**: a number per change is the only way to run a change of data exactly once. The comparison
  of D140 stays for what follows the sources: it needs no list of versions.
- **Tests**: `runtime/test/upgrade.test.ts` starts the current version on the databases of
  `fixtures/databases` (the last release of a minor version, written by
  `scripts/database-snapshot.mjs` with the published packages): saved data, open draft, user views,
  password of the administrator. Also a renamed column, a failed migration, a later version.

## D191 — The format of the backups is a promise

- **Context**: a backup had a format version since D141, and a restore refused a later one. Nothing
  proved that a backup of an earlier release is still readable; the columns the database no longer
  has were lost without a word; and a backup did not say which runtime tables (D190) it copies.
- **Decision**:
  - A later 1.x restores the backups of every earlier version. The format is `rapt-backup`,
    version 1. A field added to the header does not change it.
  - The header has `runtimeTables`, the version of D190. A backup with a later format or later
    runtime tables is refused before anything changes, with what to do; so is a damaged header.
  - The columns of the backup that the database does not have are named after the restore, as the
    tables are.
  - A migration of D190 that renames a column or converts its values must do the same for the rows
    of an older backup. No migration does so yet: the first one brings the code.
- **Why**: a backup is read long after the version that wrote it. A restore that loses something
  must say it.
- **Tests**: `runtime/test/upgrade.test.ts` restores the backups of released versions
  (`fixtures/databases/<version>.jsonl.gz`) and compares them with the database they come from;
  `runtime/test/backup.test.ts` (later versions, damaged header, lost columns).

## D192 — Deprecation and supported platforms

- **Context**: 1.0 needs to say how an entry of the public contract (D184) goes away, and on which
  versions of Node.js and PostgreSQL it holds (A4 of [ROAD_TO_1.0.md](ROAD_TO_1.0.md)). The packages
  asked for Node.js 22 or later and the guide for PostgreSQL 14 or later, but the CI tested one
  version of each.
- **Decision**:
  - The policy is in [PUBLIC_API.md](PUBLIC_API.md): deprecated in a minor version with a warning,
    removed in a major version only.
  - A setting of a project file is deprecated in its JSON schema (`"deprecated": true`, a standard
    keyword that editors show). `rapt check` reports it with its line (CFG004, LPD018); the file
    stays valid. An environment variable is listed in `DEPRECATED_VARIABLES`, and the start logs it.
    Nothing is deprecated today.
  - Supported: Node.js 22, 24 and 26 (the LTS versions in support), PostgreSQL 15 to 19 (the
    versions in support; 14 ended in November 2026). The job `platforms` of the CI runs the tests on
    each of them, without the browser tests, which do not depend on the server.
  - The start names a version outside the lists in its log, and goes on.
- **Why**: a refusal would stop an application the day its host upgrades PostgreSQL, although it
  most likely works. Every pair of versions would be 15 jobs; each version once finds what breaks
  with it.
- **Tests**: `runtime/test/support.test.ts` (the notes; the lists against the CI and the README),
  `compiler/test/json-schema.test.ts` (a deprecated setting).

## D193 — The conformance indicators, compared in the CI

- **Context**: the comparisons with SAP BAIP (the `$metadata`, the recorded scenarios, the sources
  it must refuse) each have their test, but updating a snapshot was enough to accept a new
  difference, and nobody could say whether the distance shrinks (B2 of
  [ROAD_TO_1.0.md](ROAD_TO_1.0.md), provisional D100 of the roadmap).
- **Decision**:
  - `pnpm conformance` writes `conformance/report.json`: the verdicts of the negative cases, the
    counts of `metadata-diff.md`, the protocol cases. A test keeps the file up to date.
  - The CI of a pull request compares it with the report of `main` and fails when an indicator goes
    back. `conformance/accepted.json` accepts one change of one indicator, with its reason.
  - The known gaps are counted per section and printed, neither recorded nor checked.
  - After a round trip to another release, its `$metadata` starts a new reference.
- **Why**: the report reads files that other tests keep true (the snapshot of the comparison, the
  cases marked `fails`), so it takes no time and needs no build. A CI that refuses one more known gap
  would teach us to stop writing them down; recorded, two pull requests that each add one would
  merge into a wrong count.
- **Limits**: one case of 13 has its verdict of SAP; round 3 settles the others and gives the results
  of ABAP Unit, which are not counted yet.
- **Tests**: `scripts/lib/conformance.test.mjs`.

## D194 — ABAP Unit, step 3: the RAP BO test doubles

- **Context**: a class that calls another business object with EML is tested on ABAP Cloud with the
  RAP BO Test Double Framework (`cl_botd_*`), without the behavior pool, the checks and the data of
  that object. After D185 and D186 it was the last test double released by SAP for RAP that
  `rapt test` did not have.
- **Decision**:
  - Clean-room classes, written from the documentation and the public signatures of SAP, in the test
    classes only: `cl_botd_txbufdbl_bo_test_env` (a double with a transactional buffer) and
    `cl_botd_mockemlapi_bo_test_env` with `cl_botd_mockemlapi_bldrfactory` (configured responses).
  - The ABAP objects are empty; the kernel keeps what each of them stands for
    (`runtime/src/abap/bo-doubles.ts`). `MODIFY ENTITIES` and `READ ENTITIES` ask it for a double
    before the business object. A business object has one double at a time; the double of a BO
    interface (D160) is the one of its business object.
  - **Buffer**: creates (also by association), updates, deletes with their children, and reads, in
    memory. No determination, validation, authorization or administrative field. The static field
    control stays, as SAP documents it: the fields handler sets the read-only fields. A response
    configured for an instance (`when_input`, `then_set_output`) replaces the operation when it
    fails, and completes it otherwise. `insert_test_data` is for an internal create. Drafts need
    `handle_draft`. An action is an error that names the other double.
  - **Mock**: the whole statement is compared: `when_input` (all of it), `when_partial_input` (at
    least that), `ignore_input`, in this order; `then_set_output` in sequence, `for_times`; `verify`
    counts the calls and fails the test.
- **Why**: a test written here must run on SAP with the same names, types and results. Where SAP is
  silent, the test classes of the variant `bodoubles` ask the question on a system (round 3).
- **Assumptions**, until round 3: the buffer stays after `COMMIT ENTITIES` and `ROLLBACK ENTITIES`,
  until `clear_doubles( )`; managed numbering gives a UUID when the fields handler does not; the same
  key twice is a `conflict`; the children of a missing parent fail with `dependency`; a statement
  without a configuration gives empty responses; the last output repeats unless `for_times` limits
  it; a field without `%control` is compared by its value, for the reads by the key only; the order
  of the instances counts.
- **Tests**: `fixtures/variants/bodoubles` (run by `runtime/test/bo-doubles.test.ts`, to compare
  with SAP), `runtime/test/bo-doubles-cases.test.ts` (drafts, BO interface, late numbering, handler
  methods, the messages of the mistakes).

## D195 — ABAP Unit in the Testing view of VS Code and in `rapt agent`

- **Context**: `rapt test` (D185) runs in a terminal. In ADT the tests are a view: the classes and
  their methods, a run of one of them, the failed assertion a click away (B4 of
  [ROAD_TO_1.0.md](ROAD_TO_1.0.md)).
- **Decision**:
  - `rapt test --list` gives the test classes and their methods with their places, read from the
    sources: nothing is generated and nothing runs. A test include with a syntax error is reported
    (ABP004) and its classes are missing. With `--json`: `classes`.
  - `--filter` may be given several times: a test runs when its name contains one of the texts.
  - The extension uses the Testing API of VS Code with these two commands, and compiles nothing
    itself, as for the rest. The tests are listed when VS Code asks for them, then again after a
    change of a class. The errors of the test classes are in the Problems panel under `rapt test`,
    since `rapt check` leaves the test classes out.
  - The runs of one project follow one another: they generate into the same folder. Stopping a run
    stops the tests.
  - The tool `rapt_test` of `rapt agent` runs the tests for an AI agent: the totals, and only the
    tests that did not pass, with their values and lines.
- **Why**: a list read without compiling is fast enough to follow each save, and shows the tests of
  a project that does not compile yet.
- **Limits**: no debugging (D97 of the roadmap) and no coverage.
- **Tests**: `compiler/test/unit-tests.test.ts` (`--list`, several filters),
  `compiler/test/agent.test.ts` (`rapt_test`), `vscode/test/tests.test.ts` (the view, with a double of the API of VS Code and the real command).

## D196 — Triage of the known gaps for 1.x

- **Context**: B3 of [ROAD_TO_1.0.md](ROAD_TO_1.0.md). [KNOWN_GAPS.md](../KNOWN_GAPS.md) said what
  is missing, not what 1.x does with it.
- **Decision** (proposed; the maintainer decides each status):
  - Every line has a status for 1.x: accepted, planned (with its phase of the roadmap), decided by
    the SAP trial, to do before 1.0, or solved. A test refuses a line without one.
  - **Before 1.0** only what would change the payload or the data of a running application later:
    ISOLA and CUNIT, `DraftUUID` in the `$metadata`, the drafts nobody resumes.
  - The amounts of a currency without two decimals (JPY) are stored as given, for all of 1.x: the
    shift of SAP (TCURX) would change stored amounts; it can only come as an option.
  - What was dropped in silence is refused now, since a new error after 1.0 would break a build: a
    CDS table function and an `extend view entity` are an error CDS002 even when nothing uses them
    (the extension also took the place of the view it extends); an external entity is a warning.
- **Why**: a gap is a promise too: a user of 1.0 must know which ones stay.
- **Tests**: `scripts/lib/conformance.test.mjs` (the statuses), `compiler/test/ir.test.ts`.

## D197 — Security review before 1.0

- **Context**: C1 of [ROAD_TO_1.0.md](ROAD_TO_1.0.md). The built-in identity provider, `/mcp`, the
  proxy of the launchpad, the sessions, the Web APIs and the attachments face the Internet. Each
  was read, and each suspicion tried on an application of the tests.
- **Fixed**:
  - `/mcp` did not check the business catalogs of the service (D139), only the authorizations of
    the entities: it now offers no tool, and runs none, for a user whom OData refuses.
  - A key given to a tool could go beyond its predicate and reach an operation that
    `rapt/mcp.json` leaves out, with the authorizations of the user. A key is a value of its type,
    and is encoded.
  - The sign-in was asked by the text of the URL, and the router also accepts a path written with
    escapes: such a request failed (500) for want of a user. It is asked by the route now.
  - The cookie of a login in progress, which everybody gets, had the signature of a session: it
    made a session without a user. The login, the CSRF tokens and the sessions have a key each,
    derived from `SESSION_SECRET`, and a session needs its user. The open sessions stay.
  - After the login, `/\host` and `/.//host` led to another site: the page to come back to is read
    as a browser reads it.
  - `..` in a path of the launchpad could leave the URL of an application for another path of its
    server.
  - A cookie of another application that is not percent-encoded refused every request.
  - The unexpected errors showed their message (tables, addresses): it goes to the log.
- **Hardened**:
  - A refresh token used again 30 seconds or more after its use ends every token of its login (RFC
    9700 §4.14.2): the used tokens are kept until they expire (migration 2 of the runtime tables,
    D190). Sooner it is only refused: a client repeats a request whose answer was lost.
  - Two passwords are checked at a time, 20 wait, the others get 503; a password has 256
    characters at most; the requests before the sign-in have 64 KB at most; `/mcp` checks the token
    before it reads the body. A lock set by parallel attempts holds for all of them.
  - The browser of an application (`rapt-app`) is sent to `/auth/callback` only (RFC 9700 §2.1).
  - `X-Content-Type-Options` on every answer; with sign-in, the pages are framed by their own
    origin only.
  - A server whose `PUBLIC_URL` is an `https` address does not start without `AUTH_MODE`: the
    default is no sign-in, for the development; nor with the `SESSION_SECRET` of the generated
    examples, with which anybody could sign a session. The start warns of `AUTH_MODE=none` on such an
    address, and of a missing `OIDC_AUDIENCE`.
- **Left**: under *Security* in [KNOWN_GAPS.md](../KNOWN_GAPS.md): no limit per address, no
  revocation of a session, no `__Host-` cookies.
- **Checked, nothing to change**: the values of a request are parameters of the SQL; the attachments
  a browser would run are downloaded, in a sandbox; the files of the UI stay in their folder; the
  tokens (signature, issuer, `*` never a role); the redirect URIs of the clients that register
  themselves; the CSRF tokens; no known vulnerability in the dependencies (`pnpm audit --prod`).
- **Limits of the review**: it was done by reading and by tests, by the assistant that wrote much of
  the code: not an audit by somebody else, nor a penetration test.
- **Tests**: `runtime/test/security.test.ts`, `identity.test.ts`, `mcp.test.ts`.

## D198 — The tutorial followed from a clean machine

- **Context**: C2 of [ROAD_TO_1.0.md](ROAD_TO_1.0.md). The tests run `rapt` from the repository,
  where every dependency is there; the release installs the packed packages and builds one fixture.
  Nothing followed the [tutorial](TUTORIAL.md), the first thing a user does.
- **Decision**: `pnpm clean-machine` (`scripts/clean-machine.mjs`) follows steps 1 to 7 in an empty
  folder with an empty home, and the CI runs it at each change: install, `rapt new`, `rapt dev` and
  its change of a field (the customers kept), `rapt check` and `rapt abapgit`, `rapt build`, the
  application on the embedded database, with docker compose and its own identity provider, then on
  PostgreSQL, an import and a backup. Through OData: a read, a creation, a change.
- **The documentation is the source**: the script refuses a command that the tutorial does not
  print, and takes the lines of the change from it. A command that changes in the code only, or in
  the tutorial only, fails.
- **The packages of the commit**: a small registry on the machine serves the four packages, packed
  as for npm, for the scope `@open-rap` only; the command stays `npm install -g @open-rap/cli` and
  the other packages come from npm. `--published` follows the tutorial with the version on npm.
- **Result**: the tutorial was right; only the size of the example backup is brought up to date.
- **Limits**: the sign-in is followed to the page that asks for the password (`identity.test.ts`
  goes on from there); the VS Code extension and step 8 (SAP) are not followed.
- **Tests**: `scripts/lib/tutorial.test.mjs`, the job `clean-machine` of the CI.

## D199 — `DraftUUID` is no property of a draft entity

- **Context**: *Before 1.0* of the triage (D196). The entities of a draft business object had a
  property `DraftUUID` in the `$metadata` and the payloads. SAP BAIP has none: the identifier of a
  draft is in `DraftAdministrativeData` only (trial 2611,
  [metadata-diff.md](../conformance/btp/2611/metadata-diff.md)). A client that reads it here fails on SAP.
- **Decision**: the element stays in the model with the mark `internal`: a column of the draft
  tables and views, read to join `DraftAdministrativeData`. It is no property: neither in the
  `$metadata`, the payloads and the tools of `/mcp`, nor accepted in `$select`, `$filter` and `$orderby` (400).
- **Migration**: a client that reads it takes `DraftAdministrativeData/DraftUUID`, as on SAP. The
  data does not change.
- **Conformance**: 8 differences less with the `$metadata` of the trial (141 → 133). The others
  are accepted for 1.x: none is a property that a client reads.
- **Tests**: `runtime/test/draft.test.ts`, `draft-collaborative.test.ts` (the users of the draft
  in the browser), `compiler/test/conformance.test.ts`.

## D200 — A draft not changed for 28 days is discarded

- **Context**: *Before 1.0* of the triage (D196). A draft lived until somebody saved or discarded
  it: the drafts of closed browsers stayed in the lists and in the draft tables for ever.
- **Decision**: a draft whose last change is 28 days old is discarded with the drafts of its
  compositions, its messages and its users (`runtime/src/rap/old-drafts.ts`), at the start of the
  application and once a day. No setting. The active instances are never touched; no
  determination nor handler runs, as for `Discard`.
- **Which drafts**: those of the business objects of the application, by the root entity in
  `rapt_draft_admin`. The drafts of a component (D160) are discarded by its own application; those
  of a business object the application no longer has are left alone.
- **Several instances** of the application: the administrative row is locked first
  (`FOR UPDATE SKIP LOCKED`), so a draft being resumed at that moment stays.
- **To confirm on SAP**: 28 days is not in the ABAP keyword documentation (question and step 3i of
  `conformance/btp/round-3.md`).
- **Upgrade**: the first start of this version discards the drafts already older than 28 days, and
  writes their number to the log.
- **Tests**: `runtime/test/draft-lifetime.test.ts`.

## D201 — *Clear* in the filter dialog of a phone

- **Context**: `showClearButton` (D174) shows *Clear* in the filter bar. On a phone, the filter
  fields are in a dialog (D178) and the button was hidden with *Go*, but the dialog had no *Clear*:
  the setting did nothing, and each filter had to be emptied by hand.
- **Decision**: with `showClearButton`, the dialog has *Clear* in its toolbar, before *Adapt
  Filters*. It does what the button of the filter bar does: every filter, the search and the
  *Editing Status* are emptied. The dialog stays open. Without the setting, no button, as on a
  desktop.
- **Why**: the setting of the manifest of SAP Fiori elements is not limited to a desktop in its
  documentation (*Adapting the Filter Bar*). That documentation does not say where the button is
  on a phone: the dialog is the choice of Open RAP, next to the fields it empties.
- **Tests**: `runtime/test/ui-phone.test.ts` (no *Clear* by default; with the setting, a filter
  applied then cleared from the dialog).

## D202 — The instance feature control of a creation in a draft

- **Context**: `association _Child { create ( features : instance ); }` was not applied in a draft.
  `__CreateByAssociationControl` of a draft was always `true`, and the creation of a child in the
  draft did not ask the handler. Two defects followed.
  - A business configuration limited to one row (`%assoc-_Contact` disabled once there is a row)
    took a second row in the draft. Only *Save* refused it (`409`), and the user had to find out
    which row to delete.
  - The activation asked the handler on the active instance it had just changed: a booking added to
    the draft of an open travel, then *Accept Travel* in the draft, made *Save* fail when an
    accepted travel takes no more bookings.
- **Decision**: as for the fields (D173, D182) and the actions (D187):
  - the `__CreateByAssociationControl` of a draft is computed by the handler on the draft: it reads
    the children of the draft, created and deleted ones included;
  - a creation it disables is refused in the draft (`409`, *The creation of … is not possible for
    …*), also for the children given inline (deep insert);
  - the activation applies the children of the draft without asking again. A creation on an active
    instance (EML, a Web API, a BO without draft) is still checked;
  - only the feature control counts in the draft. The authorization of a creation by association is
    that of an update of the parent (D85), which `Edit` or the creation of the draft asked for.
- **UI**: *Create* of a child table is disabled when the control says so, as SAP Fiori elements does
  with `Insertable` (*Adding Actions to Tables*: the *enablement* of the *Create* button). It
  follows the rows created and deleted in the draft without a reload of the page.
- **Upgrade**: a draft that has a row too many since before this version is activated with it. The
  row is then deleted in the application.
- **To confirm on SAP**: the activation (question and step 5b of `conformance/btp/round-3.md`,
  variant `featuresdraft`).
- **Tests**: `runtime/test/draft-create-features.test.ts` (a configuration of one row, in the
  service and in the browser; the variant `featuresdraft`; a new draft with its bookings inline).

## D203 — Every property that is not hidden is a filter field

- **Context**: the filter fields of a list report were its selection fields and its columns. An
  intent parameter (D128) or the `parameters` of a tile on another property, shown on the object
  page only for example, was ignored without a message: the tile opened the list unfiltered.
- **SAP**: *Adapting the Filter Bar* (SAP Fiori elements for OData V4) says that the filter bar shows
  the selection fields and that the fields available for adaptation are all direct simple properties
  of the entity type. *Navigation to an App (Inbound Navigation)* says that an incoming value of a
  filter field not yet seen in the filter bar brings it into the visible area.
- **Decision**:
  - *Adapt Filters* offers the selection fields, the columns, then the other elements of the entity
    in their order. Left out: `@UI.hidden` (unless it is a column or a selection field),
    `@Consumption.filter.hidden` (`UI.HiddenFilter`, also for a column and a selection field, which
    was not applied before), attachments (D133) and binary values. The filter bar still shows the
    selection fields only;
  - a parameter of the intent on one of them fills it and shows it, as for a column;
  - a parameter that is no filter field is still ignored, but no longer silently: the warning
    LPD019 for the `parameters` of a tile when the application of the tile is known with its
    sources, and a warning in the log of UI5 (`?sap-ui-log-level=WARNING`). Not an error: the
    navigation between applications (D132) gives every property read for the context, and the target
    is not meant to know them all;
  - `@Consumption.filter.defaultValue` and `mandatory` now apply to these fields too. A mandatory
    filter is always shown: hidden, it stopped the list with no field to fill in.
- **Cost**: the view has a control per filter field. The values of a fixed value list (D177) are
  read once its field is shown, so that a field nobody uses sends no request.
- **Navigation between applications (D132)**: when the context does not identify one instance of the
  target, more of its properties can now filter the target list, as on SAP, where every incoming
  value of a filter field is applied.
- **Upgrade**: a saved variant is not changed. A list whose entity has a default value or a
  mandatory filter on a property that was neither a column nor a selection field now applies it.
- **Tests**: `compiler/test/intent-parameters.test.ts`, `runtime/test/ui-filter-fields.test.ts`.

## D204 — SELECT DISTINCT of view entities

- **Context**: `define view entity … as select distinct from …` was compiled without its `DISTINCT`:
  the view returned the duplicates, without a message. In the same way, a view with `EXCEPT` or
  `INTERSECT` was compiled as its first SELECT only.
- **SAP**: the ABAP keyword documentation (`SELECT` of CDS view entities) says that `DISTINCT`
  removes the duplicates from the result set, that all columns are considered and not just the key
  fields, and that the elements cannot have the type `STRING` or `RAWSTRING` (among others that Open
  RAP does not have).
- **Decision**:
  - the PostgreSQL view is `SELECT DISTINCT …`; each branch of a union has its own `DISTINCT`;
  - an element of type `STRING` or `RAWSTRING`: CDS022;
  - `EXCEPT` and `INTERSECT` are CDS002 until they are supported, instead of a wrong result.
- **Upgrade**: the view of an application that has a `SELECT DISTINCT` is created again and returns
  fewer rows. An application with `EXCEPT` or `INTERSECT` no longer builds.
- **Tests**: `compiler/test/ir.test.ts`, `runtime/test/cds-unions.test.ts`.

## D205 — The conditions of a filter on a phone

- **Context**: on a phone, the value help of a filter field (D68) opened as a small floating dialog
  laid out for a desktop: the operator took nearly the whole line, the input next to it was a few
  letters wide or cut by the edge of the screen, with the remove button out of reach.
- **SAP**: the value help of SAP Fiori elements for OData V4 (`sap.ui.mdc`, of which OpenUI5 has the
  sources) stretches its dialog on a phone; on a small screen, *Define Conditions* has the operator
  and the remove button on a line, then each value on a line of its own.
- **Decision**: on a phone (`sap.ui.Device.system.phone`), the dialog takes the whole screen, the
  operator and the remove button share a line, the values are below, as wide as the operator, one per
  line (*between* has two). The title of the selected items wraps instead of being cut. A desktop and
  a tablet keep their layout.
- **Not changed**: the dialogs of the parameters of an action and of the export have one field
  per line and fit a phone as they are.
- **Tests**: `runtime/test/ui-phone.test.ts` (a phone 360 pixels wide: the size of the dialog, the
  places of the controls with one and two values, a condition applied, a field with a value help).

## D206 — Early numbering in a draft

- **Context**: in a draft BO with `early numbering`, the creation of a draft was refused with *the
  key is required*: the `FOR NUMBERING` handlers ran for a direct creation only (OData without draft,
  EML), not for a new draft, a child added to a draft nor the children of a deep insert.
- **SAP**: *Implementing Early Unmanaged Numbering* (ABAP RESTful Application Programming Model) says
  that with draft the method is called twice, when the draft is created and in the save sequence, and
  that its implementation must keep the key an instance already has. *Consuming Number Range Object
  Reuse Service* (SAP Extensibility Explorer) shows `%is_draft` on in the entities of the first call.
- **Decision**:
  - the creation of a draft calls the handler of the entity, and the creation of children in a draft
    the one by association, once for all the children of a deep insert under the same parent;
  - the handler runs in a transaction on the draft: `%is_draft` is on, and `READ ENTITIES` gives the
    draft tree, so that a handler can number the children after the ones the draft has;
  - what the handler fails refuses the creation with its messages, as for a direct creation;
  - the numbers it draws from a number range stay drawn, as the ones of the determinations (D208);
  - the activation calls the handlers again, with the keys of the draft (as before). The keys of the
    draft are kept even when the handler gives others.
- **Tests**: `runtime/test/draft-numbering.test.ts`.

## D207 — The field characteristics a projection BDEF adds, on the writes

- **Context**: `field ( readonly )` in a projection BDEF was in `$metadata` and in the generated UI,
  but the service still wrote the field: a `PATCH` sent by another client changed it, on the active
  instance and in a draft. `readonly : update`, `readonly : create` and `mandatory : create` were not
  applied either.
- **SAP**: *RAP – FieldCharacteristics, Projection BDEF* (ABAP keyword documentation): a projection
  BDEF inherits the characteristics of the base and can add `readonly`, `mandatory : create`,
  `readonly : update` and `suppress` to a field that has none in the base.
- **Decision**: the writes through a projection apply its characteristics together with the ones of
  the base, with the same outcome as in the base BDEF:
  - on an active instance, the value of a read-only field in a body is ignored (D25); in a draft it is
    refused with `400`, ignored in a `PUT`;
  - a missing `mandatory : create` field refuses the creation, and the activation of a new draft;
  - the logic of the BO (actions, determinations, EML on the base) is not concerned.
- **Upgrade**: an application whose projection makes a field read-only and whose clients wrote it
  through the service no longer can. Move the write to an action.
- **Tests**: `runtime/test/projection-field-access.test.ts`.

## D208 — A number is drawn once, also by the logic on a draft

- **Context**: what the logic of the BO does in the database on a draft is rolled back with its
  simulation (D81). The draw of a number (`cl_numberrange_runtime=>number_get`) was rolled back too,
  but the draft kept the number: with a determination on modify that draws it, two drafts open at the
  same time got the same number. Two instances of the server on one database could also draw the same
  number at the same time, with or without draft: the last number was read without a lock.
- **SAP**: `number_get` gives the next free number of the interval, to one caller only (*Getting
  Numbers from an Interval in RAP environment*, SAP BTP documentation).
- **Decision**:
  - after the rollback of the simulation, the numbers it drew are written again in the interval, in
    the transaction of the request;
  - the draws of one interval wait for each other, in all the instances of the server, until the
    transaction ends. A rollback to a savepoint releases the locks of the rows: a simulation holds the
    interval with a session advisory lock of PostgreSQL, released once its numbers are written;
  - a request that fails gives its numbers back, as before: nothing has them. A discarded draft
    leaves a gap.
- **Tests**: `runtime/test/draft-number-draws.test.ts` (on PostgreSQL, two instances that draw at the
  same time).

## D209 — A database connection that PostgreSQL closes

- **Context**: PostgreSQL closes connections: a restart, a failover, the idle limit of a pooler. The
  error of a connection that ran no statement had no listener, which ends a Node.js process: one idle
  connection closed stopped the whole server.
- **Decision**: the loss is written to the standard error output (`database connection lost: …`) and
  the process goes on. The pool drops the connection and opens another for the next request. A
  transaction that was open on the connection fails at its next statement and is not run again: the
  request answers with an error, as for any database error.
- **Tests**: `runtime/test/connection-loss.test.ts`.

## D210 — The text of a value in a drop-down list in edit mode

- **Context**: in edit mode, a field with a fixed value list (`@ObjectModel.resultSet.sizeCategory:
  #XS`, D56) showed its code, with the description only beside it in the open list, whatever its text
  arrangement. A field that reads "VAT 20 %" in display mode became an internal identifier once
  *Edit* was pressed.
- **SAP**: *Value Help as a Dropdown List* (SAP Fiori elements for OData V4): the drop-down list of a
  field with `@ObjectModel.text.element` and `@UI.textArrangement: #TEXT_ONLY` shows the text.
- **Decision**:
  - the items, and so the field, show the value as in display mode (D57): the text only, "Text (ID)",
    "ID (Text)". A field without `@ObjectModel.text.element`, or `#TEXT_SEPARATE`, keeps the value,
    with the description beside it in the list;
  - the description of a value is the `@ObjectModel.text.element` of the element in the entity of the
    value help, as in RAP; without it, the first text column as before. The filter bar (D177) uses
    the same;
  - a text entered in the field that is none of the values is an error of the field. The list had no
    value for it, so the field was emptied without a word.
- **Tests**: `runtime/test/ui-dropdown-text.test.ts`.

## D211 — The messages of a save that succeeds

- **Context**: a validation or an action can report a warning without `failed`: the save is done and
  the message is in `sap-messages`. The generated UI showed "Changes saved" only, and the warning was
  never seen. SAP Fiori elements shows the transition messages in a message dialog on the list report
  and on the object page in display mode, and the only message in a toast when it is a success (SAPUI5
  documentation, *Using Messages*).
- **Decision**:
  - After a save (with or without draft) and after an action, the transition messages other than
    errors are shown in a `MessageBox` of the highest severity, one line per message, with the toast of the
    save or of the action. The only message, a success, replaces the text of the toast.
  - While a draft is edited, the messages of an instance or of a field stay in the message popover
    of the footer; the others are in the dialog.
  - The save is not stopped: whether SAP refuses it with `412` under `Prefer: handling=strict` (the
    confirmation popup) is a question of `conformance/btp/round-2.md`, and stays in KNOWN_GAPS.
- **Tests**: `runtime/test/ui-save-messages.test.ts` (a warning after the save of a draft, the success
  of an action).

## D212 — HTTP services

- **Context**: a system calls the application without speaking OData: the webhook of a payment or cash
  register provider, a partner who posts a file. The application had no way to receive it, and a
  program in front of it had to translate the request.
- **SAP**: the HTTP service of ABAP Cloud (*New → HTTP Service* in ADT) names a handler class with
  `if_http_service_extension~handle_request`, which gets the request and the response. The class owns
  its transaction: `MODIFY ENTITIES`, then `COMMIT ENTITIES` (SAP Help Portal). The callers are business
  users, whose IAM apps list the service, or communication users with basic authentication or a client
  certificate. No access is anonymous.
- **Decision**:
  - the object `<name>.http.xml`: the format is not documented, so the handler is the class of the
    sources with `if_http_service_extension` (its own or inherited) that an element of the file
    names. HTTP001 for a file without one, HTTP002 for a class that is missing or is not a handler;
  - the path is `/sap/bc/http/sap/<name>` and all those below. The class sees the path below as
    `~path_info`, with the other pseudo header fields of the ICF, and the body as the bytes received,
    so that it can check a signature;
  - the request is an ABAP session: each `COMMIT ENTITIES` or `COMMIT WORK` is a database commit, and
    the next statement opens another LUW. A refused commit keeps its buffer until `ROLLBACK
    ENTITIES`. At the end, the ABAP SQL writes are committed, as the implicit database commit of
    SAP before the response, and the changes of business objects without `COMMIT ENTITIES` are lost,
    which the log says. An uncaught exception undoes the running LUW and answers `500` without its text;
  - the sign-in of the other services (a bearer token, or a session with a CSRF token), and the
    communication users of the environment with HTTP basic authentication, on the HTTP services only.
    The IAM apps name the service (D139). The class never sees the credentials;
  - **in the enhanced mode only** (HTTP004 in the standard mode), `http.services.<NAME>.public` of
    `rapt/config.json` opens a service to everybody: a webhook signs its requests and cannot sign in.
    It runs as one technical user with the roles of the setting (none by default), whatever
    credentials the caller sends. The requests per minute and the size of the body are limited, and
    the start lists the public services;
  - a launchpad forwards the HTTP services without a sign-in of its own: the application knows its
    communication users and its public services. Two applications with the same service are LPD005.
- **Why**: rule 1 of AGENTS.md for the class, its LUW and its callers. The access without sign-in
  departs from SAP, so it is a setting of the enhanced mode, named service by service, never a default.
- **Not decided by SAP's documentation**: the default status and content type, the pseudo header fields
  and the file of abapGit (round 3, step 9f).
- **Tests**: `compiler/test/http-services.test.ts` (the object, its diagnostics, the settings, `rapt
  generate http`); `runtime/test/http-services.test.ts` (the request and the response, the LUWs, the
  sign-in, the public access and its limits, the launchpad).

## D213 — The properties of a communication arrangement

- **Context**: the class of a public HTTP service (D212) checks the signature of each request, and had
  nowhere to take the key from: the ABAP code does not see the environment, and the credentials of
  the destinations stay in the kernel. A key in the code or in a table of the application is worse
  than no support.
- **SAP**: a communication scenario has additional properties, whose values the administrator gives
  in the communication arrangement. The code finds the arrangement with
  `cl_com_arrangement_factory=>create_instance( )->query_ca`, by scenario and by property, and reads
  `get_properties( )` (SAP Help Portal, *Service Consumption via Communication Arrangements*). The
  class is released for ABAP Cloud.
- **Decision**: the same classes, read only. An arrangement is a variable,
  `COMMUNICATION_ARRANGEMENT_<SCENARIO>`, a JSON object with a text or a list of texts for each
  property. One JSON object and not one variable for each property: the names of the scenarios and of
  the properties both contain `_`, so nothing would tell them apart. The variables are checked at the
  start; an error names the variable and the property, never the value. In `query_ca`, each property
  asked for must have one of the values given.
- **Why**: rule 1 of AGENTS.md: the class runs unchanged on SAP. A setting of our own (a class that
  reads the environment) would not.
- **Not decided by SAP's documentation**: the names of the returning parameters, the types behind
  `ty_query` (round 3, step 9g).
- **Tests**: `runtime/test/communication-arrangements.test.ts` (the variables, the search, an HTTP
  service that checks a signature with the key of the environment).

## D214 — Views read by views, calculated key elements, and the tests of a component

- **Context**: the revenue of a café, added up from the till and from two other applications of the
  launchpad, met four defects in views and tests that are right on SAP.
- **Views read by views**: a view exposed by the service, on a view that is not, was generated
  without the one it reads, and the application stopped at its start (`relation … does not exist`).
  D165 had solved it for the views with joins only. All that the SQL of a view reads is now in the
  model: its data source, its joins, the branches of its `UNION` (D106) and its path expressions, for the
  exposed views as for the released ones. Workaround before: release the view.
- **Calculated key elements**: `key cast( … ) as X` was refused (D67, CDS022). On SAP, `KEY` stands
  before any element of the `SELECT` list of a view entity and only says what the key is (ABAP Keyword
  Documentation, *CDS DDL - DEFINE VIEW ENTITY, element*). It is accepted. Two cases stay errors:
  in a projection view, whose key elements are those of the projected entity (CDS022), and in the entity
  of a managed business object with a persistent table, which is saved with its key (BDEF009).
- **Tests of a component**: `rapt test` compiled the test classes of the components too, with the behavior
  pools they test, and stopped on what the project cannot see of them (ABP006). A component is
  tested by `rapt test` on its own sources: the project leaves its test includes and its global test
  classes out, even for a class of the component it uses.
- **Texts in an access control**: a doubled quote in an annotation (`'The manager''s travels'`) ended
  the text, and the parser stopped (DCL001); so did a bracket in a text of a list or of a structure.
- **Why**: rule 1 of AGENTS.md: the four sources activate on SAP.
- **Tests**: `compiler/test/components.test.ts` (a view on a union of two views, none exposed, then
  released); `compiler/test/ir.test.ts` (the calculated keys and the two errors);
  `compiler/test/unit-tests.test.ts` (a component with tests in its behavior pool and in a class the
  project uses); `compiler/test/dcl.test.ts` (the texts).

## D215 — Each workaround of an abaplint gap is proposed to abaplint as a pull request

- **Context**: D80 fixed the gaps of abaplint in our own layers and reported nothing upstream; D2
  left an upstream contribution to the agreement of the owner of the project. The maintainer of
  abaplint asked for the workarounds to be submitted upstream (issue 1 of
  `open-rap-runtime-feedback`), and the owner agreed.
- **Decision**: from now on, for each workaround of an abaplint gap (a bridge of D180, a rewrite, a
  kernel method), a pull request is proposed to abaplint. Rule 3 of AGENTS.md says it, and
  docs/ABAPLINT_BRIDGES.md gives the link of the pull request with the workaround. The rest of
  D80 stays: the `@abaplint/*` packages are used as published, never patched, and the workaround
  ships without waiting for the pull request.
- **Why**: a gap closed at its source serves every user of abaplint, and lets the workaround go
  sooner.
- **Tests**: none, a rule of contribution; the probes of D180 still tell when a workaround can go.

## D216 — The errors of the database as exceptions of ABAP SQL

- **Context**: an error of the database in ABAP SQL (a division by zero, an overflow, the duplicate
  key of `INSERT … FROM TABLE`) ended the request: the code could not catch it, although
  `TRY … CATCH cx_sy_open_sql_db` is what the ABAP documentation shows.
- **SAP**: `INSERT dbtab FROM TABLE itab` with a key that exists, and the SQL functions with an
  invalid argument, raise `CX_SY_OPEN_SQL_DB` (ABAP Keyword Documentation).
- **Decision**: the errors PostgreSQL classes as values (SQLSTATE 22), constraints (23) and
  cardinality (21) raise `CX_SY_OPEN_SQL_DB`, below `CX_SY_OPEN_SQL_ERROR` and `CX_SY_SQL_ERROR`,
  with `sqlmsg` (the message of PostgreSQL) and `sqlcode` (the SQLSTATE when it is a number). Every
  statement already ran in a savepoint, or does now: the LUW goes on after the `CATCH`.
- **Left as they were**: a lost connection, a deadlock, a lock that is not available and a statement
  PostgreSQL refuses. The code can do nothing about them, and the runtime handles some itself.
- **Assumption**: the place of `CX_SY_SQL_ERROR` above `CX_SY_OPEN_SQL_ERROR` (round 3, step 9h).
- **Tests**: `runtime/test/abap-sql-functions.test.ts`.

## D217 — The SQL functions and the host variables of the select list of ABAP SQL

- **Context**: the SQL functions of ABAP SQL reached PostgreSQL as they were written: only those with
  the same name there worked, some with other rules (trailing blanks). Two more gaps showed with
  them, in none of our lists: a host variable inside an expression of the select list
  (`fee * @rate`) was written as a column name, and two expressions without an alias
  (`MAX( a ), MAX( b )`) came back as one column.
- **Decision**:
  - the compiler writes one function `sql_<name>` in the ABAP SQL schema for each function whose name,
    arguments or rules differ (strings, `DIV`, `DIVISION`, `ROUND`, dates, times, time stamps,
    `UTCLONG`), from the rules of the ABAP Keyword Documentation; the runtime calls them. The list
    is `ABAP_SQL_FUNCTION_NAMES` (packages/model);
  - the rewrite pass puts a literal in the place of a host variable of the select list and gives its
    value to the kernel in front of the statement, on the same line;
  - the expressions without an alias get a name by their position.
- **Limits**: outside of the select list, the transpiler drops the names of keyword parameters and
  `on_error`: ABP007 unless the parameters are in the documented order. abaplint does not parse the
  functions with regular expressions.
- **Tests**: `runtime/test/abap-sql-functions.test.ts`.

## D218 — Exact values in `UPDATE dbtab SET`

- **Context**: `UPDATE dbtab SET col = @value` wrote a packed number through a JavaScript number:
  beyond about 15 digits, an amount or the microseconds of a `TIMESTAMPL` were lost.
- **Decision**: a host variable alone on the right of a `SET` becomes
  `@( zrap_eml=>sql_value( value ) )`, its exact value as text, which PostgreSQL converts to the type
  of the column. `SET col = col + @value` stays as the transpiler writes it.
- **Tests**: `runtime/test/abap-sql-functions.test.ts`, `compiler/test/abap-generate.test.ts`.

## D219 — Debugging the ABAP of a behavior pool

- **Context**: D97 of the roadmap. The transpiler writes source maps, used by `rapt test` only.
- **Decision**:
  - `rapt dev --inspect [--inspect-port 9229]` writes the source maps of the modules, which name the
    ABAP files of the project (the rewrite pass keeps the line numbers), and starts the server with
    the debugger of Node.js. Any JavaScript debugger then stops on a line of an ABAP file;
  - the debugger listens on `127.0.0.1` only, whatever `--host` says: who reaches it runs any code
    on the computer;
  - the data objects describe themselves to the debugger (`Symbol.for("debug.description")` and
    `debug.properties`): `'EUR'`, `Table [3]`, the components of a structure under it. Installed when
    a debugger is open only;
  - VS Code: *RAP: Debug the ABAP code*, breakpoints in the margin of the ABAP files and the debug
    type `rapt` for `launch.json`. It starts `rapt dev --inspect` and attaches the JavaScript debugger
    of VS Code, which attaches again after the rebuild of a save.
- **Why not a debug adapter of our own**: the one of VS Code already steps, watches and evaluates;
  what is ABAP is the source maps and the text of the values.
- **Limits**: the step goes by statement of JavaScript (an ABAP statement may need two); an expression
  of the *Watch* view is JavaScript; `rapt launchpad dev` and `rapt test` have no debugger yet.
- **Tests**: `compiler/test/dev-inspect.test.ts` (a breakpoint through the protocol of the debugger, on
  a creation by OData), `vscode/test/rapt.test.ts`.

## D220 — More SQL functions in the CDS views

- **Context**: D67 left out `instr`, `lpad`, `rpad` and most functions of dates and time stamps.
- **Decision**: they are supported, with the parameters and the values of `on_error` of the ABAP
  Keyword Documentation (CDS022 for another value): `dats_is_valid`, `dats_add_months`,
  `tims_is_valid`, `tstmp_is_valid`, `tstmp_current_utctimestamp`, `tstmp_seconds_between`,
  `tstmp_add_seconds`, `tstmp_to_dats`, `tstmp_to_tims`, `tstmp_to_dst`, `dats_tims_to_tstmp`,
  `utcl_current`, `abap_system_timezone`, `abap_user_timezone`. The views call the functions of
  D217, written in the schema of the application (`rapt_sql_<name>`) when a view needs one: the ABAP
  SQL schema is dropped at each start. `CAST` converts between `DEC(15)` and a time stamp.
- **Note**: an initial date or time is stored `NULL` (D55): `'INITIAL'` and `'NULL'` are the same for
  them. The system time zone is `UTC`.
- **Tests**: `runtime/test/cds-functions.test.ts`.

## D221 — Included structures in the tables

- **Context**: a table with `include zstruct;` was refused (DDIC003).
- **Decision**: the fields of the structure take the place of the include, with its suffix
  (`with suffix _low`), recursively. A `KEY` include makes them all key fields, and only it does; `NOT
  NULL` stays on a field when the include has it too. A reference field inside the structure becomes
  the field of the table. DDIC003 now says what is wrong: an unknown structure, one that includes
  itself, a field that exists twice.
- **Tests**: `runtime/test/cds-functions.test.ts`.

## D222 — The constants of an enumerated type in a CDS view

- **Decision**: `ZRT_STATUS.#OPEN` is the base value of the constant, in the select list, in a `CASE`
  and in a condition; CDS004 for an unknown type or constant. `CAST( x AS ZRT_STATUS )` worked already
  and has a test now.
- **Tests**: `runtime/test/cds-functions.test.ts`, `compiler/test/ir.test.ts`.

## D223 — Right outer and cross joins

- **Decision**: the joins D104 left out are written as they are to PostgreSQL. In a right outer join,
  the columns of the first source are `NULL` in a row without a match, so its key fields too: take the
  key from the other source, as on SAP.
- **Tests**: `runtime/test/cds-functions.test.ts`.

## D224 — Parameterized views and OFFSET in ABAP SQL

- **Context**: the transpiler dropped, without a word, the actual parameters of
  `SELECT … FROM view( p = @value )` and `OFFSET`: no row in one case, the wrong ones in the other.
- **Decision**: the rewrite pass gives both to the kernel in front of the statement. The parameters are
  set in the transaction for that statement only, with those of the parameterized views the view reads,
  as for an OData read (D107); a parameter with `@Environment.systemField` may be left out.
- **Also**: the prefix of a column (`v~a`) goes when the statement has one source: abaplint does not
  type the inline declaration of the result with it (ABP009).
- **Limit**: one view twice in a statement with different values (as D107).
- **Tests**: `runtime/test/abap-sql-views.test.ts`.

## D225 — The views only ABAP reads

- **Context**: a view neither exposed nor released was unknown to the ABAP check
  (`Database table or view not found`), though it activates and runs on SAP.
- **Decision**: the CDS entities the classes of the project name are built like the released ones
  (D165), with what their SQL reads. They are in the database and in the types, not in the service.
- **Tests**: `runtime/test/abap-sql-views.test.ts`.

## D226 — `extend view entity`

- **Decision**: the elements and associations of an extension are added to the view entity or
  projection view it extends, after its own; their diagnostics are on the extension. Refused: an unknown
  view (CDS003), an element that exists already, a view with `UNION` or `GROUP BY` (CDS002).
- **Not checked**: `@AbapCatalog.viewEnhancementCategory` of the extended view.
- **Tests**: `compiler/test/ir.test.ts`, `runtime/test/eml-projection.test.ts`.

## D227 — EML on a projection BDEF

- **Context**: `MODIFY ENTITIES OF zc_travel` was refused (ABP007). BO interfaces (D160) already run
  EML on a base BDEF, restricted to what they use.
- **Decision**: a projection BDEF the ABAP names is run the same way: the operations, actions and
  associations it uses, under its names, on its base. Its derived types are written only when a source
  names it. A projection that renames elements of its base stays refused, and the message lists them.
- **Not applied**: `augment`, prechecks and field characteristics of the projection, which concern the
  consumer (D207).
- **Tests**: `runtime/test/eml-projection.test.ts`.

## D228 — Two rules of the behavior definitions

- **Decision**:
  - `( lock, authorization, etag, changedocuments ) dependent [by _Assoc]` is read as the options it
    stands for;
  - a field characteristic a projection BDEF gives to a field the base BDEF characterizes already is
    reported (BDEF040). SAP refuses it; it is a warning here, because applications that run would no
    longer build, and both characteristics are applied (D207).
- **Tests**: `runtime/test/eml-projection.test.ts`, `compiler/test/bdef-parser.test.ts`.

## D229 — The ABAP OO Test Double Framework

- **Context**: a class that receives an interface could only be tested with a hand-written double.
- **Decision**: `cl_abap_testdouble` (`create`, `configure_call`, `verify_expectations`) and the
  configuration of a call: `returning`, `set_parameter`, `ignore_parameter`,
  `ignore_all_parameters`, `raise_exception`, `times`, `and_expect( )->is_called_times( )`,
  `is_called_once( )`, `is_never_called( )`. The kernel makes the double from the methods the
  transpiler describes, for a global interface or class of the project.
- **Limits**: `set_answer`, `set_matcher` and `raise_event` are not provided; a parameter a call leaves
  out counts as initial, not as its default value.
- **Assumption**: the name of the interface `and_expect( )` returns (round 3, step 9h).
- **Tests**: `runtime/test/oo-doubles.test.ts`.

## D230 — The work after a commit survives a stop, and is tried again

- **Context**: the background processes (D41), the RAP events (D134) and the e-mails were rows written
  in the LUW, but the work itself was in memory: an application that stopped between the commit and the
  work never did it, and a failure of the mail server or of the event broker was final.
- **SAP**: bgPF runs a process exactly once; an operation that raises `CX_BGMC_OPERATION` with
  `RETRY_SETTINGS` (`do_retry`, `delay_time` in seconds) runs again, up to three times (SAP Help,
  *Implementing Automatic Retry of Failed Operations*).
- **Decision**:
  - a loop of the application (`abap/outbox.ts`) looks for what is left at its start, every
    `OUTBOX_POLL_SECONDS` seconds (30; `OUTBOX=off`: not in this instance), and when a retry is due.
    The application that wrote a row has one minute to begin before another instance may take it;
  - **bgPF**: the operation is kept with the process: the instance attributes of the object and of the
    objects it refers to, as JSON (`abap/serialize.ts`). The changes of the operation and the end of the
    process are one database transaction, and the row is locked meanwhile: the operation runs once. An
    operation with a reference to a data object cannot be kept: it runs after the commit as before, and
    ends `ERRONEOUS`, with the reason, when the application stopped first;
  - **events**: each handler once (its changes and the note that it ran are committed together); a
    delivery to `EVENTS_URL` that fails is tried again after 1, 5, 15 and 60 minutes, with the same `id`;
  - **e-mails**: the same delays, for an error that may pass (no connection, a 4xx answer of the
    server); a refusal for good (5xx, a wrong address, the login) ends in `ERROR` at once.
- **At least once**: a mail or an event whose sending ends just as the application stops may leave
  twice: the other side cannot be part of the transaction. A receiver of events knows the `id`.
- **Tests**: `runtime/test/background.test.ts`, `runtime/test/events.test.ts`.

## D231 — Debugging the ABAP Unit tests and the applications of a launchpad

- **Decision**: `rapt test --inspect [--inspect-port n]`: the tests wait for a debugger, then stop at
  the breakpoints of the ABAP files; in VS Code, *Debug Test* in the Testing view, on the port after
  `rapt.debug.port`. `rapt launchpad dev --inspect`: a debugger for each application, the ports in the
  order of `launchpad.json`; *RAP: Debug the ABAP code* on an application of a running launchpad starts it
  again with its debuggers. As D219: on this computer only.
- **Tests**: `compiler/test/dev-inspect.test.ts`, `compiler/test/launchpad-dev.test.ts`,
  `vscode/test/tests.test.ts`.

## D232 — The conversions of currencies and units in the CDS views

- **SAP**: *CDS DDL - CDS View Entity, Conversion Functions for Units and Currencies*.
- **Decision**:
  - `CURRENCY_CONVERSION` with its keyword parameters: the last rate of `I_ExchangeRate` valid at the
    date, else the one of the opposite direction, inverted; a negative rate is an indirect quotation; the
    factors of the rate; rounded, or cut with `round => 'false'`, to the decimals of the target currency;
  - `UNIT_CONVERSION` between units of one dimension, with the factors of a new table of the reference
    data, `rapt_uomconv`: a new table, because the rows of an existing one are not changed;
  - `error_handling`: `'FAIL_ON_ERROR'`, `'SET_TO_NULL'`, `'KEEP_UNCONVERTED'`;
  - `GET_NUMERIC_VALUE`, `CURR_TO_DECFLOAT_AMOUNT`, `BINTOHEX`, `HEXTOBIN`, `FLTP_TO_DEC`.
- **Without effect**: `client` (one client, D9), `decimal_shift` and `decimal_shift_back`: an amount
  is stored with the decimals of its currency here (no TCURX), there is nothing to shift.
- **Assumptions**: no rate through a third currency (TCURV-BWAER); a month is 30 days, a year 365.
- **Also**: an element of type DECFLOAT34 (a quotient, `GET_NUMERIC_VALUE`) made the build of an
  application with ABAP fail (ABP008): the database schema of the transpiler does not know the type. ABAP
  sees it as a packed number with 14 decimals.
- **Tests**: `runtime/test/cds-conversions.test.ts`.

## D233 — GET PERMISSIONS and SET LOCKS

- **SAP**: `ABAPGET_PERMISSIONS…` and `ABAPSET_LOCKS…` of the ABAP Keyword Documentation.
- **Decision**: the short and the long form, `ONLY` and its eight clauses, `PRIVILEGED`, the derived
  types `PERMISSIONS KEY`, `REQUEST` and `RESULT`, the constants `IF_ABAP_BEHV=>PERM`. The handlers are
  asked in the order of the documentation (global authorization, instance authorization, global then
  instance features), and not for what one before refused. The result: 01 disabled, 02 not authorized,
  03 both; for a field 01 mandatory, 02 read-only, 20 read-only on update; the static features in both
  parts, `mandatory` in the global one only; an instance without restriction is left out. `SET LOCKS`
  locks the lock master until the end of the transaction, `CAUSE-LOCKED` when another one has it.
- **Not supported**: the dynamic forms (ABP005), test doubles of a business object.
- **Assumptions** (round 3, step 9h): the value 10 of a field mandatory on create, the names of the
  components of `PERM-F`, `CAUSE-NOT_FOUND` for a key without an instance.
- **Tests**: `runtime/test/eml-permissions.test.ts`.

## D234 — UNION, INTERSECT, EXCEPT and WITH in ABAP SQL

- **Context**: the transpiler read the first `SELECT` of a `UNION` only, without a word: rows were
  missing. `WITH` was refused (ABP007).
- **Decision**: the SELECTs behind the first go to the kernel as text, and the database client writes
  them behind it, in front of `ORDER BY` and `UP TO`. A query with common table expressions is run by the
  kernel as a whole, `INTO TABLE` or `APPENDING TABLE` a declared internal table. The host variables are
  bound as in D217, quoted in a condition.
- **Not supported there** (ABP007): a ranges table (`IN @range`), `IS INITIAL`, a parameterized view,
  `SELECT SINGLE`; `WITH` into a work area, in a loop, or into an inline declaration.
- **Tests**: `runtime/test/abap-sql-views.test.ts`.

## D235 — More transformations of $apply

- **Context**: D52 took filters, then one `groupby` or `aggregate`. The analytical requests of OpenUI5
  filter the groups, ask for the first ones, and for their number, in one request.
- **Decision**: a sequence of transformations, each on the rows of the one before: `filter`, `search`,
  `groupby`, `aggregate` (also twice), `orderby`, `topcount`, `bottomcount`, `skip`, `top`, `identity`,
  and `concat` as the last one, whose sequences each give rows with their own properties.
- **Not supported**: `compute`, `toppercent`, `topsum`, `join`, `expand` (501); a sequence without
  `groupby` or `aggregate` (400: `$orderby` and `$top` do it).
- **Tests**: `runtime/test/odata-apply.test.ts`.

## D236 — CURRENCY_CONVERSION and UNIT_CONVERSION in ABAP SQL

- **SAP**: *ABAP SQL, Functions for Conversion Between Currencies and Units*: keyword parameters,
  `on_error` with the enumerated types of `SQL_CURRENCY_CONVERSION` and `SQL_UNIT_CONVERSION`
  (`c_on_error-fail`, `set_to_null`, and for units `keep_unconverted`).
- **Decision**: the functions of D232 behind two functions of the ABAP SQL schema, with the same rules
  and the same reference data, which a class that converts brings into the application. An error is a
  `CX_SY_OPEN_SQL_DB` (D216). `decimal_shift` and `decimal_shift_back` have no effect, as in D232.
- **Limits**: outside of the select list, only the parameters without default, in the order of the
  documentation (ABP007); the literals of the types CUKY and UNIT are not tested; the result needs a declared target, as the
  other functions (D217); the documentation names no exchange rate type for ABAP SQL in the text we
  read: `exchange_rate_type`, `M` by default, is the name of the CDS function.
- **Tests**: `runtime/test/abap-sql-conversions.test.ts`.

## D237 — The coverage of the ABAP Unit tests

- **SAP**: ADT, *Run As → ABAP Unit Test With… → Coverage*: branch, procedure and statement coverage.
- **Decision**: `rapt test --coverage` counts the statements and the methods. V8 counts the blocks of the
  transpiled modules (`NODE_V8_COVERAGE`); their source maps lead to the statements abaplint reads in the
  sources. Nothing is added to the ABAP code, and a test runs as without coverage. The command prints
  each class with the lines nothing ran, `--json` gives them all, and `.rapt/test/coverage/lcov.info` is
  read by CI servers and editors. In VS Code: *Run Test with Coverage*.
- **What counts**: the statements between `METHOD` and `ENDMETHOD` of the classes of the project,
  without the declarations, the ends of blocks, `ELSE`, `WHEN`, `TRY` and `CATCH`; not the test classes nor the
  components of the workspace. The percentages may differ from those of ADT by what it counts.
- **Not done**: branch coverage; a condition on several branches of one statement (`COND`, `AND`) counts
  as one statement.
- **Tests**: `compiler/test/unit-tests.test.ts`, `vscode/test/tests.test.ts`.

## D238 — The SQL functions with regular expressions

- **Context**: D217 left them out, abaplint reads `REPLACE_REGEXPR` in the syntax of SAP HANA only, and
  the CDS function was refused (CDS002).
- **SAP**: *ABAP SQL, String Functions*: `LIKE_REGEXPR`, `OCCURRENCES_REGEXPR`, `LOCATE_REGEXPR`,
  `LOCATE_REGEXPR_AFTER`, `SUBSTRING_REGEXPR`, `REPLACE_REGEXPR`, all with PCRE syntax and keyword
  parameters; in CDS `REPLACE_REGEXPR` with its literal options.
- **Decision**: functions of the ABAP SQL schema, written in PL/pgSQL. `sql_pcre` translates the pattern
  from PCRE into the regular expressions of PostgreSQL: leading options (`(?i)`…), `\b`, `\B`, `\h`, `\N`,
  `\R`, `\x..`, named groups, comments. The bridge `sql-regular-expressions` hides the parameters from
  abaplint, and the database client writes the call. A literal with a backslash in an ABAP SQL statement
  is bound as a value: the transpiler wrote it without escape into the JavaScript text.
- **Why**: a pattern PostgreSQL would read differently must not give another result: what has no
  equivalent is an error of the database (`CX_SY_OPEN_SQL_DB`, D216): possessive quantifiers, atomic
  groups, `\K`, `\p`, `\Q`, recursion, verbs, and greedy with lazy quantifiers in one pattern where the
  text of the match counts.
- **Limits**: between alternatives (`a|ab`), PostgreSQL takes the longest one and PCRE the first one; the
  result needs a declared target, as the other functions (D217).
- **Assumptions** (round 3, step 9j): `LOCATE_REGEXPR_AFTER` gives the position behind the match; four
  backslashes in a CDS literal are one in the pattern.
- **Tests**: `runtime/test/sql-regular-expressions.test.ts`, `runtime/test/cds-conversions.test.ts`.

## D239 — The dynamic forms of EML

- **Context**: generic code (a framework of the application, a mass change) names the business object at
  runtime. The forms were ABP005.
- **SAP**: *ABAP EML, dynamic forms*: `MODIFY ENTITIES OPERATIONS`, `READ ENTITIES OPERATIONS`,
  `GET PERMISSIONS OPERATIONS`, `SET LOCKS`, `COMMIT ENTITIES RESPONSES`, with the types
  `ABP_BEHV_CHANGES_TAB`, `ABP_BEHV_RETRIEVALS_TAB`, `ABP_BEHV_PERMISSIONS_TAB`,
  `ABP_BEHV_RESPONSE_TAB`… and data references to tables of derived types.
- **Decision**: a statement becomes one call of the kernel with the operations table. Each row runs as the
  static statement on its entity (`root_name`, `entity_name`, `op`, `sub_name`, `instances`, `results`,
  `links`), so the authorizations, the locks and the responses are the same. `COMMIT ENTITIES RESPONSES`
  gives a row for each root with something to say. `CONVERT KEY OF (name)` takes the entity from a variable.
- **Limits**: not on a test double of a business object; the fields come from `%control`;
  `RELATING TO`, `AUGMENTING` and a dynamic `ONLY` clause are still not supported; `CONVERT KEY OF (name)`
  needs declared operands and has no `TEMPORARY`.
- **Assumptions** (round 3, step 9h): the values of the constants `IF_ABAP_BEHV=>OP`.
- **Tests**: `runtime/test/eml-dynamic.test.ts`.

## D240 — Late numbering with draft

- **Context**: D109 refused it (BDEF002): a new draft has no key, and the key names the instance in the
  service, in the draft table and in the state messages.
- **SAP**: RAP documentation, *Late Numbering* and *Draft Database Table*: the key `DRAFTUUID` in the draft
  table, `PARENTDRAFTUUID` for a child, `%pid` names a draft instance; the entity sets of the service have
  the key `DraftUUID` besides `IsActiveEntity`.
- **Decision**:
  - The service: a new draft shows its key fields initial and its `DraftUUID`; two new drafts differ by it.
    An active instance has the initial GUID there; the draft `Edit` makes keeps the key fields and gets a
    `DraftUUID` of its own.
  - Inside, as in the buffer of D109, a draft instance has a preliminary key that no other one has: the
    compositions, the determinations, the messages and the locks go by it, and the draft view shows the
    initial values instead. Its `%pid` is the `DraftUUID`.
  - The activation creates the active instance with the same `%pid`, then `adjust_numbers` gives the key,
    in the response and in the `Location`. An error on the way names the draft instance.
  - BDEF039 asks for `parentdraftuuid : sysuuid_x16` in the draft table of a child; `rapt abapgit` writes it.
  - A creation in a draft gives its content ID to the changeset (`$1/_Item`), for every draft.
- **Limits**: as in D109, ABAP code reads the preliminary value in the key fields, not the initial one.
- **Assumptions** (round 3, step 9j): the initial GUID for `DraftUUID` of an active instance.
- **Tests**: `runtime/test/rap-late-numbering.test.ts` (requests and browser), `compiler/test/ir.test.ts`.

## D241 — The secondary keys of the derived types

- **Context**: `links[ KEY id source-%tky = item-%tky ]` and `LOOP AT keys … USING KEY entity`, common in the
  behavior pools of SAP, stopped at runtime: the tables had no such key.
- **SAP**: *Secondary Table Keys of BDEF Derived Types*: standard tables with an empty primary key and
  sorted keys: `entity` (`%key`), `cid` (`%cid` or `%cid_ref`), `draft` (`%is_draft`, `%key`, `%pid`), `pid`
  (`%pid`), and `id`, an alias of one of them.
- **Decision**: the generated types have them, not unique; `id` is `draft` in a draft business object, else
  `pid` with late numbering, else `entity`. The table of `LINK` has them on `source`.
- **Limits**: the exact components vary by type on SAP (F2 in ADT); a key we have and SAP has not would be
  accepted here only.
- **Tests**: `runtime/test/rap-late-numbering.test.ts`, `compiler/test/abap-generate.test.ts`.
