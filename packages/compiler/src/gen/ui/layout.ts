/**
 * The layout of the generated UI (List Report and Object Page, decision D10), derived from the
 * UI annotations of the IR the same way as the CSDL ($metadata): line items, selection fields,
 * header info, facets, identification, field groups, actions and presentation variant.
 *
 * The layout is written as `ui/model/layout.json`; the generic controllers read it.
 */

import {
  baseEntityOf,
  buildODataService,
  findEntity,
  findEntityBehavior,
  getAnnotation,
  getArray,
  intentNavigation,
  isUuid,
  valueHelpOf,
  same,
  type AnnotationObject,
  type AnnotationValue,
  type EdmType,
  type EntityModel,
  type IntentNavigation,
  type Model,
  type ODataEntityType,
  type ODataOperation,
  type ODataService,
  type UiPageExtensions,
  type ValueHelp,
} from "@open-rap/model";
import { allowedFilterExpressions } from "../csdl.js";

export type FieldKind = "text" | "digits" | "integer" | "decimal" | "amount" | "boolean" | "date" | "time" | "datetime" | "uuid" | "enum" | "stream";

/** The values of an enumeration type (D55): the member and its label. */
export type UiOption = { key: string; text: string };

export interface UiField {
  property: string;
  label: string;
  kind: FieldKind;
  edm: EdmType["type"];
  maxLength?: number;
  /** Currency or unit of an amount (`@Semantics.amount.currencyCode`). */
  unit?: string;
  key: boolean;
  /** Never editable (readonly, managed numbering, administrative fields). */
  computed: boolean;
  /** Editable on creation only (readonly : update, keys of external numbering). */
  immutable: boolean;
  /** Editable on update only (readonly : create, D161). */
  updateOnly?: boolean;
  mandatory: boolean;
  /** Under instance feature control (`__FieldControl`). */
  dynamic: boolean;
  importance?: "High" | "Medium" | "Low";
  /** Value help of the field (`@Consumption.valueHelpDefinition`, `Common.ValueList`). */
  valueHelp?: UiValueHelp;
  /** Enumeration type (enhanced mode, D55): the members, in the order of the CDS type. */
  options?: UiOption[];
  /** `criticality` of the line item, identification or data point: the property giving 0 to 3 (D57). */
  criticality?: string;
  /** D176: `criticalityRepresentation: #WITHOUT_ICON`: the state without its icon (default: with). */
  criticalityWithoutIcon?: true;
  /** `@ObjectModel.text.element` and `@UI.textArrangement` (D57). */
  text?: { property: string; arrangement: "TextFirst" | "TextLast" | "TextOnly" | "TextSeparate" };
  /** `@UI.multiLineText` (D57). */
  multiLine?: boolean;
  /**
   * `@Semantics.email.address`, `@Semantics.telephone.type`, line item `#WITH_URL` (D57); line item
   * `#WITH_INTENT_BASED_NAVIGATION` or `@Consumption.semanticObject` (D132): an application of the
   * launchpad.
   */
  link?: { kind: "email" | "phone" | "url"; url?: string } | { kind: "intent"; intent: UiIntent };
  /**
   * D133: an attachment (`@Semantics.largeObject`): its file name, the types it accepts, uploaded
   * in edit mode of a draft, in display mode otherwise.
   */
  stream?: { fileName?: string; accept?: string[]; draft: boolean };
  /**
   * `@Consumption.filter`: default value, mandatory filter, a single condition (D57), the allowed
   * conditions of `selectionType` (D68).
   */
  filter?: { defaultValue?: string; mandatory?: boolean; single?: boolean; expressions?: "SingleValue" | "SingleRange" | "MultiRange" };
}

/** A header facet of the object page (`@UI.facet` purpose #HEADER, D57). */
export type UiHeaderFacet =
  | { kind: "dataPoint"; id: string; title: string; field: UiField; visualization?: "progress" | "rating"; target?: number }
  | { kind: "fields"; id: string; title: string; fields: UiField[] };

/** A value help: the entity set listing the values, its element and its columns (D44). */
export type UiValueHelp = ValueHelp;

export interface UiParameter {
  name: string;
  label: string;
  kind: FieldKind;
  edm: EdmType["type"];
  options?: UiOption[];
  valueHelp?: UiValueHelp;
}

function optionsOf(edm: EdmType): UiOption[] | undefined {
  return edm.enum?.members.map((m) => ({ key: m.name, text: m.label ?? m.name }));
}

export interface UiAction {
  /** Unqualified action name. */
  name: string;
  /** Qualified name for the binding path (`namespace.action`). */
  qualified: string;
  label: string;
  /** Static (collection-bound) action. */
  static: boolean;
  factory: boolean;
  kind: "action" | "function";
  parameters: UiParameter[];
  /** Under instance feature control (`__OperationControl/<name>`). */
  dynamic: boolean;
  /** The result is an instance of the entity set (navigate to it for factory actions). */
  returnsEntity: boolean;
}

/**
 * Intent-based navigation (D132): a semantic object and an action (none: the first application of
 * the semantic object), shown when the launchpad of the user has an application for it, with the
 * properties of the context as parameters (`mapping`: under another name).
 */
export interface UiIntent {
  /** The key of its state in the `ui` model (`/intents/<id>`). */
  id: string;
  semanticObject: string;
  action?: string;
  label: string;
  /** The button needs a selected row (`requiresContext`). */
  requiresContext: boolean;
  mapping: Array<{ local: string; target: string }>;
}

/** The key of an intent in the `ui` model: letters, digits and _. */
export function intentId(semanticObject: string, action?: string): string {
  return `${semanticObject}${action === undefined ? "" : `_${action}`}`.replace(/[^A-Za-z0-9_]/g, "_");
}

export interface UiTable {
  /** Entity set of the rows. */
  set: string;
  /** Composition navigation from the object (child tables), undefined for the list report. */
  navigation?: string;
  columns: UiField[];
  actions: UiAction[];
  /** Buttons of intent-based navigation of the list report (D132). */
  intents?: UiIntent[];
  insertable: boolean;
  /** D202: the creation is under instance feature control of the parent (`__CreateByAssociationControl/<navigation>`). */
  insertableDynamic?: true;
  deletable: boolean;
  orderby?: string;
  /** The rows open an object page. */
  navigable: boolean;
  /** Entities of a draft BO (D54): changes are sent at once (draft). */
  draft?: boolean;
  /**
   * D168: the keys the user gives on the creation of a draft (not computed, not set by the
   * parent), asked in a dialog before the instance is created, as SAP Fiori elements does.
   */
  createKeys?: UiField[];
}

export type UiSection =
  | { id: string; label: string; kind: "form"; fields: UiField[] }
  | { id: string; label: string; kind: "table"; table: UiTable }
  | { id: string; label: string; kind: "collection"; sections: UiSection[] };

/** A chart (`@UI.chart`, D53): one dimension, measures with their aggregation (`@Aggregation.default`). */
export interface UiChart {
  qualifier?: string;
  title: string;
  type: "column" | "bar" | "line" | "pie" | "donut";
  dimension: { property: string; label: string; kind: FieldKind };
  measures: Array<{ property: string; label: string; aggregation: "sum" | "min" | "max" | "average" }>;
}

/** A selection variant (`@UI.selectionVariant`): the tabs of a worklist (D53). */
export interface UiSelectionVariant {
  key: string;
  text: string;
  /** OData $filter. */
  filter?: string;
}

/** A card of the Overview Page (D53). */
export interface UiCard {
  id: string;
  type: "list" | "table" | "chart" | "kpi";
  set: string;
  title: string;
  subtitle?: string;
  filter?: string;
  orderby?: string;
  top: number;
  /** list, table: the first columns of the line item; the title field first. */
  fields: UiField[];
  chart?: UiChart;
  kpi?: { property?: string; label: string; aggregation: "sum" | "min" | "max" | "average" | "count"; unit?: string };
  /** The list report of the set opens from the header of the card. */
  navigable: boolean;
}

export interface UiPage {
  set: string;
  /** A draft BO (D54): Edit opens a draft, Save activates it, Cancel discards it. */
  draft?: { root: boolean; collaborative?: true };
  /** The floorplan of the start page of a root entity set (D53). */
  floorplan: "listReport" | "worklist" | "analyticalListPage" | "formEntry";
  /** The charts of the entity (`@UI.chart`), for the Analytical List Page and the cards. */
  charts: UiChart[];
  selectionVariants: UiSelectionVariant[];
  entityType: string;
  typeName: string;
  typeNamePlural: string;
  keys: string[];
  /** `@ObjectModel.semanticKey`: with the technical key, the intent parameters that open an instance (D128). */
  semanticKey?: string[];
  title?: string;
  description?: string;
  /** D167: the entity set of the list report the page belongs to (its own, or the one of its root). */
  home?: string;
  /**
   * D170: the key of the one instance of a singleton root of a business configuration with
   * `skipRootEntity` (`SingletonID=1,IsActiveEntity=true`): its list report is skipped, the
   * route of the list opens the object page of the instance.
   */
  skipTo?: string;
  /** List report of a root entity set. */
  list?: {
    table: UiTable;
    /** Filters shown by default (`@UI.selectionField`). */
    selectionFields: UiField[];
    /**
     * Every field the user may filter by ("Adapt Filters"): the selection fields, the columns, then
     * the other properties of the entity (D203).
     */
    filterFields: UiField[];
    searchable: boolean;
  };
  sections: UiSection[];
  /** Object page header actions (identification). */
  actions: UiAction[];
  /** Buttons of intent-based navigation of the object page header (identification, D132). */
  intents?: UiIntent[];
  updatable: boolean;
  deletable: boolean;
  insertable: boolean;
  updatableDynamic: boolean;
  deletableDynamic: boolean;
  /** Fields of the object page, by property (editability in edit mode). */
  fields: Record<string, UiField>;
  /** Header facets: data points and field groups (D57). */
  headerFacets?: UiHeaderFacet[];
  /**
   * D146 (enhanced mode): the change history section of the object page, for the instances of a
   * change documents master (`changedocuments master`), read from `$changes/<set>(<key>)`.
   */
  changeHistory?: true;
  /** Extensions of the list report and of the object page (D126), from rapt/config.json. */
  extensions?: { listReport?: UiPageExtension; objectPage?: UiPageExtension };
  /** D174: the page settings of rapt/config.json (ui.settings), as in the manifest of SAP Fiori elements. */
  settings?: { listReport?: { showClearButton?: true; liveMode?: true } };
}

/** Where an extension goes (D126). */
/** The section of an object page without facets: every field (its title is translated, D127). */
export const GENERAL_SECTION = { id: "General", label: "General Information" } as const;

export type UiPosition = { placement: "Before" | "After"; anchor?: string };

/**
 * The extensions of a page (D126), resolved for the generated UI: XML fragments by name
 * (`rapt.app.ext.fragment.X`), modules by path (`rapt/app/ext/controller/X`).
 */
export interface UiPageExtension {
  sections?: Array<{ key: string; title: string; fragment: string; position?: UiPosition }>;
  columns?: Array<{ key: string; header: string; fragment: string; width?: string; position?: UiPosition }>;
  actions?: Array<{ key: string; text: string; module: string; method: string; requiresSelection?: boolean }>;
  controller?: string;
}

export interface UiLayout {
  title: string;
  servicePath: string;
  namespace: string;
  /** Entity set of the start page (list report). */
  start: string;
  pages: UiPage[];
  /** An Overview Page as start page (D53). */
  overview?: { title: string; cards: UiCard[] };
}

const isObject = (v: AnnotationValue | undefined): v is AnnotationObject => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: AnnotationValue | undefined): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
const num = (v: AnnotationValue | undefined): number => (typeof v === "number" ? v : Number.POSITIVE_INFINITY);

function entriesOf(entity: EntityModel, path: string): Array<{ field: string; entry: AnnotationObject }> {
  const result: Array<{ field: string; entry: AnnotationObject }> = [];
  for (const field of entity.fields) {
    for (const entry of getArray(field.annotations, path) ?? []) {
      if (isObject(entry)) {
        result.push({ field: field.name, entry });
      }
    }
  }
  return result.sort((a, b) => num(a.entry["position"]) - num(b.entry["position"]));
}

/** The intent of an intent-based navigation of the annotations (D132). */
function intentOf(navigation: IntentNavigation, label: string): UiIntent {
  return {
    id: intentId(navigation.semanticObject, navigation.action),
    semanticObject: navigation.semanticObject,
    ...(navigation.action === undefined ? {} : { action: navigation.action }),
    label: navigation.label ?? label,
    requiresContext: navigation.requiresContext,
    mapping: navigation.mapping,
  };
}

function kindOf(edm: EdmType, key: boolean, uuid: boolean, currency: boolean): FieldKind {
  if (uuid) return "uuid";
  if (edm.type === "Edm.Stream") return "stream";
  if (edm.enum !== undefined) return "enum";
  switch (edm.type) {
    case "Edm.Boolean":
      return "boolean";
    case "Edm.Date":
      return "date";
    case "Edm.TimeOfDay":
      return "time";
    case "Edm.DateTimeOffset":
      return "datetime";
    case "Edm.Byte":
    case "Edm.Int16":
    case "Edm.Int32":
    case "Edm.Int64":
      return "integer";
    case "Edm.Decimal":
    case "Edm.Double":
      return currency ? "amount" : "decimal";
    case "Edm.String":
      return edm.digitSequence === true ? "digits" : "text";
    default:
      void key;
      return "text";
  }
}

class LayoutBuilder {
  private readonly service: ODataService;

  public constructor(private readonly model: Model) {
    this.service = buildODataService(model);
  }

  public build(): UiLayout {
    const pages = this.service.entitySets.filter((s) => s.draftAdministrativeData !== true).filter((s) => s.valueHelp !== true || this.model.ui?.overview?.cards.some((c) => c.entitySet === s.name) === true).map((set) => this.page(set.name)).filter((p): p is UiPage => p !== undefined);
    // D170: the singleton roots of business configurations that skip their list report
    for (const configuration of this.model.businessConfigurations ?? []) {
      const page = pages.find((p) => p.set === configuration.entitySet);
      if (page !== undefined && configuration.skipTo !== undefined) {
        page.skipTo = configuration.skipTo;
      }
    }
    const start = pages.find((p) => p.list !== undefined && p.skipTo === undefined)?.set ?? pages.find((p) => p.list !== undefined)?.set ?? pages[0]?.set ?? "";
    const root = pages.find((p) => p.set === start);
    // D167: the list report of each page: its own, else the one of its parent (the page with a
    // table of it), up to its root; with several root entity sets, a page is not on the start one
    for (const page of pages) {
      const seen = new Set<string>();
      let current: UiPage | undefined = page;
      while (current !== undefined && current.list === undefined && !seen.has(current.set)) {
        seen.add(current.set);
        const set: string = current.set;
        current = pages.find((p) => p.set !== set && p.sections.some((s) => tablesIn(s).some((t) => t.set === set)));
      }
      if (current?.list !== undefined) {
        page.home = current.set;
      }
    }
    const layout: UiLayout = {
      title: root?.typeNamePlural ?? this.model.service.name,
      servicePath: this.model.service.path,
      namespace: this.service.namespace,
      start,
      pages,
    };
    const overview = this.model.ui?.overview;
    if (overview !== undefined) {
      layout.title = overview.title;
      layout.overview = { title: overview.title, cards: overview.cards.map((c, i) => this.card(c, i, pages)).filter((c): c is UiCard => c !== undefined) };
    }
    return layout;
  }

  private typeOf(set: string): { type: ODataEntityType; entity: EntityModel } | undefined {
    const entitySet = this.service.entitySets.find((s) => s.name === set);
    const type = this.service.entityTypes.find((t) => t.name === entitySet?.entityType);
    const entity = entitySet === undefined ? undefined : findEntity(this.model, entitySet.entity);
    return type === undefined || entity === undefined ? undefined : { type, entity };
  }

  private field(type: ODataEntityType, entity: EntityModel, name: string, label?: string, importance?: string, entry?: AnnotationObject): UiField | undefined {
    const property = type.properties.find((p) => p.name === name);
    const field = entity.fields.find((f) => f.name === name);
    if (property === undefined || field === undefined) {
      return undefined;
    }
    const unit = field.currencyCode ?? field.unitOfMeasure;
    const result: UiField = {
      property: name,
      label: label ?? str(getAnnotation(field.annotations, "EndUserText.label")) ?? name,
      kind: kindOf(property.edm, property.key, isUuid(field.type), field.currencyCode !== undefined),
      edm: property.edm.type,
      key: property.key,
      computed: property.computed || field.semantics !== undefined,
      immutable: property.immutable || (property.key && !property.computed),
      mandatory: property.mandatory,
      dynamic: property.dynamic,
    };
    if (property.updateOnly === true) result.updateOnly = true;
    if (property.edm.maxLength !== undefined && property.edm.enum === undefined) result.maxLength = property.edm.maxLength;
    if (property.media !== undefined) {
      // D133: never an input; uploaded and removed at its own URL
      result.computed = true;
      result.stream = {
        ...(property.media.fileName === undefined ? {} : { fileName: property.media.fileName }),
        ...(property.media.acceptableMimeTypes === undefined ? {} : { accept: property.media.acceptableMimeTypes }),
        draft: this.service.entitySets.some((s) => s.entityType === type.name && s.draft !== undefined),
      };
    }
    const options = optionsOf(property.edm);
    if (options !== undefined) result.options = options;
    const help = valueHelpOf(this.model, field);
    if (help !== undefined) result.valueHelp = help;
    if (unit !== undefined && type.properties.some((p) => p.name === unit)) result.unit = unit;
    this.decorate(result, type, field.annotations, entry);
    const level = importance?.replace(/^#/, "").toLowerCase();
    if (level === "high" || level === "medium" || level === "low") result.importance = level === "high" ? "High" : level === "medium" ? "Medium" : "Low";
    return result;
  }

  /** Criticality, text, multi-line, links and filter settings of a field (D57). */
  private decorate(result: UiField, type: ODataEntityType, annotations: EntityModel["annotations"], entry?: AnnotationObject): void {
    const has = (property: string | undefined): property is string => property !== undefined && type.properties.some((p) => p.name === property);
    const dataPoint = getAnnotation(annotations, "UI.dataPoint");
    const criticality = str(entry?.["criticality"]) ?? (isObject(dataPoint) ? str(dataPoint["criticality"]) : undefined);
    if (has(criticality)) result.criticality = criticality;
    const representation = str(entry?.["criticalityRepresentation"]) ?? (isObject(dataPoint) ? str(dataPoint["criticalityRepresentation"]) : undefined);
    if (has(criticality) && representation?.replace(/^#/, "").toUpperCase() === "WITHOUT_ICON") result.criticalityWithoutIcon = true;
    const textElement = getAnnotation(annotations, "ObjectModel.text.element");
    const textProperty = Array.isArray(textElement) ? str(textElement[0]) : str(textElement);
    if (has(textProperty) && textProperty !== result.property) {
      const arrangement = str(getAnnotation(annotations, "UI.textArrangement"))?.replace(/^#/, "").toUpperCase();
      result.text = {
        property: textProperty,
        arrangement: arrangement === "TEXT_LAST" ? "TextLast" : arrangement === "TEXT_ONLY" ? "TextOnly" : arrangement === "TEXT_SEPARATE" ? "TextSeparate" : "TextFirst",
      };
    }
    if (getAnnotation(annotations, "UI.multiLineText") === true) result.multiLine = true;
    const url = str(entry?.["url"]);
    const semanticObject = str(getAnnotation(annotations, "Consumption.semanticObject"))?.trim();
    const navigation = entry === undefined ? undefined : intentNavigation(annotations, entry);
    if (str(entry?.["type"]) === "#WITH_URL" && has(url)) {
      result.link = { kind: "url", url };
    } else if (navigation !== undefined && navigation.kind === "link" && navigation.semanticObject !== "") {
      result.link = { kind: "intent", intent: intentOf(navigation, result.label) };
    } else if (semanticObject !== undefined && semanticObject !== "") {
      // a semantic object alone: its first application (SAP Fiori elements lists them in a popover)
      result.link = { kind: "intent", intent: { id: intentId(semanticObject), semanticObject, label: result.label, requiresContext: false, mapping: [] } };
    } else if (getAnnotation(annotations, "Semantics.email.address") === true) {
      result.link = { kind: "email" };
    } else if (getAnnotation(annotations, "Semantics.telephone.type") !== undefined) {
      result.link = { kind: "phone" };
    }
    const filter: NonNullable<UiField["filter"]> = {};
    const defaultValue = getAnnotation(annotations, "Consumption.filter.defaultValue");
    if (typeof defaultValue === "string" || typeof defaultValue === "number") filter.defaultValue = String(defaultValue);
    if (getAnnotation(annotations, "Consumption.filter.mandatory") === true) filter.mandatory = true;
    if (getAnnotation(annotations, "Consumption.filter.selectionType") === "#SINGLE" || getAnnotation(annotations, "Consumption.filter.multipleSelections") === false) filter.single = true;
    const expressions = allowedFilterExpressions(annotations);
    if (expressions !== undefined) {
      filter.expressions = expressions;
      if (expressions !== "MultiRange") filter.single = true;
    }
    if (Object.keys(filter).length > 0) result.filter = filter;
  }

  /** Header facets of the object page: `@UI.facet` purpose #HEADER, data points and field groups (D57). */
  private headerFacets(type: ODataEntityType, entity: EntityModel): UiHeaderFacet[] {
    const facets = entity.fields.flatMap((f) => (getArray(f.annotations, "UI.facet") ?? []).filter(isObject));
    const header = facets
      .filter((f) => str(f["purpose"]) === "#HEADER" && f["hidden"] !== true)
      .sort((a, b) => (typeof a["position"] === "number" ? a["position"] : 1e9) - (typeof b["position"] === "number" ? b["position"] : 1e9));
    const result: UiHeaderFacet[] = [];
    header.forEach((facet, index) => {
      const id = str(facet["id"]) ?? `header${index}`;
      const kind = str(facet["type"]);
      const qualifier = str(facet["targetqualifier"]);
      if (kind === "#DATAPOINT_REFERENCE") {
        // the data point of the element whose qualifier (or name) is the target qualifier
        const element = entity.fields.find((f) => {
          const point = getAnnotation(f.annotations, "UI.dataPoint");
          return isObject(point) && (str(point["qualifier"]) ?? f.name) === qualifier;
        });
        const point = element === undefined ? undefined : getAnnotation(element.annotations, "UI.dataPoint");
        const field = element === undefined ? undefined : this.field(type, entity, element.name);
        if (field === undefined || !isObject(point)) return;
        const visualization = str(point["visualization"])?.replace(/^#/, "").toLowerCase();
        const target = point["targetvalue"];
        result.push({
          kind: "dataPoint",
          id,
          title: str(facet["label"]) ?? str(point["title"]) ?? field.label,
          field,
          ...(visualization === "progress" || visualization === "rating" ? { visualization } : {}),
          ...(typeof target === "number" ? { target } : {}),
        });
      } else if (kind === "#FIELDGROUP_REFERENCE" || kind === "#IDENTIFICATION_REFERENCE") {
        const path = kind === "#FIELDGROUP_REFERENCE" ? "UI.fieldGroup" : "UI.identification";
        const fields = this.dataFields(type, entity, path, qualifier).fields;
        if (fields.length > 0) result.push({ kind: "fields", id, title: str(facet["label"]) ?? "", fields });
      }
    });
    return result;
  }

  private action(type: ODataEntityType, name: string, label?: string): UiAction | undefined {
    const operation: ODataOperation | undefined = this.service.operations.find((o) => o.boundType === type.name && same(o.name, name));
    if (operation === undefined) {
      return undefined;
    }
    const parameterEntity = this.model.behaviors
      .flatMap((b) => b.entities)
      .find((e) => same(e.entity, operation.behaviorEntity))
      ?.actions.find((a) => same(a.name, operation.action))?.parameter;
    const abstract = parameterEntity === undefined ? undefined : findEntity(this.model, parameterEntity);
    return {
      name: operation.name,
      qualified: `${this.service.namespace}.${operation.name}`,
      label: label ?? operation.name,
      static: operation.collectionBound,
      factory: operation.factory,
      kind: operation.kind,
      parameters: operation.parameters.map((p) => {
        const field = abstract?.fields.find((f) => f.name === p.name);
        return {
          name: p.name,
          label: str(getAnnotation(field?.annotations, "EndUserText.label")) ?? p.name,
          kind: kindOf(p.edm, false, field !== undefined && isUuid(field.type), false),
          edm: p.edm.type,
          ...(p.edm.enum === undefined ? {} : { options: optionsOf(p.edm) ?? [] }),
          // a value help of a parameter: its entity must be exposed by the service, as in RAP
          ...(field === undefined || valueHelpOf(this.model, field) === undefined ? {} : { valueHelp: valueHelpOf(this.model, field) as UiValueHelp }),
        };
      }),
      dynamic: operation.dynamic,
      returnsEntity: operation.returnType?.entityType === true && operation.returnType.type === type.name,
    };
  }

  /** Data fields, actions and intents of an element-level annotation (`UI.lineItem`, `UI.identification`…). */
  private dataFields(type: ODataEntityType, entity: EntityModel, path: string, qualifier?: string): { fields: UiField[]; actions: UiAction[]; intents: UiIntent[] } {
    const fields: UiField[] = [];
    const actions: UiAction[] = [];
    const intents: UiIntent[] = [];
    for (const { field, entry } of entriesOf(entity, path)) {
      if (str(entry["qualifier"]) !== qualifier || entry["hidden"] === true) {
        continue;
      }
      const kind = str(entry["type"]) ?? "#STANDARD";
      if (kind === "#FOR_ACTION") {
        const action = this.action(type, str(entry["dataaction"]) ?? "", str(entry["label"]));
        if (action !== undefined && !actions.some((a) => a.name === action.name)) {
          actions.push(action);
        }
        continue;
      }
      const navigation = intentNavigation(entity.fields.find((f) => f.name === field)?.annotations, entry);
      if (navigation?.kind === "button" && navigation.semanticObject !== "") {
        const intent = intentOf(navigation, navigation.semanticObject);
        if (!intents.some((i) => i.id === intent.id)) {
          intents.push(intent);
        }
        continue;
      }
      if (kind !== "#STANDARD" && kind !== "#WITH_URL" && kind !== "#AS_DATAPOINT" && navigation?.kind !== "link") {
        continue;
      }
      const uiField = this.field(type, entity, field, str(entry["label"]), str(entry["importance"]), entry);
      if (uiField !== undefined && !fields.some((f) => f.property === uiField.property)) {
        fields.push(uiField);
      }
    }
    return { fields, actions, intents };
  }

  private table(set: string, navigation?: string): UiTable | undefined {
    const typed = this.typeOf(set);
    if (typed === undefined) {
      return undefined;
    }
    const { type, entity } = typed;
    const { fields, actions, intents } = this.dataFields(type, entity, "UI.lineItem");
    const columns = fields.length > 0 ? fields : type.keys.map((k) => this.field(type, entity, k)).filter((f): f is UiField => f !== undefined);
    const entitySet = this.service.entitySets.find((s) => s.name === set);
    const table: UiTable = {
      set,
      columns,
      actions,
      insertable: navigation === undefined ? entitySet?.insertable === true : false,
      deletable: entitySet?.deletable === true,
      navigable: true,
      ...(entitySet?.draft === undefined ? {} : { draft: true }),
      // (the list report: the buttons of the toolbar, D132)
      ...(navigation === undefined && intents.length > 0 ? { intents } : {}),
    };
    if (navigation !== undefined) {
      table.navigation = navigation;
    }
    if (table.draft === true) {
      const keys = type.keys
        .filter((k) => k !== "IsActiveEntity" && k !== "DraftUUID")
        .map((k) => this.field(type, entity, k))
        .filter((f): f is UiField => f !== undefined && !f.computed);
      if (keys.length > 0) table.createKeys = keys;
    }
    const order = this.orderby(entity);
    if (order !== undefined) {
      table.orderby = order;
    }
    return table;
  }

  private orderby(entity: EntityModel): string | undefined {
    const variants = getArray(entity.annotations, "UI.presentationVariant") ?? [];
    const variant = variants.find(isObject);
    const sort = Array.isArray(variant?.["sortorder"]) ? (variant?.["sortorder"] as AnnotationValue[]) : [];
    const items = sort.filter(isObject).map((s) => `${str(s["by"]) ?? ""}${str(s["direction"]) === "#DESC" ? " desc" : ""}`);
    return items.length === 0 ? undefined : items.join(",");
  }

  private page(set: string): UiPage | undefined {
    const typed = this.typeOf(set);
    if (typed === undefined) {
      return undefined;
    }
    const { type, entity } = typed;
    const entitySet = this.service.entitySets.find((s) => s.name === set);
    const header = getAnnotation(entity.annotations, "UI.headerInfo");
    const value = (v: AnnotationValue | undefined): string | undefined => (isObject(v) ? str(v["value"]) : undefined);
    const typeName = isObject(header) ? (str(header["typename"]) ?? set) : set;
    const identification = this.dataFields(type, entity, "UI.identification");
    const page: UiPage = {
      set,
      entityType: type.name,
      typeName,
      typeNamePlural: isObject(header) ? (str(header["typenameplural"]) ?? typeName) : typeName,
      keys: type.keys,
      sections: this.sections(type, entity),
      actions: identification.actions,
      ...(identification.intents.length > 0 ? { intents: identification.intents } : {}),
      updatable: entitySet?.updatable === true,
      deletable: entitySet?.deletable === true,
      insertable: entitySet?.insertable === true,
      updatableDynamic: type.entityControl?.updatable === true,
      deletableDynamic: type.entityControl?.deletable === true,
      fields: Object.fromEntries(type.properties.map((p) => [p.name, this.field(type, entity, p.name) as UiField])),
      floorplan: this.model.ui?.floorplans?.[set] ?? "listReport",
      ...(entitySet?.draft === undefined ? {} : { draft: entitySet.draft }),
      charts: this.charts(type, entity),
      selectionVariants: this.selectionVariants(entity),
    };
    const semanticKey = (getArray(entity.annotations, "ObjectModel.semanticKey") ?? []).map(str).filter((k): k is string => k !== undefined && type.properties.some((p) => p.name === k));
    if (semanticKey.length > 0) page.semanticKey = semanticKey;
    const title = isObject(header) ? value(header["title"]) : undefined;
    const description = isObject(header) ? value(header["description"]) : undefined;
    if (title !== undefined) page.title = title;
    if (description !== undefined) page.description = description;
    const headerFacets = this.headerFacets(type, entity);
    if (headerFacets.length > 0) page.headerFacets = headerFacets;
    if (this.model.mode === "enhanced" && this.model.ui?.changeHistory !== false && this.model.service.webApi !== true) {
      // D146: the change documents of a master, in a section of its object page
      const base = baseEntityOf(this.model, entity);
      if (findEntityBehavior(this.model, base.name)?.entity.changeDocuments?.kind === "master") page.changeHistory = true;
    }
    const extensions = this.model.ui?.extensions?.[set];
    if (extensions !== undefined) {
      const listReport = extensions.listReport === undefined || !entity.root ? undefined : pageExtension(extensions.listReport);
      const objectPage = extensions.objectPage === undefined ? undefined : pageExtension(extensions.objectPage);
      page.extensions = { ...(listReport === undefined ? {} : { listReport }), ...(objectPage === undefined ? {} : { objectPage }) };
    }
    const listSettings = entity.root ? this.model.ui?.settings?.[set]?.listReport : undefined;
    if (listSettings?.showClearButton === true || listSettings?.liveMode === true) {
      page.settings = { listReport: { ...(listSettings.showClearButton === true ? { showClearButton: true as const } : {}), ...(listSettings.liveMode === true ? { liveMode: true as const } : {}) } };
    }
    if (entity.root) {
      const table = this.table(set);
      if (table !== undefined) {
        const selectionFields = this.dataFields(type, entity, "UI.selectionField").fields;
        const filterFields = [...selectionFields];
        for (const candidate of [...table.columns, ...this.adaptableFields(type, entity)]) {
          if (this.filterable(entity, candidate) && !filterFields.some((f) => f.property === candidate.property)) {
            filterFields.push(candidate);
          }
        }
        page.list = {
          table,
          selectionFields,
          filterFields,
          searchable: entitySet?.searchable === true,
        };
      }
    }
    return page;
  }

  /**
   * D203: the fields of *Adapt Filters* that are neither selection fields nor columns: every simple
   * property of the entity, but the hidden ones (`@UI.hidden`), as SAP Fiori elements.
   */
  private adaptableFields(type: ODataEntityType, entity: EntityModel): UiField[] {
    return entity.fields
      .filter((f) => getAnnotation(f.annotations, "UI.hidden") !== true)
      .map((f) => this.field(type, entity, f.name))
      .filter((f): f is UiField => f !== undefined);
  }

  /** A field of the filter bar: no attachment (D133), no binary value, not `@Consumption.filter.hidden` (D203). */
  private filterable(entity: EntityModel, field: UiField): boolean {
    const annotations = entity.fields.find((f) => f.name === field.property)?.annotations;
    return field.kind !== "stream" && field.edm !== "Edm.Binary" && getAnnotation(annotations, "Consumption.filter.hidden") !== true;
  }

  /** `@UI.chart`: the first dimension and the measures, aggregated as `@Aggregation.default` says (sum). */
  private charts(type: ODataEntityType, entity: EntityModel): UiChart[] {
    const result: UiChart[] = [];
    for (const raw of getArray(entity.annotations, "UI.chart") ?? []) {
      if (!isObject(raw)) continue;
      const list = (v: AnnotationValue | undefined): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => x !== undefined) : str(v) === undefined ? [] : [str(v) as string]);
      const dimension = list(raw["dimensions"])[0];
      const dimensionField = dimension === undefined ? undefined : this.field(type, entity, dimension);
      if (dimensionField === undefined) continue;
      const measures = list(raw["measures"])
        .map((m) => this.field(type, entity, m))
        .filter((f): f is UiField => f !== undefined)
        .map((f) => {
          const declared = str(getAnnotation(entity.fields.find((x) => x.name === f.property)?.annotations, "Aggregation.default"))?.replace(/^#/, "").toLowerCase();
          const aggregation = declared === "min" || declared === "max" || declared === "average" || declared === "avg" ? (declared === "avg" ? "average" : declared) : "sum";
          return { property: f.property, label: f.label, aggregation: aggregation as UiChart["measures"][number]["aggregation"] };
        });
      if (measures.length === 0) continue;
      const kind = str(raw["charttype"])?.replace(/^#/, "").toLowerCase() ?? "column";
      const chart: UiChart = {
        title: str(raw["title"]) ?? measures.map((m) => m.label).join(", "),
        type: kind === "bar" || kind === "line" || kind === "pie" || kind === "donut" ? kind : "column",
        dimension: { property: dimensionField.property, label: dimensionField.label, kind: dimensionField.kind },
        measures,
      };
      const qualifier = str(raw["qualifier"]);
      if (qualifier !== undefined) chart.qualifier = qualifier;
      result.push(chart);
    }
    return result;
  }

  /** `@UI.selectionVariant`: `filter: 'Status EQ ''O'' AND …'` becomes an OData $filter. */
  private selectionVariants(entity: EntityModel): UiSelectionVariant[] {
    return (getArray(entity.annotations, "UI.selectionVariant") ?? []).filter(isObject).map((raw, i) => {
      const key = (str(raw["qualifier"]) ?? `variant${i}`).replace(/[^A-Za-z0-9_]/g, "_");
      const variant: UiSelectionVariant = { key, text: str(raw["text"]) ?? key };
      const filter = str(raw["filter"]);
      if (filter !== undefined) {
        variant.filter = filter.replace(/\s+(EQ|NE|GT|GE|LT|LE|AND|OR)\s+/gi, (_m, op: string) => ` ${op.toLowerCase()} `);
      }
      return variant;
    });
  }

  private card(card: NonNullable<NonNullable<Model["ui"]>["overview"]>["cards"][number], index: number, pages: UiPage[]): UiCard | undefined {
    const typed = this.typeOf(card.entitySet);
    if (typed === undefined) return undefined;
    const { type, entity } = typed;
    const page = pages.find((p) => p.set === card.entitySet);
    const lineItem = this.dataFields(type, entity, "UI.lineItem").fields;
    const title = page?.title === undefined ? undefined : this.field(type, entity, page.title);
    const fields = [...(title === undefined ? [] : [title]), ...lineItem.filter((f) => f.property !== title?.property)].slice(0, card.type === "table" ? 4 : 3);
    const result: UiCard = {
      id: `card${index}`,
      type: card.type,
      set: card.entitySet,
      title: card.title,
      top: card.top ?? 5,
      fields: fields.length > 0 ? fields : type.keys.map((k) => this.field(type, entity, k)).filter((f): f is UiField => f !== undefined),
      navigable: page?.list !== undefined,
    };
    if (card.subtitle !== undefined) result.subtitle = card.subtitle;
    if (card.filter !== undefined) result.filter = card.filter;
    if (card.orderby !== undefined) result.orderby = card.orderby;
    if (card.type === "chart") {
      const charts = this.charts(type, entity);
      const chart = charts.find((c) => c.qualifier === card.chart) ?? (card.chart === undefined ? charts[0] : undefined);
      if (chart === undefined) return undefined;
      result.chart = chart;
    }
    if (card.type === "kpi") {
      const measure = card.measure === undefined ? undefined : this.field(type, entity, card.measure);
      result.kpi = {
        label: measure?.label ?? "Count",
        aggregation: card.aggregation ?? (measure === undefined ? "count" : "sum"),
        ...(measure === undefined ? {} : { property: measure.property }),
        ...(measure?.unit === undefined ? {} : { unit: measure.unit }),
      };
    }
    return result;
  }

  private sections(type: ODataEntityType, entity: EntityModel): UiSection[] {
    const all: AnnotationObject[] = [];
    for (const field of entity.fields) {
      for (const facet of getArray(field.annotations, "UI.facet") ?? []) {
        if (isObject(facet) && facet["hidden"] !== true && (str(facet["purpose"]) ?? "#STANDARD") === "#STANDARD") {
          all.push(facet);
        }
      }
    }
    const byPosition = (x: AnnotationObject, y: AnnotationObject): number => num(x["position"]) - num(y["position"]);
    const render = (facet: AnnotationObject, index: number): UiSection | undefined => {
      const kind = str(facet["type"]) ?? "#COLLECTION";
      const id = (str(facet["id"]) ?? `section${index}`).replace(/[^A-Za-z0-9_]/g, "_");
      const label = str(facet["label"]) ?? id;
      const qualifier = str(facet["targetqualifier"]);
      switch (kind) {
        case "#COLLECTION": {
          const sections = all
            .filter((f) => str(f["parentid"]) === str(facet["id"]))
            .sort(byPosition)
            .map(render)
            .filter((s): s is UiSection => s !== undefined);
          return { id, label, kind: "collection", sections };
        }
        case "#IDENTIFICATION_REFERENCE":
          return { id, label, kind: "form", fields: this.dataFields(type, entity, "UI.identification", qualifier).fields };
        case "#FIELDGROUP_REFERENCE":
          return { id, label, kind: "form", fields: this.dataFields(type, entity, "UI.fieldGroup", qualifier).fields };
        case "#LINEITEM_REFERENCE": {
          const element = str(facet["targetelement"]);
          const navigation = element === undefined ? undefined : type.navigations.find((n) => same(n.name, element));
          if (navigation === undefined) {
            return undefined;
          }
          const table = this.table(navigation.targetSet, navigation.name);
          if (table === undefined) {
            return undefined;
          }
          table.insertable = navigation.insertable;
          if (navigation.insertableDynamic) table.insertableDynamic = true;
          // D168: the keys the parent sets (the ON condition of the composition) are not asked
          const keys = table.createKeys?.filter((k) => !navigation.on.some((p) => same(p.target, k.property)));
          if (keys !== undefined && keys.length > 0) table.createKeys = keys;
          else delete table.createKeys;
          return { id, label, kind: "table", table };
        }
        default:
          return undefined;
      }
    };
    const top = all
      .filter((f) => str(f["parentid"]) === undefined)
      .sort(byPosition)
      .map(render)
      .filter((s): s is UiSection => s !== undefined);
    if (top.length > 0) {
      return top;
    }
    // no facets: one form with every property that is not hidden
    const fields = type.properties
      .filter((p) => getAnnotation(entity.fields.find((f) => f.name === p.name)?.annotations, "UI.hidden") !== true)
      .map((p) => this.field(type, entity, p.name))
      .filter((f): f is UiField => f !== undefined);
    return [{ ...GENERAL_SECTION, kind: "form", fields }];
  }
}

/** `ext/fragment/X` → the fragment `rapt.app.ext.fragment.X`, the module `rapt/app/ext/fragment/X` (D126). */
const fragmentName = (file: string): string => `rapt.app.${file.replace(/\//g, ".")}`;
const moduleName = (file: string): string => `rapt/app/${file}`;

function pageExtension(ext: UiPageExtensions): UiPageExtension {
  const result: UiPageExtension = {};
  if (ext.sections !== undefined) result.sections = ext.sections.map((s) => ({ key: s.key, title: s.title, fragment: fragmentName(s.template), ...(s.position === undefined ? {} : { position: s.position }) }));
  if (ext.columns !== undefined) result.columns = ext.columns.map((c) => ({ key: c.key, header: c.header, fragment: fragmentName(c.template), ...(c.width === undefined ? {} : { width: c.width }), ...(c.position === undefined ? {} : { position: c.position }) }));
  if (ext.actions !== undefined) {
    result.actions = ext.actions.map((a) => {
      const dot = a.press.lastIndexOf(".");
      return { key: a.key, text: a.text, module: moduleName(a.press.slice(0, dot)), method: a.press.slice(dot + 1), ...(a.requiresSelection === true ? { requiresSelection: true } : {}) };
    });
  }
  if (ext.controller !== undefined) result.controller = moduleName(ext.controller);
  return result;
}

export function buildUiLayout(model: Model): UiLayout {
  return new LayoutBuilder(model).build();
}

/** The tables of a section, those of its subsections included. */
function tablesIn(section: UiSection): UiTable[] {
  return section.kind === "table" ? [section.table] : section.kind === "collection" ? section.sections.flatMap(tablesIn) : [];
}
