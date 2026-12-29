# @open-rap/runtime

## 0.16.2

### Patch Changes

- 8847cac: Update dependencies: fastify 5.12.10 (security fix GHSA-7qrp-hgc9-5878), chevrotain 13.7.0, nodemailer 11.4.1, fast-xml-parser 5.12.2, kysely 0.29.10 and PGlite 0.6.4. A sender or recipients the mail composer cannot read as addresses raise `cx_bcs_mail` in `cl_bcs_mail_message`.
- @open-rap/model@0.16.2

## 0.16.1

### Patch Changes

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

- Updated dependencies [9418e2e]
  - @open-rap/model@0.14.6

## 0.14.5

### Patch Changes

- @open-rap/model@0.14.5

## 0.14.4

### Patch Changes

- 4bb0b92: The server no longer stops when PostgreSQL closes one of its connections (restart, failover, idle limit of a pooler): the connection is replaced.
- @open-rap/model@0.14.4

## 0.14.3

### Patch Changes

- 1e91342: A number drawn from a number range is given once: two open drafts, or two instances of the server on one database, no longer get the same number.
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
- 6eb2d35: A draft not changed for 28 days is discarded, at the start of the application and once a day. **The first start of this version deletes the drafts already older than that**: save the ones to keep before the upgrade. The active instances are not touched.

### Patch Changes

- Updated dependencies [e86d0a6]
- Updated dependencies [6eb2d35]
  - @open-rap/model@0.14.0

## 0.13.0

### Minor Changes

- 3c3719c: Backups: the restore refuses a backup written by a later version (format or runtime tables) with what to do, and names the columns the database no longer has. The backups of every earlier version stay readable.
- a309b3d: ABAP Unit: the RAP BO test doubles. `cl_botd_txbufdbl_bo_test_env` replaces a business object by a transactional buffer (fields handler, configured failures, drafts), `cl_botd_mockemlapi_bo_test_env` by configured EML responses, actions included, and verifies the calls.
- 77e34cf: Upgrade: the tables of the runtime (users, identity provider, views, refresh tokens) have numbered migrations, run once at the start and kept in `rapt_schema_version`. A database that a later version migrated is refused with a clear message.
- fd1bfc3: Security review before 1.0: update the applications and launchpads that are on a public address.
  
  - `/mcp` checks the business catalogs of the service, as OData does, and a key given to a tool stays a key.
  - The sessions, the page after the login, the paths of the launchpad and the unexpected errors are stricter; the pages are framed by their own origin only when there is a sign-in.
  - Built-in identity provider: a refresh token used twice ends its connection, the logins checked at the same time are bounded, a password has 256 characters at most.
  - **To check when you update**: a server whose `PUBLIC_URL` is an `https` address needs `AUTH_MODE` (`oidc`, or `none` for a demonstration without sign-in) and a `SESSION_SECRET` other than the one of the examples; without `OIDC_AUDIENCE` the start warns that the tokens of the other clients of the identity provider are accepted.
  
  `SECURITY.md` says how to report a vulnerability and which versions get fixes.
- 5ae1bfb: Supported platforms: Node.js 22, 24 and 26, PostgreSQL 15 to 19, each tested by the CI; the start names another version in its log. PostgreSQL 14, which reached its end of life, leaves the list. Deprecation policy: what goes away in a major version is a warning first (`rapt check`, the log of the start).
- 97ce719: ABAP Unit in the Testing view of VS Code: the test classes and their methods, a run of a selection, the failures at their line. `rapt test --list` names the tests without running them, and `--filter` may be given several times. `rapt agent` has the tool `rapt_test`.

### Patch Changes

- @open-rap/model@0.13.0

## 0.12.1

### Patch Changes

- @open-rap/model@0.12.1

## 0.12.0

### Minor Changes

- d7976b5: ABAP Unit: the test doubles of the database. `cl_osql_test_environment` doubles the tables and CDS entities ABAP SQL reads and writes; `cl_cds_test_environment` tests a CDS entity, or a business object through EML, over doubles of its data sources (unit and hierarchy tests, `enable_double_redirection`, `create_for_multiple_cds`).
- 4d7431a: ABAP Unit: `rapt test <src>` runs the test classes of the project (test includes and global test classes) on a database in memory, with `cl_abap_unit_assert`; `--filter` selects tests, `--json` is for tools. The generated application does not contain the tests. The determinations on modify now also run for the EML of a background operation, a job or an event handler, no longer at the end of an OData request only.
- 9ccbfbb: On an object page with draft, the actions and the custom actions of the header stay in edit mode and run on the draft, after its pending changes are sent; the active instance changes with *Save*. The operation control of a draft (`__OperationControl`) is computed on the draft. The activation keeps the read-only fields that an action or a determination changed in the draft: they were lost. Without draft, nothing changes.
- 2f5fb64: The lock of a draft ends 15 minutes after its last change, as on SAP, whatever the way in: a Web API or the EML of another business object can then change the active instance. Going on with a draft whose active instance was changed in the meantime is refused (`409`, `DRAFT_OUTDATED`, by the total ETag): discard it. The list tells *Locked by Another User* from *Unsaved Changes by Another User*. The runtime table `rapt_draft_admin` gets a column, added at the start.

### Patch Changes

- Updated dependencies [2f5fb64]
  - @open-rap/model@0.12.0

## 0.11.3

### Patch Changes

- f5ec53a: D183: the built-in identity provider removes the registered clients that have no valid refresh token an hour after their registration, and lets at most 20 clients wait for their first token; the limits are set by `IDENTITY_MAX_CLIENTS`, `IDENTITY_MAX_PENDING_CLIENTS` and `IDENTITY_CLIENT_GRACE_MINUTES`, and `Retry-After` gives the time until a client is removed.
- @open-rap/model@0.11.3

## 0.11.2

### Patch Changes

- 3f94fe3: D182: the activation of a draft no longer checks the instance feature control of its fields on the active instance. A draft that made a field editable (D173), such as a price changed from à la carte to package with its highlight, is saved in one step.
- @open-rap/model@0.11.2

## 0.11.1

### Patch Changes

- a63e828: D181: the built-in identity provider registers confidential MCP clients (`client_secret_basic`, `client_secret_post`) with a secret of their own, as its metadata announced; a client such as Claude's custom connector no longer fails to start the connection.
- @open-rap/model@0.11.1

## 0.11.0

### Minor Changes

- f8e9783: D180: bridges to the ABAP syntax of 9.15 to 9.21 that abaplint does not know yet. `DELETE DUPLICATES FROM itab [COMPARING …]`, a data object as a logical expression (`IF dobj.`, `xsdbool( dobj )`, `COND … WHEN dobj`), Boolean value expressions (`flag = a > 0.`, target `c LENGTH 1`) and the built-in functions `factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower` pass `rapt check` and run. The forms a bridge does not cover are refused with ABP014. Each bridge, and each older workaround of an abaplint gap, has a probe test that fails once abaplint knows the construct (docs/ABAPLINT_BRIDGES.md). The rewrite of host components after an alias (`@( ls-comp )`) is removed: the transpiler translates them right.

### Patch Changes

- Updated dependencies [f8e9783]
  - @open-rap/model@0.11.0

## 0.10.4

### Patch Changes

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

- 325b519: The instance feature control of a field (`field ( features : instance )`) applies to drafts: their `__FieldControl` is computed on the draft and a change of a read-only field in a draft is refused (D173).
- @open-rap/model@0.10.3

## 0.10.2

### Patch Changes

- @open-rap/model@0.10.2

## 0.10.1

### Patch Changes

- @open-rap/model@0.10.1

## 0.10.0

### Minor Changes

- 1b2d724: Built-in identity provider for MCP clients (D169): the metadata of the authorization server at the paths of RFC 8414, the registration of public clients (RFC 7591, redirect URIs on the loopback or `IDENTITY_REDIRECT_ORIGINS`), the `resource` of RFC 8707 in the audience, and refresh tokens (rotated, 30 days) for those clients. Claude or Claude Code connect to the MCP server of a launchpad with its built-in provider by themselves.

### Patch Changes

- @open-rap/model@0.10.0

## 0.9.2

### Patch Changes

- 1e47c8f: A component whose table changes no longer fails to start with `permission denied for schema …` when a consumer, run by another database user, reads that table from its own schema: the views the database user may not drop stay (a new column leaves them valid), and a change they block names them.
- @open-rap/model@0.9.2

## 0.9.1

### Patch Changes

- @open-rap/model@0.9.1

## 0.9.0

### Minor Changes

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

- @open-rap/model@0.8.2

## 0.8.1

### Patch Changes

- @open-rap/model@0.8.1

## 0.8.0

### Minor Changes

- f52acec: OpenUI5 comes from its CDN by default, at the version of the packages (`https://sdk.openui5.org/<version>/`): the pages bootstrap from it, the `Component-preload.js` of an application holds its own files and `/resources/` redirects to the CDN, so the server compiles no theme. `UI5_CDN` sets another CDN, or `off` for the npm packages: the generated Dockerfiles then prepare the bundles, the themes and the preloads of the applications when the image is built (`ui5-build/`, `prepareUi5`), instead of on the first request (D166).

### Patch Changes

- @open-rap/model@0.8.0

## 0.7.0

### Minor Changes

- cc2f8fa: A launchpad serves one MCP server at `/mcp` with the tools of every application behind it, named after their application (`travel_Travel_list`); each call is run by its application with the token of the request, so an agent is configured once (D163).

### Patch Changes

- cc70eef: `rapt abapgit` writes the draft tables SAP needs when the project does not define them (`--check` reports them), `rapt check` checks the draft tables as SAP does (BDEF039: defined as a table or a table entity, a field per element of the same type, the admin include, the client, `DRAFTUUID` with late numbering), table entities read `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only` and `not null`, and `rapt/seed.json` takes `"X"` and `""` for an `abap_boolean` field (D164).
- @open-rap/model@0.7.0

## 0.6.0

### Minor Changes

- 3e73647: D160: `cl_chdo_read_tools` reads the change documents of a change document object of a component in the tables of the component, also when the consumer runs the code that reads them.
- 5f667f8: BO interfaces across components: `MODIFY ENTITIES`, actions and drafts on the released BO interface of a component run in the LUW of the consumer, with the authorizations (the roles and authorization objects of the component), locks, drafts (its draft administration), number ranges, determinations and validations of the component; one commit saves both business objects or neither, and the start checks the grants to write the tables of the component (D160 step 3).
- f766e35: What the business object of a component saves with stays the component's when another application saves it through its released BO interface (D160 step 4): its change documents are written in its tables with its change numbers, its application jobs are scheduled in its table and run by its scheduler, its RAP business events (with its event bindings) and its e-mails (with its templates) go out after the commit of the application. An application that defines BO interfaces writes the fingerprint of its release (`rapt_release`); an application built on it refuses, at its start and at its first EML of a LUW on it, a component started from other sources.
- 934ba39: An application reads the released views of the components of its workspace on one database: its views read them in the schema of the component (`RAPT_COMPONENT_<NAME>_SCHEMA`, else the schema named after it), and the start checks that schema and says which grant the database user lacks; a custom entity, a hierarchy or an entity with parameters of a component is refused (CMP004, D159 step 2).
- f7cbc5f: The views of an application on its components are recreated when a component starts again (a read failing with `42P01` applies the schema again and runs once more), and the launchpad orders them: `rapt launchpad` puts the applications linked by components on one PostgreSQL, a schema each, the components started first; `rapt launchpad dev` runs them on `DATABASE_URL`, a schema each, and rebuilds the consumers of a rebuilt component (LPD016, D159 step 3).

### Patch Changes

- b1bcbb3: BO interfaces across components: a component of the workspace releases a BO interface (API state C1 of its BDEF, or `released` in its `rapt/config.json`); an application that uses it runs the business object behind it on the tables of the component, views of its schema on the schema of the component, and reads it with `READ ENTITIES` and ABAP SQL on the interface view (CMP001 for an interface that is not released, D160 step 2). `newBusinessObject` is exported by the compiler.
- ec12215: Several applications can share one PostgreSQL database, each in the schema of the `search_path` of its `DATABASE_URL`: the views of the ABAP SQL go to `<schema>_rapt_abap`, so the start of one application no longer drops the views of another (D157). The session stays in UTC with the options of the URL.
- Updated dependencies [3e73647]
- Updated dependencies [b1bcbb3]
- Updated dependencies [5f667f8]
- Updated dependencies [f766e35]
- Updated dependencies [4bebe4b]
  - @open-rap/model@0.6.0

## 0.5.0

### Patch Changes

- ba4c0a9: The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.46
  (`@abaplint/core` 2.120.136): the division of packed numbers is exact beyond 15 significant digits,
  rounded half away from zero to the decimals of the target (D152); as on SAP, a data object can no
  longer be declared after an expression with a helper variable of the same name (ABP004);
  dependency updates (jose 6.3.0, nodemailer 10.6.4).
- @open-rap/model@0.5.0

## 0.4.0

### Minor Changes

- b04f07c: OData: `dependsOn` of a JSON batch, with 424 Failed Dependency when a dependency failed (D120).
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

- @open-rap/model@0.3.0

## 0.2.1

### Patch Changes

- @open-rap/model@0.2.1
