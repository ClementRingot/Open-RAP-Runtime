# open-rap-runtime

## 0.16.2

### Patch Changes

- 8847cac: Update dependencies: fastify 5.12.10 (security fix GHSA-7qrp-hgc9-5878), chevrotain 13.7.0, nodemailer 11.4.1, fast-xml-parser 5.12.2, kysely 0.29.10 and PGlite 0.6.4. A sender or recipients the mail composer cannot read as addresses raise `cx_bcs_mail` in `cl_bcs_mail_message`.
- Updated dependencies [8847cac]
  - @open-rap/compiler@0.16.2
  - @open-rap/runtime@0.16.2

## 0.16.1

### Patch Changes

- Updated dependencies [f926dba]
  - @open-rap/compiler@0.16.1
  - @open-rap/runtime@0.16.1

## 0.16.0

### Patch Changes

- Updated dependencies [1940627]
  - @open-rap/compiler@0.16.0
  - @open-rap/runtime@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [b794f35]
  - @open-rap/compiler@0.15.0
  - @open-rap/runtime@0.15.0

## 0.14.6

### Patch Changes

- Updated dependencies [9418e2e]
- Updated dependencies [41f5d22]
  - @open-rap/compiler@0.14.6
  - @open-rap/runtime@0.14.6

## 0.14.5

### Patch Changes

- Updated dependencies [b1a6afd]
  - @open-rap/compiler@0.14.5
  - @open-rap/runtime@0.14.5

## 0.14.4

### Patch Changes

- Updated dependencies [4bb0b92]
  - @open-rap/runtime@0.14.4
  - @open-rap/compiler@0.14.4

## 0.14.3

### Patch Changes

- Updated dependencies [1e91342]
- Updated dependencies [43b4528]
  - @open-rap/runtime@0.14.3
  - @open-rap/compiler@0.14.3

## 0.14.2

### Patch Changes

- Updated dependencies [8cd4461]
  - @open-rap/compiler@0.14.2
  - @open-rap/runtime@0.14.2

## 0.14.1

### Patch Changes

- Updated dependencies [06843c0]
- Updated dependencies [c35eec4]
- Updated dependencies [85c5142]
  - @open-rap/compiler@0.14.1
  - @open-rap/runtime@0.14.1

## 0.14.0

### Patch Changes

- Updated dependencies [6fdc353]
- Updated dependencies [e86d0a6]
- Updated dependencies [6eb2d35]
  - @open-rap/compiler@0.14.0
  - @open-rap/runtime@0.14.0

## 0.13.0

### Patch Changes

- 459d561: The tutorial is followed by the CI at each change, from `npm install -g @open-rap/cli` in an empty home to an import and a backup on PostgreSQL.
- Updated dependencies [3c3719c]
- Updated dependencies [9d3ca1e]
- Updated dependencies [8587d6b]
- Updated dependencies [a309b3d]
- Updated dependencies [77e34cf]
- Updated dependencies [fd1bfc3]
- Updated dependencies [5ae1bfb]
- Updated dependencies [97ce719]
  - @open-rap/runtime@0.13.0
  - @open-rap/compiler@0.13.0

## 0.12.1

### Patch Changes

- Updated dependencies [8ccd2cb]
  - @open-rap/compiler@0.12.1
  - @open-rap/runtime@0.12.1

## 0.12.0

### Patch Changes

- Updated dependencies [d7976b5]
- Updated dependencies [4d7431a]
- Updated dependencies [9ccbfbb]
- Updated dependencies [2f5fb64]
- Updated dependencies [5dd1202]
  - @open-rap/compiler@0.12.0
  - @open-rap/runtime@0.12.0

## 0.11.3

### Patch Changes

- f5ec53a: D183: the built-in identity provider removes the registered clients that have no valid refresh token an hour after their registration, and lets at most 20 clients wait for their first token; the limits are set by `IDENTITY_MAX_CLIENTS`, `IDENTITY_MAX_PENDING_CLIENTS` and `IDENTITY_CLIENT_GRACE_MINUTES`, and `Retry-After` gives the time until a client is removed.
- Updated dependencies [f5ec53a]
- Updated dependencies [8631a19]
  - @open-rap/runtime@0.11.3
  - @open-rap/compiler@0.11.3

## 0.11.2

### Patch Changes

- 3f94fe3: D182: the activation of a draft no longer checks the instance feature control of its fields on the active instance. A draft that made a field editable (D173), such as a price changed from à la carte to package with its highlight, is saved in one step.
- Updated dependencies [3f94fe3]
  - @open-rap/runtime@0.11.2
  - @open-rap/compiler@0.11.2

## 0.11.1

### Patch Changes

- a63e828: D181: the built-in identity provider registers confidential MCP clients (`client_secret_basic`, `client_secret_post`) with a secret of their own, as its metadata announced; a client such as Claude's custom connector no longer fails to start the connection.
- Updated dependencies [a63e828]
  - @open-rap/runtime@0.11.1
  - @open-rap/compiler@0.11.1

## 0.11.0

### Minor Changes

- f8e9783: D180: bridges to the ABAP syntax of 9.15 to 9.21 that abaplint does not know yet. `DELETE DUPLICATES FROM itab [COMPARING …]`, a data object as a logical expression (`IF dobj.`, `xsdbool( dobj )`, `COND … WHEN dobj`), Boolean value expressions (`flag = a > 0.`, target `c LENGTH 1`) and the built-in functions `factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower` pass `rapt check` and run. The forms a bridge does not cover are refused with ABP014. Each bridge, and each older workaround of an abaplint gap, has a probe test that fails once abaplint knows the construct (docs/ABAPLINT_BRIDGES.md). The rewrite of host components after an alias (`@( ls-comp )`) is removed: the transpiler translates them right.

### Patch Changes

- Updated dependencies [f8e9783]
  - @open-rap/compiler@0.11.0
  - @open-rap/runtime@0.11.0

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
- Updated dependencies [9e8e477]
- Updated dependencies [8f1cd14]
- Updated dependencies [19cfaff]
- Updated dependencies [3174557]
- Updated dependencies [cdcfdd6]
- Updated dependencies [55e5962]
  - @open-rap/compiler@0.10.4
  - @open-rap/runtime@0.10.4

## 0.10.3

### Patch Changes

- 325b519: The instance feature control of a field (`field ( features : instance )`) applies to drafts: their `__FieldControl` is computed on the draft and a change of a read-only field in a draft is refused (D173).
- 2fcf6bf: On a phone, *Save* stays in the footer of an object page in a draft: the text of the draft indicator is shortened with an ellipsis (D172).
- Updated dependencies [325b519]
- Updated dependencies [2fcf6bf]
  - @open-rap/runtime@0.10.3
  - @open-rap/compiler@0.10.3

## 0.10.2

### Patch Changes

- 3ca5196: On a phone, the overflow button "…" of the toolbars opens its menu again: a workaround of OpenUI5 1.154, whose popover failed before it was rendered (D171).
- Updated dependencies [3ca5196]
  - @open-rap/compiler@0.10.2
  - @open-rap/runtime@0.10.2

## 0.10.1

### Patch Changes

- d775e9e: The shell bar of the applications follows the shell header of the SAP Fiori launchpad: a back button, the name of the launchpad before the title of the application (D170). A business configuration opened with `skipRootEntity` has no list report: no breadcrumb to it, its route opens the singleton. *Custom Business Configurations* lists the name, the description and the application, grouped by configuration group.
- Updated dependencies [d775e9e]
  - @open-rap/compiler@0.10.1
  - @open-rap/runtime@0.10.1

## 0.10.0

### Minor Changes

- 1b2d724: Built-in identity provider for MCP clients (D169): the metadata of the authorization server at the paths of RFC 8414, the registration of public clients (RFC 7591, redirect URIs on the loopback or `IDENTITY_REDIRECT_ORIGINS`), the `resource` of RFC 8707 in the audience, and refresh tokens (rotated, 30 days) for those clients. Claude or Claude Code connect to the MCP server of a launchpad with its built-in provider by themselves.

### Patch Changes

- Updated dependencies [1b2d724]
  - @open-rap/runtime@0.10.0
  - @open-rap/compiler@0.10.0

## 0.9.2

### Patch Changes

- 1e47c8f: A component whose table changes no longer fails to start with `permission denied for schema …` when a consumer, run by another database user, reads that table from its own schema: the views the database user may not drop stay (a new column leaves them valid), and a change they block names them.
- 2978d4a: A path expression to a view the service does not expose (`_Stats.NoShows` on an aggregate view) reads that view, as on SAP: the view is built; it compiled to NULL without a diagnostic.
- Updated dependencies [1e47c8f]
- Updated dependencies [2978d4a]
  - @open-rap/runtime@0.9.2
  - @open-rap/compiler@0.9.2

## 0.9.1

### Patch Changes

- f43f063: Business configurations (D168): in a project that already has a service with a UI binding, `rapt generate bcobject` exposes the configuration in that service, and its maintenance object names its binding, instead of writing a second service the project could not build (PRJ001); an entity set of the same name is refused before anything is written. A maintenance object of a service with a UI and a Web API binding served together no longer fails the build of the Web API (SMBC002).
- Updated dependencies [f43f063]
  - @open-rap/compiler@0.9.1
  - @open-rap/runtime@0.9.1

## 0.9.0

### Minor Changes

- e4ed73c: Business configurations, step 3 (D168): `rapt generate <src> bcobject <table>` writes the business configuration of a table of codes as the wizard *Maintenance Object* of ADT does with *No Transport*: the singleton BO with draft, its projections and metadata extensions, the behavior pool with the authorization of `S_TABU_NAM`, the draft tables, the service and binding, and the maintenance object for *Custom Business Configurations*.
- a79d926: Business configurations, step 1 (D168): the singleton root that the SAP generator of a Maintenance Object writes is supported — a literal key, the max of the change times without GROUP BY over `I_Language`, `with draft` and `with unmanaged save` on a root without a table, `draft action ( features : instance ) Edit` with `%action-Edit` in the features and the global authorization, the codes as draft children, and the keys of a new draft asked in a dialog by the generated UI.
- 71ab586: Business configurations, step 2 (D168): the maintenance object `<name>.smbc.json` is read and checked against the service of the application (SMBC001 to SMBC004), and the launchpad has the app *Custom Business Configurations* (Administration space, catalog `RAPT_BC_BUSINESS_CONFIGURATIONS`), which lists the configurations whose service the user may call and opens them in their application (the object page of a singleton with `skipRootEntity`).
- 20b77ed: Business configurations, step 3b (D168): text tables. The foreign keys of a table source (`#KEY`, `#TEXT_KEY`, `#NON_KEY`) are written to the abapGit XML as abapGit writes them; `_Text.Text : localized` in a projection reads the text in the language of the request; a path from a draft reads the draft of a target of the same BO; a new draft gets its literal elements. `rapt generate bcobject` takes the text table of the configuration (a foreign key `#TEXT_KEY`): a text entity maintained in the same draft, the text in the list and a *Texts* facet.

### Patch Changes

- Updated dependencies [e4ed73c]
- Updated dependencies [a79d926]
- Updated dependencies [71ab586]
- Updated dependencies [20b77ed]
  - @open-rap/compiler@0.9.0
  - @open-rap/runtime@0.9.0

## 0.8.3

### Patch Changes

- 8190c19: The tile of an intent opens the list report of its semantic object when the service has several root entity sets (`#Closure`), with its parameters and title; the breadcrumbs of an object page lead back to its own list report (D167).
- Updated dependencies [8190c19]
  - @open-rap/compiler@0.8.3
  - @open-rap/runtime@0.8.3

## 0.8.2

### Patch Changes

- Updated dependencies [6f6d8b3]
  - @open-rap/compiler@0.8.2
  - @open-rap/runtime@0.8.2

## 0.8.1

### Patch Changes

- Updated dependencies [2264f8d]
  - @open-rap/compiler@0.8.1
  - @open-rap/runtime@0.8.1

## 0.8.0

### Patch Changes

- Updated dependencies [f52acec]
  - @open-rap/runtime@0.8.0
  - @open-rap/compiler@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [cc70eef]
- Updated dependencies [472c733]
- Updated dependencies [cc2f8fa]
  - @open-rap/compiler@0.7.0
  - @open-rap/runtime@0.7.0

## 0.6.0

### Minor Changes

- 68f40ae: The BDEF field characteristics `readonly : create` and `mandatory : update` of SAP BAIP 2605 (D161): a value on create is not taken, `mandatory : update` is a hint (checked on save in enhanced mode).

### Patch Changes

- b3af9a3: Known gaps: the ABAP syntax of SAP BAIP 2602 to 2611 that abaplint does not parse yet, with the classic forms to use.
- 7588d31: SAP product names: SAP BTP is now SAP BAIP (SAP Business AI Platform) and SAP S/4HANA Cloud Public Edition is SAP Cloud ERP Public, in the help of rapt, the generated deployment files and the documentation.
- 5b65ca8: The website moves to https://open-rap-runtime.abaper.app/ (D155): the links of `rapt --help`, the diagnostics, the VS Code extension (feedback form) and the generated applications point to it.
- ba71131: Update dependencies: abaplint (core 2.120.145, transpiler and runtime 2.15.2), fastify 5.12.9 (security fixes), jose 6.3.1, nodemailer 10.6.7, chevrotain 13.3.0, PGlite 0.6.3.
- Updated dependencies [3e73647]
- Updated dependencies [b1bcbb3]
- Updated dependencies [5f667f8]
- Updated dependencies [f766e35]
- Updated dependencies [4bebe4b]
- Updated dependencies [c77560b]
- Updated dependencies [ec12215]
- Updated dependencies [9235a4b]
- Updated dependencies [0459d8e]
- Updated dependencies [934ba39]
- Updated dependencies [f7cbc5f]
- Updated dependencies [02c87f7]
  - @open-rap/compiler@0.6.0
  - @open-rap/runtime@0.6.0

## 0.5.0

### Minor Changes

- 3c1c1d9: Run application jobs: job catalog entries and templates, the job classes of if_apj_rt_run and of the older interfaces, cl_apj_rt_api to schedule, follow and cancel them, once or periodically (D135).
- e3fc123: Attachments: `@Semantics.largeObject` on a RAWSTRING is an `Edm.Stream` property, read, written and cleared at its own URL through an update of the business object, with a link, Upload and Remove in the generated UI (D133).
- f40029f: Backup and restore of the database of a generated application: node server.mjs backup [file] and node server.mjs restore <file> write and read a logical copy of every table (gzipped JSON lines, the same for PostgreSQL and PGlite), restored into the current schema (D141).
- 4ab466a: Business catalogs: rapt/authorizations.json defines IAM apps (service bindings and their authorizations) and business catalogs given to the business roles; a service listed by an IAM app is for the users with one of its catalogs, the tiles of the launchpad can be assigned to catalogs, and each administration app has its own catalog (D139).
- f57f830: Raise RAP business events (event, RAISE ENTITY EVENT), consume them with RAP event handler classes after the commit, and send the bound ones as CloudEvents.
- 6123589: Change history of the object page: in the enhanced mode, the object page of a change documents master lists the items of its change documents (D146).
- 4b9cf8d: Export to spreadsheet: the tables of the List Report and of the Object Page export their rows (filters, search, sort order, visible columns) to an .xlsx file, with Export As... for the file name and the filter settings (D143).
- 4925196: The ALPHA conversion exit of a CHAR domain at the OData boundary, `CONVERT KEY` with `COMMIT ENTITIES BEGIN … END` for late numbering, and a clear answer to `$value` on an entity (D150).
- 560e98b: Freestyle SAPUI5 applications written by hand (D125): `webapps/<name>/` of a project (a `webapp` folder, or a whole project of the SAP Fiori tools) is checked (WAPP001 to WAPP004), copied to `ui/webapps/<name>/` with the OpenUI5 resources served next to it (`sap.ui.table` and `sap.ui.fl` added to the libraries served), and shown on the development launchpad; a tile of `launchpad.json` opens it with `"webapp"` (LPD012); `rapt freestyle <src> <name>` writes a new one as the Basic template of the SAP Fiori tools, and adds its tile to the launchpad of the workspace.
- cdeee3a: Built-in identity provider: IDENTITY=on makes the launchpad or an application an OpenID Connect provider at /identity, its users in the database, with the Maintain Business Users app in the Administration space; no Keycloak needed (D142).
- 71b54a1: Intent-based navigation in the generated UI: `#FOR_INTENT_BASED_NAVIGATION` buttons, `#WITH_INTENT_BASED_NAVIGATION` and `@Consumption.semanticObject` links, resolved by the launchpad; freestyle applications declare their intents in `sap.app.crossNavigation.inbounds` (D132).
- 41b4c2a: Intent parameters in the generated UI (D128): parameters giving the key or the `@ObjectModel.semanticKey` of one instance open its object page, the other ones fill the filter bar of the start list report; a tile of `launchpad.json` gives fixed ones with `parameters` (LPD013).
- 215a6bb: KPI tiles of the launchpad: the aggregate of a measure, with its unit and the color of its criticality (D147).
- f010097: Administration apps of the launchpad for the role rapt_admin: Application Jobs (schedule, cancel, restart), Application Logs, Sent E-Mails (show, send again), Notifications and Business Events, read from each application at `<service path>$admin` (D138).
- 3e19e63: Launchpad notifications: the code publishes notification types and notifications to the notification service of SAP Build Work Zone (destination SAP_Notifications) with the HTTP client; the application serves that service unless its URL is set, and the bell of the shell bar lists them in the language of the user and runs their actions (D137).
- d0830ab: Render e-mail templates (SMTG) with cl_smtg_email_templ_renderer: the values of a CDS view in the subject, the HTML and the plain text of a mail, by language (D136).
- 7e8aea9: `rapt new <src> --template management`: a sales management application to start from, with customers, products, sales orders with items in draft, numbering, status, print and export (D148); association paths in a projection read the row of the view.
- aab6037: Mass import: node server.mjs import <EntitySet> <file> creates (or, with --update, changes) instances from a CSV, Excel or JSON file through the behavior of the BO, drafts activated and children created by their parent (D144).
- e6d2b47: Print forms: `cl_fp_fdp_services`, `cl_fp_form_reader` and `cl_fp_ads_util` with the Adobe Document Services of the destination `ADS`, and HTML form templates rendered by the application in the enhanced mode (D145).
- 5697711: The application adjusts the tables of an existing database to a new schema at start-up (new, wider, converted and dropped columns, primary keys), as the activation of a changed table on SAP; a conversion that may lose data needs SCHEMA=convert, and rapt dev keeps its development data (D140).
- f1c2e43: A tile of the launchpad takes the business catalogs of the IAM apps that list the service of its application, unless it names its own catalogs (D139). The documentation explains that rapt/authorizations.json holds the IAM state that SAP keeps in the system.
- 2a939b6: Preload bundles of the UI (D129): `sap-ui-core.js`, the `library-preload.js` of the libraries and the `Component-preload.js` of each application, computed from the OpenUI5 packages and compressed with gzip; a UI starts with about 40 requests instead of several hundred (`sap-ui-debug=true` and `UI_BUNDLE=off` load the sources).
- 560e98b: Extensions of the generated UI in enhanced mode, as the flexible programming model of SAP Fiori elements (D126): custom sections of an object page, custom columns of a list report, custom actions and a controller extension, written in the `ext/` folder of a project and placed by `ui.extensions` of `rapt/config.json` (`template`, `position` with `placement` and `anchor`, `press`), with a subset of the extension API; checked by UIX001 to UIX003. Enhanced mode only (UIX004 in standard mode): they are not the `sap.fe` of SAP and do not move as they are to a Fiori elements application.
- 7290143: Texts of the generated UI and of the launchpad in English and French, after the language of the browser (D127): `i18n/i18n.properties` and `i18n_fr.properties`, read by the views and the controllers, loaded before the views are created.
- 87a8193: The UI5 linter on the SAPUI5 code of a project (D130): `rapt ui5lint` (VS Code: *RAP: Check with the UI5 linter*, agent: `rapt_ui5lint`) runs the user's `@ui5/linter` on the freestyle applications and the extensions, its findings as UI5L001 diagnostics, `--fix` applied to the files; the manifests rapt writes are of version 2 and give no finding.
- 450e5bb: The time zone of the user (the `zoneinfo` claim, else `USER_TIME_ZONE`) in `sy-zonlo`, `sy-datlo`, `cl_abap_context_info`, XCO, `CONVERT TIME STAMP`, `$session.user_timezone`, `$session.user_date` and the dates and times of the generated UI (D131).

### Patch Changes

- ba4c0a9: The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.46
  (`@abaplint/core` 2.120.136): the division of packed numbers is exact beyond 15 significant digits,
  rounded half away from zero to the decimals of the target (D152); as on SAP, a data object can no
  longer be declared after an expression with a helper variable of the same name (ABP004);
  dependency updates (jose 6.3.0, nodemailer 10.6.4).
- e52cc2c: Keep sy-datlo and sy-timlo in the time zone of the user after GET TIME and GET TIME STAMP.
- 0686465: Fixes from the review of D125 to D150 (D151): a restore into a new database keeps the runtime tables and sequences and names the tables it empties, active attachment types are downloaded in a sandbox, the role `*` is the development user's only, `rapt dev` resets its database only on a failed schema adjustment, a changed primary key keeps the foreign keys on it, and malformed requests answer 400.
- bc7eb38: A tutorial from zero to production in the documentation, on the sales management application (D149).
- Updated dependencies [f234eb5]
- Updated dependencies [ba4c0a9]
  - @open-rap/compiler@0.5.0
  - @open-rap/runtime@0.5.0

## 0.4.0

### Minor Changes

- b04f07c: OData: `dependsOn` of a JSON batch, with 424 Failed Dependency when a dependency failed (D120).
- b65a0b6: Destinations of remote APIs with OAuth 2.0 client credentials (D122): `DESTINATION_<NAME>_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_AUTH` (`basic` or `post`), `_SCOPE` and `_TOKEN_PARAMS`; the access token is kept until shortly before it expires and requested again after a `401`, for the HTTP client and the OData client proxy.
- 4d5f7dd: Destinations of remote APIs with an OAuth 2.0 refresh token (D123): `DESTINATION_<NAME>_REFRESH_TOKEN`; the refresh token the provider gives in its place is used at once and kept encrypted (AES-256-GCM, a key derived from the refresh token of the environment) in the database of the application (`rapt_oauth_refresh_token`), so that it survives a restart and is shared by the instances.
- 2101661: The outbound authentication methods of ABAP Cloud for the destinations of remote APIs (D124): an X.509 client certificate (`_CLIENT_CERT`, `_CLIENT_KEY`) and a certificate authority of the server (`_CA`), OAuth 2.0 client authentication `mtls`, `jwt` (`private_key_jwt`) and `none`, OAuth 1.0 (`_OAUTH1_*`).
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
- Updated dependencies [a01e640]
- Updated dependencies [b04f07c]
- Updated dependencies [1ea351c]
- Updated dependencies [051cfdc]
- Updated dependencies [0b976a8]
  - @open-rap/compiler@0.4.0
  - @open-rap/runtime@0.4.0

## 0.3.0

### Minor Changes

- 003cf38: Unique ABAP user names (D114): an identifier of the identity provider longer than 12 characters, or whose name is taken, gets a generated name `CB…` as on SAP BAIP, kept in `rapt_abap_user`, instead of being cut to 12 characters (two users could share `sy-uname`, `CreatedBy` and `aspect user`).
- 391adcc: The gaps of abaplint are fixed in Open RAP Runtime (D80): classic SQL writes of the saver are exact and `DELETE dbtab FROM @wa` deletes one row, `SUM`/`AVG`/`COUNT` can be declared inline, `SELECT … ENDSELECT` accepts a field list, `LOOP AT … FROM/TO` accepts `int8` bounds, and an enumerated object converted to text gives the name of its constant.
- 1ed6c66: The answers of the OData requests as on SAP BAIP (D88): `Preference-Applied` for `return=minimal` and `handling=strict`, the `ETag` header on a `204`, `201 Created` and the `Location` for the draft actions `Edit` and `Activate`, `204` for `Prepare`.
- c9c4615: `rapt abapgit --suffix --out` adds the draft tables SAP needs to the renamed copy; `scripts/btp-roundtrip.mjs` writes the repository of the draft fixture for the SAP BAIP trial, with the steps to follow (D84).
- 051bb8e: `SAP__Messages` on every entity type of a business object, and the capabilities of SAP BAIP in the `$metadata`: delta and deep updates, search and filter restrictions, the controls neither filterable nor sortable (D94).
- 17f2862: CDS: aggregate expressions (`MAX`, `MIN`, `SUM`, `AVG … AS`, `COUNT`) with `GROUP BY` and `HAVING` in view entities, checked as on SAP (D105).
- 4639281: CDS: elements of to-one associations in the select list of a view entity or a projection (`_Travel.TravelID as TravelNumber`), alone or in an expression (D100).
- e929ad0: CDS: `BETWEEN` and `IS [NOT] INITIAL` in conditions, and the WHERE condition of projections (D102).
- 51c93f7: CDS: hierarchies (`define hierarchy … as parent child hierarchy`) compiled to recursive views with the `$node` attributes, and the OData recursive hierarchy of `@OData.hierarchy.recursiveHierarchy` served for the tree tables of OpenUI5 (`ancestors`, `descendants`, `orderby`, `Hierarchy.TopLevels`) (D108).
- f4b5b2b: CDS: inner and left outer joins of tables and CDS entities in view entities (D104).
- 17d7429: CDS: parameters of view entities (`with parameters`, `$parameters`, `@Environment.systemField`, actual parameters of a data source), read in OData as `View(p=…)/Set` (D107).
- 71bb8b7: CDS: `$session.user`, `$session.system_language` and `$session.client`, per request (D103).
- 5405d02: CDS: `UNION` and `UNION ALL` of view entities, checked as on SAP (D106).
- 6fd5dc1: CDS: the WHERE condition of view entities, on columns, `$projection` elements and association paths, also applied to the drafts (D101).
- a46843e: The command line is now the package `@open-rap/cli` of the npm organization `open-rap`: `npm install -g @open-rap/cli` (the command is still `rapt`). `open-rap-runtime` is deprecated (D112).
- a9039ea: `rapt conformance compare <src> --sap <metadata.xml>` compares the `$metadata` of a service with the one SAP BAIP generated for the same sources, on normalized names, and writes the differences (D90).
- 3323977: The administrative data of the drafts as on SAP BAIP (D87): the navigation `DraftAdministrativeData` leads to the entity set `I_DraftAdministrativeData` with the properties of SAP (`DraftEntityType`, `DraftIsCreatedByMe`, `DraftIsProcessedByMe`, …), and the draft entities have `DraftEntityCreationDateTime` and `DraftEntityLastChangeDateTime`. The round trip to the trial reads CRLF working copies.
- db72604: Draft: the logic of the BO runs on the draft (D81): the determinations on modify after each change, `Prepare` runs the validations and determinations it names and returns their messages, and instance actions run on a draft instance.
- 2ba698d: Draft: the `SiblingEntity` navigation of the draft protocol (D81), in paths, `$filter` and `$expand`; the Editing Status filter of the UI uses it; a single-valued navigation without target answers 204.
- 46389c9: Draft: state messages (D81): the messages of the validations run by `Prepare` are kept with the draft and read in `SAP__Messages` (`Common.Messages`), as SAP Fiori elements expects.
- 4240968: The value help of the users of the drafts, `I_DraftAdministrativeUserVH`, on the creator and the last changer of the administrative data (D96).
- 6a1db74: EML: the draft indicator `%is_draft` in the derived types of a draft BO; a creation with it on makes a new draft, a read of the other image works, and a factory action answers the draft it created, also on a draft instance (D110).
- 467424f: SAP Fiori elements protocol cases (D79): the requests of Fiori elements are replayed against the service without SAPUI5, `scripts/fe-har-to-cases.mjs` turns a HAR of an SAP BAIP trial into cases, and `rapt dev --fe-check` tells where to point a Fiori elements application run locally under your own SAP license.
- e1017ad: The controls of the instances as on SAP BAIP (D89): the creation by association in `__CreateByAssociationControl`, `Edit` of a draft root under `__OperationControl`, and the actions under operation control advertised in a full representation. The nine scenarios of SAP Fiori elements recorded on the SAP BAIP trial now replay without difference.
- af09731: JSON batch (OData 4.01, atomicity groups as LUWs), single properties and their raw value (`$value`) (D95).
- 5b5b822: RAP: late numbering in managed BOs without draft: `%pid` and preliminary keys in the interaction phase, `adjust_numbers` of the saver class in the late save phase, the final keys in the OData responses (D109).
- a9577c6: The MCP server of an application is an OAuth 2.0 protected resource in OIDC mode (D113): metadata at `/.well-known/oauth-protected-resource/mcp` and `resource_metadata` in the `401`, so that Claude or another MCP client signs the user in at the identity provider; `OIDC_MCP_SCOPES`.
- d646f19: The `$metadata` closer to the one of SAP BAIP (D92): `OnDelete Cascade` on compositions, UUIDs not nullable, `Prepare` and `Resume` without result (`Resume` answers 204), the controls and the draft fields hidden from the filter bar, side effects qualified `SAP__Field_<field>`, actions named with their binding parameter, `Common.DraftActivationVia` on draft nodes, `Common.CreatedBy`/`ChangedAt`…, the labels of `I_DraftAdministrativeData`.
- c6a2dc9: `cl_abap_char_utilities=>minchar`; in standard mode a number range interval that is not configured raises `cx_nr_object_not_found`, as on SAP (D97).
- 41d3f91: The sources SAP BAIP must refuse (D91): `fixtures/negative/cases.json`, written for the trial by `scripts/btp-roundtrip.mjs --negative`; ABP012 refuses a system field written (`sy-subrc = 0.`) and `CALL FUNCTION`, as ABAP for Cloud Development does.
- 2d3f1e9: OData: nested `$expand` (5 levels) and `$filter` with `any` and `all` on collection navigations, with the access controls of the target (D82).
- 9ecb651: Launchpad: the counts of the tiles are read again every `refresh` seconds and when the launchpad is shown again; the Object Page marks a mandatory field left empty (D98).
- e42b0cc: `rapt abapgit <src> --suffix XYZ --out <dir>` writes a copy of a project whose objects all end with the suffix, for a shared SAP system such as the SAP BAIP trial (D83); `scripts/fe-record-trial.mjs` records the SAP Fiori elements protocol there, scenario by scenario.
- a368fdb: User menu of a standalone application with browser sessions (D115): avatar, name, ABAP name, roles and Sign Out in the shell bar; the titles of the form sections of the Object Page are shown again.

### Patch Changes

- 3c4c1e4: Round 2 on the SAP BAIP trial: the variant `cds` (fixtures/cds) with the CDS views of D100 to D108, `scripts/btp-read-trial.mjs` to read them on the trial, two negative CDS cases (D111).
- d1e01d5: Documentation: why the generated services keep the identifiers of the interfaces of SAP (`SAP__Messages`, `sap-messages`, `com.sap.vocabularies.*`…) (D93).
- b4d0dab: `sy-mandt` is `100`, as `$session.client`; `$session.user_timezone` and `$session.user_date`, and `sy-zonlo`, `sy-datlo`, `sy-timlo` set (D103).
- 2626091: Round 2 on the SAP BAIP trial (D99): the recordings keep the observed values a question needs, a `strict-handling` scenario and its variant, and the checklist of the session.
- Updated dependencies [2135ec2]
- Updated dependencies [a2710f0]
- Updated dependencies [df16630]
- Updated dependencies [bcf5d81]
- Updated dependencies [7e60aa7]
  - @open-rap/compiler@0.3.0
  - @open-rap/runtime@0.3.0

## 0.2.1

### Patch Changes

- @open-rap/compiler@0.2.1
  - @open-rap/runtime@0.2.1

## 0.2.0

### Minor Changes

- The launchpad of the workspace in development (D75): `rapt launchpad dev <launchpad.json>` and
  *RAP: Start the launchpad* in VS Code run every application of the workspace behind the
  launchpad, each one rebuilt on save; the commands of VS Code are greyed out until they are
  possible.
- A Web API or a Fiori application, chosen at the creation (D76): `rapt new --binding-type
  webapi`, the wizards of VS Code (a business object, or a binding alone with the name SAP would
  give); a Web API is never in the launchpad (LPD011) and has no floorplan; the UI binding is
  preferred when a service has both.
- The versions are managed by Changesets (D77): each change carries a changeset, the *Version
  packages* pull request bumps the versions and writes the changelogs, its merge releases.
- Published without tokens (D78): npm, the Visual Studio Marketplace and Open VSX trust the
  release workflow by trusted publishing (OIDC); npm attests the provenance of each version.
- The VS Code extension is published by the publisher `abaper`: its ID becomes
  `abaper.open-rap-runtime-vscode` (an earlier `.vsix` installed shows as another extension;
  uninstall it, the `rapt.*` settings are kept).

### Patch Changes

- `rapt launchpad dev`: a regeneration of the launchpad that throws no longer stops the next ones.
