# Roadmap

What is planned, with the design elements already known. The available features are in
[FEATURES.md](FEATURES.md), the accepted gaps in [KNOWN_GAPS.md](../KNOWN_GAPS.md), the decisions
taken in [DECISIONS.md](DECISIONS.md). What version 1.0 needs, and which phases come after it, is
in [ROAD_TO_1.0.md](ROAD_TO_1.0.md).

## Goal: fidelity to the SAP BAIP, ABAP Environment

Open RAP Runtime must behave like the ABAP environment of SAP BAIP:

- the code written in `standard` mode activates as is on SAP;
- what SAP BAIP refuses, the `standard` mode refuses too;
- the experience is faithful to RAP and SAP Fiori elements.

Two rules frame the work below:

- **Measure before building.** The protocol cases of phase 0 turn each Fiori elements gap into
  failing tests; the round trip to an SAP BAIP trial is then the oracle of every other decision.
- **No SAPUI5, anywhere.** SAPUI5 (`sap.fe`, `sap.ovp`, `sap.ushell`) is licensed by SAP under
  the SAP Developer License: the project does not load it, not in the repository, not in the
  published packages, not in the CI, not from the CDN. Compatibility with SAP Fiori elements is
  shown by OData protocol tests written by the project; running the real `sap.fe` against
  Open RAP Runtime is done by each user, locally, under their own license, and its results are
  not published. Only a written agreement of SAP would change this rule.

## Phases

| Phase | Decisions | Why in this order |
|---|---|---|
| **0. Measure** | Fiori elements protocol conformance · round trip to SAP BAIP · conformance metrics in the CI · abaplint gaps fixed in our layers | Makes the Fiori elements gaps measurable, at a moderate cost and without risk for the existing code. The gaps of abaplint are fixed early, in the rewriting pass and the kernel. |
| **1. Transactional Fiori elements** | Complete draft protocol (`SiblingEntity` first) · nested `$expand`, `any`/`all`, JSON batch · applied side effects | `SiblingEntity` blocks the draft List Report of Fiori elements, the rest of the draft blocks the Object Page. The order follows the failing protocol cases. |
| **2. Fiori elements generation and analytics** | Generation of Fiori elements applications · ALP and OVP driven by annotations · extended `$apply` | Fiori elements applications are generated once they work. The analytical list page needs `Aggregation.ApplySupported`. |
| **3. ABAP test foundation** | ABAP Unit · catchable SQL errors | ABAP Unit is a tool and an oracle: the same tests run on the trial and here. Catchable SQL errors are small and unlock negative tests. |
| **4. CDS and RAP fidelity** | CDS views · currencies and conversion exits · late numbering · complete EML · events, change documents, extensions, attachments · exact decimals | The core of RAP, in the order of frequency of use in real RAP code. |
| **5. Standard layer** | Repository of the released objects · extended and multilingual standard views | The repository makes the refusal exact and feeds the standard views, so that only views released on SAP BAIP are provided. |
| **6. Tools** | ABAP debugging · data preview, SQL trace, runtime errors · ATC-like checks and clean-up | The SQL trace and the runtime errors reuse the source maps of the debugger. |
| **7. Complements** | Real-time collaborative draft · OData V2 | The collaborative draft depends on the public documentation of its protocol; OData V2 has the lowest priority. |

The repository of the released objects has no technical dependency: it can move forward in
parallel with phase 1.

## Planned decisions

The numbers are provisional: each decision takes the next free number of
[DECISIONS.md](DECISIONS.md) when its pull request is opened, and the table below is updated.
The sections below use the provisional numbers, unless they say "final".

| Provisional | Final | Decision | Phase |
|---|---|---|---|
| D79 | D79 | Fiori elements OData protocol conformance, without SAPUI5 | 0 |
| D80 | — | Generation of Fiori elements applications, next to the OpenUI5 UI | 2 |
| D81 | D81 | Complete draft protocol (a: `SiblingEntity`; b: logic of the BO on the draft; c: state messages) | 1 |
| D82 | — | Applied side effects and `determine action` | 1 |
| D83 | D82 (part of a) | OData complements: (a) nested `$expand` and `any`/`all` (final D82), JSON batch, `$value`; (b) extended `$apply` | 1, 2 |
| D84 | — | ALP and OVP driven by CDS annotations | 2 |
| D85 | — | OData V2 at the Gateway URL | 7 |
| D86 | — | CDS: joins, WHERE, paths, parameters, unions, hierarchies, `$session`, aggregates | 4 |
| D89 | D119 (part) | RAP change documents written by the managed runtime, read with `cl_chdo_read_tools` | 4 |
| D87 | D109, D240 | Late numbering, with draft too | 4 |
| D88 | D110 (part) | Complete EML (`%is_draft` done) | 4 |
| D89 | — | Business events, change documents, extensions, attachments | 4 |
| D90 | D117, D152 (part) | Exact decimal numbers and `TIMESTAMPL` (`+`, `-`, `*`, `MOD`, `/` exact by the abaplint runtime) | 4 |
| D91 | D216 | Catchable SQL errors in ABAP | 3 |
| D92 | — | Conversion exits, currency decimals and currency conversion | 4 |
| D93 | — | Real-time collaborative draft | 7 |
| D94 | — | Objects not in the project: APIs of SAP (released, not provided, deprecated, not released), namespaces and other repositories, sources of dependencies | 5 |
| D95 | — | Extended and multilingual standard layer | 5 |
| D96 | D185, D186, D194, D195, D229 | ABAP Unit: `rapt test` and VS Code | 3 |
| D97 | D219 | ABAP debugging in VS Code | 6 |
| D98 | — | Data preview, SQL trace, runtime errors | 6 |
| — | D83 | Guided recording of the Fiori elements protocol on the SAP BAIP trial, renamed copy for a shared system | 0 |
| — | D85 | First pull and activation on the SAP BAIP trial: abapGit XML of DDLX and SRVB, `total etag`, authorizations | 0 |
| — | D86 | `use side effects`, value help and side effects of the draft fixture | 0 |
| — | D111 | Round 2 on the trial: the CDS of D100 to D108 (variant `cds`, reads of the views, negative CDS cases) | 0 |
| — | D154 | Round 3 on the trial: the features of D112 to D153 (variants `attachment`, `events`, `jobs`, `mail`, `changedocs`, `checks`, `alpha`) | 0 |
| — | D118 | RAP copy action of an instance hierarchy (editable treeview; reorder action not yet) | 4 |
| D86 | D108 (part) | CDS: hierarchies and the OData recursive hierarchy | 4 |
| D86 | D107 (part) | CDS: parameters of view entities | 4 |
| D86 | D106 (part) | CDS: UNION and UNION ALL | 4 |
| D86 | D105 (part) | CDS: aggregate expressions, GROUP BY, HAVING | 4 |
| D86 | D104 (part) | CDS: inner and left outer joins of view entities | 4 |
| D86 | D103 (part) | CDS: `$session.user`, `system_language`, `client` | 4 |
| D86 | D102 (part) | CDS: `BETWEEN`, `IS INITIAL`, the WHERE of projections | 4 |
| D86 | D101 (part) | CDS: the WHERE condition of view entities | 4 |
| D86 | D100 (part) | CDS: to-one association paths in the select list | 4 |
| — | D99 | Round 2 on the trial: observed values in the recordings, `strict` variant, the checklist of what the trial must settle | 0 |
| — | D98 | Counts of the tiles read again (interval, launchpad shown again); mandatory fields left empty marked in the UI | 7 |
| — | D97 | `cl_abap_char_utilities=>minchar`; a number range interval that is not configured raises `cx_nr_object_not_found` in standard mode | 4 |
| — | D96 | Value help of the users of the drafts (`I_DraftAdministrativeUserVH`) | 1 |
| — | D95 | JSON batch, `$value` and single properties; batch formats and filter functions in the `$metadata` | 1 |
| — | D94 | `SAP__Messages` on every entity type of a business object; the capabilities of SAP BAIP in the `$metadata` | 0 |
| — | D93 | The identifiers of the interfaces of SAP (`SAP__Messages`, `sap-messages`, `com.sap.vocabularies.*`…) are kept | 0 |
| — | D92 | The `$metadata` closer to SAP BAIP: `OnDelete`, nullability, `Prepare` and `Resume` without result, controls and draft fields hidden, side effects `SAP__Field_*`, actions with their binding, draft nodes, administrative fields | 0 |
| — | D91 | `fixtures/negative`: sources SAP BAIP must refuse, on the trial and in `rapt check`; system fields and function modules refused | 0 |
| — | D89 | `__CreateByAssociationControl`, `Edit` under operation control, advertised actions, as on SAP BAIP | 0 |
| — | D88 | `Prefer` and `Preference-Applied`, the `ETag` of a `204`, `201` and `Location` of `Edit` and `Activate`, `204` of `Prepare`, as on SAP BAIP | 0 |
| — | D87 | The administrative data of the drafts as on SAP BAIP: `I_DraftAdministrativeData`, `DraftEntityCreationDateTime`, `DraftEntityLastChangeDateTime` | 0 |
| D86 | D220 to D226 (part) | CDS and tables: functions of dates and time stamps, constants of enumerated types, right outer and cross joins, `extend view entity`, included structures; ABAP SQL: functions (D217), parameterized views and `OFFSET` | 4 |
| D88 | D227, D233, D239, D241 (part) | EML on a projection BDEF, `GET PERMISSIONS`, `SET LOCKS`, the dynamic forms, the secondary keys of the derived types | 4 |
| D86 | D238 | The regular expressions in ABAP SQL and CDS | 4 |
| D99 | D84 (part a), D90 (part b) | Round-trip protocol to an SAP BAIP ABAP trial (a: the repository for the trial, final D84; b: the comparison of the `$metadata`, final D90) | 0 |
| D100 | D193 | Conformance metrics in the CI | 0 |
| D101 | — | ATC-like quality checks and clean-up | 6 |
| D102 | D80 | abaplint gaps fixed in our layers, without upstream issue | 0 |
| D159 | D159 (steps 1 to 4) | Software components of a workspace: the released views of an application read by the others, on one database (after D157, D158) | 5 |
| D160 | D160 (steps 1 to 4) | Released business object interfaces of a component: `READ ENTITIES` and `MODIFY ENTITIES` of one application on the business object of another, in one LUW (after D159) | 5 |

## Phase 0: measure

- **Fiori elements protocol conformance (D79).** Requests recorded in HAR files of the
  Fiori elements preview on an SAP BAIP trial (SAP backend, SAPUI5 under the license of SAP) are
  turned, locally and outside the repository, into protocol test cases written by the project
  (`packages/runtime/test/fe-protocol/`): only the shape of the requests (method, path, system
  query options, OData headers, batch structure), re-expressed on the fixtures of the project.
  The responses are compared on their structure (properties, control annotations, status codes,
  `sap-messages`), never on SAP content. Each case is green, or marked as failing with the
  decision that will fix it. `rapt dev --fe-check` tells a user where to point their own
  Fiori elements application, locally.
- **Round trip to SAP BAIP (D99).** `scripts/btp-roundtrip.mjs` writes, for each fixture and each
  `standard` variant, an abapGit repository and the expected outcome (activation or refusal);
  `fixtures/negative/` holds sources SAP must refuse. The results of SAP (activation messages,
  `$metadata`, responses, ABAP Unit results, export of the released objects) go to
  `conformance/btp/<release>/`; `rapt conformance compare` confronts them with Open RAP Runtime.
- **Conformance metrics (provisional D100, final D193).** `pnpm conformance` writes
  `conformance/report.json`: verdicts identical to SAP BAIP, normalized `$metadata` difference,
  green protocol cases; it prints the number of known gaps per section. The CI fails when an
  indicator goes back compared to `main`. To come: identical ABAP Unit results, once round 3 gives
  those of SAP; the report on the website.
- **abaplint gaps (provisional D102, final D80).** Each gap of the transpiler and runtime listed in KNOWN_GAPS.md was
  checked again on the latest versions (2.14.33) and fixed in our layers when possible: exact
  classic SQL writes and `DELETE dbtab FROM @wa` by the kernel, typed aggregates, `SELECT …
  ENDSELECT` with a field list, `int8` loop bounds, enumerated objects as text. No upstream issue
  at the time (decision of the maintainer); since D215, each new workaround is proposed to abaplint
  as a pull request. The packed arithmetic of the runtime is exact for `+`, `-`, `*`
  and `MOD` since `@abaplint/runtime` 2.14.41 (final D117), and for the division since 2.14.46
  (final D152).

## Phase 1: transactional Fiori elements

- **Complete draft (D81).** The draft becomes a second persistence of the same managed runtime:
  the buffer is keyed by `%tky`, and operations, determinations, validations, actions and EML go
  through it. `SiblingEntity` (to-one navigation to the instance with the same key and the
  opposite `IsActiveEntity`) replaces the workaround of D58. `on modify` determinations run on
  each change of the draft; `Prepare` runs exactly what `draft determine action Prepare` lists;
  `Activate` runs `Prepare` then the save sequence. State messages are stored per `%state_area`
  and exposed through `SAP__Messages` and `Common.Messages`. Actions run on a draft instance.
- **OData complements (D83a).** Nested `$expand` (one query per level, no N+1, configurable
  maximum depth), `any`/`all` as `EXISTS` subqueries with the DCL of the target applied, JSON
  batch (OData 4.01, `atomicityGroup` as a LUW), `$value`.
- **Side effects (D82).** `determine action`, and side effects that trigger it
  (`Common.SideEffects` with `TriggerAction`); the OpenUI5 UI calls `requestSideEffects` on the
  declared targets instead of reading the whole object again.

## Phase 2: Fiori elements generation and analytics

- **Fiori elements applications (D80).** `"ui": { "kind": "openui5" | "fiori-elements" }` in
  `rapt/config.json` (default `openui5`), also offered by `rapt floorplan --kind`, the VS Code
  command and `rapt agent`. In `fiori-elements` mode, our generator writes a `webapp/` folder
  (manifest, component, i18n, `index.html`, `ui5.yaml`) with a relative bootstrap and no CDN URL:
  SAPUI5 is provided by the SAP platform where the application is deployed, under the license
  of the customer. `rapt dev` neither serves SAPUI5 nor runs this application. The OpenUI5 UI
  stays the default.
- **ALP and OVP (D84).** All the qualified `@UI.chart`, `@UI.presentationVariant` and
  `@UI.selectionPresentationVariant`; visual filters; `@Aggregation.default` gives
  `Aggregation.ApplySupported`. The content of the OVP cards comes from qualified annotations;
  `rapt/config.json` keeps only what SAP puts in the manifest.
- **Extended `$apply` (D83b, final D235).** `topcount`/`bottomcount`, `orderby`, `skip`, `top`, `concat`,
  transformations after `groupby`; to come: `compute`, and aggregates on a CDS hierarchy.

## Phase 3: ABAP test foundation

- **ABAP Unit (D96).** The test classes are transpiled; clean-room `cl_abap_unit_assert`, SQL and
  CDS test doubles (temporary PostgreSQL schema), RAP BO test doubles, after checking that each
  class is released for SAP BAIP. `rapt test [--json]` on a fresh database, a Test Explorer in
  VS Code and a `rapt agent` tool.
- **Catchable SQL errors (D91).** Our database adapter turns a PostgreSQL error into a
  `CX_SY_OPEN_SQL_DB` exception, catchable in ABAP; the savepoint keeps the LUW usable.

## Phase 4: CDS and RAP fidelity

- **CDS (D86)**, one pull request per item: `$session.user`, `system_language`, `client` (final D103); to-one
  association paths (final D100); WHERE (final D101) and explicit joins (final D104); aggregates and `GROUP BY` (non-transactional
  view, final D105); unions (final D106); parameters (final D107); hierarchies (final D108). Everything stays compiled to PostgreSQL views.
- **Currencies and conversion exits (D92).** Conversion exits allowed in ABAP Cloud (`ALPHA`,
  `ISOLA`, `CUNIT`), applied in the OData layer and `/ui2/cl_json`; shift of the currency
  decimals in OData (as with TCURX); `CURRENCY_CONVERSION` in CDS on the exchange rates (final D232).
- **Late numbering (D87).** `adjust_numbers` in the save sequence, provisional keys rewritten in
  the buffer, final keys returned after the commit (D109); `CONVERT KEY` (D150), draft (D240).
- **Complete EML (D88).** `AUGMENTING` and `RELATING TO` (EML on a projection BDEF: D227; the dynamic
  forms: D239).
- **From the triage of the known gaps (D196).** Done in D217 to D226: view
  extensions, included structures, right outer joins, parameterized views in ABAP SQL, ABAP SQL
  functions, views that only ABAP reads. To come: external entities; the
  work after a commit (background processes, events, e-mails) that survives a stop of the
  application, with retries.
- **Events, change documents, extensions, attachments (D89).** `RAISE ENTITY EVENT` published
  after the commit, local event handlers; change documents written by the managed runtime (final
  D119: written at save, read with `cl_chdo_read_tools`; left: `I_ChangeDocument_2`, a real
  asynchronous write);
  `extensible` and extensions merged in the IR; `Edm.Stream` attachments with `$value`.
- **Exact decimals (D90).** The classic SQL writes from a work area or a table are exact (final D80);
  the abaplint runtime computes `+`, `-`, `*` and `MOD` of packed numbers exactly since 2.14.41
  (final D117), and the division since 2.14.46 (final D152), without a rewriting of our own.
  `UPDATE … SET` is left. The seventh decimal of `TIMESTAMPL` stays lost.

## Phase 5: standard layer

- **Objects that are not in the project (D94).** Today an object the project uses and Open RAP
  Runtime does not have stops the build (the transpiler runs with `unknownTypes: compileError`,
  and abaplint reports "contains unknown", or CDS005): the application is not generated, whatever
  the object. The Cloudification Repository of SAP (Apache-2.0, read with the loader of ROSA)
  only lists the APIs of SAP: content under a namespace such as the Flight reference scenario
  (`/DMO/I_Agency` is not in the SAP BAIP set, although the trial has it) or the objects of other
  software components of a customer are not there. So the check tells apart three families, from
  a versioned snapshot of the SAP BAIP set, offline:
  - **An object of SAP** (no customer namespace, not Z or Y: `I_*`, `CL_*`, `IF_*`, SAP tables):
    - released and provided by Open RAP Runtime: nothing to report;
    - released on SAP BAIP but not provided by Open RAP Runtime: valid on SAP, so not refused in
      `standard` mode: a warning ("released on SAP, not provided by Open RAP Runtime", pointing to
      KNOWN_GAPS.md), and the application is built; the ABAP that uses the object fails at runtime
      only when it runs (a runtime error naming the object, as a short dump would), the rest of
      the application works. A CDS view that reads or associates such a view cannot be compiled to
      SQL: an error with the same message, and the view is listed in the needs of the standard
      layer (D95);
    - deprecated: a warning with its successor, offered only when released on SAP BAIP (a successor
      of SAP Cloud ERP only is named as such);
    - not in the SAP BAIP set: an error, as SAP refuses it ("not released for ABAP Cloud
      development"): `MARA`, `CL_GUI_ALV_GRID`.
  - **An object under a namespace** (`/DMO/`, `/XYZ/`): never "not released": an error "not in the
    project", with the way to add its sources.
  - **A Z or Y object not in the project** (another package, another repository): the same.
  - **Sources of other repositories**: `rapt/config.json` declares folders of abapGit sources
    (another repository of the customer, an open-source library, the Flight reference scenario
    once its license is checked), compiled with the project and never written by `rapt abapgit`.
  - The check stays per object (SAP releases objects, not methods). `rapt new` also declares ROSA
    among the MCP servers of the created projects. Low priority: after the fidelity of the draft,
    OData and CDS.
- **Standard views (D95).** Only views released on SAP BAIP, completed with their published
  elements; one consistent set of reference data with integrity tests; texts from CLDR (EN, FR,
  DE, then ES, IT, JA); units from UN/ECE Recommendation 20, with a mapping to the common SAP
  codes written by the project; session language from `sap-language` or `Accept-Language`.

- **Software components of a workspace (D159).** On SAP, the applications of a business live in
  one system: a CDS view of one software component reads the views another one has released for
  use in the system (contract C1), and the system refuses the objects that are not released. Here
  each application compiles its own sources and owns its tables (D157): its CDS views cannot read
  those of another application, even on one shared database (KNOWN_GAPS.md). The design:
  - **Declaration.** `rapt/config.json` of the consumer names its components:
    `"components": [{ "name": "core", "source": "../core" }]`, a folder of the workspace with its
    own `rapt/config.json` (an application of the launchpad, or a library of views). The
    compiler loads its sources read-only, as the sources of another repository of D94: never
    built into the consumer, never written by `rapt abapgit`, never adjusted by its schema.
  - **Release.** Only the objects the component releases can be used: a CDS view entity, a
    table entity or a simple type with the release state *Use System-Internally (C1)*, as ADT
    sets it. Using another object is an error positioned in the source of the consumer (a new
    code, `CMP001`: "… is not released for use in other software components"), as on SAP. The
    release is read from the abapGit files of the component (the format ADT and abapGit give the
    API state is to be settled on the trial: a question of the round of D159); until then
    `rapt/config.json` of the component may list `"released": [...]`.
  - **What the consumer may do.** Read: `select from`, joins, associations to released views,
    value helps, ABAP SQL `SELECT` of its behavior pools. Not write: no EML `MODIFY` on a business
    object of the component (EML on its released BO interfaces, in the LUW of the consumer: D160); a Web API
    of the component (D158) stays the way in for its writes.
  - **SQL.** The views of the consumer name the objects of the component in a placeholder schema
    (`"rapt_component_core"`), renamed at the start by the runtime as the ABAP SQL schema of
    D157: `RAPT_COMPONENT_CORE_SCHEMA`, by default the schema `core`, then `public` when the
    component is alone in its database. The ABAP SQL views of the consumer
    (`<schema>_rapt_abap`) read them the same way. The database user of the consumer needs
    `USAGE` and `SELECT` on the schema of the component; the start checks it and says which
    grant is missing.
  - **Order and changes.** Each start of the component drops and creates its views (`CASCADE`;
    D140 for a changed table), those of its consumers on them too: the runtime of a consumer recreates its views
    when a query fails with `42P01` (relation does not exist) and runs it again, once. The
    launchpad (`rapt launchpad`) starts the components first (`depends_on` in the
    `docker-compose.yml`) and points them at one database with one schema each.
  - **Development.** `rapt launchpad dev` builds the components first; a change in a component
    rebuilds its consumers. `rapt check` of a consumer reports a released view it uses that
    the component no longer releases.
  - **Steps.** 1 (done, final D159): declaration, loading and the release check in the compiler
    (`rapt check`, diagnostics CMP001 to CMP003); 2 (done, final D159): SQL with the placeholder
    schema and its renaming, the grants check, a consumer and a component on PostgreSQL in the
    tests, CMP004 for what the database of a component does not hold; 3 (done, final D159): the
    recreation after `42P01`, the order and the shared database of the launchpad (LPD016),
    `rapt launchpad dev`; 4 (done, final D159, its format to be confirmed by round 3): the release state read from abapGit once
    the trial has settled its format, and the round trip of a consumer and a component.
  - **Questions for the trial.** The abapGit format of the API state (C1) of a CDS view entity;
    the message of SAP when a view of another software component that is not released is read;
    whether a C1 release of a projection view or of an interface view (`I_`) is what SAP
    recommends for reads across components.

- **Business object interfaces across components (D160).** On SAP, a software component writes
  the business object of another through its released BO interface: a BDEF `interface;` over
  views with `provider contract transactional_interface`, released for use in the system (C1),
  and EML on it (`READ ENTITIES`, `MODIFY ENTITIES`, actions, `%is_draft`). Both run in one
  system, so in one LUW: the determinations, validations, prechecks, feature and authorization
  checks, locks and numbering of the component run in the save sequence of the caller, and one
  `COMMIT ENTITIES` saves both business objects or neither. Here a component is another
  process (D159): a call to its Web API would commit on its own, before the caller saves. The
  design keeps the LUW:
  - **The behavior of the component runs in the caller.** A consumer that uses a released BO
    interface loads, read-only, the business object behind it: its BDEF, its behavior pools and
    the classes they use, its tables, draft tables and authorization objects. The consumer
    builds it into its application as a business object of its own, whose tables are those of
    the component (the placeholder schema of D159, renamed at the start). Its EML on the
    interface is delegated to that business object as on SAP, in the transactional buffer of
    the consumer: one LUW, one PostgreSQL transaction (D23), on the one database of the
    launchpad (D159 step 3). A failure in either business object rolls back both.
  - **Checks as in the component.** Determinations and validations, `precheck`, instance and
    global feature control, instance and global authorization (the authorization objects of
    the component, checked against the business roles of the user, who is the same behind the
    launchpad), `ETag`, numbering (its number range objects, in its schema), late numbering,
    change documents. The locks are those of the database (`SELECT … FOR UPDATE NOWAIT`, the
    same rows the component locks), and its drafts are those of the component (its draft tables
    and its draft administration, in its schema): a draft the component holds for another user
    is `DRAFT_LOCKED` to the consumer too, and an instance the consumer locks is locked for the
    component until the commit.
  - **Only what the interface exposes.** The fields, associations, operations and actions of the
    interface (`use create`, `use action …`); anything else is an error at its position, as the
    syntax check of SAP gives it. `IN LOCAL MODE` is never allowed on another component. The
    entities behind the interface are never exposed by the services of the consumer.
  - **One release of the behavior.** The consumer runs the behavior of the component as it was
    when the consumer was built. The component writes the fingerprint of its released business
    objects in its schema at each start; a consumer built on another one refuses its EML on the
    interface with a clear error (rebuild the consumer). `rapt launchpad` builds them together,
    and `rapt launchpad dev` already rebuilds the consumers of a rebuilt component (D159).
  - **After the commit.** The business events (D134), mails and jobs the behavior of the
    component raises are written in its tables in the same transaction (its schema), and
    delivered by the consumer after the commit, as the component would.
  - **Grants.** The database user of the consumer needs `SELECT, INSERT, UPDATE, DELETE` on the
    tables of the business object behind the interface (and its draft and runtime tables), in
    the schema of the component; the start checks them and writes the missing grants, as D159
    does for the reads. On separate databases (no launchpad), EML on a component is an error:
    there is no LUW across two databases.
  - **Steps.** 1 (done, final D160): BO interfaces within one application (`interface;` BDEF,
    transactional interface views, `use` of the operations, EML delegated to the base business
    object), as on SAP; 2 (done): the release (C1) of an interface by a component and `READ ENTITIES` on it from a
    consumer, the tables of the component as views of the consumer on its schema; 3 (done): `MODIFY ENTITIES`, actions and drafts on it in the LUW of the consumer (checks,
    locks, numbering, save sequence), with the grants; 4 (done): the fingerprint of the release,
    checked at the start and at the first EML of a LUW, and what the component saves with (its
    change documents and jobs in its tables, its events and e-mails after the commit).
  - **Questions for the trial.** The message of SAP for EML on an interface that is not
    released, and on an entity of another component that is not an interface; whether a
    behavior pool of a component may call `COMMIT ENTITIES` inside the save sequence of another
    (it may not, on SAP: an error of the RAP runtime).

## Phase 6: tools

- **ABAP debugging (D97, final D219), done** for `rapt dev`, `rapt test` and
  `rapt launchpad dev` (D231).
- **Data preview, SQL trace, runtime errors (D98).** Under `/$rapt/` in `rapt dev` only: preview
  of any entity or table, trace of each statement with its ABAP position, runtime errors stored
  with their ABAP stack and opened at the faulty line from VS Code.
- **Quality and clean-up (D101).** `rapt check --quality` with abaplint rules close to the cloud
  ATC variant of SAP (`ATC0xx` diagnostics); `rapt clean` with the quick fixes of abaplint, and
  ABAP cleaner when the user has installed it.

## Phase 7: complements

- **Real-time collaborative draft (D93).** WebSocket instead of polling, field locks, `ShareAll`.
  Based on the public documentation of SAP only; if it is not enough for a protocol compatible
  with Fiori elements, the channel stays specific to Open RAP Runtime and the gap goes to
  KNOWN_GAPS.md.
- **OData V2 (D85).** A V2 protocol adapter on the same layers, at the Gateway URL
  (`/sap/opu/odata/sap/<binding>/`), for the `ODATA V2 - UI` and `ODATA V2 - Web API` bindings;
  draft not covered.

## Other leads

- CDS expressions: `CAST` to a CDS type or an enumerated type, `Type.#CONST` constants in the
  views, `BETWEEN`.
- Value helps: fixed values of the domains, several qualified value helps per element.
- Variants shared between users, order of the columns.
- Personalization of the launchpad by the user, notifications.
- MCP: stdio transport, resources (the `$metadata`, the documentation), OAuth authorization of
  the protocol.

## Not planned

See the *Not planned* section of [KNOWN_GAPS.md](../KNOWN_GAPS.md).
