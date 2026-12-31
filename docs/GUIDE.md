# Open RAP Runtime guide

This guide describes everything Open RAP Runtime can do and how to use it. It is written for ABAP
developers and for AI agents who write a RAP business object (BO) with it: each section gives the
command, the file to write and the resulting behavior, with a link to the technical decision
(`Dxx`, in [DECISIONS.md](DECISIONS.md)) that gives the details.

- Status, feature by feature: [FEATURES.md](FEATURES.md)
- Diagnostic codes: [DIAGNOSTICS.md](DIAGNOSTICS.md)
- Known gaps: [KNOWN_GAPS.md](../KNOWN_GAPS.md) · Roadmap: [ROADMAP.md](ROADMAP.md)

## 1. The principle

You write a RAP BO as in the ABAP Development Tools (ADT): tables, CDS views, metadata
extensions, behavior definition (BDEF), behavior pool in ABAP, service definition and binding.
Open RAP Runtime compiles these sources (abapGit format) into a standalone Node.js application:

- an **OData V4** service identical to the one of SAP (same paths, `$metadata`, `$batch`, ETags);
- the **RAP managed runtime**: locks, numbering, authorizations, feature control,
  determinations, validations, actions, messages, EML;
- the **ABAP behavior pool transpiled** to JavaScript (abaplint), run as is;
- a **PostgreSQL** database (or embedded PGlite in development);
- an **OpenUI5 UI** List Report / Object Page generated from the `@UI` annotations;
- a **launchpad**, an **MCP server** for AI agents, **deployment** files.

The sources stay activatable on SAP: the same abapGit repository is imported into an ABAP Cloud
or S/4HANA system (in `standard` mode, see §4).

## 2. Getting started

### With VS Code (recommended)

Install the `open-rap-runtime-vscode.vsix` extension (it contains rapt, OpenUI5 and PGlite:
nothing else to install), then in the command palette (`Ctrl+Shift+P`):

| Command | Effect |
|---|---|
| *RAP: New complete business object…* | `rapt new`: a complete managed BO (table, CDS, BDEF, behavior pool, service, binding), with initial data; possible in an empty folder. It first asks what the service is for: a Fiori application (UI) or a Web API for other systems ([D76](DECISIONS.md)) |
| *RAP: New sales management application (template)…* | `rapt new --template management`: a complete application to start from, customers, products and sales orders with their items ([D148](DECISIONS.md)) |
| *RAP: New RAP object…* | create object by object with the wizard, like *New ABAP Repository Object* of ADT: the types by category (Dictionary, Core Data Services, Behavior, Business Services, Source Code Library), a filter, a description, the fields of the type (source object, exposed entities, binding type…) |
| *RAP: Choose the floorplan of the application…* | `rapt floorplan`: List Report, Worklist, Analytical List Page or Form Entry, with what each one needs; asked anyway before the first generation |
| *RAP: New freestyle application…* | `rapt freestyle`: a freestyle SAPUI5 application in `webapps/<name>/`, as the *Basic* template of the SAP Fiori tools, with its tile in the launchpad ([D125](DECISIONS.md)) |
| *RAP: Check with the UI5 linter* | `rapt ui5lint`: the findings of the UI5 linter on the freestyle applications and the extensions, in the Problems panel ([D130](DECISIONS.md)) |
| *RAP: Show the intermediate representation* | `rapt ir`: the model (`model.json`) in an editor |
| *RAP: Build the launchpad (all the applications)…* | `rapt launchpad`: the launchpad of the workspace and all its applications ([D69](DECISIONS.md)) |
| *RAP: Start rapt dev* | builds, starts and opens the development launchpad; restarts on each save |
| *RAP: Start the launchpad (rapt dev, all the applications)* | `rapt launchpad dev`: every application of the launchpad in development, behind the launchpad ([D75](DECISIONS.md)) |
| *RAP: Check the BO* | `rapt check`: diagnostics in the Problems tab (also on each save) |
| *RAP: Build the application…* | either the **launchpad with all the applications** (`rapt launchpad`) or the **application alone** (`rapt build`, standalone) |
| *RAP: Generate the abapGit files* | `rapt abapgit`: the missing XML files for the import into SAP |
| *RAP: Generate the MCP server of the service* | `rapt mcp`: the tools for AI agents |
| *RAP: Choose the project mode* | `standard` or `enhanced` (`rapt/config.json`) |
| *RAP: Report a bug or request a feature…* | the feedback form of the website, with the version and the environment filled in ([D71](DECISIONS.md)) |

A right click on a folder of the explorer arranges these commands in three groups: **create**
(complete BO, object by object), **project** (check, abapGit), **application** (floorplan, rapt
dev, build). A command is greyed out as long as it is not possible: the project commands outside
an abapGit project, the application commands as long as the project has no service definition.
Before the application is built or started, the floorplan of each root entity must have been
chosen: the extension asks for it when it was not ([D66](DECISIONS.md)).

The **RAP Objects** view of the explorer arranges the objects of the project like the project
explorer of ADT (dictionary, data definitions, metadata extensions, access controls, behavior
definitions, services, classes); its title bar creates an object, checks the project and starts
`rapt dev` ([D61](DECISIONS.md)). Each service binding shows its kind, `UI` or `Web API`
([D76](DECISIONS.md)).

Syntax highlighting covers ABAP, CDS (DDLS, DDLX, DCL, SRVD, tables, types) and BDEF.

The integrated terminals of VS Code have the `rapt` command of the extension (setting
`rapt.terminal.addToPath`), and the agent mode of VS Code finds the MCP server of rapt (§13).

### On the command line

```sh
rapt new my-project Travel --prefix ZRT    # a complete managed BO
rapt dev my-project                         # http://localhost:8080/: development launchpad
```

To start from a complete application rather than one BO ([D148](DECISIONS.md)):

```sh
rapt new sales --template management        # customers, products, sales orders (prefix ZMG)
rapt dev sales
```

It writes, in standard mode, customers and products numbered by number ranges, sales orders
with their items in draft (item numbers, prices of the products, amounts, total, validations
with a message class, *Confirm* and *Cancel Order* with feature control, a status text with its
criticality), an Overview Page, a print form (*Print*: the PDF is kept in the order) and seed
data; the lists export to spreadsheets. `--prefix` renames every object (Z or Y and at most 3 more
characters, for the number range objects); `--mode enhanced` writes the print form as an HTML
template the application renders without the Adobe Document Services. Its `README.md` lists the
steps on SAP (number range objects, form template, service binding). [From zero to
production](TUTORIAL.md) follows it from the first `rapt dev` to a server with users and their
data, then to SAP.

Install it with `npm install -g @open-rap/cli` (Node.js 22, 24 or 26): the package installs the `rapt`
command with everything it needs (runtime, OpenUI5, PGlite) ([D65](DECISIONS.md)). Without a
global installation: `npx @open-rap/cli <command>` (for example `npx @open-rap/cli check
my-project` in a CI), or `@open-rap/cli` as a `devDependency` of the project and `npx rapt …`.
The libraries `@open-rap/compiler`, `@open-rap/runtime` and `@open-rap/model`
are published separately too. From a clone of the repository: `pnpm install && pnpm build`,
then `node packages/compiler/dist/cli.js` instead of `rapt`.

## 3. The project

```
my-project/
  .abapgit.xml                 folder of the sources (STARTING_FOLDER), written by rapt abapgit
  src/                         the objects, in abapGit format
    zrt_travel.tabl.astabl     table written as source (ADT "define table" syntax)
    zrt_r_travel.ddls.asddls   root CDS view
    zrt_c_travel.ddls.asddls   projection
    zrt_c_travel.ddlx.asddlxs  metadata extension (UI)
    zrt_r_travel.bdef.asbdef   behavior definition
    zbp_rt_r_travel.clas.*     behavior pool
    zrt_ui_travel.srvd.srvdsrv service definition
    *.xml                      abapGit metadata (generated by rapt abapgit)
  rapt/                        configuration of Open RAP Runtime (never imported into SAP)
    config.json                mode of the project (standard / enhanced)
    seed.json, seed.sql        initial data of rapt dev
    authorizations.json        roles → authorizations (authorization objects)
    number-ranges.json         number range intervals
    mcp.json                   MCP tools and their descriptions
  .rapt/                       build of rapt dev (ignored by git)
```

Tables are written as source (`.tabl.astabl`): `rapt abapgit` derives the XML abapGit expects
from them ([D42](DECISIONS.md)), their foreign keys included ([D168](DECISIONS.md)). The other XML files are generated when they are missing; an
existing XML file is never changed.

## 4. `standard` and `enhanced` modes

`rapt/config.json` ([D45](DECISIONS.md)):

```json
{ "mode": "enhanced" }
```

| | `standard` (default) | `enhanced` |
|---|---|---|
| Goal | As on SAP: what builds activates on SAP | Extensions of Open RAP Runtime |
| Managed BO + unmanaged save on a custom entity | refused (BDEF027) | allowed ([D43](DECISIONS.md)) |
| `field ( mandatory )` | a hint for the UI, as in RAP | checked on save, one message per field, without a validation to write |
| Exposed element of a CDS enumerated type | refused as on SAP (CDS021) | OData `EnumType`: `"Status": "OPEN"`, labels and choice list in the UI ([D55](DECISIONS.md)) |
| Extensions of the generated UI (`ui.extensions`, `ext/`) | refused (UIX004): write a freestyle application | custom sections, columns and actions, not portable to SAP Fiori elements ([D126](DECISIONS.md)) |
| HTTP service without sign-in (`http.services.<NAME>.public`) | refused (HTTP004): the callers sign in, as on SAP | callable by everybody, for a webhook ([D212](DECISIONS.md)) |
| Change history of the object page (`ui.changeHistory`) | none (UIX005 for `true`): read the change documents with `cl_chdo_read_tools` | a *Change History* section on the object page of a change documents master ([D146](DECISIONS.md)) |

`rapt check --mode enhanced` (or `build`, `dev`) overrides the mode of the file.

## 5. Writing the objects

### Creating an object: `rapt generate`

```sh
rapt generate . table zshop_order
rapt generate . view ZR_ShopOrder --from zshop_order --root
rapt generate . projection ZC_ShopOrder --from ZR_ShopOrder
rapt generate . metadata ZC_ShopOrder
rapt generate . behavior ZR_ShopOrder          # managed BDEF, with the compositions
rapt generate . pool ZBP_R_SHOPORDER           # handlers of the BDEF that names the class
rapt generate . behavior ZC_ShopOrder          # projection BDEF
rapt generate . access ZC_ShopOrder            # DCL
rapt generate . service ZUI_SHOPORDER --expose ZC_ShopOrder,ZC_ShopItem
rapt generate . binding ZUI_SHOPORDER_O4 --for ZUI_SHOPORDER
rapt generate . dataelement ZSHOP_ORDER_NO --type abap.numc(8)
rapt generate . domain ZSHOP_STATUS --type abap.char(1)
rapt generate . tableentity ZSHOP_ITEM --root   # table entity: table and entity in one object
rapt generate . type ZSHOP_NAME                 # CDS simple type
rapt generate . enum ZSHOP_STATUS               # CDS enumerated type
rapt generate . bcobject zshop_status           # business configuration of a table of codes (D168)
rapt generate . http ZSHOP_HOOK                 # HTTP service and its handler class (D212)
```

`rapt generate . ` without a type lists the types. Each object is derived from the previous one as
in the wizards of ADT; the abapGit XML is written with it ([D46](DECISIONS.md)).

`bcobject` is the wizard *Generate ABAP Repository Objects → Maintenance Object* of ADT on a table
of codes, with the transport selection *No Transport* ([D168](DECISIONS.md)). The table needs a
client key, the delivery class C and a field of the data element `ABP_LASTCHANGE_TSTMPL` (a field
of `ABP_LOCINST_LASTCHANGE_TSTMPL` adds the ETag of the entries). It writes the view of the table
and its singleton root (`<P>_I_<Name>`, `<P>_I_<Name>_S`), their projections and metadata
extensions (`<P>_C_…`), the behavior definitions and pool (`ZBP_…_S`: Edit, the authorization of
`S_TABU_NAM` on the view), the draft tables, the service and binding (`<P>_UI_<NAME>_O4`) and the
maintenance object (`<table>.smbc.json`, listed by *Custom Business Configurations*). In a
project that already has a service with a UI binding, the configuration is exposed in that service
(a project serves one) and the maintenance object names its binding. The
authorization object `S_TABU_NAM` is declared in `rapt/authorizations.json`; give it to the roles
that maintain the configuration: `{ "object": "S_TABU_NAM", "fields": { "ACTVT": ["02"], "TABLE":
["<P>_I_<NAME>"] } }`.

A text table of the configuration (a key field of `abap.lang` and a foreign key `#TEXT_KEY` to the
table, as the wizard asks) adds the text entity (`<P>_I_<Name>Text`, its projection and BDEF), the
text in the language of the user in the list (`_<Name>Text.<text> : localized`) and a *Texts* facet
where each language is maintained in the same draft:

```abap
@AbapCatalog.deliveryClass : #C
define table zbx_statust {
  key client      : abap.clnt not null;
  key langu       : abap.lang not null;
  @AbapCatalog.foreignKey.keyType : #TEXT_KEY
  @AbapCatalog.foreignKey.screenCheck : false
  key status_code : abap.char(1) not null
    with foreign key [1..*,1] zbx_status
      where client = zbx_statust.client
        and status_code = zbx_statust.status_code;
  text            : abap.char(40);
  local_last_changed_at : abp_locinst_lastchange_tstmpl;
}
```

### CDS

- `define [root] view entity … as select from <table>`, `as projection on`, `provider contract
  transactional_query`, `composition`, `association to parent`, associations, `redirected to`.
- Metadata extensions (`@Metadata.allowExtensions: true`) merged with the view.
- Abstract entities (action parameters), custom entities (`@ObjectModel.query.implementedBy`,
  `if_rap_query_provider` class).
- Access controls (DCL): `grant select … where`, `aspect pfcg_auth`, `aspect user`
  ([D35](DECISIONS.md)).
- Calculated elements in the select list ([D67](DECISIONS.md)): `CASE`, `CAST`, `+ - * /`,
  literals, `$projection.Element`, `$session.system_date` and the common SQL functions
  (`concat`, `concat_with_space`, `substring`, `upper`, `lower`, `length`, `left`, `right`,
  `ltrim`, `rtrim`, `replace`, `coalesce`, `div`, `division`, `mod`, `abs`, `round`, `ceil`,
  `floor`, `dats_days_between`, `dats_add_days`), those of dates, times and time stamps, `instr`,
  `lpad` and `rpad` ([D220](DECISIONS.md)). PostgreSQL computes them in the view; they are
  read-only (`Core.Computed`, ignored in the writes) and cannot be keys. A projection takes them
  and can define its own:

  ```cds
  case overall_status when 'A' then 'Accepted' else 'Open' end as StatusText,
  booking_fee + total_price                                    as TotalWithFee,
  cast( dats_days_between( begin_date, end_date ) as abap.int4 ) as Duration,
  ```

  Without a `CAST`, the type is derived from the operands; when it cannot be derived (`NULL`
  alone, calculation on a string), CDS022 asks for a `CAST`. In a draft, the value is computed on
  the values of the draft; read with EML in the behavior pool, it is the one of the last save.
- `currency_conversion( amount => …, source_currency => …, target_currency => …, exchange_rate_date => … )`
  on the rates of `I_ExchangeRate` (table `rapt_exchrate`, to load yourself), and `unit_conversion( … )`
  ([D232](DECISIONS.md)).
- `extend view entity ZRT_R_Travel with { … }` in a file of its own adds elements and associations to
  a view entity or a projection view ([D226](DECISIONS.md)).
- The constant of an enumerated type, `ZRT_STATUS.#OPEN` ([D222](DECISIONS.md)); inner, left outer,
  right outer and cross joins ([D223](DECISIONS.md)); `include zrt_s_price with suffix _low;` in a
  table ([D221](DECISIONS.md)).
- Still refused (CDS002): association paths (`_Agency.Name`), `$session.user`,
  `$session.client`, `$session.system_language`, `BETWEEN`, aggregates, other SQL functions.

#### Table entities and CDS types ([D55](DECISIONS.md))

A table entity combines the table and the entity; a managed BO is written directly on it, without
a `persistent table`:

```cds
@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Orders'
define root table entity ZRT_ORDER
{
  key OrderId  : abap.numc(8);
      Name     : zrt_order_name;     // CDS simple type
      Status   : zrt_order_status;   // CDS enumerated type
      Note     : abap.string null;
}
```

CDS types are `<name>.drty.acds` sources (AFF format of abapGit, metadata `<name>.drty.json`
written by `rapt abapgit`):

```cds
@EndUserText.label: 'Order status'
define type ZRT_ORDER_STATUS : abap.char(1) enum
{
  @EndUserText.label: 'New'
  NEW = initial;
  @EndUserText.label: 'Open'
  OPEN = 'O';
}
```

The database keeps the base value (`'O'`); the behavior pool writes the constants as on SAP
(`Status = zrt_order_status-open`). SAP does not expose enumerated types in a RAP OData service:
in `standard` mode, CDS021; in `enhanced` mode, the `$metadata` has an `EnumType`, the JSON
carries the name of the member (`"Status": "OPEN"`) and `$filter=Status eq 'OPEN'` works.
Complete example: `fixtures/table-entity`.

#### Conversion exit ALPHA ([D150](DECISIONS.md))

A CHAR domain with the conversion exit ALPHA (`<CONVEXIT>ALPHA</CONVEXIT>` in its `.doma.xml`)
behaves as in SAP's OData: the database and the ABAP code keep the internal value with its
leading zeros (`0000004711`), the service gives `4711` and takes `4711` as well as `0000004711`,
in the payloads, the keys and `$filter`. A value that is not a number is kept as written. The
other conversion exits are not applied (warning DDIC012).

### SAP standard views

`I_Currency`, `I_UnitOfMeasure`, `I_Country`, `I_Language`, `I_Region`, `I_TimeZone` and their
text views, `I_CalendarDate` (calendar 1990-2060), `I_BusinessUserBasic` (the users of the IdP,
recorded on their first request) and `I_ExchangeRate` (rates to load) exist as on SAP, with their
data: just name them ([D44](DECISIONS.md)).

```cds
@Consumption.valueHelpDefinition: [{ entity: { name: 'I_Currency', element: 'Currency' } }]
CurrencyCode,
```

The entity of the value help is exposed automatically (as in RAP); the UI opens a selection
dialog with the descriptions. `additionalBinding` (`#FILTER`, `#RESULT`),
`useForValidation: true` and an entity with `@ObjectModel.resultSet.sizeCategory: #XS`
(drop-down list) are supported ([D56](DECISIONS.md)).

### Behavior definition

A complete managed RAP BO, with or without draft: `strict ( 2 )`, `lock master` / `dependent`,
`etag master` / `dependent`, `global` / `instance` authorizations, managed, external or early
numbering, `create`/`update`/`delete` (internal, `precheck`, `features`), `readonly`,
`mandatory`, `readonly : update`, `mandatory : create`, `readonly : create`, `mandatory : update`
(D161), `features : instance` fields, `on modify` / `on save` determinations, validations,
actions (instance, static, factory, internal, with parameters and results), functions,
`with additional save`, `with unmanaged save`, `with privileged mode`, projections (`use …`),
side effects. Details and exceptions: [FEATURES.md](FEATURES.md).

**Copy action** ([D118](DECISIONS.md)): in an editable treeview, `instance hierarchy
ZI_NodeHier { copy action copyNode; }` names the CDS hierarchy of the entity (its source) and its
copy action, an instance-bound factory action you implement like any factory action
(`METHODS copyNode FOR MODIFY IMPORTING keys FOR ACTION Node~copyNode.`: create the copy with
the `%cid` of each key, return it in `mapped`); a projection reuses it with `use action`. The
`$metadata` names it in `Hierarchy.RecursiveHierarchyActions`. The reorder action and the other
statements of the block are not supported yet (BDEF003).

**Draft** ([D54](DECISIONS.md)): `with draft;`, one `draft table` per entity (BDEF028
otherwise), `total etag`, `draft action Edit; draft action Activate optimized; draft action
Discard; draft action Resume; draft determine action Prepare;`. Open RAP Runtime creates its own
draft tables, but SAP needs the one the BDEF names, so `rapt check` requires it as SAP does
(BDEF039, a warning in `enhanced` mode): a dictionary table or a CDS table entity with a field for
each element of the entity, named as the element and of the same type, and no other; the admin
include `SYCH_BDL_DRAFT_ADMIN_INC` (in a table entity `include SYCH_BDL_DRAFT_ADMIN_INC.* signature
only;`, and no annotation nor association); the client first in a dictionary table; the key
`DRAFTUUID` (RAW 16) with `late numbering`, and `PARENTDRAFTUUID` in the table of a child. `rapt abapgit` writes it (`<name>.tabl.xml`) when the
project does not define it, and leaves it to the project after that: after a change of the entity,
delete it and run `rapt abapgit` again, or change it as BDEF039 says ([D164](DECISIONS.md)). The service has the `IsActiveEntity` key, `HasDraftEntity`,
`DraftAdministrativeData` (to the entity set `I_DraftAdministrativeData`, as on SAP BAIP, [D87](DECISIONS.md)) and the actions of SAP; determinations and validations run on
activation. The UI follows Fiori Elements: *Editing Status* filter, *Locked by X*,
"Draft updated", *Keep Draft* when leaving the page ([D58](DECISIONS.md)).

**Business configuration** ([D168](DECISIONS.md)): the BO that the SAP wizard *Generate ABAP
Repository Objects → Maintenance Object* writes for a table of codes (delivery class C) works as
is: a singleton root over `I_Language` (`key 1 as SingletonID`, `max( last_changed_at ) as
LastChangedAtMax`, no table, `with unmanaged save`), the codes as its draft children, `draft
action ( features : instance ) Edit` and `%action-Edit` in `get_global_authorizations`. Expose the
projections (`ZC_…_S`, `ZC_…`) in the service, as the wizard does. The list report shows the one
instance; *Edit* opens a draft of all the codes, *Create* in their table asks the key of the new
code, *Save* activates them together. A maintenance object `<name>.smbc.json` lists it in
*Custom Business Configurations* of the launchpad (see section 9). The variant `bcconfig` of
`fixtures/variants.json` is an example.

**Collaborative draft** ([D59](DECISIONS.md)): `with collaborative draft;` and `draft action
Share;`; several users edit the same draft (*Invite* button, or *Edit* on an instance already in
draft). Each of them can save or discard it: the page of the others then shows the active
instance, or the list for a new draft that was discarded ([D189](DECISIONS.md)).

**Change documents** ([D119](DECISIONS.md)): as on SAP (ABAP 9.16, SAP BAIP 2508), in strict mode,
`changedocuments master ( ZMY_CHDO )` on one entity (usually the root), `changedocuments dependent
[by _Assoc]` on the entities below it, and optionally `changedocuments ( create : key, update :
data, delete : none );` in the body (the defaults: `create : key, update : data, delete : key`).
The change document object must be in the sources (`zmy_chdo.chdo.xml`, as abapGit writes it;
only its name is used). The relevant fields are those typed with a data element whose *Change
Document Logging* flag is set (`<LOGFLAG>X</LOGFLAG>` in the `.dtel.xml`) or a CDS simple type with
`@AbapCatalog.typeSpec.changeDocumentRelevant: true`. The managed runtime writes the documents when
it saves the active instances (OData, EML, actions, draft activation) into `rapt_change_document`
and `rapt_change_document_item`; the behavior pool reads them with
`cl_chdo_read_tools=>changedocument_read`.
In the enhanced mode, the object page of the master has a *Change History* section that lists them
(date, user, object, field, old and new values; [D146](DECISIONS.md)); `"ui": { "changeHistory":
false }` in `rapt/config.json` removes it.

**Early numbering** (`early numbering` and the `FOR NUMBERING` handlers): with draft
([D206](DECISIONS.md)), the handler is called when the draft is created, with `%is_draft` on, and
again when it is activated, with the key of the draft: as on SAP, it maps the rows that already have
their key as they are, before it numbers the others.

**Late numbering** ([D109](DECISIONS.md)): `late numbering` on the entities of a managed BO;
the saver class redefines `adjust_numbers`, which gives the final keys in the late
save phase, and the OData responses carry them. A transaction owner (a background operation, an
application job) reads the final keys of its creations with `CONVERT KEY`
([D150](DECISIONS.md)), between `COMMIT ENTITIES BEGIN` and `COMMIT ENTITIES END`, as on SAP:

```abap
MODIFY ENTITIES OF zr_order ENTITY Order
  CREATE FIELDS ( Description ) WITH VALUE #( ( %cid = 'O1' Description = 'New' ) )
  MAPPED DATA(mapped).
COMMIT ENTITIES BEGIN.
CONVERT KEY OF zr_order FROM mapped-order[ 1 ]-%pid TO DATA(final_key).
COMMIT ENTITIES END.
```

With draft ([D240](DECISIONS.md)), the entity sets have the key `DraftUUID` besides `IsActiveEntity`: a
new draft shows its key fields initial, and `Activate` answers the instance with its number. The
`DraftUUID` of an active instance is the initial GUID.

`FROM TEMPORARY VALUE #( %pid = … %tmp = … )` converts a `%pre`; the saver methods of another BO
use `CONVERT KEY` without the `COMMIT ENTITIES` block.

**BO interfaces** ([D160](DECISIONS.md)). Another business object, or a job, uses a business
object through its BO interface, as on SAP: projection views with `provider contract
transactional_interface` on its root (its child views have none), and a BDEF `interface;` that
uses what it offers:

```
interface;

define behavior for ZRT_I_Travel_TP alias Travel
{
  use update;
  use action deductDiscount;
  use association _Booking;
}
```

`READ ENTITIES OF zrt_i_travel_tp` and `MODIFY ENTITIES OF zrt_i_travel_tp` run the business
object behind it, with all its checks, in the LUW of the caller; an operation, an action or a
field the interface does not have is an error (ABP006), and so is `IN LOCAL MODE`. Keep the names
of the elements and the aliases of the entities of the base (BDEF026).

Another application of the workspace reads the business object through its interface once the
component releases it ([D159](DECISIONS.md) components): the API state C1 of the BDEF and of its
views in ADT (`.apis.xml`), or `"released": ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"]` in the
`rapt/config.json` of the component. Its sources then use `READ ENTITIES OF zrt_i_travel_tp` and
ABAP SQL on `zrt_i_travel_tp` as on SAP (CMP001 for an interface that is not released). The
consumer runs the business object of the component itself, on the tables of the component: views
of its schema on the schema of the component, on the one database of `rapt launchpad`. The code
of the component reads its own views with ABAP SQL, released or not, as on SAP; the code of the
consumer, only those the component releases.
`MODIFY ENTITIES` and actions on the interface run in the LUW of the consumer, as on SAP: the
authorizations (the roles of the component and the user's), locks, drafts (with `use draft`),
number ranges, determinations and validations of the component apply, and one commit saves both
business objects, or neither. The change documents of the component are written in its tables
(and `cl_chdo_read_tools` reads those of its change document objects there),
its jobs scheduled in its table (its scheduler runs them), its events and e-mails sent after the
commit of the consumer. The database user of the consumer needs `SELECT, INSERT, UPDATE,
DELETE` on those tables of the component: the start says which grant is missing. The consumer
runs on the release of the component it is built on: a component started from other sources
(its classes, behaviors, views, authorizations…) is refused at the start of the consumer and at
its next EML on the component, until the consumer is built again.

### Behavior pool (ABAP)

The ABAP Cloud code of the handlers and of the saver is transpiled as is: complete EML
(`READ`/`MODIFY ENTITIES`, `IN LOCAL MODE`, `BY \_assoc`, `EXECUTE`), `failed`/`reported`/`mapped`,
messages (`new_message_with_text`, message classes, exception classes), `AUTHORITY-CHECK`, ABAP
SQL reads on the tables and entities of the project, writes in `save_modified`.

Available released classes: JSON (`/ui2/cl_json`, `xco_cp_json`), encodings, dates
(`cl_abap_tstmp`, `xco_cp_time`), numbering (`cl_numberrange_runtime`), application log
(`cl_bali_*`), hashing, random numbers, regular expressions, RTTS ([UTILITIES.md](UTILITIES.md)),
background processing (`cl_bgmc_process_factory`) and e-mail (`cl_bcs_mail_message`)
([D41](DECISIONS.md)), HTTP client and OData client proxy ([REMOTE_APIS.md](REMOTE_APIS.md)).

**Business events** ([D134](DECISIONS.md)). An entity declares its events in the BDEF
(`event TravelAccepted;`, `event TravelChanged parameter ZRT_A_Change;` with a CDS abstract
entity as payload); the saver raises them in `save_modified` (`with additional save`):

```abap
RAISE ENTITY EVENT zrt_r_travel~TravelAccepted
  FROM VALUE #( FOR t IN update-travel ( %key-TravelUUID = t-TravelUUID ) ).
```

A global class `FOR EVENTS OF zrt_r_travel` consumes them with a local class inheriting from
`cl_abap_behavior_event_handler` (`METHODS on_accepted FOR ENTITY EVENT travels FOR
Travel~TravelAccepted.`): once the request is committed, each method runs as the same user in a
transaction of its own, where it may change business objects with EML (saved at its end). An
event binding (`<name>.evtb.json`, the abapGit file of an EVTB) sends each instance as a
CloudEvent to `EVENTS_URL`. The events stay in the table `rapt_event` (state, delivery, error).
Raising outside the late save phase is the runtime error `BEHAVIOR_ILLEGAL_STATEMENT`, as on SAP.

**E-mail templates** ([D136](DECISIONS.md)). An e-mail template (`<name>.smtg.xml`, the abapGit
file of an SMTG) has a CDS view and, by language, a subject, an HTML and a plain text whose
placeholders `{{Element}}` are elements of the view. `cl_smtg_email_templ_renderer` fills them
with the row of the keys and puts them into a mail:

```abap
DATA(mail) = cl_bcs_mail_message=>create_instance( ).
mail->add_recipient( customer_mail ).
cl_smtg_email_templ_renderer=>create_instance( iv_template_id = 'ZRT_TRAVEL_ACCEPTED' )->render_email_message(
  io_message  = mail
  iv_language = sy-langu
  it_data_key = VALUE #( ( name = 'TravelUUID' value = travel-TravelUUID ) ) ).
mail->send( ).
```

**Print forms** ([D145](DECISIONS.md)). As on SAP BAIP, the data of a form comes from a service
definition without binding (the RAP data services for print forms), the layout from a form of the
project, and `cl_fp_ads_util` renders the PDF:

```abap
DATA(fdp) = cl_fp_fdp_services=>get_instance( iv_service_definition = 'ZRT_FP_TRAVEL' ).
DATA(keys) = fdp->get_keys( ).
keys[ name = 'TRAVELUUID' ]-value = travel-TravelUUID.
DATA(xml) = fdp->read_to_xml( keys ).
DATA(form) = cl_fp_form_reader=>create_form_reader( 'ZRT_TRAVEL_SHEET' ).
cl_fp_ads_util=>render_pdf( EXPORTING iv_xml_data = xml iv_xdp_layout = form->get_layout( ) iv_locale = 'en_US'
                            IMPORTING ev_pdf = pdf ).
```

A form is the folder `forms/<NAME>/` of the project: `form.json` (`{"dataProvider":
"ZRT_FP_TRAVEL"}`) and its layout. `layout.xdp`, designed in Adobe LiveCycle Designer with the
schema of `get_xsd( )`, is rendered by the SAP Forms Service by Adobe of the destination `ADS`
(`DESTINATION_ADS_URL`, the URL of its REST API, with `DESTINATION_ADS_TOKEN_URL`, `_CLIENT_ID` and
`_CLIENT_SECRET` from its service key). In the enhanced mode, `layout.html` is a template the
application renders itself, without ADS:

```html
<body>
  <header align="right">Travel sheet</header>
  <h1>Travel {{TravelID}}</h1>
  <table>
    <tr><th>Booking</th><th align="right">Price</th></tr>
    {{#each _Booking}}<tr><td>{{BookingID}}</td><td align="right">{{FlightPrice}} {{CurrencyCode}}</td></tr>{{/each}}
  </table>
  <footer align="center">Page {{page}} of {{pages}}</footer>
</body>
```

The PDF is usually kept in an attachment element of the BO (`@Semantics.largeObject`), which the
UI downloads.

**Launchpad notifications** ([D137](DECISIONS.md)). As on SAP BAIP, the code publishes them to the
notification service of SAP Build Work Zone with the HTTP client, through the destination
`SAP_Notifications`: first the notification type (once: its templates by language, with
placeholders `{name}`, or `{{name}}` with `"TemplateLanguage": "Mustache"`, and its actions), then
the notifications:

```abap
DATA(client) = cl_web_http_client_manager=>create_by_http_destination(
                 cl_http_destination_provider=>create_by_cloud_destination( i_name       = 'SAP_Notifications'
                                                                            i_authn_mode = if_a4c_cp_service=>service_specific ) ).
DATA(request) = client->get_http_request( ).
request->set_uri_path( '/Notification.svc/Notifications' ).
request->set_content_type( 'application/json' ).
request->set_text( |\{"NotificationTypeKey":"TravelAccepted","NotificationTypeVersion":"1","Priority":"High",| &&
                   |"OriginId":"ZRT_TRAVEL_ACTIONS","NavigationTargetObject":"Travel","NavigationTargetAction":"manage",| &&
                   |"Properties":[\{"Key":"travel_id","Value":"{ travel-TravelID }","Type":"String"\}],| &&
                   |"TargetParameters":[\{"Key":"TravelID","Value":"{ travel-TravelID }"\}],| &&
                   |"Recipients":[\{"RecipientId":"{ email }"\}]\}| ).
DATA(response) = client->execute( if_web_http_client=>post ).   " 201
```

Without `DESTINATION_SAP_NOTIFICATIONS_URL`, the application serves that service itself; set it
(with the OAuth client of Work Zone) and the same requests go to SAP Build Work Zone. The bell of
the shell bar of the launchpad (and of an application opened behind it) lists the notifications of
the user (its e-mail address, or its user name), in their language: pressed, one opens the
application of its intent; closed, it is dismissed. Its buttons post the action to
`ExecuteAction` of the destination named by `OriginId` (`DESTINATION_<ORIGIN>_URL`, with the path
of `DESTINATION_<ORIGIN>_NOTIF_SERVICEPATH`), as Work Zone does. The application answers the bell
at `<service path>$notifications`.

**HTTP services** ([D212](DECISIONS.md)). An HTTP service answers the requests to a path of its own,
`/sap/bc/http/sap/<name>` and the paths below, with an ABAP class: a webhook, a file to download, an
API that is not OData. As in ADT (*New → HTTP Service*), it is an object (`<name>.http.xml`) that
names a class with the interface `if_http_service_extension`. `rapt generate <project> http
ZSHOP_HOOK` writes both:

```abap
CLASS zcl_shop_hook DEFINITION PUBLIC CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_http_service_extension.
ENDCLASS.

CLASS zcl_shop_hook IMPLEMENTATION.
  METHOD if_http_service_extension~handle_request.
    IF request->get_method( ) <> 'POST'.
      response->set_status( i_code = 405 i_reason = 'Method Not Allowed' ).
      RETURN.
    ENDIF.
    MODIFY ENTITIES OF zr_shoporder
      ENTITY Order
        UPDATE FIELDS ( Status )
        WITH VALUE #( ( OrderID = request->get_form_field( 'order' ) Status = 'P' ) )
      FAILED DATA(failed).
    COMMIT ENTITIES.
    response->set_status( COND #( WHEN failed IS INITIAL AND sy-subrc = 0 THEN 204 ELSE 422 ) ).
  ENDMETHOD.
ENDCLASS.
```

- **The request**: `get_method`, `get_text`, `get_binary` (the bytes received), `get_header_field`
  (and `~path_info`, `~query_string`, `~request_uri`, `~script_name`…), `get_form_field` (the query
  and the fields of a form). **The response**: `set_status`, `set_text`, `set_binary`,
  `set_header_field`, `set_content_type`; `200` and `text/html` when the class sets nothing.
- **The LUW**: the class ends it itself, as often as it wants. The changes of business objects need
  `COMMIT ENTITIES`; without it they are lost, and the log says so. The class may write its own
  tables with ABAP SQL, committed by `COMMIT WORK` or at the end of the request. An exception the
  class does not catch undoes what is not committed and answers `500`; its text goes to the log.
- **The callers sign in**, as on SAP: a user (a bearer token, or the session of the browser with an
  `X-CSRF-Token` for the methods that change), or a communication user, a technical user of the
  environment who uses HTTP basic authentication:

  ```sh
  COMMUNICATION_USER_PARTNER_PASSWORD=<openssl rand -base64 32>
  COMMUNICATION_USER_PARTNER_ROLES=order_import
  ```

  The IAM apps of `rapt/authorizations.json` can name the service ([D139](DECISIONS.md)); then only
  the roles with its business catalog may call it. A signed-in service does not see the
  `authorization` header field, and no service sees the cookies.
- **Without sign-in**, in the `enhanced` mode only, for a provider that signs its requests instead of
  signing in. SAP has no such access: there, put a proxy that signs in in front of the service.

  ```json
  { "mode": "enhanced", "http": { "services": { "ZSHOP_HOOK": { "public": { "roles": ["order_import"] } } } } }
  ```

  The class always runs as one technical user, `user` (the name of the service by default), with
  `roles` (none by default), whoever calls. The server accepts `requestsPerMinute` (120) for all the
  callers together, then answers `429`, and bodies of `maxBodyKB` (1024). It says at each start
  which services are public. **The class must check each request itself**, before it does anything
  else, for example the signature of the body:

  ```abap
  cl_abap_hmac=>calculate_hmac_for_raw(
    EXPORTING if_algorithm     = 'SHA256'
              if_key           = cl_abap_hmac=>string_to_xstring( key )
              if_data          = request->get_binary( )
    IMPORTING ef_hmacb64string = DATA(signature) ).
  IF signature <> request->get_header_field( 'x-signature' ).
    response->set_status( 401 ).
    RETURN.
  ENDIF.
  ```

- **The key is a property of a communication scenario** ([D213](DECISIONS.md)), never a literal of
  the code. On SAP, the communication scenario (ADT) has the additional property and the administrator
  gives its value in the communication arrangement; here, it comes from the environment:

  ```sh
  COMMUNICATION_ARRANGEMENT_ZSHOP_HOOK={"SIGNATURE_KEY":"<the key the provider gave>"}
  ```

  ```abap
  cl_com_arrangement_factory=>create_instance( )->query_ca(
    EXPORTING is_query           = VALUE #( cscn_id_range = VALUE #( ( sign = 'I' option = 'EQ' low = 'ZSHOP_HOOK' ) ) )
    IMPORTING et_com_arrangement = DATA(arrangements) ).
  IF arrangements IS NOT INITIAL.
    DATA(properties) = arrangements[ 1 ]->get_properties( ).
    DATA(key) = VALUE string( properties[ name = 'SIGNATURE_KEY' ]-values[ 1 ] OPTIONAL ).
  ENDIF.
  ```

  Refuse every request while the key is empty. The credentials of a destination
  (`DESTINATION_<NAME>_…`) stay out of reach of the code; a property does not, so give only what
  the code needs.

A launchpad forwards the HTTP services of its applications at the same paths; the application signs
their callers in.

**Application jobs** ([D135](DECISIONS.md)). A job catalog entry (`<name>.sajc.json`, the abapGit
file of an SAJC) names the class of the job and its parameters; a job template
(`<name>.sajt.json`, an SAJT) gives their values. The class implements `if_apj_rt_run` (its public
attributes are the parameters, a `RANGE OF` for a select option) or the older pair
`if_apj_dt_exec_object` and `if_apj_rt_exec_object`. `cl_apj_rt_api=>schedule_job` schedules a
job of a template, once or periodically (minutes, hours, days, weeks, months), with values that
override those of the template:

```abap
DATA start TYPE cl_apj_rt_api=>ty_start_info.
GET TIME STAMP FIELD start-timestamp.
cl_apj_rt_api=>schedule_job( iv_job_template_name = 'ZRT_CLOSE_TRAVELS_T'
                             iv_job_text          = 'Close the old travels'
                             is_start_info        = start
                             IMPORTING ev_jobname = DATA(jobname) ev_jobcount = DATA(jobcount) ).
```

Once the request is committed, the scheduler of the application runs the job as the user who
scheduled it, in a transaction of its own (its EML changes are saved by `COMMIT ENTITIES` or at
its end); `get_job_status`, `cancel_job` and `get_job_runtime_info` work as on SAP. The jobs stay in
the table `rapt_application_job` (status, error). There is no *Application Jobs* app: a job is
scheduled by the application itself, from an action for instance.

**Time zones** ([D131](DECISIONS.md)). As on SAP BAIP, the system time zone is UTC (`sy-datum`,
`sy-uzeit`, `GET TIME STAMP`, the administrative fields) and each user has their own: the
`zoneinfo` claim of the identity provider (an IANA name such as `Europe/Paris`), else the variable
`USER_TIME_ZONE` (`CET`, `Europe/Paris`), else UTC. It is a key of I_TimeZone: `sy-zonlo`,
`cl_abap_context_info=>get_user_time_zone( )`, `xco_cp_time=>time_zone->user`, with `sy-datlo` and
`sy-timlo` the date and time of the user, `$session.user_timezone` and `$session.user_date` in the
views. `CONVERT TIME STAMP … TIME ZONE` follows the rules of the SAP time zones (`EST` with the
daylight saving time of New York). The generated UI shows the dates and times
(`Edm.DateTimeOffset`) in the time zone of the user; without one, in that of the browser.

**ABAP of the newer releases** ([D180](DECISIONS.md)). The syntax of 9.15 to 9.21 that abaplint
does not know yet is bridged: `DELETE DUPLICATES FROM itab [COMPARING …]`, a data object as a
condition (`IF lv_count.`, `xsdbool( lv_count )`), Boolean value expressions
(`lv_flag = lv_count > 0.`, for a target typed `abap_boolean`) and the built-in functions
`factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`,
`gamma_lower` (computed in type `f`). The forms a bridge does not cover are refused with ABP014
(`USING KEY`, `DATA(lv_flag) = lv_count > 0.`); `MERGE`, `TYPE ANY STRUCTURE`, `IS COMPATIBLE
WITH` and `CASE DATA TYPE OF` are not bridged. The bridges and their limits:
[ABAPLINT_BRIDGES.md](ABAPLINT_BRIDGES.md).

### The `rapt/` configuration

| File | Content | Decision |
|---|---|---|
| `config.json` | `{ "mode": "standard" \| "enhanced", "ui": { "floorplans": …, "overview": …, "extensions": …, "changeHistory": false, "settings": … }, "http": { "services": { "ZSHOP_HOOK": { "public": true } } }, "components": [{ "name": "core", "source": "../core" }], "released": ["ZBOB_I_RESERVATION"] }` | [D45](DECISIONS.md), [D53](DECISIONS.md), [D146](DECISIONS.md), [D159](DECISIONS.md), [D174](DECISIONS.md), [D212](DECISIONS.md) |
| `seed.json` | `{ "table": [ { "field": "value" } ] }`: data loaded on the first start of `rapt dev` (`SEED=auto`); random UUID keys; an `abap_boolean` as `true`/`false` or as ABAP writes it, `"X"`/`""` ([D164](DECISIONS.md)) | [D42](DECISIONS.md) |
| `seed.sql` | data in SQL | [D42](DECISIONS.md) |
| `authorizations.json` | roles of the IdP → authorization objects and values (`{claim:agency}`: value read from the token); IAM apps, business catalogs and the catalogs of the roles | [D34](DECISIONS.md), [D139](DECISIONS.md) |
| `number-ranges.json` | intervals of `cl_numberrange_runtime` (required in `standard` mode: `cx_nr_object_not_found` otherwise, D97) | [D40](DECISIONS.md) |
| `mcp.json` | MCP tools and their descriptions | [D47](DECISIONS.md) |

Each file, and `launchpad.json`, has a JSON schema ([D184](DECISIONS.md)). `rapt check` reports a
setting the schema does not know or a value of the wrong type with its line (CFG004, LPD018 for
`launchpad.json`), instead of leaving it out in silence. VS Code completes and checks the files
with the extension; another editor does with the address of the schema in the file:

```json
{ "$schema": "https://unpkg.com/@open-rap/compiler/schemas/config.schema.json", "mode": "standard" }
```

The other schemas: `authorizations`, `number-ranges`, `seed`, `mcp` and `launchpad`
(`<name>.schema.json`). What stays stable from one version to the next, in these files and
elsewhere: [PUBLIC_API.md](PUBLIC_API.md).

**Components of the workspace** ([D159](DECISIONS.md)). A project can read the
views of another project of the workspace, as a software component reads on SAP the views
another one releases for use in the system (contract C1). The project names it in its
`config.json` (`"components": [{ "name": "core", "source": "../core" }]`), and the component
releases its CDS view entities, table entities and CDS types, and its data elements, domains,
structures, classes, interfaces and message classes ([D162](DECISIONS.md)), as on SAP: in ADT, *Properties*,
*API State*, *Use System-Internally (Contract C1)*, which abapGit writes as `<name>.apis.xml`
(a C1 state that cannot be read is a CMP005 warning; a deprecated one, a CMP006 warning at each
use). For sources written outside ADT, the component lists them in its own `config.json`
(`"released": ["ZBOB_I_RESERVATION"]`); an API state, when there is one, takes precedence.
The component builds the views it releases even when its own service does not expose them, and
`rapt check` of the component reports their errors ([D165](DECISIONS.md)).
The views, tables and types of the component are loaded
read-only, in the folder `<component:core>` of the diagnostics: the CDS views of the project
are resolved against them, `rapt abapgit` never writes them, and an object the component does
not release is an error at its position (CMP001; a name the source declares itself, a data
object or an alias, and a member such as `ls_row-field` are not uses of the component). A
released class of the component runs in the project, in its LUW. The project reads them (`select from`, joins,
associations, its service, the ABAP SQL of its behavior pools) but never writes them: a Web API
of the component ([D158](DECISIONS.md)) stays the way in for its writes. A custom entity, a
hierarchy or an entity with parameters of a component cannot be read (CMP004). When the
component starts again, the views of the project on it are recreated at its next read. In a
launchpad, the project and its components share one PostgreSQL, a schema each, and the
components start first (LPD016 when a component is not an application of the launchpad).
`rapt abapgit --suffix` of the project renames its references to its components as it renames
its own objects: copy the component with the same suffix.

The two applications share one database, each in its schema ([D157](DECISIONS.md)): the
component starts first, in the schema named after it (`core`), or the one of
`RAPT_COMPONENT_CORE_SCHEMA`; the database user of the project needs `USAGE` on that schema and
`SELECT` on the views it reads, and the start says which grant is missing. Keep the schema of
the component out of the `search_path` of the project. A start of the component drops the views
of the project on its views: start the project again after it (the next step recreates them
on its own, [ROADMAP](ROADMAP.md)).

**Business catalogs** ([D139](DECISIONS.md)). As in the ABAP environment, `authorizations.json`
can split the authorizations into IAM apps (a service binding and the authorizations it needs),
business catalogs (IAM apps given together) and business roles, the roles of the identity
provider, which get catalogs (and may keep authorizations of their own):

```json
{
  "apps": {
    "ZRT_TRAVEL_MANAGE": { "description": "Manage travels", "services": ["ZRT_UI_TRAVEL_O4"],
      "authorizations": [{ "object": "ZAO_TRAVL", "fields": { "ACTVT": ["01", "02", "03"], "ZAGENCY": ["*"] } }] }
  },
  "catalogs": { "ZRT_BC_TRAVEL_MANAGE": { "description": "Travel management", "apps": ["ZRT_TRAVEL_MANAGE"] } },
  "roles": {
    "travel_manager": { "catalogs": ["ZRT_BC_TRAVEL_MANAGE"] },
    "job_admin": { "catalogs": ["RAPT_BC_APPLICATION_JOBS"] }
  }
}
```

A role has the authorizations of the IAM apps of its catalogs (read by `AUTHORITY-CHECK` and the
access controls). Once an IAM app lists the service, only the users with one of its catalogs may
call it (403 otherwise); the development user without `DEV_ROLES` may always. A tile of the
launchpad takes the catalogs of the IAM apps that list the service of its application, as the
launchpad app descriptor item of an IAM app does on SAP; `"catalogs": ["ZRT_BC_TRAVEL_MANAGE"]` on
the tile replaces them (`[]`: no catalog, the roles decide). Each
administration app has its catalog: `RAPT_BC_APPLICATION_JOBS`, `RAPT_BC_APPLICATION_LOGS`,
`RAPT_BC_SENT_EMAILS`, `RAPT_BC_NOTIFICATIONS`, `RAPT_BC_BUSINESS_EVENTS` (the role `ADMIN_ROLE` has
them all). Diagnostics AUTH005 to AUTH007, LPD014.

### Tests (ABAP Unit)

The local test classes of a class are in its test include, `<class>.clas.testclasses.abap`, as in
ADT (*Test Classes* tab). `rapt test <src>` runs them ([D185](DECISIONS.md)); the generated
application does not contain them, as on SAP. The test class of a behavior pool is a friend of the
handler class, to call its methods directly:

```abap
CLASS ltc_travel DEFINITION DEFERRED FOR TESTING.
CLASS lhc_travel DEFINITION INHERITING FROM cl_abap_behavior_handler FRIENDS ltc_travel.
```

```abap
CLASS ltc_travel DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS teardown.
    METHODS dates_refused FOR TESTING.
ENDCLASS.

CLASS ltc_travel IMPLEMENTATION.
  METHOD teardown.
    ROLLBACK ENTITIES.
  ENDMETHOD.

  METHOD dates_refused.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode )
        WITH VALUE #( ( %cid = 'T1' TravelID = '99999901' AgencyID = '070001' CustomerID = '000001'
                        BeginDate = '20300110' EndDate = '20300101' CurrencyCode = 'EUR' ) ).
    COMMIT ENTITIES RESPONSE OF zrt_r_travel FAILED DATA(failed).
    cl_abap_unit_assert=>assert_not_initial( act = failed-travel msg = 'the end is before the begin' ).
  ENDMETHOD.
ENDCLASS.
```

```text
ZBP_RT_R_TRAVEL=>LTC_TRAVEL
  passed  DATES_REFUSED (12 ms)
1 test(s): 1 passed, 0 failed, 0 in error, 0 skipped
```

- The database is in memory, with the tables and the seed data (`rapt/seed.json`) of the project
  and of its components: never the one of `DATABASE_URL`. What a test writes is undone after it;
  what `class_setup` writes stays for the tests of the class. A test may write the tables (`INSERT
  zrt_travel FROM TABLE @…`) to prepare its data, and commit several times.
- The user is the one of `rapt dev`: `DEV_USER`, `DEV_ROLES` (§12).
- The tests of a component of the workspace (§5) are not run: run `rapt test` on the component.
- `--filter ltc_travel` runs the tests whose name (`ZBP_RT_R_TRAVEL=>LTC_TRAVEL->DATES_REFUSED`)
  contains the text; give it several times for several tests. A failure gives the line of the
  assertion, the values and their differences. `--list` gives the tests without running them.
- In VS Code, the *Testing* view shows the test classes and their methods and runs what you select,
  also from the margin of the test include; a failure is shown at its line ([D195](DECISIONS.md)).
- The exit code is 1 when a test does not pass: `rapt test` fits in the CI of the project.
- `rapt test <src> --coverage` ([D237](DECISIONS.md)) adds the ABAP statements the tests run, with the lines
  nothing ran, and writes `.rapt/test/coverage/lcov.info` for a CI server; in VS Code, *Run Test with
  Coverage* shows them in the margin.

**Test doubles of classes** ([D229](DECISIONS.md)). A class that receives an interface is tested with
a double of it, whose calls are configured: the call after `configure_call( )` says which method and
which parameters.

```abap
rates ?= cl_abap_testdouble=>create( 'ZRT_IF_RATES' ).
cl_abap_testdouble=>configure_call( rates )->returning( CONV zrt_if_rates=>ty_rate( 2 ) )->and_expect( )->is_called_once( ).
rates->rate( source = 'USD' ).
cl_abap_unit_assert=>assert_equals( act = NEW zrt_cl_pricing( rates )->price( amount = 10 currency = `USD` ) exp = 20 ).
cl_abap_testdouble=>verify_expectations( rates ).
```

**Test doubles of the database** ([D186](DECISIONS.md)). A test that needs its own data doubles the
tables and CDS entities the code reads: they are empty until the test fills them, and the data of
the application stay out of the test. `cl_osql_test_environment` doubles the names ABAP SQL reads
and writes; `cl_cds_test_environment` tests a CDS entity, or a business object through EML, over
doubles of what the entity reads:

```abap
METHOD class_setup.
  environment = cl_cds_test_environment=>create( i_for_entity = 'ZRT_R_Travel' ).
  environment->enable_double_redirection( ).  " ABAP SQL and COMMIT ENTITIES on ZRT_TRAVEL too
ENDMETHOD.

METHOD class_teardown.
  environment->destroy( ).
ENDMETHOD.

METHOD setup.
  environment->clear_doubles( ).
ENDMETHOD.

METHOD teardown.
  ROLLBACK ENTITIES.
ENDMETHOD.

METHOD accept.
  DATA travels TYPE STANDARD TABLE OF zrt_travel.
  travels = VALUE #( ( travel_uuid = 'F1000000000000000000000000000001' overall_status = 'O' ) ).
  environment->insert_test_data( travels ).  " the double of the line type
  ...
```

- `i_dependency_list` names the dependencies to double instead of the first level (the views
  between them and the entity stay); `i_select_base_dependencies = abap_true` doubles the base
  tables. `create_for_multiple_cds( )` tests several entities, a root and its children for example.
- The test data stay until `clear_doubles( )`, also after `ROLLBACK ENTITIES` and from one method to
  the next.

**Test doubles of a business object** ([D194](DECISIONS.md)). A class that calls another business
object with EML is tested without it: its behavior pool does not run and its tables are not read.
Two doubles, as on SAP; name the root entity in `set_bdef_dependencies( )`, the one of the BO
interface when the code uses it.

`cl_botd_txbufdbl_bo_test_env` has a buffer: the test creates its instances with EML, the code under
test changes them, the test reads them back.

```abap
METHOD class_setup.
  environment = cl_botd_txbufdbl_bo_test_env=>create(
    cl_botd_txbufdbl_bo_test_env=>prepare_environment_config(
      )->set_bdef_dependencies( VALUE #( ( 'ZRT_R_TRAVEL' ) ) ) ).
ENDMETHOD.
```

- The double has no determination, no validation and no action. A read-only field, a status for
  example, is filled by a fields handler: a local class with `if_botd_bufdbl_fields_handler`, given
  to `configure_additional_behavior( )->set_fields_handler( )`.
- To test an error, configure the response of an instance: `configure_additional_behavior(
  )->for_modify_update( )->when_input( … )->then_set_output( … )` with a `FAILED` structure.
- `handle_draft( )` adds the drafts (`%is_draft`). `insert_test_data( )` is for a business object
  whose create is `internal`.

`cl_botd_mockemlapi_bo_test_env` has no buffer: the test gives the responses of a statement, actions
included, and checks that it was called.

```abap
double->configure_call( )->for_modify( )->when_input( input )->then_set_output( output ).
cut->create_booking( travel ).
double->verify( )->modify( input )->is_called_times( 1 ).
```

- `input` and `output` come from `cl_botd_mockemlapi_bldrfactory`. `when_input( )` wants the whole
  statement, with its `%control` and `%cid`; `when_partial_input( )` a part of it;
  `ignore_input( )` nothing. Without a configuration that fits, the responses are empty.
- A complete example of both: `fixtures/variants/bodoubles`. What is not provided:
  [KNOWN_GAPS.md](../KNOWN_GAPS.md#abap-unit-d185-d186-d194).

## 6. The generated UI

The List Report and the Object Page follow the `@UI` annotations: `headerInfo`, `lineItem`
(columns and table actions), `selectionField`, `identification` (header fields and actions),
`fieldGroup`, `facet` (sections, tables of the compositions, header), `dataPoint`,
`presentationVariant` (sorting), `hidden`, `multiLineText`, `textArrangement`, criticality,
`@Consumption.filter`. The complete list, annotation by annotation: [ANNOTATIONS.md](ANNOTATIONS.md).

- **Language**: the texts of the UI itself (buttons, dialogs, messages of the UI, filter bar) and
  of the launchpad are in English or in French, after the language of the browser, or
  `?sap-ui-language=fr` in the address ([D127](DECISIONS.md)); dates and numbers follow it, and
  the OData requests carry it (`$session.system_language`). The labels and titles of the
  annotations stay as written in the sources.
- **Filters**: conditions as in SAP Fiori, several per field:

  | Input | Meaning |
  |---|---|
  | `Rome` | text: contains "Rome" (case-insensitive); other types: equal |
  | `=Rome`, `!=Rome` | equal, not equal |
  | `>100`, `>=100`, `<100`, `<=100` | comparisons |
  | `1...5` | range (bounds included) |
  | `Ro*`, `*me`, `*om*` | starts with, ends with, contains |
  | `<empty>` | empty (text: `''` or `null`) |
  | `!(*om*)`, `!(1...5)`, `!(<empty>)` | exclusions: does not contain, outside the range, not empty… |

  A string of digits (NUMC) is entered without its leading zeros (`3` finds `00000003`); a single
  value looks for equality for a key or a field with a value help. Dates are entered in the
  format of the language or in ISO (`Jun 1, 2026 - Jul 31, 2026`, `2026-06-01...2026-07-31`).
  The icon of the field opens the dialog of SAP Fiori elements ([D68](DECISIONS.md)): *Search
  and Select* (values of the value help, when the field has one) and *Define Conditions*
  (operator and values per row: *equal to*, *contains*, *between*, *greater than*, *empty*, their
  exclusions…, according to the type of the field and `@Consumption.filter.selectionType`); the
  included conditions of a field are combined with "or", the exclusions with "and not". *Adapt
  Filters* adds the columns as filters; *Clear* empties everything.
- **User views** (variants): the title of the List Report opens the view management: save the
  filters, the visible columns and the sorting under a name, choose the default view. They are
  saved per user in the database of the application ([D51](DECISIONS.md)).
- **Table settings** (gear icon): visible columns, sorting.
- **Export to spreadsheet** (the spreadsheet icon of the toolbar of the List Report and of the
  tables of the Object Page, [D143](DECISIONS.md)): an `.xlsx` file of the rows of the filters,
  the search and the sorting, with the visible columns and their labels; numbers, amounts (their
  currency), dates and times (in the time zone of the user) are cells of their type. *Export
  As...* asks for the file name and can add a sheet with the filter settings. At most 100,000
  rows; the rows are read with the rights of the user.
- **Object Page**: edit, create, delete, actions (parameter dialog), editable tables of the
  compositions, value helps, breadcrumbs, messages of the BO.
- The buttons follow the authorizations and the feature control of the user.
- **Draft**: Create and Edit open a draft, each field is saved in it, Save activates, Cancel
  discards; the list shows the instances being edited.

**Floorplans** ([D53](DECISIONS.md)): the List Report is the default on the command line. To
choose one: *RAP: Choose the floorplan of the application…* in VS Code (each floorplan is
described with the annotations it reads; the extension also asks for it before building or
starting an application whose floorplan was not chosen), or `rapt floorplan . Travel worklist`;
without arguments, `rapt floorplan .` lists the entity sets, their floorplan and whether it was
chosen. Both write `rapt/config.json` (the List Report too, once chosen):

```json
{
  "ui": {
    "floorplans": { "Travel": "analyticalListPage" },
    "overview": {
      "title": "Travel Overview",
      "cards": [
        { "type": "kpi", "entitySet": "Travel", "title": "Revenue", "measure": "TotalPrice" },
        { "type": "list", "entitySet": "Travel", "title": "Open travels", "filter": "OverallStatus eq 'O'", "top": 4 },
        { "type": "chart", "entitySet": "Travel", "title": "By currency", "chart": "ByCurrency" }
      ]
    }
  }
}
```

| Floorplan | Annotations read |
|---|---|
| `listReport` | `lineItem`, `selectionField`, `presentationVariant` |
| `worklist` | one tab per qualified `@UI.selectionVariant` (`filter: 'OverallStatus EQ ''O'''`) |
| `analyticalListPage` | the first `@UI.chart` (dimension, measures, `#COLUMN`, `#BAR`, `#LINE`, `#PIE`, `#DONUT`), read with `$apply` |
| `formEntry` | the Object Page, for creation only |
| `overview` | `kpi`, `list`, `table`, `chart` cards of `rapt/config.json` |

### Page settings of the manifest (both modes)

The settings that a SAP Fiori elements application has in its `manifest.json` go in `ui.settings`
of `rapt/config.json`, by entity set ([D174](DECISIONS.md)). They are allowed in standard mode,
since the application on SAP has them too.

```json
{ "ui": { "settings": { "Travel": { "listReport": { "showClearButton": true } } } } }
```

| Setting | Default | In the manifest of SAP Fiori elements |
|---|---|---|
| `listReport.showClearButton` | `false`: no *Clear* button in the filter bar; `true` shows it, on a phone in the dialog of the filters ([D201](DECISIONS.md)) | `controlConfiguration` → `@com.sap.vocabularies.UI.v1.SelectionFields` → `showClearButton` |
| `listReport.liveMode` | `false`: the filters apply with *Go* ([D179](DECISIONS.md)); `true`: no *Go*, they apply as they change | `routing` → `targets` → the list report → `options` → `settings` → `liveMode` |

### Extending the generated UI: custom sections, columns and actions (enhanced mode)

> **Enhanced mode only, not portable to SAP.** These extensions are those of Open RAP Runtime,
> not the flexible programming model of SAP Fiori elements (`sap.fe`, part of SAPUI5 and licensed
> by SAP): a Fiori elements application on SAP does not take them as they are. In standard mode
> they are refused (UIX004). For a screen that runs as it is on SAP, write a freestyle SAPUI5
> application (below).

A page keeps its floorplan and gets blocks written by hand ([D126](DECISIONS.md)): XML fragments
and JavaScript modules in the `ext/` folder of the project, placed by `ui.extensions` of
`rapt/config.json` (with `"mode": "enhanced"`), with the names of the manifest of SAP Fiori
elements.

```json
{ "ui": { "extensions": { "Travel": {
  "objectPage": {
    "sections": { "Planning": { "title": "Planning", "template": "ext/fragment/Planning",
                                "position": { "placement": "After", "anchor": "Dates" } } },
    "actions": { "print": { "text": "Print", "press": "ext/controller/Travel.print" } },
    "controller": "ext/controller/TravelObjectPage"
  },
  "listReport": {
    "columns": { "Days": { "header": "Days", "template": "ext/fragment/Days", "width": "6rem",
                           "position": { "placement": "After", "anchor": "TravelID" } } },
    "actions": { "export": { "text": "Export", "press": "ext/controller/Travel.exportCsv",
                             "requiresSelection": true } }
  }
} } } }
```

```
ext/fragment/Planning.fragment.xml   <core:FragmentDefinition>, bound to the instance
ext/fragment/Days.fragment.xml       the cell of the column: one root control, bound to the row
ext/controller/Travel.js             sap.ui.define: { print: function (oContext, aSelected) {…} }
ext/controller/TravelObjectPage.js   sap.ui.define: { onInit: function () {…}, onAfterBinding: function (oContext) {…} }
```

- `anchor`: the id of a facet (`@UI.facet`, nested ones included) for a section, the property of a
  line item for a column, or the key of another extension; without `anchor`, `Before` places at
  the start and `After` at the end.
- In a handler and in the controller extension, `this` is the extension API: `getView()`,
  `getModel(name)`, `byId(id)`, `getBindingContext()`, `getSelectedContexts()`, `isEditMode()`,
  `refresh()`, `invokeAction(name, context, parameters)` (an action of the service; a promise).
- An action of an object page is disabled while editing; with `requiresSelection`, one of a list
  report needs a selected row.
- The compiler checks the settings (UIX001), the files of `ext/` (UIX002) and the anchors (UIX003).
- Moving to SAP means rewriting them for `sap.fe`: the XML fragments fit with few changes in the
  `webapp/ext/` folder of a Fiori elements application, but the handlers and the controller
  extension use the extension API of Open RAP Runtime, not the `ExtensionAPI` of SAP.

### Freestyle applications

When neither a floorplan nor its extensions give the screen (a planning, a counter screen on a
tablet…), write it as a freestyle SAPUI5 application, as one writes one next to a RAP service on
SAP ([D125](DECISIONS.md)). It lives in the project, in `webapps/<name>/`, and uses the OData V4
service of the project: the rules of the business object (validations, authorizations, locks)
still apply.

- **Generated by the SAP Fiori tools** (template *Basic*, OData V4, the service of the project):
  put the `webapp/` folder in `webapps/<name>/`, or the whole project (package.json, ui5.yaml,
  `webapp/`); only `webapp/` is served.
- **Or with rapt**: `rapt freestyle . planning --title "Planning" --namespace z.cafe` writes the
  same *Basic* template (App view with a router, an empty Main view, i18n, the OData V4 model on
  the service), once: it is then your code. It also adds a tile to the launchpad of the workspace.

Then:

- `rapt dev` and `rapt build` copy the folder to `ui/webapps/<name>/`: the page is
  `/ui/webapps/<name>/index.html`, with a tile on the development launchpad; each save reloads it.
  The OpenUI5 resources are served next to it (`resources/sap-ui-core.js`), as the UI5 tooling
  does.
- In `launchpad.json`, a tile opens it with `"webapp"`: `{ "title": "Planning", "app": "travel",
  "webapp": "planning", "intent": "Planning-display" }` (same origin and same sign-on as the
  generated UI).
- The compiler checks the manifest.json (WAPP001), warns about a data source that is not the
  service of the project (WAPP002), a missing index.html (WAPP003), and a library the application
  does not serve (WAPP004): it serves `sap.ui.core`, `sap.m`, `sap.f`, `sap.uxap`,
  `sap.ui.layout`, `sap.ui.unified`, `sap.ui.table` and `sap.ui.fl` (`flexEnabled`) of OpenUI5.
- OpenUI5 only (no library of SAPUI5 alone): the same `webapp` runs on SAPUI5 next to the service
  on SAP, deployed with the SAP Fiori tools. The template is that of SAPUI5 1.136 and later
  (manifest version 2, `minUI5Version` 1.136); for an older SAPUI5 system, lower `minUI5Version`
  and set `_version` to `1.65.0`.

### Attachments

A document, a photo or a scan of an instance is an element of type RAWSTRING with
`@Semantics.largeObject`, as in RAP ([D133](DECISIONS.md)):

```cds
      @Semantics.largeObject: { mimeType: 'MimeType', fileName: 'FileName',
                                contentDispositionPreference: #INLINE,
                                acceptableMimeTypes: [ 'application/pdf', 'image/*' ] }
      attachment as Attachment,
      @Semantics.mimeType: true
      mime_type  as MimeType,
      file_name  as FileName,
```

- The OData property is an `Edm.Stream`: the payload carries `Attachment@odata.mediaReadLink`
  and `Attachment@odata.mediaContentType` instead of the content, which is read at its own URL
  (`GET Travel(…)/Attachment`, with its MIME type and its file name), written by a `PUT` of the
  file (its `Content-Type`, its name in `Content-Disposition: inline; filename*=UTF-8''…` or
  `Slug`) and cleared by a `DELETE`. A write is an update of the instance: its behavior, its
  validations and determinations, its locks and its `If-Match` apply; a type that is not accepted
  gets 415.
- In the generated UI, put the element in a field group or the identification of the object page:
  a link opens it (its file name), and *Upload* and *Remove* change it, in edit mode of a draft
  business object and in display mode of the others. In ABAP, the element is an `xstring`.
- CDS024: the annotation on another type, or its `mimeType` or `fileName` not an element of the
  entity.

### Opening an application from the generated UI (intent-based navigation)

A generated application opens another application of the launchpad (a freestyle application, the
generated UI of another service, an external one) as SAP Fiori elements does, with the standard
annotations ([D132](DECISIONS.md)), so the same sources give the same buttons and links on SAP:

```cds
  @UI: { lineItem:       [ { position: 10 },
                           { type: #FOR_INTENT_BASED_NAVIGATION, semanticObject: 'TravelPlanner',
                             semanticObjectAction: 'display', label: 'Plan Travel', requiresContext: true,
                             semanticObjectBinding: [ { localElement: 'TravelID', element: 'Trip' } ] } ],
         identification: [ { position: 10 },
                           { type: #FOR_INTENT_BASED_NAVIGATION, semanticObject: 'TravelPlanner',
                             semanticObjectAction: 'display', label: 'Plan Travel' } ] }
  TravelID;

  @Consumption.semanticObject: 'Agency'
  @UI.lineItem: [ { position: 20, type: #WITH_INTENT_BASED_NAVIGATION, semanticObjectAction: 'display' } ]
  AgencyID;
```

- `#FOR_INTENT_BASED_NAVIGATION` is a button: in the toolbar of the list report (`lineItem`,
  enabled with a selected row when `requiresContext: true`) or in the header of the object page
  (`identification`). `#WITH_INTENT_BASED_NAVIGATION` is a link on the value of the element; an
  element with `@Consumption.semanticObject` alone is a link to the first application of its
  semantic object. Without a semantic object (in the entry or on the element), CDS023.
- The intent `SemanticObject-action` is resolved by the launchpad of the user: a button is shown,
  and a link enabled, only when one of their tiles has that intent (as SAP Fiori elements hides
  what the user cannot open). Standalone, without a launchpad, they stay hidden.
- The application opens with the properties of the row or of the instance as parameters
  (`?TravelID=…&AgencyID=…`, renamed by `semanticObjectBinding`), which a generated application
  reads as its intent parameters (D128) and a freestyle one from its address.
- A freestyle application declares its intents as on SAP, in `sap.app.crossNavigation.inbounds`
  of its manifest.json (`rapt freestyle` writes `<Name>-display`): `rapt dev` gives it a tile for
  each one, and a tile of `launchpad.json` with `"webapp"` and no `"intent"` takes the first one
  (WAPP005 for an inbound without semantic object or action).

### Checking the SAPUI5 code with the UI5 linter

The [UI5 linter](https://github.com/UI5/linter) of SAP finds the deprecated APIs, the global
variables, the synchronous loading and the outdated manifest entries. `rapt ui5lint .` runs it on
the SAPUI5 code you write: each freestyle application of `webapps/` and the extensions (enhanced mode) of the
generated UI in `ext/` ([D130](DECISIONS.md)). Its findings come as diagnostics of the project
(UI5L001, `file:line:column`, the rule in parentheses); `--fix` lets it fix what it can in your
files; in VS Code, *RAP: Check with the UI5 linter* shows them in the Problems panel.

Install the linter yourself, in the project or the workspace (`npm install --save-dev
@ui5/linter`) or globally (`npm install -g @ui5/linter`): Open RAP Runtime does not ship it, as it
depends on `@sapui5/types`, under the SAP Developer License Agreement. Without it, `rapt ui5lint`
says how to install it (UI5L002). The code that rapt writes (the generated UI, the launchpad, the
documentation, the template of `rapt freestyle`) gives no finding.

### Loading of the UI

The UIs start from the bundles of a UI5 build ([D129](DECISIONS.md)), those of the OpenUI5 CDN or,
with `UI5_CDN=off`, computed from the OpenUI5 packages (see below): `resources/sap-ui-core.js`
(the core), the `library-preload.js` of the
libraries and the `Component-preload.js` of each application (its files and the controls it
uses), about 40 requests instead of several hundred. Nothing to build: a freestyle application
gets its `Component-preload.js` as it is saved (a `Component-preload.js` of its own wins). To
debug with the sources one by one, add `sap-ui-debug=true` to the address, as on SAP; the
environment variable `UI_BUNDLE=off` turns the bundles off.

OpenUI5 itself comes from its CDN, `https://sdk.openui5.org/<version>/`, at the version of the
packages ([D166](DECISIONS.md)), as on SAP: the pages bootstrap from it, the
`Component-preload.js` of an application holds its own files, the server compiles nothing.
Another CDN: `UI5_CDN=<URL of the folder holding resources/>`, readable from other origins
(CORS). Where the browsers cannot reach a CDN, `UI5_CDN=off` serves OpenUI5 from the npm
packages, as described above: the generated Dockerfiles prepare its bundles and themes when the
image is built (`ui5-build/`); elsewhere (`rapt dev`) the first request of a theme or a bundle
computes it. Set the variable on the launchpad and on each of its applications.

## 7. Developing: `rapt dev`

```sh
rapt dev my-project [--port 8080] [--host 0.0.0.0] [--mode enhanced]
```

- Builds the application, starts it with an embedded PGlite database (`.rapt/dev/data`),
  rebuilds it on each save; a build in error keeps the previous one running.
- `http://localhost:8080/`: the **development launchpad** — the application (with the number of
  its instances), the **documentation** (this documentation, with search), the `$metadata` and,
  with `rapt/mcp.json`, the MCP server ([D49](DECISIONS.md)).
- Data kept between builds: the tables are adjusted when the schema changes (`SCHEMA=convert`,
  [D140](DECISIONS.md)); the database is reset only when they cannot be.
- No sign-in (`AUTH_MODE=none`); `DEV_ROLES` and `DEV_ATTRIBUTES` simulate a user and their
  authorizations.

### Debugging the ABAP code

In VS Code, set a breakpoint in the margin of an ABAP file, then run *RAP: Debug the ABAP code* (or
press `F5` in an ABAP file and choose *RAP (ABAP)*). The extension starts `rapt dev` with its debugger;
the next request that reaches the line stops there, with the variables shown as ABAP: `'EUR'`,
`Table [3]`, the components of a structure ([D219](DECISIONS.md)). A save rebuilds the application, and
the debugger attaches again.

The tests of the Testing view have *Debug Test* ([D231](DECISIONS.md)); an application of a launchpad
that runs (`rapt launchpad dev`) is debugged there.

Another JavaScript debugger does the same: `rapt dev my-project --inspect`, then attach it to
`127.0.0.1:9229` (`--inspect-port` for another port), for example with `chrome://inspect`. `rapt test my-project
--inspect` waits for the debugger before the first test. The
debugger listens on this computer only, whatever `--host` says. The *Watch* expressions and the
conditions of the breakpoints are JavaScript.

### Checking with SAP Fiori elements locally

Open RAP Runtime generates an OpenUI5 UI and does not load SAPUI5, which is licensed by SAP
(D79). To check the service with the real SAP Fiori elements, under your own SAP license:

1. `rapt dev my-project --fe-check`: once ready, it prints the URL of the service and of its
   `$metadata`. The service path is the one of SAP BAIP (`/sap/opu/odata4/sap/<binding>/srvd/sap/<srvd>/0001/`),
   so an application generated for SAP BAIP only needs its backend pointed to
   `http://localhost:<port>` (through the proxy of its development server: no CORS). In VS Code,
   run it in the terminal.
2. Run your Fiori elements application with your SAP tools; the results are yours: the project
   publishes none.

To turn what Fiori elements sends into tests of the project (contributors, D79, D83):

1. The SAP BAIP ABAP trial is shared: every object gets a suffix of your own.
   `node scripts/btp-roundtrip.mjs --suffix CR1 --out ../trial-travel` writes the abapGit
   repository of the draft variant of the Travel fixture for the trial (D84): renamed
   (`ZRT_TRAVEL` → `ZRT_TRAVELCR1`, every reference included), with the draft tables SAP needs,
   without the authorization checks a trial user cannot be granted, with an `expected.json` and a
   `README.md` of the steps: push it to a Git repository of yours, link it to a package of yours
   with abapGit for ADT, pull, activate, publish the service binding and copy the URL of its Fiori
   elements *Preview*. (`rapt abapgit <src> --suffix CR1 --out <dir>` renames any project the
   same way.)
2. `node scripts/fe-record-trial.mjs --url <preview URL> --release <release>` opens Chromium:
   sign in, then play each scenario the terminal describes (list and Editing Status, create,
   edit, a refused activation, discard, an action, a value help, side effects, a child) and press
   Enter. Each scenario is recorded in its own HAR, limited to the OData service (no SAPUI5
   resource is written), and turned at once into
   `packages/runtime/test/fe-protocol/cases/trial-<scenario>-har.json`: the shape of the requests
   and the structure of the responses, keys and namespace as placeholders; the HAR is then
   deleted. The session of the browser stays in `~/.rapt/`. `--scenarios create,edit` records some
   of them only.
3. Review the request bodies, kept as recorded, then `npx vitest run packages/runtime/test/fe-protocol`;
   mark a case that fails with the decision that will fix it (`"fails": "D81"`).

A HAR recorded by hand (DevTools → *Save all as HAR*) is turned into cases by
`node scripts/fe-har-to-cases.mjs trial.har --scenario <name> --floorplan objectPage --release <release>`
(`--map <guid>=T1` for an instance that existed on SAP before).

## 8. AI agents: MCP server

`rapt mcp` writes `rapt/mcp.json`; the application then serves `/mcp`: one tool per operation of
the service (list, read, create, update, delete, actions), run with the checks of the BO. In
production (`AUTH_MODE=oidc`), `/mcp` is an OAuth 2.0 protected resource: Claude or another MCP
client signs the user in at the identity provider and acts with their authorizations (D113).
Behind a launchpad, `/mcp` of the launchpad serves the tools of every application in one MCP
server: an agent is configured once (D163). Guide: [MCP.md](MCP.md).

## 9. Launchpad

`rapt launchpad launchpad.json --out out/launchpad` builds an OpenUI5 launchpad in front of
several applications: a single origin, a single OIDC sign-in, tiles by role, counters, intent
navigation ([D37](DECISIONS.md)), and one MCP server for AI agents at `/mcp` with the tools of
every application ([D163](DECISIONS.md), [MCP.md](MCP.md#5-one-mcp-server-for-the-launchpad-d163)).

**One launchpad per workspace** ([D69](DECISIONS.md)): `launchpad.json`, titled "Launchpad", is
created next to the projects with the first application, then each application is added to it
when it is created — `rapt new` (complete BO) and the choice of the floorplan
(`rapt floorplan <src> <Set> <floorplan>`), or on demand `rapt launchpad add <src>`. The CLI looks
for the file in the project then its parent folders (up to the root of the git repository), and
otherwise creates it in the parent folder of the project; `--launchpad <file>` designates
another one, `--no-launchpad` adds nothing. The VS Code extension puts it next to the
`.code-workspace` (or in the first folder of the workspace). An application already present is
never changed: titles, tiles and roles are edited by hand. A Web API is never added: it has no
UI to open, and a tile on one is left out (LPD011, [D76](DECISIONS.md)).

```
rap-apps/
  launchpad.json          the launchpad of the workspace
  helpdesk-tickets/       an abapGit project
  project-tracker/
```

```json
{
  "title": "Launchpad",
  "apps": [
    { "id": "helpdesk-tickets", "source": "helpdesk-tickets", "url": "http://localhost:8081/" },
    { "id": "project-tracker", "source": "project-tracker", "url": "http://localhost:8082/" }
  ],
  "groups": [{ "title": "Applications", "tiles": [
    { "title": "Tickets", "app": "helpdesk-tickets", "intent": "Ticket-manage", "icon": "sap-icon://list", "count": "Ticket" }
  ] }]
}
```

**Help** ([D178](DECISIONS.md)): `"help": "https://wiki.example.com/launchpad"` (or a path of
the launchpad, `/docs/`) adds a *Help* button to the shell bar of the launchpad and of its
applications, which opens the page in a new tab (LPD017 for another value).

An application referenced by its sources (`source`) is built with the launchpad, in
`out/launchpad/apps/<id>`; `build` rather designates the folder of a `rapt build` done
separately. The content is organized in groups, or in **spaces and pages** ([D48](DECISIONS.md)):

```json
{
  "title": "Travel Agency",
  "apps": [{ "id": "travel", "build": "out/travel", "url": "http://localhost:8080/" }],
  "spaces": [{
    "title": "Travels", "roles": ["travel_agent"],
    "pages": [{ "title": "Management", "sections": [{
      "title": "Travel Management",
      "tiles": [{ "title": "Manage Travels", "app": "travel", "intent": "Travel-manage",
                  "icon": "sap-icon://flight", "count": "Travel" }]
    }] }]
  }]
}
```

**KPI tiles** ([D147](DECISIONS.md)): a tile with `kpi` rather than `count` shows an aggregate of
a measure of an entity set, read through the launchpad with the access controls of the user, with
its unit and colored by its criticality, as the criticality calculation of `@UI.dataPoint`:

```json
{ "title": "Revenue", "app": "travel", "refresh": 60,
  "kpi": { "entitySet": "Travel", "measure": "TotalPrice", "aggregation": "sum",
           "filter": "CurrencyCode eq 'EUR'", "unit": "EUR", "decimals": 2,
           "criticality": { "improvementDirection": "maximize",
                            "toleranceRangeLowValue": 10000, "deviationRangeLowValue": 5000 } } }
```

`aggregation` is `sum` (the default with a `measure`), `min`, `max`, `average` or `count` (the
default without one); `improvementDirection` is `maximize` (the low range values), `minimize` (the
high ones) or `target` (both): positive within the tolerance range, critical within the deviation
range, negative outside. A measure with a currency or a unit is aggregated over the whole filter:
filter on one currency. LPD015 reports a malformed `kpi`.

**Intent parameters** ([D128](DECISIONS.md)): as in SAP Fiori elements, the parameters given to
an application open one instance or fill its filter bar. `/go/Travel-manage?TravelID=00000002`
(or `/#Travel-manage?TravelID=00000002`, or `/apps/travel/ui/index.html?TravelID=00000002`) opens
the object page of that travel when the parameters give the key of the entity set, or its
`@ObjectModel.semanticKey`; otherwise the parameters that are filter fields fill the filter bar,
over the default variant (`?OverallStatus=O&CustomerID=1`). A tile gives fixed ones with
`parameters`: `{ "title": "Open Travels", "app": "travel", "intent": "Travel-manageOpen",
"parameters": { "OverallStatus": "O" } }` (LPD013 when malformed). Every simple property of the
entity set is a filter field, shown or not, unless it is hidden (`@UI.hidden`,
`@Consumption.filter.hidden`): a parameter brings its field into the filter bar
([D203](DECISIONS.md)). A parameter that is no filter field is ignored: LPD019 says so for a tile, a
warning in the log of UI5 for an address (`?sap-ui-log-level=WARNING` shows it in the console of the
browser). A freestyle application
(D125) reads them from its own address.

**Several business objects in one service** ([D167](DECISIONS.md)): an application whose service
exposes several root entity sets has a list report for each; the semantic object of the intent
of a tile chooses which one it opens, as the target mapping of an application per business object
would on SAP. `{ "title": "Closures", "app": "content", "intent": "Closure-manage" }` opens
`/apps/content/ui/index.html#Closure` (with its `parameters` before the route, and its title in
the shell bar); the intent of the start page, or of an entity set without a list report, opens the
application itself.

**Administration apps** ([D138](DECISIONS.md)): the users with the role `rapt_admin` (`ADMIN_ROLE`
to name another one; the development user of `rapt dev` has every role), or with the business
catalog of an administration app ([D139](DECISIONS.md)), get an *Administration* space with a tile
per service of the framework the applications use (and whose catalog they have): *Application Jobs* (the jobs
of `cl_apj_rt_api`; schedule a job template once or periodically, cancel a job not started,
restart one), *Application Logs* (the logs of `cl_bali_log` and their messages), *Sent E-Mails*
(the message as sent; send again through `MAIL_SMTP_URL`), *Notifications* (the types and the
notifications of every user; delete them) and *Business Events* (their state and delivery). The
tiles open one OpenUI5 app with a tab per area, which lists the rows of every application; each
application answers at `<service path>$admin/<area>` (403 without the role or the catalog), in the `standard` and
`enhanced` modes alike.

**Without an identity provider** ([D142](DECISIONS.md)): `IDENTITY=on` makes the launchpad (or
an application alone) an OpenID Connect provider at `/identity`, for an installation without
Keycloak, SAP Cloud Identity Services or Entra ID. Its users are kept in its database
(`DATABASE_URL`, or `PGLITE_DIR`); `IDENTITY_ADMIN_PASSWORD` creates the first administrator
(`admin`, `IDENTITY_ADMIN`) at the first start, who chooses a new password at the first login.
The tile *Maintain Business Users* of the Administration space (catalog `RAPT_BC_BUSINESS_USERS`,
which `ADMIN_ROLE` has) creates users with a temporary password, gives them their business roles
(the roles of `rapt/authorizations.json`) and claims (`agency: 070001`), locks them and resets
their passwords. The applications behind the launchpad sign in with it as with any provider:
`AUTH_MODE=oidc`, `OIDC_ISSUER=<launchpad>/identity`, `OIDC_DISCOVERY_URL=<internal URL of the
launchpad>/identity`, `OIDC_CLIENT_ID=rapt-app`; `docker compose --env-file identity.env --profile
identity up --build` starts it all. Technical clients (client credentials) are listed in
`IDENTITY_CLIENTS`.
An MCP client (Claude, Claude Code) connects to the MCP server of the launchpad with it by itself
([D169](DECISIONS.md)): it reads the metadata of the provider, registers itself and keeps its
access with a refresh token; give the origin of its callback in `IDENTITY_REDIRECT_ORIGINS`
(`https://claude.ai` for Claude; Claude Code calls back on the loopback, always allowed). A refresh
token used a second time ends the access of its connection: the user connects the client again
([D197](DECISIONS.md)).

**Custom Business Configurations** ([D168](DECISIONS.md)): an application with a business
configuration maintenance object (`<name>.smbc.json`, the format of abap-file-formats that ADT
writes: its service binding, service, version and root entity set) gets it listed in the app
*Custom Business Configurations* of the Administration space (catalog
`RAPT_BC_BUSINESS_CONFIGURATIONS`, which `ADMIN_ROLE` has). The app lists the configurations whose
service the user may call, by name, description and application, grouped by configuration
group; a row opens the application on the root entity set, or, with `skipRootEntity`, on the
object page of its singleton, without a list report above it ([D170](DECISIONS.md)).

**The launchpad in development** ([D75](DECISIONS.md)): `rapt launchpad dev launchpad.json`
starts `rapt dev` for each application with sources (`source`), each on the port of its `url`
(`http://localhost:8081/`…), and the launchpad in front of them on `http://localhost:8090/`
(`--port`, `--host`). Each save rebuilds its application; a change of `launchpad.json` updates
the launchpad, starts the added applications and stops the removed ones. The applications with
`build` are not started (LPD010 warning); two applications on the same port, or an application
without a local port, are errors (LPD010). `--json` writes one event per line, with the `app`
of the application. Applications linked by components ([D159](DECISIONS.md)) need
`DATABASE_URL` (a PostgreSQL database, LPD016 otherwise): each runs in its schema of it, named
after its id and created at its start; the components start first, and a rebuild of a component
rebuilds its consumers.

## 10. Shipping

Two ways to deploy ([D69](DECISIONS.md)):

- **the launchpad with all its applications**: `rapt launchpad launchpad.json --out
  out/launchpad`; `docker compose up` in this folder starts the launchpad, each application and
  their databases;
- **one application alone** (standalone, without a launchpad): `rapt build my-project --out
  out/travel` (Node.js, Docker, Cloud Foundry).

In VS Code, *Build the application…* asks which one.

- `rapt abapgit my-project`: the XML files to import the repository into SAP with abapGit
  (`--check` in CI).
- Deployment (Docker, SAP BAIP Cloud Foundry, local network, HTTPS): [DEPLOYMENT.md](DEPLOYMENT.md).

**A new version on a database with data** ([D140](DECISIONS.md)). At start-up, the application
adjusts the tables that exist to `db/schema.sql`, as the activation of a changed table adjusts
the database on SAP: a new field gets its initial value, a longer type keeps the values (NUMC: with
leading zeros), a changed key is rebuilt, and the views are recreated, all in one transaction
(each change on the log: `schema: zrt_travel.note: new column character varying(20)`). A change
that may lose data (a field removed, a shorter or other type: a table conversion on SAP) stops
the start with the list of such changes; `SCHEMA=convert` applies them. The tables of removed
objects are kept.

**Backup and restore** ([D141](DECISIONS.md)). `node server.mjs backup backup.jsonl.gz` (or
`npm run backup -- backup.jsonl.gz`) writes every table of the application in one snapshot;
`node server.mjs restore backup.jsonl.gz` applies the schema and replaces the data, the
application stopped. `-` streams it (`docker compose exec -T app node server.mjs backup - >
backup.jsonl.gz`). The same file goes from PGlite to PostgreSQL, and from an earlier version of
the application to a newer one. See [DEPLOYMENT.md](DEPLOYMENT.md).

**Mass import** ([D144](DECISIONS.md)). `node server.mjs import Travel travels.xlsx` (or
`npm run import -- Travel travels.xlsx`) creates an instance for each row of a CSV, Excel or JSON
file through the behavior of the BO, as a user of the UI would: managed numbering,
determinations, validations, a draft activated, a child (`import Booking`) created by its parent
named in its columns. The headers are the names of the properties or their labels (an *Export* of
the List Report, D143, imports back); the read-only fields are skipped. A refused row is reported
with its line and the messages of the BO, the others are saved (exit code 1).
`--update` changes the instances whose keys a row gives (a draft: Edit, the changes, Activate);
`--time-zone Europe/Paris` reads the dates and times without a zone; `--user` names the user of
the import (default `RAPT_IMPORT`, every authorization). JSON may nest the compositions (deep
create: `{"TravelID": "…", "_Booking": [{…}]}`).

The folder of a generated application:

```
model/model.json     intermediate representation read by the runtime
db/schema.sql        PostgreSQL tables and views (reference data of the standard views included)
odata/metadata.xml   $metadata (CSDL with the UI annotations)
abap/                transpiled behavior pool; abap/src/: the ABAP given to the transpiler
ui/                  OpenUI5 UI (List Report, Object Pages)
mcp/tools.json       MCP tools (with rapt/mcp.json)
package.json, server.mjs, vendor/   startup; vendor/ bundles the runtime
Dockerfile, docker-compose.yml, keycloak/, manifest.yml   container, PostgreSQL, Keycloak, Cloud Foundry
```

## 11. CLI reference

`rapt` comes with the VS Code extension (on the PATH of its terminals) or from npm
(`npm install -g @open-rap/cli`, [D65](DECISIONS.md)).


| Command | Purpose |
|---|---|
| `rapt check <src>` | diagnostics (`file:line:column: severity CODE message`), exit code 1 on error |
| `rapt build <src> --out <dir>` | generated application |
| `rapt test <src> [--filter text]… [--list] [--coverage] [--inspect]` | runs the ABAP Unit tests (§5), exit code 1 when one does not pass; `--list`: names them, runs nothing; `--coverage`: the statements they run (D237); `--inspect`: they wait for a debugger (D231) |
| `rapt dev <src> [--fe-check] [--inspect [--inspect-port 9229]]` | development loop; `--fe-check`: where to point an SAP Fiori elements application; `--inspect`: a debugger stops in the ABAP files (§7) |
| `rapt new <src> <Entity> [--prefix ZRT] [--description …] [--binding-type webapi]` | complete BO, added to the launchpad of the workspace; with `--binding-type webapi`, a Web API (no UI, not in the launchpad) |
| `rapt new <src> --template management [--prefix ZMG] [--mode enhanced]` | a sales management application to start from (D148), added to the launchpad of the workspace |
| `rapt generate <src> <type> <name> [--from X] [--for Y] [--expose A,B] [--root]` | one object |
| `rapt floorplan <src> [<EntitySet> <floorplan>]` | floorplan of a root entity set; the application is added to the launchpad |
| `rapt freestyle <src> <name> [--title t] [--namespace ns]` | a new freestyle SAPUI5 application in `webapps/<name>/` (the *Basic* template of the SAP Fiori tools), and its tile in the launchpad (D125) |
| `rapt ui5lint <src> [--fix]` | the UI5 linter (installed by you) on the freestyle applications and the extensions (`ext/`); `--fix`: its fixes in the files (D130) |
| `rapt abapgit <src> [--check]` | missing abapGit XML files, the draft tables for SAP included; `--suffix XYZ --out <dir>`: a renamed copy for a shared SAP system (§7) |
| `rapt conformance compare <src> --sap <metadata.xml> [--suffix XYZ] [--out f]` | differences between the `$metadata` of the service and the one SAP BAIP generated for the same sources ([D90](DECISIONS.md)) |
| `rapt mcp <src>` | MCP tools (`rapt/mcp.json`) |
| `rapt launchpad <launchpad.json> --out <dir>` | launchpad, and the applications of their sources (`source`) |
| `rapt launchpad dev <launchpad.json> [--port 8090]` | development loop of all the applications of the launchpad, behind it |
| `rapt launchpad add <src> [--launchpad f]` | adds the application to the launchpad of the workspace (created when missing) |
| `rapt ir <src> [--out f]` | intermediate representation (JSON); printed, the diagnostics go to stderr |
| `rapt agent [<workspace>]` | MCP server (stdio) of rapt for AI coding agents (§13) |

Common options: `--service <SRVD>` (several service definitions), `--mode`, `--json` (output for
tools: one JSON object; one event per line for `rapt dev`), `--warnings-as-errors`. `rapt new`
and `rapt floorplan`: `--launchpad <file>` (another launchpad) and `--no-launchpad` (add nothing).

## 12. Environment variables of the application

| Variable | Default | Purpose |
|---|---|---|
| `PORT`, `HOST` | 8080, 0.0.0.0 | listening |
| `PUBLIC_URL` | `http://localhost:<PORT>/` | public address (OIDC); Cloud Foundry route |
| `DATABASE_URL`, `DATABASE_CA` | — | PostgreSQL and certificate; bound Cloud Foundry service; the `search_path` of the URL (`?options=-c%20search_path%3Dcore`) puts the application in a schema of its own, to share a database with other applications ([D157](DECISIONS.md)) |
| `RAPT_COMPONENT_<NAME>_SCHEMA` | the schema `<name>`, else `public` | Schema of a component of the workspace the application reads (`RAPT_COMPONENT_CORE_SCHEMA`), on the database of the application ([D159](DECISIONS.md)) |
| `DEV_CREATE_SCHEMA` | off | `on`: creates the first schema of the `search_path` of `DATABASE_URL` when it does not exist (set by `rapt launchpad dev` for the applications linked by components, [D159](DECISIONS.md)) |
| `PGLITE_DIR` | — | embedded database (development) |
| `SCHEMA` | `apply` | `apply`: creates the tables and adjusts those that exist, refusing a loss of data; `convert`: also with a loss of data (a dropped column, a narrowed type); `skip`: schema managed separately (D140). The start also runs the migrations of the runtime tables, and refuses a database that a later version migrated ([D190](DECISIONS.md)) |
| `SEED` | — | `auto`: initial data on the first start |
| `AUTH_MODE` | `none`; required when `PUBLIC_URL` is an `https` address | `oidc`: bearer tokens and browser sessions; `none`: no sign-in, every request is the development user ([D197](DECISIONS.md)) |
| `IDENTITY`, `IDENTITY_ADMIN`, `IDENTITY_ADMIN_PASSWORD`, `IDENTITY_CLIENTS`, `IDENTITY_REDIRECT_ORIGINS` | `off`, `admin` | `on`: the built-in identity provider at `/identity`, its users in the database, the first administrator, the technical clients (JSON), the other origins the browser may come back to; the application signs its users in with it (D142) |
| `IDENTITY_MAX_CLIENTS`, `IDENTITY_MAX_PENDING_CLIENTS`, `IDENTITY_CLIENT_GRACE_MINUTES` | `500`, `20`, `60` | The clients that register themselves (MCP clients): all of them, those waiting for their first token, the minutes they have to get it before they are removed (D183) |
| `DEV_USER`, `DEV_ROLES`, `DEV_ATTRIBUTES` | — | development user |
| `ADMIN_ROLE` | `rapt_admin` | role of the administrators: the administration apps of the launchpad and `$admin` of the applications (D138) |
| `USER_TIME_ZONE` | UTC | time zone of the users whose token has no `zoneinfo` claim (and of the development user): a SAP key of I_TimeZone (`CET`) or an IANA name (`Europe/Paris`) (D131) |
| `DEV_OAUTH`, `DEV_OAUTH_CLIENTS` | `on` in `rapt dev` | development OAuth 2.0 server under `/oauth` (D60) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_AUDIENCE`, `OIDC_REQUIRED_ROLE` | — | identity provider |
| `OIDC_DISCOVERY_URL` | `OIDC_ISSUER` | the address where the server reads the metadata of the identity provider, when it is not the public issuer (an internal URL) |
| `OIDC_MCP_SCOPES` | — | scopes the MCP clients ask for, in the metadata of `/mcp` (D113) |
| `OIDC_USER_CLAIM`, `OIDC_ROLES_CLAIM` | `preferred_username`, Keycloak roles | claims of the user and of the roles; the user becomes the ABAP name (`sy-uname`): itself in upper case up to 12 characters, a generated name `CB…` beyond (D114) |
| `SESSION_SECRET` | — | signature of the sessions (shared with the launchpad) |
| `APP_<ID>_URL` | the `url` of `launchpad.json` | launchpad: where it reaches an application (`APP_TRAVEL_URL`; the `-` of the id become `_`) |
| `AUTHORIZATIONS_FILE` | — | roles replacing `rapt/authorizations.json` |
| `DESTINATION_<NAME>_URL`, `_USER`, `_PASSWORD`, `_TOKEN`, `_HEADERS` | — | remote APIs |
| `DESTINATION_<NAME>_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_AUTH`, `_SCOPE`, `_TOKEN_PARAMS` | `_CLIENT_AUTH`: `basic` | OAuth 2.0 client credentials of a remote API (D122) |
| `DESTINATION_<NAME>_CLIENT_CERT`, `_CLIENT_KEY`, `_CLIENT_KEY_PASSPHRASE`, `_CA`, `_CLIENT_KEY_ID` | — | X.509 client certificate, certificate authority of the server, `kid` of a client assertion (D124) |
| `DESTINATION_<NAME>_OAUTH1_CONSUMER_KEY`, `_OAUTH1_CONSUMER_SECRET`, `_OAUTH1_TOKEN`, `_OAUTH1_TOKEN_SECRET`, `_OAUTH1_SIGNATURE_METHOD`, `_OAUTH1_REALM` | `HMAC-SHA1` | OAuth 1.0 of a remote API (D124) |
| `DESTINATION_ADS_URL` (and the OAuth 2.0 variables of the destination `ADS`) | — | the REST API of the SAP Forms Service by Adobe, which renders the XDP layouts of the print forms (D145) |
| `DESTINATION_<NAME>_REFRESH_TOKEN` | — | OAuth 2.0 refresh token of a remote API, replaced in the database (encrypted) when the provider rotates it (D123) |
| `MAIL_SMTP_URL`, `MAIL_FROM` | — | e-mails |
| `EVENTS_URL`, `EVENTS_SOURCE`, `EVENTS_AUTHORIZATION` | —, `/default/open-rap-runtime` | RAP business events with an event binding: the URL the CloudEvents are POSTed to, their `source`, the Authorization header sent (D134) |
| `COMMUNICATION_ARRANGEMENT_<SCENARIO>` | — | the additional properties of a communication scenario, which the ABAP code reads with `cl_com_arrangement_factory`: a JSON object, a text or a list of texts for each property. `<SCENARIO>` in upper case, other characters than letters and digits as `_` (D213) |
| `COMMUNICATION_USER_<NAME>_PASSWORD`, `COMMUNICATION_USER_<NAME>_ROLES` | —, no role | a technical user who calls the HTTP services with HTTP basic authentication: its password (20 characters or more), its business roles separated by commas (D212) |
| `OUTBOX`, `OUTBOX_POLL_SECONDS` | —, `30` | the background processes, events and e-mails an application that stopped left, and their retries: `off` does none in this instance; the seconds between two looks (D230) |
| `JOBS`, `JOBS_POLL_SECONDS` | —, `30` | application jobs: `off` runs no job in this instance; the seconds between two looks for the jobs whose start has come (D135) |
| `MCP` | — | `off`: no MCP server (of the application, or of the launchpad: D163) |
| `UI` | — | `off`: no UI |
| `UI_BUNDLE` | — | `off`: the OpenUI5 modules one by one, without the preload bundles (D129) |
| `UI5_CDN` | `openui5` | where OpenUI5 comes from: `openui5`, `https://sdk.openui5.org/<version of the packages>/`; the URL of another CDN of that version; `off`: the npm packages, prepared in the image (D166) |
| `LOG_LEVEL` | `info` | log |

## 12b. Web APIs and OAuth 2.0

A service bound as *OData V4 - Web API* (`BIND_TYPE_CATEGORY` 1 in the SRVB, or
`rapt generate . binding ZAPI_TRAVEL_O4 --for ZUI_TRAVEL --binding-type webapi`) has neither UI
nor UI annotations; a draft BO only exposes its active instances there ([D60](DECISIONS.md)).

**A Web API or a Fiori application** ([D76](DECISIONS.md)): the type of the service binding
decides, as on SAP. Choose it when the business object is created: *RAP: New complete business
object…* asks "Fiori application (UI)" or "Web API" first; on the command line,
`rapt new my-api Partner --prefix ZPA --binding-type webapi` writes `ZPA_API_PARTNER` and its
binding `ZPA_API_PARTNER_O4` (category 1), without metadata extension. A Web API:

- is never added to the launchpad of the workspace (`rapt new`, `rapt launchpad add`, the
  launchpad commands of VS Code); a tile written by hand on one is left out (LPD011);
- has no floorplan (`rapt floorplan` lists none, VS Code does not ask);
- shows `Web API` next to its binding in the *RAP Objects* view.

A binding alone is created the same way: *New RAP object… > Service binding* (or the quick
picks) asks its type, UI or Web API, and proposes the name SAP would give (`ZRT_UI_TRAVEL_O4`,
`ZRT_API_TRAVEL_O4`); on the command line, `rapt generate . binding ZRT_API_TRAVEL_O4 --for
ZRT_UI_TRAVEL --binding-type webapi`.

A service can have both bindings, and the application serves both, as SAP publishes both
([D158](DECISIONS.md), SRVD002 info): the UI binding at its path, each Web API binding at its own
(`/sap/opu/odata4/sap/zpa_api_partner_o4/srvd/sap/zpa_ui_partner/0001/`), with its own
`$metadata` (`apis/<binding>/` of the build), on the same RAP runtime and database. A draft
opened in the UI locks the active instance for the Web API (`409`), as the durable lock of SAP
does. `rapt dev . --binding ZPA_API_PARTNER_O4` serves the Web API alone. To turn an application
into a Web API, set `BIND_TYPE_CATEGORY` of its binding to `1` (or add a Web API binding
with *New RAP object… > Service binding*).

In development, `rapt dev` serves an OAuth 2.0 server under `/oauth`:

```sh
# client credentials (machine to machine)
curl -u rapt-client:rapt-secret -d grant_type=client_credentials http://localhost:8080/oauth/token
curl -H "Authorization: Bearer <access_token>" http://localhost:8080/sap/opu/odata4/…/Travel

# authorization code + PKCE (Postman, Bruno…): client rapt-pkce, without a secret
#   Auth URL  http://localhost:8080/oauth/authorize   Token URL  http://localhost:8080/oauth/token
#   Code challenge method SHA-256; the sign-in page asks for the user and their roles
```

In production (`AUTH_MODE=oidc`), the tokens come from the IdP, with either flow; a *client
credentials* token acts on behalf of its client (technical user), with the roles of the token
(`OIDC_ROLES_CLAIM=scope` to read the scopes).

With browser sessions, the UI shows the signed-in user in its shell bar: the avatar opens a menu
with the name, the ABAP name (`CreatedBy`, `sy-uname`) when it differs from the identifier, the
roles and *Sign Out*, which ends the session and the session at the IdP (`/auth/logout`). The same
information is at `/auth/me` ([D115](DECISIONS.md)).

## 13. For an AI agent writing a BO

An agent uses rapt in either of two ways ([D64](DECISIONS.md)):

- **Commands**: `rapt check <src> --json` and the other commands of §11. In VS Code, `rapt` is on
  the PATH of the integrated terminals; elsewhere, `npm install -g @open-rap/cli`.
- **MCP server** `rapt agent`: in VS Code, the agent mode finds it by itself (*Open RAP Runtime*
  extension, setting `rapt.agent.enabled`). Other clients start it:
  `claude mcp add rapt -- rapt agent .` (Claude Code), or in a `.mcp.json` file
  `{ "mcpServers": { "rapt": { "command": "rapt", "args": ["agent", "."] } } }`.

| Tool | Purpose |
|---|---|
| `rapt_projects` | the RAP projects of the workspace |
| `rapt_check` | diagnostics of a project (compiled, nothing written): errors first, errors and warnings by default (`severity`), at most 50 (`limit`); `counts` has them all |
| `rapt_metadata` | the `$metadata` (or, `format: "ir"`, the model) the sources give; `entity`: only what is about one entity or entity set ([D153](DECISIONS.md)) |
| `rapt_test` | `rapt test`: the totals, and the tests that did not pass with the values and the line ([D195](DECISIONS.md)) |
| `rapt_conformance` | `rapt conformance compare`: the `$metadata` against the one of SAP BAIP, a file of the workspace |
| `rapt_request` | an HTTP request to the application built from the sources, with its own development database: status, headers, body, logs ([D153](DECISIONS.md)) |
| `rapt_object_types` | the object types of `rapt_generate` and the floorplans |
| `rapt_generate`, `rapt_new_business_object`, `rapt_new_from_template` | create an object, a complete business object, or an application from a template (D148) |
| `rapt_floorplan`, `rapt_abapgit` | floorplan of the UI, abapGit XML files |
| `rapt_freestyle` | a new freestyle SAPUI5 application (`webapps/<name>/`, the *Basic* template of the SAP Fiori tools, D125), for a screen no floorplan gives |
| `rapt_ui5lint` | the findings of the UI5 linter on the freestyle applications and the extensions (D130) |
| `rapt_docs_search`, `rapt_docs_read` | the documentation of Open RAP Runtime (this guide, codes, annotations, known gaps…) |

Then:

1. Read the project (`src/`, `rapt/`); `rapt check <src> --json` gives the diagnostics with
   absolute paths, line and column.
2. Write the sources as in ADT; for a new object, prefer `rapt generate` (right file names and
   XML); for a new BO, `rapt new`.
3. After each change: `rapt check` until there are zero errors; the codes are explained in
   [DIAGNOSTICS.md](DIAGNOSTICS.md); what is not supported is in
   [KNOWN_GAPS.md](../KNOWN_GAPS.md) with the workaround.
   Write ABAP Unit tests for the logic of the BO, and run them with `rapt test <src> --json` (§5).
4. Check the behavior: with `rapt agent`, `rapt_request` (`{ "method": "POST", "path": "Travel",
   "body": {…} }`, then the actions and reads; `reset: true` empties the database); otherwise
   `rapt dev <src> --json` (`ready` event), then the OData (`/sap/opu/odata4/…`) or the MCP
   server (`/mcp`).
5. Stay in `standard` mode if the BO must activate on SAP; only switch to `enhanced` for its
   extensions, explicitly.
6. Never edit `.rapt/` nor the `<standard>/…` files (generated).
