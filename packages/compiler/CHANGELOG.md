# @open-rap/compiler

## 0.16.2

### Patch Changes

- 8847cac: Update dependencies: fastify 5.12.10 (security fix GHSA-7qrp-hgc9-5878), chevrotain 13.7.0, nodemailer 11.4.1, fast-xml-parser 5.12.2, kysely 0.29.10 and PGlite 0.6.4. A sender or recipients the mail composer cannot read as addresses raise `cx_bcs_mail` in `cl_bcs_mail_message`.
- @open-rap/model@0.16.2

## 0.16.1

### Patch Changes

- f926dba: A view reads views that the service does not expose, `UNION` branches included; `key cast( … )` in a view entity; `rapt test` leaves out the tests of the components; a doubled quote in an annotation of an access control (D214)
- @open-rap/model@0.16.1

## 0.16.0

### Minor Changes

- 1940627: The ABAP code reads the additional properties of a communication arrangement with `cl_com_arrangement_factory`, the key of a webhook signature for example; their values come from `COMMUNICATION_ARRANGEMENT_<SCENARIO>` (D213)

### Patch Changes

- @open-rap/model@0.16.0

## 0.15.0

### Minor Changes

- b794f35: HTTP services: a class with `if_http_service_extension` answers the requests to `/sap/bc/http/sap/<name>`, for a user, a communication user or, in the enhanced mode, without sign-in (D212)

### Patch Changes

- Updated dependencies [b794f35]
  - @open-rap/model@0.15.0

## 0.14.6

### Patch Changes

- 9418e2e: A drop-down list in edit mode shows the text of the values following the text arrangement of the field (`@UI.textArrangement`), as in display mode, instead of their code.
- 41f5d22: The warnings and the information messages of a save or an action that succeeds are shown in a dialog, and the only success message of an action in the toast, as in SAP Fiori elements.
- Updated dependencies [9418e2e]
  - @open-rap/model@0.14.6

## 0.14.5

### Patch Changes

- b1a6afd: The button of a static action in a list report runs the action without a selected row, also in an empty list: the press was ignored.
- @open-rap/model@0.14.5

## 0.14.4

### Patch Changes

- @open-rap/model@0.14.4

## 0.14.3

### Patch Changes

- 43b4528: A new draft and its children get their keys from the `early numbering` handlers of the business object, and the characteristics a projection BDEF adds to a field (`readonly`, `readonly : update`, `mandatory : create`) apply to the writes, not only to `$metadata` and the UI.
- @open-rap/model@0.14.3

## 0.14.2

### Patch Changes

- 8cd4461: On a phone, the conditions of a filter open in full screen, with the operator and the remove button on a line and the values below, as in SAP Fiori elements: the input was squeezed next to the operator, or cut by the edge of the screen.
- @open-rap/model@0.14.2

## 0.14.1

### Patch Changes

- 06843c0: *Adapt Filters* offers every simple property of the entity that is not hidden, as SAP Fiori elements, and an intent parameter or the `parameters` of a tile on one of them brings it into the filter bar instead of being ignored. A parameter that is no filter field is reported (LPD019 for a tile, a warning in the log of UI5 otherwise). `@Consumption.filter.hidden` now applies, and a mandatory filter is always shown.
- c35eec4: `SELECT DISTINCT` of a CDS view entity removes the duplicates: the `DISTINCT` was ignored without a message. `EXCEPT` and `INTERSECT`, compiled as their first `SELECT` only, are refused (CDS002).
- 85c5142: The instance feature control of a creation by association (`create ( features : instance )`) applies in a draft: the handler reads the draft, *Create* is disabled, and a creation it forbids is refused in the draft instead of at *Save*.
- Updated dependencies [c35eec4]
  - @open-rap/model@0.14.1

## 0.14.0

### Minor Changes

- e86d0a6: `DraftUUID` is no longer a property of the draft entities, as on SAP: neither in the `$metadata` nor in the payloads. A client that reads it takes `DraftAdministrativeData/DraftUUID`.

### Patch Changes

- 6fdc353: On a phone, `showClearButton` shows *Clear* in the dialog of the filters. It was hidden with no replacement.
- Updated dependencies [e86d0a6]
- Updated dependencies [6eb2d35]
  - @open-rap/model@0.14.0

## 0.13.0

### Minor Changes

- 8587d6b: A CDS table function and an `extend view entity` are refused with CDS002 even when nothing uses them (they were dropped in silence, and an extension replaced the view it extends); an external entity gives a warning. Each known gap has its status for 1.x.
- a309b3d: ABAP Unit: the RAP BO test doubles. `cl_botd_txbufdbl_bo_test_env` replaces a business object by a transactional buffer (fields handler, configured failures, drafts), `cl_botd_mockemlapi_bo_test_env` by configured EML responses, actions included, and verifies the calls.
- 5ae1bfb: Supported platforms: Node.js 22, 24 and 26, PostgreSQL 15 to 19, each tested by the CI; the start names another version in its log. PostgreSQL 14, which reached its end of life, leaves the list. Deprecation policy: what goes away in a major version is a warning first (`rapt check`, the log of the start).
- 97ce719: ABAP Unit in the Testing view of VS Code: the test classes and their methods, a run of a selection, the failures at their line. `rapt test --list` names the tests without running them, and `--filter` may be given several times. `rapt agent` has the tool `rapt_test`.

### Patch Changes

- 9d3ca1e: The distance to SAP BAIP is counted in `conformance/report.json` (verdicts, `$metadata`, scenarios of SAP Fiori elements), and the CI refuses a change that makes it grow without a reason.
- @open-rap/model@0.13.0

## 0.12.1

### Patch Changes

- 8ccd2cb: Collaborative draft: when another user saves or discards the draft, the object page leaves the edit mode and shows the active instance, or the list for a new draft, with a message; it stayed on an empty form. The message of an invitation is translated.
- @open-rap/model@0.12.1

## 0.12.0

### Minor Changes

- d7976b5: ABAP Unit: the test doubles of the database. `cl_osql_test_environment` doubles the tables and CDS entities ABAP SQL reads and writes; `cl_cds_test_environment` tests a CDS entity, or a business object through EML, over doubles of its data sources (unit and hierarchy tests, `enable_double_redirection`, `create_for_multiple_cds`).
- 4d7431a: ABAP Unit: `rapt test <src>` runs the test classes of the project (test includes and global test classes) on a database in memory, with `cl_abap_unit_assert`; `--filter` selects tests, `--json` is for tools. The generated application does not contain the tests. The determinations on modify now also run for the EML of a background operation, a job or an event handler, no longer at the end of an OData request only.
- 9ccbfbb: On an object page with draft, the actions and the custom actions of the header stay in edit mode and run on the draft, after its pending changes are sent; the active instance changes with *Save*. The operation control of a draft (`__OperationControl`) is computed on the draft. The activation keeps the read-only fields that an action or a determination changed in the draft: they were lost. Without draft, nothing changes.
- 2f5fb64: The lock of a draft ends 15 minutes after its last change, as on SAP, whatever the way in: a Web API or the EML of another business object can then change the active instance. Going on with a draft whose active instance was changed in the meantime is refused (`409`, `DRAFT_OUTDATED`, by the total ETag): discard it. The list tells *Locked by Another User* from *Unsaved Changes by Another User*. The runtime table `rapt_draft_admin` gets a column, added at the start.
- 5dd1202: The public contract is written down (`docs/PUBLIC_API.md`) and protected by a test. The project files (`rapt/*.json`, `launchpad.json`) have JSON schemas: `rapt check` reports a misspelled setting or a value of the wrong type with its line (CFG004, LPD018) instead of ignoring it, and VS Code completes them. An unknown `rapt` command is refused before the sources are read.

### Patch Changes

- Updated dependencies [2f5fb64]
  - @open-rap/model@0.12.0

## 0.11.3

### Patch Changes

- 8631a19: The documentation gains the road to 1.0: what version 1.0 promises and what is left before it.
- @open-rap/model@0.11.3

## 0.11.2

### Patch Changes

- @open-rap/model@0.11.2

## 0.11.1

### Patch Changes

- @open-rap/model@0.11.1

## 0.11.0

### Minor Changes

- f8e9783: D180: bridges to the ABAP syntax of 9.15 to 9.21 that abaplint does not know yet. `DELETE DUPLICATES FROM itab [COMPARING …]`, a data object as a logical expression (`IF dobj.`, `xsdbool( dobj )`, `COND … WHEN dobj`), Boolean value expressions (`flag = a > 0.`, target `c LENGTH 1`) and the built-in functions `factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower` pass `rapt check` and run. The forms a bridge does not cover are refused with ABP014. Each bridge, and each older workaround of an abaplint gap, has a probe test that fails once abaplint knows the construct (docs/ABAPLINT_BRIDGES.md). The rewrite of host components after an alias (`@( ls-comp )`) is removed: the transpiler translates them right.

### Patch Changes

- Updated dependencies [f8e9783]
  - @open-rap/model@0.11.0

## 0.10.4

### Patch Changes

- 9e8e477: The actions of the generated UI follow SAP Fiori elements (D175).
  
  - The list report selects several rows.
  - A table action under instance feature control is enabled when one of the selected rows allows it, and runs only on the rows that allow it, after a warning.
  - A deletion is confirmed with *Delete* instead of *OK*.
  - The header actions of an object page are hidden, not greyed out, while it is edited.
  - Texts with an apostrophe and an argument (French *Nom d'utilisateur : {0}*) are shown right.
- 8f1cd14: The generated UI displays values as SAP Fiori elements does (D176).
  
  - Booleans show as *Yes* / *No*.
  - A criticality shows with its icon (`criticalityRepresentation: #WITHOUT_ICON` hides it).
  - Empty values show as "–".
  - A list with no matching row shows an illustrated message.
  - An object being created is titled *New Object*.
  - The breadcrumbs show only the pages above the current one.
- 19cfaff: The filter bar of a list report follows SAP Fiori elements (D174). The standard view is named *Standard*. The search has no label and the filter fields have no operator placeholder. The *Clear* button is hidden unless `ui.settings.<EntitySet>.listReport.showClearButton` is set. `ui.settings` in `rapt/config.json` is new: it holds the page settings of the manifest of SAP Fiori elements and works in both modes.
- 3174557: The filter bar uses the controls of SAP Fiori elements (D177).
  
  - A field with a fixed value list (`@ObjectModel.resultSet.sizeCategory: #XS`) is a drop-down list of its values.
  - A date filtered on one value or one range is a `DynamicDateRange` with semantic dates (*Today*, *This Week*, *Last X Days*…). A variant keeps those dates as such, so *Today* stays today.
- cdcfdd6: `ui.settings.<EntitySet>.listReport.liveMode` in `rapt/config.json` turns on the live mode of the filter bar, as `liveMode` in SAP Fiori elements: there is no *Go* button, and the filters apply as they change (D179). The default stays *Go* button mode.
- 55e5962: The generated UI and the launchpad follow SAP Fiori on a phone and in the shell bar (D178).
  
  - On a phone, the filter bar of a list report shows the search and a *Filters (n)* button; the filter fields open in a dialog with *Go* and *Adapt Filters*.
  - The back button of the shell bar of an application shows only when there is a page to go back to.
  - `help` of `launchpad.json` adds a *Help* button to the shell bars (LPD017 when it is not a URL or a path).
- Updated dependencies [19cfaff]
- Updated dependencies [cdcfdd6]
- Updated dependencies [55e5962]
  - @open-rap/model@0.10.4

## 0.10.3

### Patch Changes

- 2fcf6bf: On a phone, *Save* stays in the footer of an object page in a draft: the text of the draft indicator is shortened with an ellipsis (D172).
- @open-rap/model@0.10.3

## 0.10.2

### Patch Changes

- 3ca5196: On a phone, the overflow button "…" of the toolbars opens its menu again: a workaround of OpenUI5 1.154, whose popover failed before it was rendered (D171).
- @open-rap/model@0.10.2

## 0.10.1

### Patch Changes

- d775e9e: The shell bar of the applications follows the shell header of the SAP Fiori launchpad: a back button, the name of the launchpad before the title of the application (D170). A business configuration opened with `skipRootEntity` has no list report: no breadcrumb to it, its route opens the singleton. *Custom Business Configurations* lists the name, the description and the application, grouped by configuration group.
- @open-rap/model@0.10.1

## 0.10.0

### Patch Changes

- @open-rap/model@0.10.0

## 0.9.2

### Patch Changes

- 2978d4a: A path expression to a view the service does not expose (`_Stats.NoShows` on an aggregate view) reads that view, as on SAP: the view is built; it compiled to NULL without a diagnostic.
- @open-rap/model@0.9.2

## 0.9.1

### Patch Changes

- f43f063: Business configurations (D168): in a project that already has a service with a UI binding, `rapt generate bcobject` exposes the configuration in that service, and its maintenance object names its binding, instead of writing a second service the project could not build (PRJ001); an entity set of the same name is refused before anything is written. A maintenance object of a service with a UI and a Web API binding served together no longer fails the build of the Web API (SMBC002).
- @open-rap/model@0.9.1

## 0.9.0

### Minor Changes

- e4ed73c: Business configurations, step 3 (D168): `rapt generate <src> bcobject <table>` writes the business configuration of a table of codes as the wizard *Maintenance Object* of ADT does with *No Transport*: the singleton BO with draft, its projections and metadata extensions, the behavior pool with the authorization of `S_TABU_NAM`, the draft tables, the service and binding, and the maintenance object for *Custom Business Configurations*.
- a79d926: Business configurations, step 1 (D168): the singleton root that the SAP generator of a Maintenance Object writes is supported — a literal key, the max of the change times without GROUP BY over `I_Language`, `with draft` and `with unmanaged save` on a root without a table, `draft action ( features : instance ) Edit` with `%action-Edit` in the features and the global authorization, the codes as draft children, and the keys of a new draft asked in a dialog by the generated UI.
- 71ab586: Business configurations, step 2 (D168): the maintenance object `<name>.smbc.json` is read and checked against the service of the application (SMBC001 to SMBC004), and the launchpad has the app *Custom Business Configurations* (Administration space, catalog `RAPT_BC_BUSINESS_CONFIGURATIONS`), which lists the configurations whose service the user may call and opens them in their application (the object page of a singleton with `skipRootEntity`).
- 20b77ed: Business configurations, step 3b (D168): text tables. The foreign keys of a table source (`#KEY`, `#TEXT_KEY`, `#NON_KEY`) are written to the abapGit XML as abapGit writes them; `_Text.Text : localized` in a projection reads the text in the language of the request; a path from a draft reads the draft of a target of the same BO; a new draft gets its literal elements. `rapt generate bcobject` takes the text table of the configuration (a foreign key `#TEXT_KEY`): a text entity maintained in the same draft, the text in the list and a *Texts* facet.

### Patch Changes

- Updated dependencies [a79d926]
- Updated dependencies [71ab586]
- Updated dependencies [20b77ed]
  - @open-rap/model@0.9.0

## 0.8.3

### Patch Changes

- 8190c19: The tile of an intent opens the list report of its semantic object when the service has several root entity sets (`#Closure`), with its parameters and title; the breadcrumbs of an object page lead back to its own list report (D167).
- @open-rap/model@0.8.3

## 0.8.2

### Patch Changes

- 6f6d8b3: Maintain Business Users on a phone: the status moves into the row and the actions column is narrower, so the user column is no longer squeezed to a letter a line.
- @open-rap/model@0.8.2

## 0.8.1

### Patch Changes

- 2264f8d: D160: a consumer builds the views the behavior pools of a component read with ABAP SQL, released or not, as on SAP (before, the check of the pool of the component failed with ABP004 on a view the consumer does not name, such as a value help of the component).
- @open-rap/model@0.8.1

## 0.8.0

### Minor Changes

- f52acec: OpenUI5 comes from its CDN by default, at the version of the packages (`https://sdk.openui5.org/<version>/`): the pages bootstrap from it, the `Component-preload.js` of an application holds its own files and `/resources/` redirects to the CDN, so the server compiles no theme. `UI5_CDN` sets another CDN, or `off` for the npm packages: the generated Dockerfiles then prepare the bundles, the themes and the preloads of the applications when the image is built (`ui5-build/`, `prepareUi5`), instead of on the first request (D166).

### Patch Changes

- @open-rap/model@0.8.0

## 0.7.0

### Minor Changes

- cc70eef: `rapt abapgit` writes the draft tables SAP needs when the project does not define them (`--check` reports them), `rapt check` checks the draft tables as SAP does (BDEF039: defined as a table or a table entity, a field per element of the same type, the admin include, the client, `DRAFTUUID` with late numbering), table entities read `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only` and `not null`, and `rapt/seed.json` takes `"X"` and `""` for an `abap_boolean` field (D164).
- cc2f8fa: A launchpad serves one MCP server at `/mcp` with the tools of every application behind it, named after their application (`travel_Travel_list`); each call is run by its application with the token of the request, so an agent is configured once (D163).

### Patch Changes

- 472c733: A component builds the views it releases even when its own service does not expose them, so that the applications that read them find them in its schema, and `rapt check` of the component reports their errors; a view with joins brings the views it reads into the model, instead of an empty relation in its SQL (D165).
- @open-rap/model@0.7.0

## 0.6.0

### Minor Changes

- 3e73647: D160: `cl_chdo_read_tools` reads the change documents of a change document object of a component in the tables of the component, also when the consumer runs the code that reads them.
- b1bcbb3: BO interfaces across components: a component of the workspace releases a BO interface (API state C1 of its BDEF, or `released` in its `rapt/config.json`); an application that uses it runs the business object behind it on the tables of the component, views of its schema on the schema of the component, and reads it with `READ ENTITIES` and ABAP SQL on the interface view (CMP001 for an interface that is not released, D160 step 2). `newBusinessObject` is exported by the compiler.
- 5f667f8: BO interfaces across components: `MODIFY ENTITIES`, actions and drafts on the released BO interface of a component run in the LUW of the consumer, with the authorizations (the roles and authorization objects of the component), locks, drafts (its draft administration), number ranges, determinations and validations of the component; one commit saves both business objects or neither, and the start checks the grants to write the tables of the component (D160 step 3).
- f766e35: What the business object of a component saves with stays the component's when another application saves it through its released BO interface (D160 step 4): its change documents are written in its tables with its change numbers, its application jobs are scheduled in its table and run by its scheduler, its RAP business events (with its event bindings) and its e-mails (with its templates) go out after the commit of the application. An application that defines BO interfaces writes the fingerprint of its release (`rapt_release`); an application built on it refuses, at its start and at its first EML of a LUW on it, a component started from other sources.
- 4bebe4b: BO interfaces: a BDEF `interface;` over projection views with `provider contract transactional_interface` uses the operations, actions and associations of a business object; `READ ENTITIES` and `MODIFY ENTITIES` on it run that business object with all its checks, in the LUW of the caller, and refuse what the interface does not use and `IN LOCAL MODE` (ABP006, BDEF026, D160 step 1).
- c77560b: A component of the workspace also releases its data elements, domains, structures, classes, interfaces and message classes (API state C1 or `released`), as ADT does; a released class runs in the consumer. The uses of the objects of a component are found by their context: a name the source declares itself (a data object, an alias, a parameter), a member (`ls_row-field`, `_Assoc.Field`), a comment or a text is no longer a use, so it no longer raises CMP001 (D162).
- 9235a4b: A service with a UI and Web API bindings is served with both, as on SAP: each Web API at its own path with its own `$metadata`, on the same RAP runtime and database; a draft of the UI locks the active instance for the Web API (D158).
- 0459d8e: A project can declare the components of its workspace (`components` of `rapt/config.json`): their views, tables and types are loaded read-only for its CDS, and only what a component releases (`released`) may be used (CMP001 to CMP003, D159 step 1).
- 934ba39: An application reads the released views of the components of its workspace on one database: its views read them in the schema of the component (`RAPT_COMPONENT_<NAME>_SCHEMA`, else the schema named after it), and the start checks that schema and says which grant the database user lacks; a custom entity, a hierarchy or an entity with parameters of a component is refused (CMP004, D159 step 2).
- f7cbc5f: The views of an application on its components are recreated when a component starts again (a read failing with `42P01` applies the schema again and runs once more), and the launchpad orders them: `rapt launchpad` puts the applications linked by components on one PostgreSQL, a schema each, the components started first; `rapt launchpad dev` runs them on `DATABASE_URL`, a schema each, and rebuilds the consumers of a rebuilt component (LPD016, D159 step 3).
- 02c87f7: A component releases its views as on SAP: the API state *Use System-Internally (C1)* that ADT sets and abapGit writes (`<name>.apis.xml`) is read, a deprecated one warns at each use (CMP006), one that cannot be read warns (CMP005); `released` of `rapt/config.json` stays for the objects without one. `rapt abapgit --suffix` of a consumer renames its references to its components, so that a component and its consumer copied with the same suffix match on the trial (D159 step 4).

### Patch Changes

- Updated dependencies [3e73647]
- Updated dependencies [b1bcbb3]
- Updated dependencies [5f667f8]
- Updated dependencies [f766e35]
- Updated dependencies [4bebe4b]
  - @open-rap/model@0.6.0

## 0.5.0

### Minor Changes

- f234eb5: `rapt agent` tests the behavior of the sources (D153): `rapt_request` sends OData requests to the application built from them, with its own development database; `rapt_metadata` gives the `$metadata` or the model, of one entity; `rapt_conformance` compares with the `$metadata` of SAP BAIP; `rapt_check` filters by severity and limits the list. `rapt ir` without `--out` writes its diagnostics to stderr.

### Patch Changes

- ba4c0a9: The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.46
  (`@abaplint/core` 2.120.136): the division of packed numbers is exact beyond 15 significant digits,
  rounded half away from zero to the decimals of the target (D152); as on SAP, a data object can no
  longer be declared after an expression with a helper variable of the same name (ABP004);
  dependency updates (jose 6.3.0, nodemailer 10.6.4).
- @open-rap/model@0.5.0

## 0.4.0

### Minor Changes

- 1ea351c: RAP change documents (D119): `changedocuments master`, `changedocuments dependent` and the logging options are checked as on SAP, written by the managed runtime at save and read with `cl_chdo_read_tools`, filtered by the database (period, object IDs, users, change numbers).
- 051cfdc: The copy action of an instance hierarchy (`instance hierarchy … { copy action …; }`) is supported: an instance-bound factory action implemented in the behavior pool, also on drafts, named in `Hierarchy.RecursiveHierarchyActions` of the `$metadata` (D118).

### Patch Changes

- a01e640: The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.41
  (`@abaplint/core` 2.120.126): the addition, subtraction, multiplication and `MOD` of packed numbers
  are exact beyond 15 significant digits (D117), a `utclong` column of a table still transpiles; dependency updates (jose, nodemailer,
  kysely, fast-xml-parser, PGlite 0.6.1, OpenUI5 1.154.0).
- 0b976a8: Stopping the server no longer hangs when a client stops reading a response: the requests in
  progress get 2 s to finish, then the remaining connections are cut; `rapt dev` kills a server
  that still does not stop after 10 s instead of waiting forever before a rebuild.
- @open-rap/model@0.4.0

## 0.3.0

### Patch Changes

- 2135ec2: abaplint updated: `@abaplint/core` 2.120.107, `@abaplint/transpiler` and `@abaplint/runtime` 2.14.33.
- a2710f0: Responsive tables on a phone, as in Fiori Elements V4: the List Report and Object Page tables
  place their columns themselves (`autoPopinMode`) by the `@UI.lineItem` importance, the others in
  pop-in under each row.
- df16630: The roadmap is organized in phases towards fidelity to the SAP BAIP, ABAP Environment, and the known gaps list what is not planned.
- bcf5d81: Roadmap: the objects a project uses and does not have (D94) are told apart: APIs of SAP (released and not provided, deprecated, not released), content under a namespace and other repositories.
- 7e60aa7: A standalone application with browser sessions no longer shows a shell bar above its pages: the
  avatar of the user and its menu (sign-out) are in the title of the List Report, Object Page and
  Overview Page, as in a SAP Fiori elements application (D116).
- @open-rap/model@0.3.0

## 0.2.1

### Patch Changes

- @open-rap/model@0.2.1
