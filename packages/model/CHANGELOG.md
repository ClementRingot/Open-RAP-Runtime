# @open-rap/model

## 0.16.2

No changes in this release.

## 0.16.1

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

### Minor Changes

- b794f35: HTTP services: a class with `if_http_service_extension` answers the requests to `/sap/bc/http/sap/<name>`, for a user, a communication user or, in the enhanced mode, without sign-in (D212)

## 0.14.6

### Patch Changes

- 9418e2e: A drop-down list in edit mode shows the text of the values following the text arrangement of the field (`@UI.textArrangement`), as in display mode, instead of their code.

## 0.14.5

No changes in this release.

## 0.14.4

No changes in this release.

## 0.14.3

No changes in this release.

## 0.14.2

No changes in this release.

## 0.14.1

### Patch Changes

- c35eec4: `SELECT DISTINCT` of a CDS view entity removes the duplicates: the `DISTINCT` was ignored without a message. `EXCEPT` and `INTERSECT`, compiled as their first `SELECT` only, are refused (CDS002).

## 0.14.0

### Minor Changes

- e86d0a6: `DraftUUID` is no longer a property of the draft entities, as on SAP: neither in the `$metadata` nor in the payloads. A client that reads it takes `DraftAdministrativeData/DraftUUID`.
- 6eb2d35: A draft not changed for 28 days is discarded, at the start of the application and once a day. **The first start of this version deletes the drafts already older than that**: save the ones to keep before the upgrade. The active instances are not touched.

## 0.13.0

No changes in this release.

## 0.12.1

No changes in this release.

## 0.12.0

### Minor Changes

- 2f5fb64: The lock of a draft ends 15 minutes after its last change, as on SAP, whatever the way in: a Web API or the EML of another business object can then change the active instance. Going on with a draft whose active instance was changed in the meantime is refused (`409`, `DRAFT_OUTDATED`, by the total ETag): discard it. The list tells *Locked by Another User* from *Unsaved Changes by Another User*. The runtime table `rapt_draft_admin` gets a column, added at the start.

## 0.11.3

No changes in this release.

## 0.11.2

No changes in this release.

## 0.11.1

No changes in this release.

## 0.11.0

### Minor Changes

- f8e9783: D180: bridges to the ABAP syntax of 9.15 to 9.21 that abaplint does not know yet. `DELETE DUPLICATES FROM itab [COMPARING …]`, a data object as a logical expression (`IF dobj.`, `xsdbool( dobj )`, `COND … WHEN dobj`), Boolean value expressions (`flag = a > 0.`, target `c LENGTH 1`) and the built-in functions `factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower` pass `rapt check` and run. The forms a bridge does not cover are refused with ABP014. Each bridge, and each older workaround of an abaplint gap, has a probe test that fails once abaplint knows the construct (docs/ABAPLINT_BRIDGES.md). The rewrite of host components after an alias (`@( ls-comp )`) is removed: the transpiler translates them right.

## 0.10.4

### Patch Changes

- 19cfaff: The filter bar of a list report follows SAP Fiori elements (D174). The standard view is named *Standard*. The search has no label and the filter fields have no operator placeholder. The *Clear* button is hidden unless `ui.settings.<EntitySet>.listReport.showClearButton` is set. `ui.settings` in `rapt/config.json` is new: it holds the page settings of the manifest of SAP Fiori elements and works in both modes.
- cdcfdd6: `ui.settings.<EntitySet>.listReport.liveMode` in `rapt/config.json` turns on the live mode of the filter bar, as `liveMode` in SAP Fiori elements: there is no *Go* button, and the filters apply as they change (D179). The default stays *Go* button mode.
- 55e5962: The generated UI and the launchpad follow SAP Fiori on a phone and in the shell bar (D178).
  
  - On a phone, the filter bar of a list report shows the search and a *Filters (n)* button; the filter fields open in a dialog with *Go* and *Adapt Filters*.
  - The back button of the shell bar of an application shows only when there is a page to go back to.
  - `help` of `launchpad.json` adds a *Help* button to the shell bars (LPD017 when it is not a URL or a path).

## 0.10.3

No changes in this release.

## 0.10.2

No changes in this release.

## 0.10.1

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.2

No changes in this release.

## 0.9.1

No changes in this release.

## 0.9.0

### Minor Changes

- a79d926: Business configurations, step 1 (D168): the singleton root that the SAP generator of a Maintenance Object writes is supported — a literal key, the max of the change times without GROUP BY over `I_Language`, `with draft` and `with unmanaged save` on a root without a table, `draft action ( features : instance ) Edit` with `%action-Edit` in the features and the global authorization, the codes as draft children, and the keys of a new draft asked in a dialog by the generated UI.
- 71ab586: Business configurations, step 2 (D168): the maintenance object `<name>.smbc.json` is read and checked against the service of the application (SMBC001 to SMBC004), and the launchpad has the app *Custom Business Configurations* (Administration space, catalog `RAPT_BC_BUSINESS_CONFIGURATIONS`), which lists the configurations whose service the user may call and opens them in their application (the object page of a singleton with `skipRootEntity`).
- 20b77ed: Business configurations, step 3b (D168): text tables. The foreign keys of a table source (`#KEY`, `#TEXT_KEY`, `#NON_KEY`) are written to the abapGit XML as abapGit writes them; `_Text.Text : localized` in a projection reads the text in the language of the request; a path from a draft reads the draft of a target of the same BO; a new draft gets its literal elements. `rapt generate bcobject` takes the text table of the configuration (a foreign key `#TEXT_KEY`): a text entity maintained in the same draft, the text in the list and a *Texts* facet.

## 0.8.3

No changes in this release.

## 0.8.2

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

### Minor Changes

- 3e73647: D160: `cl_chdo_read_tools` reads the change documents of a change document object of a component in the tables of the component, also when the consumer runs the code that reads them.
- b1bcbb3: BO interfaces across components: a component of the workspace releases a BO interface (API state C1 of its BDEF, or `released` in its `rapt/config.json`); an application that uses it runs the business object behind it on the tables of the component, views of its schema on the schema of the component, and reads it with `READ ENTITIES` and ABAP SQL on the interface view (CMP001 for an interface that is not released, D160 step 2). `newBusinessObject` is exported by the compiler.
- 5f667f8: BO interfaces across components: `MODIFY ENTITIES`, actions and drafts on the released BO interface of a component run in the LUW of the consumer, with the authorizations (the roles and authorization objects of the component), locks, drafts (its draft administration), number ranges, determinations and validations of the component; one commit saves both business objects or neither, and the start checks the grants to write the tables of the component (D160 step 3).
- f766e35: What the business object of a component saves with stays the component's when another application saves it through its released BO interface (D160 step 4): its change documents are written in its tables with its change numbers, its application jobs are scheduled in its table and run by its scheduler, its RAP business events (with its event bindings) and its e-mails (with its templates) go out after the commit of the application. An application that defines BO interfaces writes the fingerprint of its release (`rapt_release`); an application built on it refuses, at its start and at its first EML of a LUW on it, a component started from other sources.
- 4bebe4b: BO interfaces: a BDEF `interface;` over projection views with `provider contract transactional_interface` uses the operations, actions and associations of a business object; `READ ENTITIES` and `MODIFY ENTITIES` on it run that business object with all its checks, in the LUW of the caller, and refuse what the interface does not use and `IN LOCAL MODE` (ABP006, BDEF026, D160 step 1).

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.1

No changes in this release.
