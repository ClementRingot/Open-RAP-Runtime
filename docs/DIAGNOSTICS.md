# Diagnostic codes

`rapt check` prints the diagnostics in the format `file:line:column: severity CODE message`. The
exit code is 1 as soon as there is an error (or a warning with `--warnings-as-errors`).

| Code | Severity | Meaning |
|---|---|---|
| PRJ001 | error | No service definition, or several without `--service` |
| PRJ002 | error | The requested service definition does not exist |
| SRVD001 | error | Syntax error in a service definition |
| SRVD002 | info / warning | Several bindings for the service: a UI binding and Web API ones, all served together (info, D76, D158); otherwise the first one (warning); `--binding <name>` builds one alone |
| SRVD003 | warning | Binding that is not OData V4 |
| SRVD004 | error | Entity set exposed twice |
| SRVD005 | error | Exposed entity not found |
| SRVD006 | info | Association to an entity that is not exposed: navigation omitted |
| SRVD007 | info | Several service definitions: the one with a binding is built (the others, of a service consumption model for example, are not) |
| SRVD008 | error | `--binding-type` other than `ui` or `webapi` (D60) |
| CDS001 | error | Unreadable CDS source |
| CDS002 | error or warning | Unsupported CDS construct; a table function, used or not, an `extend view entity` of a view with `UNION` or `GROUP BY` or with an element that exists already (D226), and a warning for an external entity, left out of the application (D196); `EXCEPT` and `INTERSECT` of a view entity (D204); in a calculated element or a WHERE condition (D101), the message names the construct (to-many association path, session variable other than `$session.system_date`, `BETWEEN`, aggregate, unsupported SQL function) (D67, D100); in a CDS hierarchy, PERIOD and GENERATE SPANTREE, and an OData recursive hierarchy with parameters or several node elements (D108); `localized` outside a projection view, or on a path whose target is not a text provider view (D168) |
| CDS003 | error | Unknown data source, projected entity or view extended by `extend view entity` (D226) |
| CDS004 | error | Unknown element in the source |
| CDS005 | error | Unknown association or redirection target |
| CDS006 | warning | Metadata extension for an unknown entity |
| CDS007 | warning | Metadata extension ignored (`@Metadata.allowExtensions` missing) |
| CDS008 | warning | Metadata extension on an unknown element |
| CDS009 | warning | Client field not exposed |
| CDS010 | error | Unsupported ON condition |
| CDS011 | error | Entity without a key |
| CDS012 | warning | Composition or association to parent not redirected in the projection |
| CDS013 | error | The projection does not expose the fields an association needs |
| CDS014 | error | Unknown type in an abstract entity |
| CDS015 | error | Composition without an association to parent in the child |
| CDS016 | error | Custom entity without `@ObjectModel.query.implementedBy: 'ABAP:<class>'` |
| CDS017 | error | Query class of a custom entity missing from the sources |
| CDS018 | warning | Value help (`@Consumption.valueHelpDefinition`) on an unknown entity: value help omitted |
| CDS019 | error | Table entity name longer than 25 characters (D55) |
| CDS020 | error | Table entity element: `null` key, key after a non-key element, `abap.string` or `abap.rawstring` without `null` (D55) |
| CDS021 | error | Element of a CDS enumerated type in an exposed entity: SAP does not expose enumerated types in RAP OData services. In `enhanced` mode, OData enumeration type (D55) |
| CDS022 | error | Invalid calculated element: type that cannot be derived (`NULL` alone, calculation on a string: add a `CAST`), unknown type in a `CAST`, number of arguments of a function, circular or unknown `$projection` reference, calculated element that has no alias (D67) or is a key element of a projection view (D214); an element of type STRING or RAWSTRING in a `SELECT DISTINCT` (D204); a CDS hierarchy that SAP refuses: source not a view entity, hierarchy association not a self association, START WHERE missing for a non-numeric parent, SIBLINGS ORDER BY missing, DEPTH without ORPHANS IGNORE, CYCLES BREAKUP without MULTIPLE PARENTS ALLOWED; an OData recursive hierarchy without node element or parent association (D108) |
| CDS023 | warning | Intent-based navigation (`#FOR_INTENT_BASED_NAVIGATION`, `#WITH_INTENT_BASED_NAVIGATION` in `@UI.lineItem`, `@UI.identification`, `@UI.fieldGroup`) without `semanticObject` nor `@Consumption.semanticObject` on the element: left out (D132) |
| CDS025 | error | Include in a table entity other than `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only;` (the draft admin data of a draft table, D164) |
| CDS024 | error | `@Semantics.largeObject` on an element that is not a RAWSTRING (the element keeps its type), or its `mimeType` or `fileName` not an element of the entity (D133) |
| TYPE001 | error | Unreadable CDS type source (`.drty.acds`), or name different from the one of the file (D55) |
| TYPE002 | error | CDS type based on an unknown type (D55) |
| TYPE003 | error | Wrong CDS enumerated type: base type (`abap.int1`, `int2`, `int4`, `char(1..8)`, `numc(1..8)`), not exactly one `initial` constant, value outside the base type, duplicate constants or values (D55) |
| DDIC001 | error | Unknown data element |
| DDIC002 | error | Unsupported data type |
| DDIC003 | error | Included structure of a table (D221): not in the sources, one that includes itself, or a field that exists twice (`with suffix` gives its fields another name) |
| DDIC004 | warning | Table class other than transparent |
| DDIC005 | info | Table of the project left out of the database (it cannot be built and no entity uses it, or it is a draft table of a BDEF, for SAP: D164) |
| DDIC010 | error | Unreadable table definition |
| DDIC011 | error | Unreadable change document object (`.chdo.xml` without `CHDO`) (D119) |
| DDIC012 | warning | Conversion exit of a domain that is not applied: an exit other than ALPHA, or ALPHA on a type other than CHAR (D150) |
| TABL001 | error | Error in the source of a table (`.tabl.astabl`): syntax, unknown type, name different from the one of the file, table without a key |
| TABL002 | warning | Construct of the source of a table not carried over to the abapGit XML (the value help of a field, `with value help`); foreign keys are carried over (D168) |
| BDEF001 | error | BDEF syntax error |
| BDEF002 | error | Out-of-scope feature (unmanaged…) |
| BDEF003 | warning | Construct ignored |
| BDEF004 | error | Unknown CDS entity |
| BDEF005 | error | Unknown element |
| BDEF006 | error | Unknown association |
| BDEF007 | error | Unknown persistent table |
| BDEF008 | error | Mapping inconsistent with the CDS view or the table |
| BDEF009 | error | Element without a matching column; a calculated key element (D214) |
| BDEF010 | error | Implementation type missing |
| BDEF011 | error | Behavior pool required |
| BDEF012 | error | Statement forbidden in this type of BDEF |
| BDEF013 | error | Managed BDEF on something other than a view entity |
| BDEF014 | error | Persistent table missing |
| BDEF015 | error | Lock definition missing or invalid |
| BDEF016 | warning | Strict mode without an authorization definition |
| BDEF017 | error | `numbering : managed` on a field that is not a UUID key |
| BDEF018 | warning | `create` on a child entity |
| BDEF019 | error | Create by association on something other than a composition |
| BDEF020 | warning | Determination without a trigger |
| BDEF021 | error | Unknown parameter or result entity |
| BDEF022 | error | Factory action with a result, or function without a result |
| BDEF023 | error | The projection reuses a feature missing from the base |
| BDEF024 | error | Composition child without behavior |
| BDEF025 | error | Child entity without an association to parent |
| BDEF026 | error | Projection BDEF on something other than a projection of a managed BO; BO interface (D160) on a view without provider contract transactional_interface, on two business objects, renaming an element, or with another alias than its base |
| BDEF027 | error or info | Managed BO with unmanaged save on a custom entity: an extension of Open RAP Runtime, not activatable on SAP (D43). Error in `standard` mode, info in `enhanced` mode (D45) |
| BDEF028 | error | Draft BO (`with draft`) with an entity without a `draft table` (D54), or without a persistent table when it is not under `with unmanaged save` (D168) |
| BDEF029 | error | `with collaborative draft` without `draft action Share` (D59) |
| BDEF030 | error | `draft determine action Prepare` names a validation or a determination the entity does not define (D81) |
| BDEF031 | error | `total etag` anywhere but right after `lock master` (`lock master total etag Field`), refused by SAP (D85) |
| BDEF032 | error | Late numbering refused by SAP: on a child of an entity with late numbering but not on the child, or with early numbering (D109) |
| BDEF033 | error | `instance hierarchy` that does not name a CDS hierarchy whose source is the entity, or written twice in an entity (D118) |
| BDEF034 | error | Copy action outside `instance hierarchy`, a second copy action, or a copy action with the name of another action (D118) |
| BDEF035 | error | Change documents refused by SAP (D119): without strict mode or persistent table, `changedocuments` twice, more than one change documents master, a dependent without master, not below it or whose parent is not enabled, `by` an association that does not lead to the master, `for persistent tables` (not in ABAP Cloud) or an unknown addition |
| BDEF036 | error | Logging options of change documents refused by SAP (D119): without `changedocuments master` or `dependent`, empty, an operation twice, an unknown operation or option, `update : key` |
| BDEF037 | error | Unknown change document object in `changedocuments master ( … )`: its abapGit file `<name>.chdo.xml` is missing (D119) |
| BDEF039 | error | Draft table SAP refuses (D164): not defined in the sources (as a table or a table entity), no field for an element, a field that is not an element, another type, length or key, no client field first (table), no admin include `SYCH_BDL_DRAFT_ADMIN_INC`, no key `DRAFTUUID` RAW 16 with late numbering, or no `PARENTDRAFTUUID` in the table of a child (D240), annotations or associations in a draft table entity. A warning in `enhanced` mode |
| BDEF040 | warning | A projection BDEF gives a characteristic to a field the base BDEF characterizes already (D228): SAP refuses it, both are applied here |
| BDEF038 | error | Event refused (D134): its name is the one of another event or an action of the entity, or its parameter is not a CDS abstract entity |
| ABP001 | error | Behavior pool not found |
| ABP002 | error | Missing handler method, or missing saver class (with `save_modified`) for additional or unmanaged save, or without `adjust_numbers` for late numbering (D109) |
| ABP003 | warning | Handler or saver method without a matching BDEF element (including an undeclared precheck, a saver without additional or unmanaged save): it is not called |
| ABP004 | error | ABAP error (abaplint): syntax of the original sources, complete check of the rewritten sources, at the original line |
| ABP005 | error | Malformed EML statement or unsupported form (`RELATING TO`…) |
| ABP006 | error | Unknown name in the EML or a derived type: BDEF, entity, field, association, action; on a BO interface, an operation it does not use, or `IN LOCAL MODE` (D160) |
| ABP007 | error | Unsupported construct: ABAP SQL write outside the saver class (allowed in the handler class of an HTTP service, D212), `WITH` into something else than a declared internal table (D234), a ranges table, `IS INITIAL` or a parameterized view behind `UNION`, `SELECT … ENDSELECT` with a field list into an inline target, a list of targets or by `PACKAGE SIZE`, EML on a projection that renames elements of its base (D227), a time stamp function outside of the select list with `on_error` or parameters in another order (D217), out-of-scope derived type or handler |
| ABP008 | error | Internal error (generated ABAP) or error of the transpiler |
| ABP009 | error | Result of a `SELECT` abaplint does not type (literal, aggregate other than `COUNT(*)`, `MAX` and `MIN`, expression) in an inline declaration: declare the target |
| ABP010 | error | `AUTHORITY-CHECK` on a field the authorization object does not have |
| ABP011 | warning | `AUTHORITY-CHECK` on an authorization object neither in the sources (SUSO) nor in `rapt/authorizations.json`: no role grants it |
| ABP012 | error | Forbidden by ABAP for Cloud Development: a system field written (`sy-subrc = 0.`, `CLEAR sy-subrc`; the message of SAP BAIP), `CALL FUNCTION` (no function module is released) (D91) |
| ABP013 | error | RAP event handler method (`FOR ENTITY EVENT`) outside a local class inheriting from `cl_abap_behavior_event_handler` of a global class `FOR EVENTS OF`, or an event handled twice in a class (D134) |
| ABP014 | error | ABAP syntax of a newer release in a form the bridge of Open RAP Runtime does not cover: `DELETE DUPLICATES … USING KEY` or with components named dynamically, a Boolean value expression declared inline or whose target is not typed `c LENGTH 1` (D180, docs/ABAPLINT_BRIDGES.md) |
| DCL001 | error | Unreadable access control (DCL), or circular inheritance |
| DCL002 | warning | Condition of an access control the application does not evaluate: it grants no row |
| DCL003 | warning | Unknown element, association or entity in an access control, or not exposed by the projection: the condition grants no row |
| DCL004 | error or warning | `aspect pfcg_auth` on a field the authorization object does not have (error), or on an unknown object (warning) |
| AUTH001 | error | Unreadable or malformed authorization object or `rapt/authorizations.json` |
| AUTH002 | warning | Role granting an unknown authorization object (its fields are not checked) |
| AUTH003 | error | Role giving a value to a field the authorization object does not have |
| AUTH004 | warning | Role granting an activity (`ACTVT`) the authorization object does not allow |
| AUTH005 | error | Role with a business catalog that is neither in `catalogs` nor a catalog of the administration apps (D139) |
| AUTH006 | error | Business catalog with an IAM app that is not in `apps` (D139) |
| AUTH007 | warning | IAM app listing a service that is not a service binding or definition of the project (D139) |
| LPD001 | error | Unreadable or malformed `launchpad.json`: groups, titles, id or URL of an application, roles of a tile |
| LPD002 | error | Tile without a target, with two targets (`app` and `url`), or of an unknown application |
| LPD003 | error or warning | Application folder not generated by `rapt build` (error); application whose services are not known, neither `build` nor `servicePaths` nor a built `source` (warning) |
| LPD004 | error | Intent not of the form `SemanticObject-action` |
| LPD005 | error | Service path under a path of the launchpad (`/ui`, `/apps`, `/auth`…), or served by two applications |
| LPD006 | error | Counter on an entity set unknown to the service, or on a tile without an application; `refresh` under 10 seconds or on a tile without a count or a KPI |
| LPD007 | warning | Role of a tile missing from the `rapt/authorizations.json` of the applications (the IdP must still give it) |
| LPD008 | error | Malformed space or page in `launchpad.json` (title, pages, sections, roles) (D48) |
| LPD009 | error | Malformed `source` application (not a path, or with `build`), folder not found, or application that does not build with the launchpad (D69) |
| LPD010 | error / warning | `rapt launchpad dev`: application without a local `url` with a port, port taken by another application or by the launchpad, no application with sources (errors); application without sources, not started (warning) (D75) |
| LPD011 | warning | Tile of an application that is an OData V4 - Web API (no UI): the tile is left out (D76) |
| LPD012 | error | Tile with `webapp` without `app`, or naming a freestyle application the application does not have (D125) |
| LPD013 | error | Tile `parameters` that is not an object of names and text, number or boolean values (D128) |
| LPD014 | error | Tile `catalogs` that is not a list of names, or naming a business catalog of no application (D139) |
| LPD015 | error | Malformed `kpi` of a tile: entity set, measure (a numeric property), aggregation, decimals, unit, criticality and its range values, `kpi` with `count`, unknown setting, tile without an application (D147) |
| LPD016 | error | Applications linked by components (D159): a component that is no application of the launchpad with sources (`source`), components that read one another (a cycle), or `rapt launchpad dev` without a PostgreSQL `DATABASE_URL` for them |
| LPD017 | error | `help` of `launchpad.json` that is not the address of a page: an `http(s)` URL or a path of the launchpad (D178) |
| LPD018 | warning | `launchpad.json` against its JSON schema: an unknown setting, left out (a `role` instead of `roles` shows the tile to everyone), or a value of the wrong type (D184) |
| LPD019 | warning | `parameters` of a tile that the list report it opens cannot use: neither a key nor a filter field (an unknown or hidden element) (D203) |
| SEED001 | error | Unreadable or malformed `rapt/seed.json` (object table → array of rows expected) |
| SEED002 | error | `rapt/seed.json`: table or field unknown to the application |
| NR001 | error | Unreadable or malformed `rapt/number-ranges.json`: object longer than 10 characters, interval longer than 2 characters, non-numeric or inverted bounds |
| CFG001 | error | Unreadable `rapt/config.json`, or unknown mode (`standard` or `enhanced`), in the file or `--mode` (D45) |
| CFG002 | warning | Unknown setting in `rapt/config.json`, ignored |
| CMP001 | error | An object of a component of the workspace that the component does not release (C1): its views and types are used by name only once released, by their API state *Use System-Internally (C1)* in ADT (`.apis.xml`) or, without one, its `released` list; its tables never (D159); a BO interface likewise, its BDEF and its views, and an authorization object (D160); its data elements, domains, structures, classes, interfaces and message classes (D162). A name the source declares (data object, alias, parameter) or a member (`a-b`, `_a.b`) is no use (D162) |
| CMP002 | error | Malformed `components` of `rapt/config.json` (a list of `{ "name", "source" }`, a name in lower case, a folder that exists and is not the project, a name declared twice), or malformed `released` of a component (D159) |
| CMP003 | error | An object defined both by the project and by one of its components (D159) |
| CMP004 | error | An object of a component that another application cannot read in the database: a custom entity (its query class runs in the component), a CDS hierarchy, an entity with parameters, or one the project cannot resolve (D159) |
| CMP005 | warning | An API state of a component (`.apis.xml`) that cannot be read: no element `APIS`, no object of the component that can be released named (a database table never is), no `COMPATIBILITY_CONTRACT` with a `RELEASE_STATE`; the object is not taken as released (D159) |
| CMP006 | warning | Use of an object of a component whose API state C1 is deprecated (D159) |
| CFG003 | error | Malformed `ui` of `rapt/config.json`: unknown floorplan, incomplete Overview Page card, entity set missing from the service (D53), `changeHistory` not a boolean (D146), `settings` with an unknown entity set, page or key, or a value that is not a boolean (D174) |
| CFG004 | warning | A file of `rapt/` (`config.json`, `authorizations.json`, `number-ranges.json`, `seed.json`, `mcp.json`) against its JSON schema: an unknown setting, left out, or a value of the wrong type; reported once the file has no error (D184); a deprecated setting, still read (D192) |
| UIX001 | error | Malformed `ui.extensions` of `rapt/config.json` (key, `template`, `press`, `position`, unknown setting), entity set without a page in the service, `listReport` of a child entity set, extensions of a Web API (D126) |
| UIX002 | error | `ui.extensions`: a fragment (`.fragment.xml`) or a module (`.js`) missing from the `ext/` folder of the project (D126) |
| UIX003 | warning | `ui.extensions`: unknown `anchor` (no such section, column or extension); placed at the start or the end (D126) |
| UIX004 | error | `ui.extensions` in standard mode: the extensions of the generated UI need the enhanced mode, as they are not the flexible programming model of SAP Fiori elements (D126); write a freestyle application instead |
| UIX005 | warning | `ui.changeHistory: true` in standard mode: the change history section of the object page is an extension of the enhanced mode (D146); ignored |
| EVTB001 | error | Unreadable or malformed event binding (`<name>.evtb.json`): `producerNamespace`, `boName`, `boOperation` or `events` missing (D134) |
| EVTB002 | error | Event binding of an event that no entity of a managed BDEF of the service defines (D134) |
| SMTG001 | error | Unreadable e-mail template (`<name>.smtg.xml`), or one without a CDS view (HEADER-CDS_VIEW) or without content (D136) |
| SMTG002 | error | E-mail template of an unknown CDS view (D136) |
| SMTG003 | error | E-mail template: a placeholder `{{Element}}` that is not an element of its CDS view (D136) |
| FORM001 | error, warning | Print form (`forms/<NAME>/`): a folder name that is not a form name, a `form.json` that is not JSON (an unknown setting: warning), no layout or two, a `layout.xdp` that is not an XDP template (D145) |
| FORM002 | error | Print form: a data provider (`dataProvider` of `form.json`) that is not a service definition of the sources (D145) |
| FORM003 | error | Print form: an HTML template of the application (`layout.html`) in the standard mode, where a form has an XDP layout rendered by the Adobe Document Services (D145) |
| FORM004 | error | Print form: an HTML template whose blocks (`{{#each}}`, `{{#if}}`, `{{else}}`) are not balanced (D145) |
| HTTP001 | error | HTTP service (`<name>.http.xml`) that is not an abapGit file, or that names no class of the sources (D212) |
| HTTP002 | error, warning | HTTP service whose handler class is missing from the sources or does not implement `if_http_service_extension`; warning when the file names several handler classes (the first one answers) (D212) |
| HTTP003 | error, warning | Malformed `http` of `rapt/config.json`, or an HTTP service the sources do not have; warning for a role that `rapt/authorizations.json` does not define (D212) |
| HTTP004 | error | HTTP service without sign-in (`http.services.<NAME>.public`) in the standard mode: it needs `"mode": "enhanced"` (D212) |
| SAJC001 | error | Unreadable application job catalog entry (`<name>.sajc.json`), or one without a class (`generalInformation.className`) (D135) |
| SAJC002 | error | Job catalog entry of a class missing from the sources, or of a class that implements neither `if_apj_rt_run` nor `if_apj_rt_exec_object` (D135) |
| SAJC003 | error | Job catalog entry: a parameter that is not a public attribute of an `if_apj_rt_run` class, or a selname longer than 8 characters (D135) |
| SAJT001 | error | Unreadable application job template (`<name>.sajt.json`) (D135) |
| SAJT002 | error | Job template without a catalog entry, or of an unknown one (`generalInformation.catalogName`) (D135) |
| SAJT003 | error | Job template: a parameter the catalog entry does not have, or an unknown sign or option of a value range (D135) |
| SMBC001 | error | Business configuration maintenance object (`<name>.smbc.json`): unreadable, without `formatVersion`, `header` or a required property of `serviceConfiguration`, or a name longer than 50 characters (D168) |
| SMBC002 | error | Business configuration maintenance object of another service binding, service or version than the application's, or of its Web API binding (a configuration needs the UI binding) (D168) |
| SMBC003 | error | Business configuration maintenance object whose `rootEntitySet` is not a root entity set of the service (D168) |
| SMBC004 | warning | Business configuration maintenance object with `skipRootEntity` on a root entity set whose keys are not literals (not a singleton): the list is opened (D168) |
| MCP001 | error | Unreadable or malformed `rapt/mcp.json` (D47) |
| WAPP001 | error | Freestyle application (`webapps/<name>/`, or its `webapp/` folder): folder name not made of lower-case letters, digits and `-`, no or unreadable manifest.json, `sap.app.id` missing or used twice (D125) |
| WAPP002 | warning | Freestyle application: an OData data source of its manifest.json is not the service of the project, which the application does not serve (D125) |
| WAPP003 | warning | Freestyle application without index.html, the page rapt dev and the launchpad open (D125) |
| WAPP004 | warning | Freestyle application: a library of `sap.ui5/dependencies/libs` (not lazy) that the application does not serve (it serves sap.ui.core, sap.m, sap.f, sap.uxap, sap.ui.layout, sap.ui.unified, sap.ui.table, sap.ui.fl of OpenUI5) (D125) |
| WAPP005 | warning | Freestyle application: an inbound of `sap.app.crossNavigation` without `semanticObject` or `action` (letters, digits and `_`): left out of the intents of its tiles (D132) |
| UI5L001 | error, warning | `rapt ui5lint`: a finding of the UI5 linter in a freestyle application or an extension, its rule in parentheses (severity of the linter) (D130) |
| UI5L002 | warning, info | `rapt ui5lint`: the UI5 linter is not installed (`npm install --save-dev @ui5/linter`), or the project has neither freestyle application nor extension (info) (D130) |
| UI5L003 | error | `rapt ui5lint`: the UI5 linter failed on a folder (its message) (D130) |
| MCP002 | warning | `rapt/mcp.json` describes a tool the service no longer has: run `rapt mcp` again |
| APP001 | error | Runtime packages not found (`dist/` not built) for the generated application: `--runtime <folder>` or `pnpm build` |
