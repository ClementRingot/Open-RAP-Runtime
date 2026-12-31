/**
 * The intermediate representation (IR) produced by the compiler and read by the runtime
 * (`model.json` in a generated application).
 *
 * Names keep the case they are written with in the sources (CDS entity and element names,
 * BDEF aliases). Lookups are case-insensitive: use the helpers of `lookup.ts`.
 */

import type { AbapType } from "./abap-types.js";
import type { Annotations } from "./annotations.js";

export const MODEL_FORMAT_VERSION = 1;

/** Position in a source file, 1-based. */
export interface SourceRef {
  file: string;
  line: number;
  column: number;
}

/**
 * `standard`: as on SAP. `enhanced`: Open RAP Runtime extensions (D45): managed BO with unmanaged
 * save on a custom entity, mandatory fields checked when saving.
 */
export type ProjectMode = "standard" | "enhanced";

/** Floorplan of the UI of a root entity set (D53). */
export type Floorplan = "listReport" | "worklist" | "analyticalListPage" | "formEntry";

/** A card of the Overview Page (D53). */
export interface OverviewCardModel {
  type: "list" | "table" | "chart" | "kpi";
  entitySet: string;
  title: string;
  subtitle?: string;
  /** OData $filter of the card. */
  filter?: string;
  /** OData $orderby (list, table). */
  orderby?: string;
  /** Rows shown (list, table; default 5). */
  top?: number;
  /** Qualifier of the `@UI.chart` of the entity (chart). */
  chart?: string;
  /** Measure and aggregation (kpi). */
  measure?: string;
  aggregation?: "sum" | "min" | "max" | "average" | "count";
}

/** The UI settings of rapt/config.json (D53). */
export interface UiConfigModel {
  /** Floorplan per root entity set (default: listReport). */
  floorplans?: Record<string, Floorplan>;
  /** An Overview Page as start page. */
  overview?: { title: string; cards: OverviewCardModel[] };
  /** Extensions of the generated pages, by entity set (D126), as the flexible programming model of SAP Fiori elements. */
  extensions?: Record<string, UiEntitySetExtensions>;
  /**
   * D146 (enhanced mode): the change history section of the object pages of the change documents
   * masters (default true in enhanced mode; `false` turns it off).
   */
  changeHistory?: boolean;
  /**
   * D174: settings of the generated pages, by entity set, as the page settings of the manifest of
   * SAP Fiori elements for OData V4 (both modes: an application on SAP has them in its manifest).
   */
  settings?: Record<string, UiPageSettings>;
}

/** The settings of the pages of an entity set (D174), as in the manifest of SAP Fiori elements. */
export interface UiPageSettings {
  listReport?: {
    /**
     * The *Clear* button of the filter bar, hidden by default (`showClearButton` of the
     * `@com.sap.vocabularies.UI.v1.SelectionFields` control configuration).
     */
    showClearButton?: boolean;
    /**
     * D179: the filters apply as they change, without *Go* (`liveMode` of the filter bar in the
     * manifest of SAP Fiori elements); by default, they apply with *Go*.
     */
    liveMode?: boolean;
  };
}

/**
 * Where an extension goes (D126), as in the manifest of SAP Fiori elements: before or after an
 * anchor (the id of a `@UI.facet`, the property of a column, the key of another extension); without
 * an anchor, at the end (After) or at the start (Before).
 */
export interface UiExtensionPosition {
  placement: "Before" | "After";
  anchor?: string;
}

/**
 * Paths of the extension files, relative to the project and without extension (`ext/fragment/X`
 * for `ext/fragment/X.fragment.xml`, `ext/controller/X` for `ext/controller/X.js`); copied to the
 * `ui/ext/` folder of the application, module `rapt/app/ext/…`.
 */
export interface UiCustomSection {
  key: string;
  title: string;
  /** An XML fragment, bound to the instance of the page. */
  template: string;
  position?: UiExtensionPosition;
}

export interface UiCustomColumn {
  key: string;
  header: string;
  /** An XML fragment, bound to the row. */
  template: string;
  width?: string;
  position?: UiExtensionPosition;
}

export interface UiCustomAction {
  key: string;
  text: string;
  /** `ext/controller/Module.method`: called with the ExtensionAPI as `this`, the context and the selected contexts. */
  press: string;
  /** List report: enabled when a row is selected. */
  requiresSelection?: boolean;
}

export interface UiPageExtensions {
  /** Object page: sections of their own. */
  sections?: UiCustomSection[];
  /** List report: columns of their own. */
  columns?: UiCustomColumn[];
  /** Buttons of the header (object page) or of the table toolbar (list report). */
  actions?: UiCustomAction[];
  /** A controller extension: a module whose `onInit` and `onAfterBinding(oContext)` the page calls. */
  controller?: string;
}

export interface UiEntitySetExtensions {
  listReport?: UiPageExtensions;
  objectPage?: UiPageExtensions;
}

/**
 * A CDS enumerated type (D55, `define type X : abap.char(1) enum { … }`): its constants and their
 * values of the base type. Fields of this type carry `type.enumType`.
 */
export interface EnumTypeModel {
  /** Name as written: ZRT_STATUS. */
  name: string;
  base: AbapType;
  values: Array<{ name: string; value: string | number; label?: string; initial?: true }>;
  label?: string;
  src?: SourceRef;
}

export interface Model {
  formatVersion: typeof MODEL_FORMAT_VERSION;
  /** UI settings of rapt/config.json (D53). */
  ui?: UiConfigModel;
  /** Absent: standard (rapt/config.json, D45). */
  mode?: ProjectMode;
  generator: { name: string; version: string };
  service: ServiceModel;
  tables: TableModel[];
  entities: EntityModel[];
  behaviors: BehaviorModel[];
  /** CDS enumerated types of the fields of the entities (D55). */
  enumTypes?: EnumTypeModel[];
  /** Filled by the ABAP generator (behavior pool transpilation). */
  abap?: AbapModel;
  /** Texts of the message classes (MSAG) found in the sources: class → number → text. */
  messageClasses: Record<string, Record<string, string>>;
  /** Authorization objects and roles (D34): `rapt/authorizations.json` next to the sources. */
  authorizations?: AuthorizationsModel;
  /** Access controls (DCL) of the exposed entities (D35). */
  accessControls?: AccessControlModel[];
  /** Intervals of the number ranges (D40): `rapt/number-ranges.json` next to the sources. */
  numberRanges?: NumberRangeIntervalModel[];
  /**
   * D160: the number range objects of the components whose business objects the application runs
   * (object → component): their intervals are those of the component, in its schema.
   */
  componentNumberRanges?: Record<string, string>;
  /**
   * D160: the change document objects of the components whose business objects the application
   * runs (object → component): their change documents are in the tables of the component.
   */
  componentChangeDocuments?: Record<string, string>;
  /**
   * D160, step 4: the fingerprint of the release of the application, when it defines BO interfaces:
   * written in its table rapt_release, checked by the applications built on its sources.
   */
  release?: string;
  /** D160, step 4: the fingerprint of the release of each component whose business objects the application runs (component → fingerprint). */
  componentReleases?: Record<string, string>;
  /** Services of the clean-room framework the behavior pools use, with tables of their own (D40). */
  services?: { numberRanges?: boolean; applicationLog?: boolean; background?: boolean; mail?: boolean; changeDocuments?: boolean; events?: boolean; jobs?: boolean; notifications?: boolean };
  /** D136: the e-mail templates (SMTG) of the project. */
  mailTemplates?: MailTemplateModel[];
  /** D145: the service definitions without binding the print forms read their data from (cl_fp_fdp_services). */
  formDataProviders?: FormDataProviderModel[];
  /** D145: the print forms of the project (`forms/<NAME>/`), read by cl_fp_form_reader. */
  forms?: FormModel[];
  /** D135: the application job catalog entries (SAJC) and templates (SAJT) of the project. */
  jobs?: { catalogs: JobCatalogModel[]; templates: JobTemplateModel[] };
  /** D212: the HTTP services (HTTP) of the project and the classes that answer their requests. */
  httpServices?: HttpServiceModel[];
  /** D134: the local consumers of the RAP business events and the event bindings. */
  events?: { handlers: EventHandlerModel[]; bindings: EventBindingModel[] };
  /** Freestyle OpenUI5 applications of the project (D125): `webapps/<name>/`, served at `/ui/webapps/<name>/`. */
  webapps?: WebappModel[];
  /** D168: the business configuration maintenance objects (SMBC) of the service, for *Custom Business Configurations*. */
  businessConfigurations?: BusinessConfigurationModel[];
}

/**
 * D168: a business configuration maintenance object (`<name>.smbc.json` of abap-file-formats):
 * declares the service binding as relevant for business configuration; the launchpad lists it in
 * the app *Custom Business Configurations*, which opens its root entity set.
 */
export interface BusinessConfigurationModel {
  /** Object name, upper case: ZRT_STATUS. */
  name: string;
  /** `serviceConfiguration.name`: the name in the list. */
  title: string;
  /** `header.description`. */
  description?: string;
  /** `serviceConfiguration.rootEntitySet`. */
  entitySet: string;
  /**
   * `serviceConfiguration.skipRootEntity`: the key of the one instance of the root entity set
   * whose object page opens instead of its list (`SingletonID=1,IsActiveEntity=true`), when its
   * keys are literals.
   */
  skipTo?: string;
  /** `serviceConfiguration.configurationGroup`. */
  group?: string;
  src?: SourceRef;
}

/**
 * A freestyle OpenUI5 application written by hand (D125), next to the generated UI: the folder
 * `webapps/<name>/` of the project (a UI5 `webapp`: manifest.json, Component.js…), copied as it
 * is to `ui/webapps/<name>/` of the generated application.
 */
export interface WebappModel {
  /** Folder name: lower-case letters, digits and "-". */
  name: string;
  /** `sap.app.id` of its manifest.json. */
  id: string;
  /** `sap.app.title` of its manifest.json (else the name). */
  title: string;
  /** `sap.app.description`, when given. */
  description?: string;
  /** The page that starts it, relative to the application: `/ui/webapps/<name>/index.html`. */
  path: string;
  /**
   * The intents of `sap.app.crossNavigation.inbounds` of its manifest.json (D132), the navigation
   * targets of the launchpad: `Travel-plan`, with the title of the inbound when it has one.
   */
  inbounds?: Array<{ intent: string; title?: string }>;
}

/** The path of a freestyle application in its application (D125). */
export function webappPath(name: string): string {
  return `/ui/webapps/${name}/index.html`;
}

// ---------------------------------------------------------------------------------------------
// Authorizations (D34, D35)

/** An authorization object (SUSO): its fields, and the activities it permits (ACTVT). */
export interface AuthorizationObjectModel {
  name: string;
  fields: string[];
  activities?: string[];
  description?: string;
}

/**
 * A value of an authorization field in a role, as in PFCG: a value, a pattern ending with `*`
 * (`*` alone: every value), a range, or the values of a claim of the user's token
 * (`{claim:agency}`).
 */
export type AuthorizationValue = string | { from: string; to: string };

/** One authorization of a role: an instance of an authorization object with its field values. */
export interface RoleAuthorizationModel {
  object: string;
  fields: Record<string, AuthorizationValue[]>;
}

/**
 * A role of the identity provider (a business role) and its authorizations: its own and those of
 * the IAM apps of its business catalogs (D139), merged.
 */
export interface RoleModel {
  name: string;
  description?: string;
  authorizations: RoleAuthorizationModel[];
  /** D139: the business catalogs of the role. */
  catalogs?: string[];
}

/** D139: an IAM app: the services it gives access to and the authorizations they need. */
export interface IamAppModel {
  name: string;
  description?: string;
  /** Service bindings (or definitions), upper case. */
  services: string[];
  authorizations: RoleAuthorizationModel[];
}

/** D139: a business catalog: IAM apps given together to the business roles. */
export interface BusinessCatalogModel {
  name: string;
  description?: string;
  apps: string[];
}

export interface AuthorizationsModel {
  objects: AuthorizationObjectModel[];
  roles: RoleModel[];
  /** D139: the IAM apps and the business catalogs of rapt/authorizations.json. */
  apps?: IamAppModel[];
  catalogs?: BusinessCatalogModel[];
}

/** A condition of an access control: a tree of comparisons on the elements of the entity. */
export type AccessCondition =
  | { kind: "and" | "or"; operands: AccessCondition[] }
  | { kind: "not"; operand: AccessCondition }
  | { kind: "compare"; element: string; operator: "=" | "<>" | "<" | "<=" | ">" | ">=" | "like"; value: string }
  | { kind: "null"; element: string; negated: boolean }
  /** `( E1, E2 ) = aspect pfcg_auth( OBJECT, FIELD1, FIELD2, ACTVT = '03' )`; `?=` also grants initial values. */
  | { kind: "pfcg"; elements: string[]; object: string; fields: string[]; filters: Record<string, string>; orInitial: boolean }
  /** `E = aspect user`; `?=` also grants the rows whose element is initial. */
  | { kind: "user"; element: string; orInitial: boolean }
  | { kind: "true" }
  | { kind: "false" };

/** `define role R { grant select on E where …; }`: the rows of E a user may read. */
export interface AccessControlModel {
  role: string;
  entity: string;
  /** One condition per `grant select`; a row is granted when one of them is true. */
  conditions: AccessCondition[];
}

// ---------------------------------------------------------------------------------------------
// Service

export interface ServiceModel {
  /** Service definition name, upper case: ZUI_TRAVEL. */
  name: string;
  /** Service binding name, upper case, when a SRVB is present or given on the command line. */
  binding: string;
  /** Service version, four digits. */
  version: string;
  /** Namespace of the OData schema: com.sap.gateway.srvd.zui_travel.v0001. */
  namespace: string;
  /** Path of the service root, with a trailing slash. */
  path: string;
  /** OData V4 - Web API binding (D60): no UI annotations, value helps, side effects nor feature control in the service; no draft. */
  webApi?: true;
  /**
   * D158: the Web API bindings of the service served beside its UI binding, as SAP publishes both;
   * each one is built in `apis/<binding in lower case>/` (model.json, metadata.xml).
   */
  webApis?: WebApiBindingModel[];
  entitySets: EntitySetModel[];
  annotations: Annotations;
}

/** A Web API binding served beside the UI binding of the service (D158). */
export interface WebApiBindingModel {
  /** Service binding name, upper case: ZRT_API_TRAVEL_O4. */
  binding: string;
  /** Path of its service root, with a trailing slash. */
  path: string;
}

export interface EntitySetModel {
  /** Entity set name: the alias of the `expose` statement, or the entity name. */
  name: string;
  /** Exposed CDS entity (usually a projection view). */
  entity: string;
  /**
   * Exposed implicitly as the value help of an element (`@Consumption.valueHelpDefinition`), as
   * RAP does: read-only, without its own pages in the UI.
   */
  valueHelp?: true;
  /** The entity set DraftAdministrativeData of a draft service (D54): read-only, no UI page. */
  draftAdministrativeData?: true;
}

// ---------------------------------------------------------------------------------------------
// Dictionary

export interface TableModel {
  /** Table name, lower case. */
  name: string;
  /** Table of a standard view (I_Currency…, D44): reference data delivered with the application. */
  standard?: true;
  description?: string;
  columns: ColumnModel[];
  /**
   * D160: a table of a component, written by its business object behind a released BO interface:
   * a view of the application on the table, in the schema of the component.
   */
  component?: string;
  src?: SourceRef;
}

export interface ColumnModel {
  /** Column name, lower case. */
  name: string;
  type: AbapType;
  key: boolean;
  notNull: boolean;
  /** Client column (MANDT/CLNT). Dropped from the generated database (decision D9). */
  client: boolean;
  /** Reference table/field of a CURR or QUAN column. */
  reference?: { table: string; field: string };
}

// ---------------------------------------------------------------------------------------------
// CDS entities

export type AdminSemantics =
  | "createdBy"
  | "createdAt"
  | "lastChangedBy"
  | "lastChangedAt"
  | "localInstanceLastChangedAt";

export interface FieldModel {
  /** Element name as written in the CDS view: TravelUUID. */
  name: string;
  type: AbapType;
  key: boolean;
  /** View entities: the column of the source table. */
  column?: string;
  /** Projections: the element of the projected entity. */
  baseField?: string;
  /**
   * A calculated element (D67): the expression of the select list, instead of `column` or
   * `baseField`. Read-only, computed by the SQL view.
   */
  expression?: CdsExpression;
  semantics?: AdminSemantics;
  /** Draft (D54): IsActiveEntity, HasActiveEntity, HasDraftEntity, DraftUUID — no column of the base. */
  draft?: true;
  /** D199: only joins read it (the DraftUUID of a draft entity): not a property of the OData service, as on SAP. */
  internal?: true;
  /**
   * D87: a boolean computed for the user of the request: whether this column holds the user
   * (`DraftIsCreatedByMe`: `CreatedByUser`).
   */
  currentUserIn?: string;
  /** Name of the currency code element (`@Semantics.amount.currencyCode`). */
  currencyCode?: string;
  /** Name of the unit element (`@Semantics.quantity.unitOfMeasure`). */
  unitOfMeasure?: string;
  /** Merged element annotations (view, propagated, metadata extensions). */
  annotations: Annotations;
  src?: SourceRef;
}

/**
 * The expression of a calculated element (D67), resolved and typed: `column` is a column of the
 * source table (lower case) or an element of the source entity, `element` another element of the
 * same entity (`$projection.X`).
 */
export type CdsExpression =
  | { kind: "literal"; value: string | number | null; type: AbapType }
  /** `source`: the alias of a joined data source (D104); none: the primary data source. */
  | { kind: "column"; name: string; type: AbapType; source?: string }
  | { kind: "element"; name: string; type: AbapType }
  /** `$session.…` (D103): the date, and the user, the language and the client of the request. */
  | { kind: "session"; variable: "system_date" | "user" | "system_language" | "client" | "user_timezone" | "user_date"; type: AbapType }
  | { kind: "arithmetic"; operator: "+" | "-" | "*" | "/"; left: CdsExpression; right: CdsExpression; type: AbapType }
  | { kind: "negate"; operand: CdsExpression; type: AbapType }
  | { kind: "case"; operand?: CdsExpression; branches: Array<{ when: CdsExpression | CdsCondition; then: CdsExpression }>; else?: CdsExpression; type: AbapType }
  | { kind: "cast"; operand: CdsExpression; type: AbapType }
  | { kind: "function"; name: CdsFunctionName; args: CdsExpression[]; type: AbapType }
  /**
   * D100: an element reached through to-one associations (`_Agency.Name`): the associations of the
   * entity itself (`self`, a view entity) or of its source (`source`, a projection), then the element.
   */
  /**
   * D168: `textLanguage`, a `localized` path: its last association goes to a text provider view,
   * and the text is the one whose language element (`@Semantics.language`) is the logon language.
   */
  | { kind: "path"; from: "self" | "source"; associations: string[]; element: string; type: AbapType; textLanguage?: string }
  /** D107: an input parameter of the entity, read from the setting of the transaction. */
  | { kind: "parameter"; name: string; setting: string; type: AbapType }
  /** D105: an aggregate expression; COUNT(*) has no operand. */
  | { kind: "aggregate"; fn: "max" | "min" | "sum" | "avg" | "count"; distinct: boolean; operand?: CdsExpression; type: AbapType }
  /** D108: `$node.…` of a CDS hierarchy: a hierarchy attribute of the node. */
  | { kind: "node"; attribute: HierarchyAttribute; type: AbapType };

/** D108: the hierarchy attributes of SAP (`$node.…` in the element list of a CDS hierarchy). */
export type HierarchyAttribute =
  | "hierarchy_rank"
  | "hierarchy_tree_size"
  | "hierarchy_parent_rank"
  | "hierarchy_level"
  | "hierarchy_is_cycle"
  | "hierarchy_is_orphan"
  | "node_id"
  | "parent_id";

/**
 * D108: a CDS hierarchy (`define hierarchy … as parent child hierarchy( … )`), read by a recursive
 * view on its source, a view entity. The elements of the conditions are those of the source.
 */
export interface HierarchyModel {
  /** The child-to-parent association of the source: a self association. */
  association: string;
  /** Its ON condition: the element of a node holding the parent (`child`) equals the element of the parent (`node`). */
  parent: Array<{ child: string; node: string }>;
  /** START WHERE, explicit or implicit (the parent is initial when it is numeric). */
  start: CdsCondition;
  /** SIBLINGS ORDER BY. */
  siblings: Array<{ element: string; descending: boolean }>;
  /** DEPTH: a literal or a parameter. */
  depth?: CdsExpression;
  /** DIRECTORY … FILTER BY: the condition on the source. */
  directory?: CdsCondition;
  multipleParents: "notAllowed" | "leavesOnly" | "allowed";
  orphans: "ignore" | "error" | "root";
  cycles: "error" | "breakup";
}

export type CdsFunctionName =
  | "concat"
  | "concat_with_space"
  | "substring"
  | "upper"
  | "lower"
  | "length"
  | "left"
  | "right"
  | "ltrim"
  | "rtrim"
  | "replace"
  | "coalesce"
  | "div"
  | "division"
  | "mod"
  | "abs"
  | "round"
  | "ceil"
  | "floor"
  | "dats_days_between"
  | "dats_add_days"
  | "instr"
  | "lpad"
  | "rpad"
  | "dats_is_valid"
  | "dats_add_months"
  | "tims_is_valid"
  | "tstmp_is_valid"
  | "tstmp_current_utctimestamp"
  | "tstmp_seconds_between"
  | "tstmp_add_seconds"
  | "tstmp_to_dats"
  | "tstmp_to_tims"
  | "tstmp_to_dst"
  | "dats_tims_to_tstmp"
  | "utcl_current"
  | "abap_system_timezone"
  | "abap_user_timezone"
  // D232: the conversions; the keyword parameters are in the order of CONVERSIONS (compiler, cds/expression-ast.ts)
  | "currency_conversion"
  | "unit_conversion"
  | "replace_regexpr"
  | "get_numeric_value"
  | "curr_to_decfloat_amount"
  | "bintohex"
  | "hextobin";

/** A condition of a searched CASE (D67). */
export type CdsCondition =
  | { kind: "compare"; operator: "=" | "<>" | "<" | ">" | "<=" | ">=" | "like"; left: CdsExpression; right: CdsExpression }
  | { kind: "isNull"; operand: CdsExpression; negated: boolean }
  /** D102: `IS [NOT] INITIAL`, the initial value of the type of the operand. */
  | { kind: "isInitial"; operand: CdsExpression; negated: boolean }
  | { kind: "and" | "or"; left: CdsCondition; right: CdsCondition }
  | { kind: "not"; operand: CdsCondition };

export type AssociationKind = "composition" | "toParent" | "association";

export interface AssociationModel {
  /** Association name as written: _Booking. */
  name: string;
  /** Target CDS entity. */
  target: string;
  kind: AssociationKind;
  cardinality: { min: number; max: number | "*" };
  /** Field pairs of the ON condition: `$projection.TravelUUID = _Travel.TravelUUID`. */
  on: Array<{ source: string; target: string }>;
  /** Projections: the association of the projected entity it redirects. */
  baseAssociation?: string;
  /**
   * SiblingEntity of a draft entity (D81): the instance of the same key (the ON pairs) with the
   * opposite IsActiveEntity, the draft of the user only.
   */
  sibling?: true;
  src?: SourceRef;
}

/** `custom`: custom entity read by its query class (unmanaged query, D43). */
export type EntityKind = "view" | "projection" | "abstract" | "custom";

export interface EntityModel {
  /** CDS entity name as written: ZR_Travel. */
  name: string;
  kind: EntityKind;
  root: boolean;
  /** View entities: the source table (lower case). Projections: the projected entity. */
  source?: string;
  providerContract?: string;
  /** Name of the generated SQL view (lower case); abstract and custom entities have none. */
  sqlView?: string;
  /** D101: the WHERE condition of a view entity, on the columns of its source and its elements. */
  where?: CdsCondition;
  /**
   * D107: the input parameters (`with parameters`), each read by the views from the setting of
   * the transaction `rapt.p_<view>__<name>`; `systemField`: filled from the session when absent.
   */
  parameters?: Array<{ name: string; type: AbapType; systemField?: "system_date" | "system_language" | "user" | "client"; annotations: Annotations }>;
  /** D107: the actual parameters the entity passes to its parameterized data source. */
  sourceParameters?: Array<{ name: string; value: CdsExpression }>;
  /** D106: the other SELECT branches of a UNION [ALL]; the entity itself is the first one. */
  union?: Array<{ all: boolean; branch: EntityModel }>;
  /** D108: a CDS hierarchy; `source` is its source view entity. */
  hierarchy?: HierarchyModel;
  /** D204: SELECT DISTINCT of a view entity (or of a branch of its union). */
  distinct?: true;
  /** D105: the GROUP BY of a view entity with aggregates, and its HAVING condition. */
  groupBy?: CdsExpression[];
  having?: CdsCondition;
  /**
   * D104: the joins of a view entity: the alias of the primary data source, and each joined
   * source (a table, lower case, or an entity) with its alias and ON condition.
   */
  joins?: { alias: string; sources: Array<{ kind: "inner" | "left" | "right" | "cross"; alias: string; table?: string; entity?: string; on?: CdsCondition }> };
  /** Custom entities: the class of `@ObjectModel.query.implementedBy`, upper case. */
  queryClass?: string;
  /**
   * A CDS table entity (D55, `define table entity`): a view entity on a table of the same name
   * (`source`), whose columns are its elements in lower case.
   */
  tableEntity?: true;
  /**
   * D159: an entity of a component of the workspace (its name), released for use in other
   * software components (C1). Its SQL view is a view of the application on the view of the
   * component, in the schema of the component; it is never written by the application.
   */
  component?: string;
  /**
   * Draft (D54). On an exposed entity of a draft BO: the SQL view of its active instances and drafts
   * (`IsActiveEntity`), the draft table, the base entity. `admin`: the synthetic entity
   * DraftAdministrativeData.
   * `late` (D240): late numbering, the key DraftUUID identifies a draft whose key fields are initial.
   */
  draft?: { view: string; table: string; base: string; root: boolean; collaborative?: true; late?: true } | { admin: true };
  fields: FieldModel[];
  associations: AssociationModel[];
  annotations: Annotations;
  src?: SourceRef;
}

// ---------------------------------------------------------------------------------------------
// Behavior

export type ImplementationType = "managed" | "projection" | "interface";

export interface BehaviorModel {
  /** BDEF name, upper case: ZR_TRAVEL. */
  name: string;
  implementationType: ImplementationType;
  /** Behavior pool of the header (`implementation in class … unique`), upper case. */
  implementationClass?: string;
  strict?: number;
  privilegedMode: boolean;
  /** `managed with additional save` / `managed with unmanaged save` of the header. */
  saving?: SavingModel;
  /** `with draft` (D54). */
  draft?: boolean;
  /** `with collaborative draft` (D59): several users edit a draft, invited by the action Share. */
  collaborativeDraft?: true;
  /**
   * D160: a BO interface (`interface;`): the managed BDEF it is defined on, upper case. EML on the
   * interface runs the operations of that business object, restricted to what the interface uses.
   */
  base?: string;
  /** D160: the behavior of a component, run by the application through a released BO interface. */
  component?: string;
  /** `use side effects;` of a projection BDEF: without it, SAP exposes no side effect of the base (D86). */
  useSideEffects?: true;
  /** The saver class of the behavior pool (`lsc_…`), for additional and unmanaged save. */
  saver?: SaverModel;
  entities: EntityBehaviorModel[];
  src?: SourceRef;
}

/**
 * Additional save: the managed runtime writes the persistent tables and calls save_modified too.
 * Unmanaged save: save_modified writes; the entity has no persistent table.
 */
export interface SavingModel {
  kind: "additional" | "unmanaged";
  /** `with full data`: the update rows hold every field (they always do here). */
  fullData: boolean;
}

export interface SaverModel {
  /** Runtime class key of the local saver class: `CLAS-ZBP_R_TRAVEL-LSC_ZR_TRAVEL`. */
  classKey: string;
  className: string;
  saveModified?: HandlerRef;
  cleanup?: HandlerRef;
  /** D109: adjust_numbers of late numbering. */
  adjustNumbers?: HandlerRef;
  /** Inherits from cl_abap_behavior_saver_failed: save_modified has a failed parameter. */
  withFailed: boolean;
}

export type FeatureControl = "instance" | "global";

export interface OperationModel {
  kind: "create" | "update" | "delete";
  internal: boolean;
  features?: FeatureControl;
  precheck: boolean;
  /** Projection BDEF: the operation is reused from the base (`use create`). */
  use?: boolean;
}

export interface BehaviorAssociationModel {
  name: string;
  /** `association _X { create; }` */
  create: boolean;
  createInternal: boolean;
  createFeatures?: FeatureControl;
  createPrecheck: boolean;
  internal: boolean;
  /** Projection BDEF: `use association _X`. */
  use?: boolean;
  /** Early numbering of the target: `FOR NUMBERING … FOR CREATE Parent\_X`. */
  earlyNumberingHandler?: HandlerRef;
}

export type FieldCharacteristic =
  | "readonly"
  | "readonlyCreate"
  | "readonlyUpdate"
  | "mandatory"
  | "mandatoryCreate"
  | "mandatoryUpdate"
  | "numberingManaged"
  | "featuresInstance"
  | "suppress";

export interface TriggerModel {
  create: boolean;
  update: boolean;
  delete: boolean;
  fields: string[];
}

export interface HandlerRef {
  /** Runtime class key of the transpiled local class: `CLAS-ZBP_R_TRAVEL-LHC_TRAVEL`. */
  classKey: string;
  /** Local class name, upper case: LHC_TRAVEL. */
  className: string;
  /** Method name, lower case: validatedates. */
  method: string;
  /** Names of the parameters of the handler method, by role. */
  params: Partial<Record<HandlerParamRole, string>>;
}

export type HandlerParamRole = "keys" | "result" | "requested" | "failed" | "reported" | "mapped" | "entities";

export interface DeterminationModel {
  name: string;
  on: "modify" | "save";
  internal: boolean;
  triggers: TriggerModel;
  handler?: HandlerRef;
  src?: SourceRef;
}

export interface ValidationModel {
  name: string;
  triggers: TriggerModel;
  handler?: HandlerRef;
  src?: SourceRef;
}

export interface CardinalityModel {
  min: number;
  max: number | "*";
}

export interface ActionModel {
  name: string;
  kind: "action" | "function";
  static: boolean;
  factory: boolean;
  internal: boolean;
  features?: FeatureControl;
  precheck: boolean;
  /** Abstract entity (or `$self`) of the parameter. */
  parameter?: string;
  result?: {
    cardinality: CardinalityModel;
    /** `$self`, or the name of a CDS entity. */
    entity: string;
    selective: boolean;
  };
  /** Factory actions: the cardinality written after the name (`factory action copy [1];`). */
  factoryCardinality?: CardinalityModel;
  /**
   * D118: the copy action of an `instance hierarchy` (editable treeview): an instance-bound factory
   * action creating one instance, the copy of the node (implemented in the behavior pool).
   */
  copy?: true;
  /** Projection BDEF: `use action`. */
  use?: boolean;
  handler?: HandlerRef;
  src?: SourceRef;
}

export interface MappingModel {
  table: string;
  corresponding: boolean;
  /** Entity field → table column, for the pairs written in the BDEF. */
  fields: Record<string, string>;
}

export interface SideEffectModel {
  trigger: { kind: "field" | "action"; name: string };
  targets: Array<{ kind: "field" | "entity" | "messages" | "permissions"; path: string }>;
}

/** D119: what a standard operation logs in the change documents. */
export type ChangeDocumentLogging = "none" | "key" | "data";

/**
 * D119: RAP change documents (`changedocuments master ( Object )`, `changedocuments dependent`),
 * written by the managed runtime when it saves the instances of the entity.
 */
export interface ChangeDocumentsModel {
  kind: "master" | "dependent";
  /** The change document object of a master, upper case: the OBJECTCLAS of its documents. */
  object?: string;
  /** A dependent: the association to its master (`by _Assoc`), else the to-parent association. */
  by?: string;
  /** `asynchronous`: the documents are written after the save (here in the same commit, D119). */
  asynchronous?: true;
  /** `utc`: the date and time of the documents in UTC (the system time zone is UTC here). */
  utc?: true;
  /** `changedocuments ( create : …, update : …, delete : … )`, with the defaults of SAP. */
  logging: { create: ChangeDocumentLogging; update: "none" | "data"; delete: ChangeDocumentLogging };
  /**
   * The elements relevant for change documents: typed with a data element with the change
   * document flag, or a CDS simple type with `@AbapCatalog.typeSpec.changeDocumentRelevant: true`.
   */
  fields: string[];
}

export interface EntityBehaviorModel {
  /** CDS entity name as written in the BDEF. */
  entity: string;
  /** Alias, or the entity name when there is none. */
  alias: string;
  root: boolean;
  persistentTable?: string;
  implementationClass?: string;
  /** `with additional save` / `with unmanaged save` of the entity (else the header's). */
  saving?: SavingModel;
  lock?: { kind: "master" } | { kind: "dependent"; by: string };
  etag?: { kind: "master"; field: string } | { kind: "dependent"; by: string };
  /** D188: `lock master total etag F`: the field compared when a draft whose lock has expired is resumed. */
  totalEtag?: string;
  authorization?: { kind: "master"; global: boolean; instance: boolean } | { kind: "dependent"; by: string };
  /** `early numbering`: keys are drawn by a FOR NUMBERING handler. */
  earlyNumbering: boolean;
  earlyNumberingHandler?: HandlerRef;
  /**
   * D109: `late numbering [in place]`: the keys of the created instances are preliminary until the
   * saver method adjust_numbers gives the final ones, in the late save phase.
   */
  lateNumbering?: { inPlace: boolean };
  operations: OperationModel[];
  associations: BehaviorAssociationModel[];
  fieldCharacteristics: Record<string, FieldCharacteristic[]>;
  determinations: DeterminationModel[];
  validations: ValidationModel[];
  actions: ActionModel[];
  mapping?: MappingModel;
  sideEffects: SideEffectModel[];
  /** Projection BDEF: `use etag`. */
  useEtag: boolean;
  /** Draft (D54): the table of the drafts of the entity (`draft table`). */
  draftTable?: string;
  /** `draft action Share` (collaborative draft, D59). */
  draftShare?: true;
  /**
   * D168: `draft action [( features : instance | global )] Edit`: the authorizations of the
   * entity (and its feature control, when declared) have `%action-Edit`.
   */
  draftEdit?: { features?: FeatureControl };
  /**
   * `draft determine action Prepare { validation …; determination …; }` (D81): what Prepare runs,
   * names as written (`validateDates`, `Booking~validateFlight`).
   */
  draftPrepare?: { validations: string[]; determinations: string[] };
  /** D118: `instance hierarchy` (editable treeview): the CDS hierarchy of the entity, its copy action. */
  instanceHierarchy?: { hierarchy: string; copyAction?: string };
  /** Handlers of the authorization and feature control methods. */
  globalAuthorizationHandler?: HandlerRef;
  instanceAuthorizationHandler?: HandlerRef;
  globalFeaturesHandler?: HandlerRef;
  instanceFeaturesHandler?: HandlerRef;
  /** Precheck handlers, by operation (`create`, `update`, `delete`, `action:<name>`, `create:<assoc>`). */
  precheckHandlers: Record<string, HandlerRef>;
  /** D119: RAP change documents of the entity. */
  changeDocuments?: ChangeDocumentsModel;
  /** D134: the RAP business events of the entity (`event Name [parameter P];`), in BDEF order. */
  events?: EventModel[];
  src?: SourceRef;
}

/** D134: a RAP business event: raised by RAISE ENTITY EVENT in the late save phase. */
export interface EventModel {
  name: string;
  /** The CDS abstract entity of the payload (`parameter`), as written. */
  parameter?: string;
  src?: SourceRef;
}

/**
 * D134: a RAP event handler method: a method `FOR ENTITY EVENT` of a local class inheriting from
 * cl_abap_behavior_event_handler, in a global class `FOR EVENTS OF`. Called after the commit of
 * the LUW that raised the event, in a LUW of its own.
 */
export interface EventHandlerModel {
  /** The global class (`FOR EVENTS OF`), upper case. */
  globalClass: string;
  /** Runtime class key of the local class: `CLAS-ZCL_TRAVEL_EVENTS-LCL_HANDLER`. */
  classKey: string;
  className: string;
  /** Method name, lower case. */
  method: string;
  /** The BDEF and the entity (alias) of the event, the event as written in the BDEF. */
  bdef: string;
  entity: string;
  event: string;
  /** The name of the importing parameter of this event, lower case. */
  param: string;
  src?: SourceRef;
}

/**
 * D134: an event binding (EVTB, `<name>.evtb.json`): the type of the CloudEvents of an event,
 * `<producerNamespace>.<boName>.<boOperation>.v<version>`.
 */
export interface EventBindingModel {
  name: string;
  type: string;
  bdef: string;
  entity: string;
  event: string;
}

// ---------------------------------------------------------------------------------------------
// E-mail templates (D136)

/** The texts of an e-mail template in one language: `{{Element}}` are the placeholders. */
export interface MailTemplateContentModel {
  /** The one-character ABAP language (E, D, F…). */
  language: string;
  subject: string;
  html: string;
  text: string;
}

/** An e-mail template (`<name>.smtg.xml`): a CDS view gives the values of its placeholders. */
export interface MailTemplateModel {
  name: string;
  cdsView: string;
  description?: string;
  /** The plain text is made from the HTML when a content has none. */
  plainTextFromHtml?: boolean;
  contents: MailTemplateContentModel[];
  src?: SourceRef;
}

// ---------------------------------------------------------------------------------------------
// Print forms (D145)

/**
 * A service definition without binding read by the RAP data services for print forms
 * (cl_fp_fdp_services): its exposed entities, the root node the data starts from.
 */
export interface FormDataProviderModel {
  /** Service definition name, upper case. */
  name: string;
  /** `@ObjectModel.leadingEntity.name` of the service definition: the CDS entity of the root node. */
  leadingEntity?: string;
  entitySets: Array<{ name: string; entity: string }>;
}

/**
 * A print form (`forms/<NAME>/`): its layout, an XDP template of Adobe LiveCycle Designer
 * rendered by the Adobe Document Services, or (enhanced mode) an HTML template of its own
 * rendered by the application.
 */
export interface FormModel {
  /** Form name, upper case. */
  name: string;
  /** The service definition of its data (`dataProvider` of form.json), upper case. */
  dataProvider?: string;
  fontEmbed?: boolean;
  dataOptimized?: boolean;
  layoutKind: "xdp" | "html";
  /** The layout, as text. */
  layout: string;
}

// ---------------------------------------------------------------------------------------------
// Application jobs (D135)

/** A parameter of a job catalog entry: a public attribute of the class, or a selname. */
export interface JobParameterModel {
  name: string;
  title?: string;
  mandatory?: boolean;
  hidden?: boolean;
  readOnly?: boolean;
}

/** An application job catalog entry (`<name>.sajc.json`): the class that runs the job. */
export interface JobCatalogModel {
  name: string;
  className: string;
  /** `run`: IF_APJ_RT_RUN (public attributes); `legacy`: IF_APJ_DT_EXEC_OBJECT and IF_APJ_RT_EXEC_OBJECT. */
  kind: "run" | "legacy";
  text?: string;
  parameters: JobParameterModel[];
  src?: SourceRef;
  /** D160: the job catalog entry of a component whose business objects the application runs (its class runs in the component). */
  component?: string;
}

/** A value range of a job parameter, as in a selection table. */
export interface JobValueRangeModel {
  sign: string;
  option: string;
  low: string;
  high: string;
}

// ---------------------------------------------------------------------------------------------
// HTTP services (D212)

/**
 * An HTTP service (`<name>.http.xml`): the handler class (IF_HTTP_SERVICE_EXTENSION) that answers
 * the requests to its path.
 */
export interface HttpServiceModel {
  name: string;
  text?: string;
  className: string;
  /** `/sap/bc/http/sap/<name>`, without a slash at the end. */
  path: string;
  /** Enhanced mode: callable without sign-in; absent: the callers sign in, as on SAP. */
  public?: HttpPublicAccessModel;
  src?: SourceRef;
}

/** The access without sign-in to an HTTP service (`http.services.<NAME>.public` of rapt/config.json). */
export interface HttpPublicAccessModel {
  /** The technical user the class runs as (sy-uname, created_by). */
  user: string;
  /** Its business roles: none by default. */
  roles: string[];
  /** Requests accepted per minute, all callers together. */
  requestsPerMinute: number;
  /** Largest body accepted, in kilobytes. */
  maxBodyKB: number;
}

/** An application job template (`<name>.sajt.json`): a catalog entry and its parameter values. */
export interface JobTemplateModel {
  name: string;
  catalog: string;
  text?: string;
  parameters: Array<{ name: string; ranges: JobValueRangeModel[] }>;
  src?: SourceRef;
  /** D160: the job template of a component: its jobs are scheduled in the table of the component, which runs them. */
  component?: string;
}

// ---------------------------------------------------------------------------------------------
// ABAP artifacts

export interface AbapModel {
  /** Transpiled modules to import at start-up, relative to the `abap/` folder, in order. */
  modules: string[];
  /** BDEF name → name of the generated interface holding its derived types. */
  derivedTypes: Record<string, string>;
}

/** An interval of a number range object (cl_numberrange_runtime, D40). */
export interface NumberRangeIntervalModel {
  object: string;
  /** Two characters, e.g. 01. */
  interval: string;
  subobject?: string;
  toyear?: string;
  /** Decimal digits (up to 20). */
  from: string;
  to: string;
}
