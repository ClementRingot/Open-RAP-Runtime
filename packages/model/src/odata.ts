/**
 * The OData V4 view of a service, derived from the IR. The compiler renders it as CSDL
 * ($metadata) and the runtime serves requests with it: both must agree, hence one derivation.
 */

import { edmTypeOf, type AbapType, type EdmEnum, type EdmType } from "./abap-types.js";
import { getAnnotation, getBoolean } from "./annotations.js";
import { baseEntityOf, entitySetOfEntity, findEntity, findEntityBehavior, isCalculatedField, same } from "./lookup.js";
import { largeObjectOf, type MediaProperty } from "./media.js";
import type { ActionModel, EntityBehaviorModel, EntityModel, FieldCharacteristic, FieldModel, Model } from "./model.js";

export const SCHEMA_ALIAS = "SAP__self";
/** The parameter type of Share (collaborative draft, D59): the users to invite. */
export const DRAFT_USER_INPUT = "DraftAdministrativeUserInput";
export const CONTAINER_NAME = "Container";

export interface ODataProperty {
  name: string;
  /** The CDS element behind the property. */
  field: string;
  edm: EdmType;
  nullable: boolean;
  key: boolean;
  /** Static field control: readonly or managed numbering (Core.Computed). */
  computed: boolean;
  /** readonly : update (Core.Immutable). */
  immutable: boolean;
  /** readonly : create (D161): written on update only; no OData term says it. */
  updateOnly?: true;
  /** mandatory, mandatory : create or mandatory : update (D161). */
  mandatory: boolean;
  /** features : instance (Common.FieldControl through __FieldControl). */
  dynamic: boolean;
  /** A calculated element (D67): computed by the SQL views, ignored in request bodies. */
  calculated?: true;
  /** D133: an attachment (`@Semantics.largeObject`), of type Edm.Stream. */
  media?: MediaProperty;
}

export interface ODataNavigation {
  name: string;
  /** Entity type of the target, unqualified. */
  targetType: string;
  targetSet: string;
  targetEntity: string;
  kind: "composition" | "toParent" | "association";
  collection: boolean;
  nullable: boolean;
  partner?: string;
  /** Referential constraints (to-one side): property of this type → property of the target. */
  constraints: Array<{ property: string; referencedProperty: string }>;
  /** Join pairs: field of this entity → field of the target. */
  on: Array<{ source: string; target: string }>;
  /** Compositions: the parent may create children through this navigation. */
  insertable: boolean;
  /** Create by association under instance feature control (__CreateByAssociationControl/<nav>, D89). */
  insertableDynamic: boolean;
  /** SiblingEntity (D81): the ON pairs are the keys, and IsActiveEntity is the opposite one. */
  sibling?: true;
}

export interface ODataEntityType {
  name: string;
  /** Exposed CDS entity (projection or view entity). */
  entity: string;
  /** Base view entity carrying the behavior. */
  baseEntity: string;
  keys: string[];
  properties: ODataProperty[];
  navigations: ODataNavigation[];
  /** Property holding the ETag (etag master). */
  etag?: string;
  /**
   * `etag dependent by _Assoc` (D32): the ETag is the one of the master instance, reached by these
   * navigations (to-one), and its property.
   */
  etagPath?: { navigations: string[]; property: string };
  /** Feature control of update/delete (instance or global): __EntityControl. */
  entityControl?: { updatable: boolean; deletable: boolean };
  /** Actions under instance feature control (`__OperationControl`), `Edit` of a draft root (D89). */
  operationControl: string[];
  /** Compositions whose creation is under instance feature control (`__CreateByAssociationControl`, D89). */
  createByAssociationControl: string[];
  /** Fields under instance feature control. */
  fieldControl: string[];
  /** The state messages (D81): the property SAP__Messages, annotated Common.Messages; every entity type of a BO since D94. */
  stateMessages?: true;
  /** D108: the recursive hierarchy of `@OData.hierarchy.recursiveHierarchy`. */
  recursiveHierarchy?: ODataRecursiveHierarchy;
}

/**
 * D108: an OData recursive hierarchy (Aggregation.RecursiveHierarchy and Hierarchy.RecursiveHierarchy
 * of the same qualifier, the CDS hierarchy): the node property, the navigation to the parent, and
 * the SQL view of the CDS hierarchy, whose rows give the preorder ("$path") of the nodes ("$node").
 */
export interface ODataRecursiveHierarchy {
  qualifier: string;
  hierarchy: string;
  view: string;
  nodeProperty: string;
  parentNavigation: string;
  /** D118: the copy action of the `instance hierarchy` of the behavior (Hierarchy.RecursiveHierarchyActions/CopyAction). */
  copyAction?: string;
}

/** D108: the properties of Hierarchy.RecursiveHierarchy that OpenUI5 needs, computed per request. */
export const HIERARCHY_PROPERTIES = [
  { name: "LimitedDescendantCount", edm: { type: "Edm.Int64" } as EdmType },
  { name: "DistanceFromRoot", edm: { type: "Edm.Int64" } as EdmType },
  { name: "DrillState", edm: { type: "Edm.String" } as EdmType },
  { name: "LimitedRank", edm: { type: "Edm.Int64" } as EdmType },
] as const;

/** D108: the CDS hierarchy named by `@OData.hierarchy.recursiveHierarchy: [{ entity.name: … }]`. */
export function recursiveHierarchyName(entity: EntityModel): string | undefined {
  const value = getAnnotation(entity.annotations, "OData.hierarchy.recursiveHierarchy");
  const first = Array.isArray(value) ? value[0] : undefined;
  const target = typeof first === "object" && first !== null && !Array.isArray(first) ? (first as Record<string, unknown>)["entity"] : undefined;
  const name = typeof target === "object" && target !== null && !Array.isArray(target) ? (target as Record<string, unknown>)["name"] : undefined;
  return typeof name === "string" ? name : undefined;
}

/**
 * D108: the recursive hierarchy of an exposed entity, or why it cannot be one: the CDS hierarchy
 * (without parameters, one pair in its ON condition), the element of the entity holding the node
 * (the node element of the hierarchy association) and its to-one self association to the parent.
 */
export function recursiveHierarchyOf(model: Model, entity: EntityModel): { hierarchy: Omit<ODataRecursiveHierarchy, "parentNavigation"> & { parentAssociation: string } } | { error: string; code: "CDS002" | "CDS004" | "CDS022" } | undefined {
  const name = recursiveHierarchyName(entity);
  if (name === undefined) return undefined;
  const target = findEntity(model, name);
  if (target === undefined) return { code: "CDS004", error: `@OData.hierarchy.recursiveHierarchy: unknown CDS hierarchy ${name}` };
  if (target.hierarchy === undefined) return { code: "CDS022", error: `@OData.hierarchy.recursiveHierarchy: ${target.name} is not a CDS hierarchy` };
  if ((target.parameters?.length ?? 0) > 0) return { code: "CDS002", error: `@OData.hierarchy.recursiveHierarchy: a hierarchy with parameters (${target.name}) is not supported yet` };
  const pair = target.hierarchy.parent.length === 1 ? target.hierarchy.parent[0] : undefined;
  if (pair === undefined) return { code: "CDS002", error: `@OData.hierarchy.recursiveHierarchy: a hierarchy association comparing several elements (${target.hierarchy.association}) is not supported yet` };
  const fieldOf = (element: string): FieldModel | undefined => entity.fields.find((f) => same(f.name, element)) ?? entity.fields.find((f) => same(f.baseField ?? "", element));
  const node = fieldOf(pair.node);
  const child = fieldOf(pair.child);
  if (node === undefined || child === undefined) {
    return { code: "CDS022", error: `@OData.hierarchy.recursiveHierarchy: ${entity.name} needs the elements ${pair.node} and ${pair.child} of the hierarchy ${target.name}` };
  }
  const parent =
    entity.associations.find((a) => same(a.target, entity.name) && a.cardinality.max === 1 && a.on.length === 1 && same(a.on[0]?.source ?? "", child.name) && same(a.on[0]?.target ?? "", node.name)) ??
    entity.associations.find((a) => same(a.name, target.hierarchy?.association ?? "") && same(a.target, entity.name));
  if (parent === undefined) {
    return { code: "CDS022", error: `@OData.hierarchy.recursiveHierarchy: ${entity.name} needs a to-one association to itself on ${child.name} = ${node.name} (the parent of a node)` };
  }
  return { hierarchy: { qualifier: target.name.replace(/[^A-Za-z0-9_]/g, "_"), hierarchy: target.name, view: target.sqlView ?? "", nodeProperty: node.name, parentAssociation: parent.name } };
}

export interface ODataEntitySet {
  name: string;
  entityType: string;
  entity: string;
  insertable: boolean;
  updatable: boolean;
  deletable: boolean;
  searchable: boolean;
  /** Search fields (@Search.defaultSearchElement). */
  searchFields: string[];
  /** Exposed implicitly as a value help (D44). */
  valueHelp?: true;
  /** An entity set of a draft BO (D54); `collaborative`: with collaborative draft (D59). */
  draft?: { root: boolean; collaborative?: true };
  /** DraftAdministrativeData (D54). */
  draftAdministrativeData?: true;
  /**
   * D107: a parameterized view: the entity set is of the type of its parameters (`type`, keys:
   * the parameters), the results are reached by `Set(p=…)/Set`.
   */
  parameters?: { type: string; properties: ODataProperty[] };
}

export interface ODataParameter {
  name: string;
  edm: EdmType;
  nullable: boolean;
  /** A complex type of the service instead of `edm` (Share: Users, D59). */
  complexType?: string;
  collection?: boolean;
}

export interface ODataOperation {
  name: string;
  kind: "action" | "function";
  /** Entity type the operation is bound to. */
  boundType: string;
  /** Static operations are bound to the collection. */
  collectionBound: boolean;
  parameters: ODataParameter[];
  returnType?: { type: string; entityType: boolean; collection: boolean; nullable: boolean };
  /** Base entity and action of the behavior. */
  behaviorEntity: string;
  action: string;
  factory: boolean;
  /** features : instance or global (instance actions) → Core.OperationAvailable through __OperationControl. */
  dynamic: boolean;
  /** Edit, Activate, Prepare, Resume, Discard of a draft root (D54): run by the runtime. */
  draft?: true;
}

export interface ODataComplexType {
  name: string;
  properties: ODataParameter[];
}

export interface ODataService {
  namespace: string;
  alias: typeof SCHEMA_ALIAS;
  container: typeof CONTAINER_NAME;
  entityTypes: ODataEntityType[];
  entitySets: ODataEntitySet[];
  operations: ODataOperation[];
  complexTypes: ODataComplexType[];
  /** Enhanced mode (D55): the enumeration types of the CDS enumerated types of the properties. */
  enumTypes: EdmEnum[];
}

const NULLABLE_TYPES = new Set(["Edm.Date", "Edm.TimeOfDay", "Edm.DateTimeOffset", "Edm.Guid", "Edm.Binary"]);

export function isNullableType(edm: EdmType): boolean {
  return NULLABLE_TYPES.has(edm.type);
}

/** Behavior of an exposed entity: its projection BDEF (if any) and the managed base. */
export interface ExposedBehavior {
  projection?: EntityBehaviorModel;
  base?: EntityBehaviorModel;
  baseEntity: EntityModel;
}

export function exposedBehavior(model: Model, entity: EntityModel): ExposedBehavior {
  const own = findEntityBehavior(model, entity.name);
  const baseEntity = baseEntityOf(model, entity);
  const base = findEntityBehavior(model, baseEntity.name);
  const result: ExposedBehavior = { baseEntity };
  if (own?.behavior.implementationType === "projection") {
    result.projection = own.entity;
  }
  if (base?.behavior.implementationType === "managed") {
    result.base = base.entity;
  }
  return result;
}

/** Field characteristics of a field, from the base BDEF and the projection BDEF. */
export function characteristicsOf(model: Model, entity: EntityModel, field: FieldModel): FieldCharacteristic[] {
  const behavior = exposedBehavior(model, entity);
  const baseField = baseFieldName(model, entity, field);
  const fromBase = behavior.base === undefined || baseField === undefined ? [] : (behavior.base.fieldCharacteristics[baseField] ?? []);
  const fromProjection = behavior.projection?.fieldCharacteristics[field.name] ?? [];
  // a calculated element (D67) is computed by the view: read-only
  const calculated: FieldCharacteristic[] = isCalculatedField(model, entity, field) ? ["readonly"] : [];
  return [...new Set([...fromBase, ...fromProjection, ...calculated])];
}

function baseFieldName(model: Model, entity: EntityModel, field: FieldModel): string | undefined {
  let currentEntity: EntityModel | undefined = entity;
  let current: string | undefined = field.name;
  while (currentEntity !== undefined && currentEntity.kind === "projection" && current !== undefined) {
    const f: FieldModel | undefined = currentEntity.fields.find((x) => same(x.name, current as string));
    if (f?.expression !== undefined) {
      return undefined; // an expression of the projection (D67): no base field
    }
    current = f?.baseField ?? f?.name;
    currentEntity = currentEntity.source === undefined ? undefined : findEntity(model, currentEntity.source);
  }
  return current;
}

/** Name under which a projection exposes an element of its base entity. */
export function projectedFieldName(model: Model, entity: EntityModel, baseField: string): string | undefined {
  return entity.fields.find((f) => same(baseFieldName(model, entity, f) ?? "", baseField))?.name;
}

/**
 * The ETag of an `etag dependent by _Assoc` entity (D32): the navigations of the exposed entities
 * that project the `by` associations, up to an `etag master`, and the master's ETag property.
 * Undefined when a projection does not expose an association or the ETag of the master.
 */
export function dependentEtagPath(model: Model, entity: EntityModel): { navigations: string[]; property: string } | undefined {
  const navigations: string[] = [];
  let current: EntityModel | undefined = entity;
  for (let depth = 0; depth < 10 && current !== undefined; depth++) {
    const behavior = exposedBehavior(model, current);
    const etag = behavior.base?.etag;
    if (etag === undefined || (behavior.projection !== undefined && !behavior.projection.useEtag)) {
      return undefined;
    }
    if (etag.kind === "master") {
      const property = projectedFieldName(model, current, etag.field);
      return property === undefined || navigations.length === 0 ? undefined : { navigations, property };
    }
    const association = current.associations.find((a) => same(a.baseAssociation ?? a.name, etag.by)) ?? current.associations.find((a) => same(a.name, etag.by));
    const collection = association === undefined || association.cardinality.max === "*" || association.cardinality.max > 1;
    if (association === undefined || collection || !model.service.entitySets.some((s) => same(s.entity, association.target))) {
      return undefined;
    }
    navigations.push(association.name);
    current = findEntity(model, association.target);
  }
  return undefined;
}

/**
 * Whether the authorization handlers of the BO decide on the instances of an entity: an
 * authorization master with a global or instance handler, or an entity dependent on one (D36).
 */
function authorizationControlled(model: Model, behavior: ExposedBehavior): boolean {
  const base = behavior.base;
  if (base?.authorization === undefined) {
    return false;
  }
  const handlers = (e: EntityBehaviorModel): boolean => e.authorization?.kind === "master" && (e.globalAuthorizationHandler !== undefined || e.instanceAuthorizationHandler !== undefined);
  if (base.authorization.kind === "master") {
    return handlers(base);
  }
  const bdef = model.behaviors.find((b) => b.entities.includes(base));
  return bdef?.entities.some(handlers) ?? false;
}

function publicOperation(behavior: ExposedBehavior, kind: "create" | "update" | "delete"): boolean {
  const base = behavior.base?.operations.find((o) => o.kind === kind && !o.internal);
  if (base === undefined) {
    return false;
  }
  return behavior.projection === undefined ? true : behavior.projection.operations.some((o) => o.kind === kind);
}

function exposedActions(behavior: ExposedBehavior): ActionModel[] {
  const base = behavior.base?.actions.filter((a) => !a.internal) ?? [];
  if (behavior.projection === undefined) {
    return base;
  }
  return base.filter((a) => behavior.projection?.actions.some((p) => same(p.name, a.name)));
}

/**
 * The OData enumeration type of a CDS enumerated type (D55): members named after the constants,
 * valued by the base value when it is an integer, else by position.
 */
export function edmEnumOf(model: Model, name: string): EdmEnum | undefined {
  const enumType = model.enumTypes?.find((e) => same(e.name, name));
  if (enumType === undefined) {
    return undefined;
  }
  const integral = ["int1", "int2", "int4"].includes(enumType.base.kind);
  const underlyingType = enumType.base.kind === "int1" ? "Edm.Byte" : enumType.base.kind === "int2" ? "Edm.Int16" : "Edm.Int32";
  return {
    name: enumType.name.replace(/\//g, ""),
    underlyingType,
    members: enumType.values.map((v, i) => ({
      name: v.name,
      value: integral ? Number(v.value) : i,
      base: v.value,
      ...(v.label === undefined ? {} : { label: v.label }),
    })),
  };
}

/** The Edm type of a field: its base type, with its enumeration type in enhanced mode (D55). */
export function edmTypeOfField(model: Model, type: AbapType): EdmType {
  const edm = edmTypeOf(type);
  if (type.enumType !== undefined && model.mode === "enhanced") {
    const enumeration = edmEnumOf(model, type.enumType);
    if (enumeration !== undefined) {
      edm.enum = enumeration;
    }
  }
  return edm;
}

export function buildODataService(model: Model): ODataService {
  const service: ODataService = {
    namespace: model.service.namespace,
    alias: SCHEMA_ALIAS,
    container: CONTAINER_NAME,
    entityTypes: [],
    entitySets: [],
    operations: [],
    complexTypes: [],
    enumTypes: [],
  };
  const typeOfSet = (setName: string): string => `${setName}Type`;
  const complexTypes = new Map<string, EntityModel>();

  for (const set of model.service.entitySets) {
    const entity = findEntity(model, set.entity);
    if (entity === undefined) {
      continue;
    }
    const behavior = exposedBehavior(model, entity);
    const typeName = typeOfSet(set.name);
    const properties: ODataProperty[] = [];
    for (const field of entity.fields) {
      const characteristics = characteristicsOf(model, entity, field);
      if (characteristics.includes("suppress") || field.internal === true) {
        continue;
      }
      // @Consumption.hidden: not exposed (D57), unless a key or an element of an association
      if (getAnnotation(field.annotations, "Consumption.hidden") === true && !field.key && !entity.associations.some((a) => a.on.some((p) => same(p.source, field.name)))) {
        continue;
      }
      // D133: a large object is a stream, read and written at its own URL
      const declared = field.type.kind === "rawstring" ? largeObjectOf(field.annotations) : undefined;
      // (the elements of the MIME type and of the file name, as the entity names them)
      const elementName = (name: string | undefined): string | undefined => (name === undefined ? undefined : entity.fields.find((f) => same(f.name, name))?.name);
      const media: MediaProperty | undefined =
        declared === undefined
          ? undefined
          : (({ mimeType, fileName, ...rest }) => ({ ...rest, ...(elementName(mimeType) === undefined ? {} : { mimeType: elementName(mimeType) as string }), ...(elementName(fileName) === undefined ? {} : { fileName: elementName(fileName) as string }) }))(declared);
      const edm: EdmType = media !== undefined ? { type: "Edm.Stream" } : edmTypeOfField(model, field.type);
      properties.push({
        name: field.name,
        field: field.name,
        edm,
        // D92: a UUID is not nullable on SAP BTP (its initial value), the draft UUID of an active instance is
        nullable: field.key ? false : edm.type === "Edm.Guid" ? field.draft === true : isNullableType(edm),
        key: field.key,
        computed: field.draft === true || characteristics.includes("readonly") || characteristics.includes("numberingManaged"),
        immutable: characteristics.includes("readonlyUpdate"),
        ...(characteristics.includes("readonlyCreate") ? { updateOnly: true as const } : {}),
        // D161: mandatory : update is a hint like mandatory : create (to confirm on SAP BAIP, round 3)
        mandatory: characteristics.includes("mandatory") || characteristics.includes("mandatoryCreate") || characteristics.includes("mandatoryUpdate"),
        dynamic: model.service.webApi !== true && characteristics.includes("featuresInstance"),
        ...(isCalculatedField(model, entity, field) ? { calculated: true as const } : {}),
        ...(media === undefined ? {} : { media }),
      });
    }
    const entityType: ODataEntityType = {
      name: typeName,
      entity: entity.name,
      baseEntity: behavior.baseEntity.name,
      keys: entity.fields.filter((f) => f.key).map((f) => f.name),
      properties,
      navigations: [],
      operationControl: [],
      createByAssociationControl: [],
      // a Web API (D60) does not expose the feature control
      fieldControl: model.service.webApi === true ? [] : properties.filter((p) => p.dynamic).map((p) => p.name),
      // the state messages of a draft (D81), in a service with a UI
      // D94: every entity type of a business object, draft or not, in a service with a UI (as on SAP BTP)
      ...((behavior.base !== undefined || (entity.draft !== undefined && !("admin" in entity.draft))) && !(entity.draft !== undefined && "admin" in entity.draft) && model.service.webApi !== true ? { stateMessages: true as const } : {}),
    };
    const etag = behavior.base?.etag;
    const etagAllowed = behavior.projection === undefined || behavior.projection.useEtag;
    if (etag?.kind === "master" && etagAllowed) {
      const projected = projectedFieldName(model, entity, etag.field);
      if (projected !== undefined) {
        entityType.etag = projected;
      }
    } else if (etag?.kind === "dependent" && etagAllowed) {
      const path = dependentEtagPath(model, entity);
      if (path !== undefined) {
        entityType.etagPath = path;
      }
    }
    // instance and global feature control are both consumer hints of the instances (RAP), and so
    // are the authorizations of the user (D36)
    const authorized = authorizationControlled(model, behavior);
    const updateDynamic = (behavior.base?.operations.some((o) => o.kind === "update" && o.features !== undefined) ?? false) || (authorized && publicOperation(behavior, "update"));
    const deleteDynamic = (behavior.base?.operations.some((o) => o.kind === "delete" && o.features !== undefined) ?? false) || (authorized && publicOperation(behavior, "delete"));
    if ((updateDynamic || deleteDynamic) && model.service.webApi !== true) {
      entityType.entityControl = { updatable: updateDynamic, deletable: deleteDynamic };
    }
    for (const association of entity.associations) {
      const targetSet = entitySetOfEntity(model, association.target);
      if (targetSet === undefined) {
        continue;
      }
      const target = findEntity(model, association.target);
      const collection = association.cardinality.max === "*" || association.cardinality.max > 1;
      const partner = target?.associations.find(
        (a) =>
          same(a.target, entity.name) &&
          ((association.kind === "composition" && a.kind === "toParent") || (association.kind === "toParent" && a.kind === "composition")),
      );
      const baseName = association.baseAssociation ?? association.name;
      const baseAssociation = behavior.base?.associations.find((a) => same(a.name, baseName));
      const projectedAssociation = behavior.projection?.associations.find((a) => same(a.name, association.name));
      const insertable =
        association.kind === "composition" &&
        baseAssociation?.create === true &&
        !baseAssociation.createInternal &&
        (behavior.projection === undefined || projectedAssociation?.create === true);
      const navigation: ODataNavigation = {
        name: association.name,
        targetType: typeOfSet(targetSet.name),
        targetSet: targetSet.name,
        targetEntity: association.target,
        kind: association.kind,
        collection,
        nullable: !collection && association.cardinality.min === 0,
        constraints: association.kind === "toParent" ? association.on.map((p) => ({ property: p.source, referencedProperty: p.target })) : [],
        on: association.on,
        insertable,
        insertableDynamic: model.service.webApi !== true && insertable && (baseAssociation?.createFeatures === "instance" || authorized),
      };
      if (partner !== undefined) {
        navigation.partner = partner.name;
      }
      if (association.sibling === true) {
        navigation.sibling = true;
      }
      entityType.navigations.push(navigation);
      if (navigation.insertableDynamic && model.service.webApi !== true) {
        entityType.createByAssociationControl.push(navigation.name);
      }
    }
    // D108: the recursive hierarchy, through the navigation to the parent
    const recursive = model.service.webApi === true ? undefined : recursiveHierarchyOf(model, entity);
    if (recursive !== undefined && "hierarchy" in recursive && entityType.navigations.some((n) => n.name === recursive.hierarchy.parentAssociation)) {
      const { parentAssociation, ...rest } = recursive.hierarchy;
      entityType.recursiveHierarchy = { ...rest, parentNavigation: parentAssociation };
      // D118: the copy action of the instance hierarchy, when the service exposes it
      const copy = exposedActions(behavior).find((a) => a.copy === true);
      if (copy !== undefined) {
        entityType.recursiveHierarchy.copyAction = copy.name;
      }
    }
    for (const action of exposedActions(behavior)) {
      const operation: ODataOperation = {
        name: action.name,
        kind: action.kind,
        boundType: typeName,
        collectionBound: action.static,
        parameters: [],
        behaviorEntity: behavior.baseEntity.name,
        action: action.name,
        factory: action.factory,
        dynamic: model.service.webApi !== true && (action.features === "instance" || (action.features === "global" && !action.static) || (authorized && !action.static)),
      };
      if (action.parameter !== undefined && action.parameter.toLowerCase() !== "$self") {
        const parameterEntity = findEntity(model, action.parameter);
        for (const field of parameterEntity?.fields ?? []) {
          const edm = edmTypeOfField(model, field.type);
          operation.parameters.push({ name: field.name, edm, nullable: isNullableType(edm) });
        }
      }
      if (action.factory) {
        operation.returnType = { type: typeName, entityType: true, collection: false, nullable: false };
      } else if (action.result !== undefined) {
        const many = action.result.cardinality.max === "*" || action.result.cardinality.max > 1;
        if (action.result.entity === "$self") {
          operation.returnType = { type: typeName, entityType: true, collection: many, nullable: !many && action.result.cardinality.min === 0 };
        } else {
          const resultSet = entitySetOfEntity(model, action.result.entity);
          const resultEntity = findEntity(model, action.result.entity);
          if (resultSet !== undefined) {
            operation.returnType = { type: typeOfSet(resultSet.name), entityType: true, collection: many, nullable: !many && action.result.cardinality.min === 0 };
          } else if (resultEntity !== undefined) {
            complexTypes.set(resultEntity.name.toUpperCase(), resultEntity);
            operation.returnType = { type: complexTypeName(resultEntity), entityType: false, collection: many, nullable: !many && action.result.cardinality.min === 0 };
          }
        }
      }
      if (operation.dynamic && model.service.webApi !== true) {
        entityType.operationControl.push(action.name);
      }
      service.operations.push(operation);
    }
    // draft (D54): the actions of the draft of a root entity
    const draft = entity.draft !== undefined && !("admin" in entity.draft) ? entity.draft : undefined;
    if (draft?.root === true) {
      const self = { type: typeName, entityType: true, collection: false, nullable: false };
      const draftOperation = (name: string, returnType: ODataOperation["returnType"], parameters: ODataParameter[] = []): ODataOperation => ({
        name,
        kind: "action",
        boundType: typeName,
        collectionBound: false,
        parameters,
        behaviorEntity: behavior.baseEntity.name,
        action: name,
        factory: false,
        dynamic: false,
        draft: true,
        ...(returnType === undefined ? {} : { returnType }),
      });
      // D89: Edit follows the update of the instance (feature control, authorization), as on SAP
      const edit = draftOperation("Edit", self, [{ name: "PreserveChanges", edm: { type: "Edm.Boolean" }, nullable: false }]);
      // D168: and the feature control of Edit itself, when declared
      if (entityType.entityControl?.updatable === true || behavior.base?.draftEdit?.features !== undefined) {
        edit.dynamic = true;
        entityType.operationControl.push("Edit");
      }
      service.operations.push(
        edit,
        draftOperation("Activate", self),
        // D92: as on SAP BTP, Prepare and Resume return nothing (204)
        draftOperation("Prepare", undefined),
        draftOperation("Resume", undefined),
        draftOperation("Discard", undefined),
      );
      if (draft.collaborative === true) {
        // collaborative draft (D59): Share invites users to the draft
        service.operations.push(
          draftOperation("Share", undefined, [
            { name: "Users", edm: { type: "Edm.String" }, nullable: false, complexType: DRAFT_USER_INPUT, collection: true },
            { name: "ShareAll", edm: { type: "Edm.Boolean" }, nullable: true },
          ]),
        );
        if (!service.complexTypes.some((c) => c.name === DRAFT_USER_INPUT)) {
          service.complexTypes.push({
            name: DRAFT_USER_INPUT,
            properties: [
              { name: "UserID", edm: { type: "Edm.String", maxLength: 12 }, nullable: false },
              { name: "UserAccessRole", edm: { type: "Edm.String", maxLength: 1 }, nullable: true },
            ],
          });
        }
      }
    }
    service.entityTypes.push(entityType);
    service.entitySets.push({
      name: set.name,
      entityType: typeName,
      entity: entity.name,
      insertable: entity.root && publicOperation(behavior, "create"),
      updatable: publicOperation(behavior, "update"),
      deletable: publicOperation(behavior, "delete"),
      searchable: getBoolean(entity.annotations, "Search.searchable") === true,
      searchFields: entity.fields.filter((f) => getBoolean(f.annotations, "Search.defaultSearchElement") === true).map((f) => f.name),
      ...(draft === undefined ? {} : { draft: { root: draft.root, ...(draft.collaborative === true ? { collaborative: true as const } : {}) } }),
      ...(set.draftAdministrativeData === true ? { draftAdministrativeData: true as const } : {}),
      ...(set.valueHelp === true ? { valueHelp: true as const } : {}),
      ...(entity.parameters === undefined || entity.parameters.length === 0
        ? {}
        : {
            parameters: {
              type: `${typeName.replace(/Type$/, "")}Parameters`,
              properties: entity.parameters.map((p): ODataProperty => ({ name: p.name, field: p.name, edm: edmTypeOfField(model, p.type), nullable: false, key: true, computed: false, immutable: false, mandatory: p.systemField === undefined, dynamic: false })),
            },
          }),
    });
  }
  for (const entity of complexTypes.values()) {
    service.complexTypes.push({
      name: complexTypeName(entity),
      properties: entity.fields.map((f) => {
        const edm = edmTypeOfField(model, f.type);
        return { name: f.name, edm, nullable: isNullableType(edm) };
      }),
    });
  }
  // the enumeration types the properties and parameters use
  const enums = new Map<string, EdmEnum>();
  const collect = (edm: EdmType): void => {
    if (edm.enum !== undefined) enums.set(edm.enum.name, edm.enum);
  };
  service.entityTypes.forEach((t) => t.properties.forEach((p) => collect(p.edm)));
  service.operations.forEach((o) => o.parameters.forEach((p) => collect(p.edm)));
  service.complexTypes.forEach((t) => t.properties.forEach((p) => collect(p.edm)));
  service.enumTypes = [...enums.values()].sort((a, b) => a.name.localeCompare(b.name));
  return service;
}

export function complexTypeName(entity: EntityModel): string {
  return `${entity.name.replace(/\//g, "")}Type`;
}

export function operationControlTypeName(entityType: ODataEntityType): string {
  return `${entityType.name.replace(/Type$/, "")}OperationControl`;
}

export function createByAssociationControlTypeName(entityType: ODataEntityType): string {
  return `${entityType.name.replace(/Type$/, "")}CbAControl`;
}

export function fieldControlTypeName(entityType: ODataEntityType): string {
  return `${entityType.name.replace(/Type$/, "")}FieldControl`;
}

/** Virtual properties of instance feature control. */
export const ENTITY_CONTROL = "__EntityControl";
/** The state messages of an instance (D81), a collection of the complex type SAP__Message. */
export const STATE_MESSAGES = "SAP__Messages";
export const STATE_MESSAGE_TYPE = "SAP__Message";
export const OPERATION_CONTROL = "__OperationControl";
/** The creation by association under instance feature control (D89), as on SAP BTP. */
export const CREATE_BY_ASSOCIATION_CONTROL = "__CreateByAssociationControl";
export const FIELD_CONTROL = "__FieldControl";
