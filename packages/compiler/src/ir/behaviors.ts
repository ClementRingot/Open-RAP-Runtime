/** BDEF AST → IR behavior, with the checks against the CDS entities and the dictionary. */

import {
  findAssociation,
  findField,
  same,
  type ActionModel,
  type BehaviorAssociationModel,
  type BehaviorModel,
  type ChangeDocumentLogging,
  type ChangeDocumentsModel,
  type DeterminationModel,
  type EntityBehaviorModel,
  type EntityModel,
  type EventModel,
  type ProjectMode,
  type FeatureControl,
  type FieldCharacteristic,
  type OperationModel,
  type SideEffectModel,
  type TriggerModel,
  type ValidationModel,
} from "@open-rap/model";
import type { BdefAst, BehaviorAst, BodyItemAst, Loc, OperationOptionAst, TriggerAst } from "../bdef/ast.js";
import type { Diagnostics } from "../diagnostics.js";
import type { SourceFile } from "../input/project.js";
import type { Dictionary } from "./dictionary.js";

const FIELD_CHARACTERISTICS: Record<string, FieldCharacteristic> = {
  readonly: "readonly",
  // D161: readonly : create and mandatory : update, ABAP 9.19 (SAP BAIP 2605)
  "readonly:create": "readonlyCreate",
  "readonly:update": "readonlyUpdate",
  mandatory: "mandatory",
  "mandatory:create": "mandatoryCreate",
  "mandatory:update": "mandatoryUpdate",
  "numbering:managed": "numberingManaged",
  "features:instance": "featuresInstance",
  suppress: "suppress",
};

/** The actions of a draft BO, provided by the runtime (D54). */
export const DRAFT_ACTIONS = new Set(["edit", "activate", "discard", "resume", "prepare", "share"]);

/** D228: where a projection BDEF characterizes a field, checked once its base is known. */
export const projectionCharacteristics = new WeakMap<EntityBehaviorModel, Map<string, { file: string; line: number; column: number }>>();

export interface BehaviorContext {
  diagnostics: Diagnostics;
  dictionary: Dictionary;
  entity: (name: string) => EntityModel | undefined;
  /** The mode of the project (D45): some constructions are Open RAP Runtime extensions. */
  mode?: ProjectMode;
}

export function buildBehavior(name: string, ast: BdefAst, file: SourceFile, ctx: BehaviorContext): BehaviorModel | undefined {
  const at = (loc: Loc): { file: string; line: number; column: number } => ({ file: file.path, line: loc.line, column: loc.column });
  const { diagnostics } = ctx;
  const implementation = ast.headers.find((h) => h.kind === "implementation");
  if (implementation === undefined || implementation.kind !== "implementation") {
    diagnostics.error("BDEF010", "missing implementation type (managed, projection or interface)", { file: file.path, line: 1, column: 1 });
    return undefined;
  }
  if (implementation.type !== "managed" && implementation.type !== "projection" && implementation.type !== "interface") {
    diagnostics.error("BDEF002", `implementation type ${implementation.type} is not supported (managed, projection and interface only)`, at(implementation.loc));
    return undefined;
  }
  const behavior: BehaviorModel = {
    name: name.toUpperCase(),
    implementationType: implementation.type,
    privilegedMode: false,
    entities: [],
    src: at(implementation.loc),
  };
  if (implementation.className !== undefined) {
    behavior.implementationClass = implementation.className.text.toUpperCase();
  }
  if (implementation.saving !== undefined) {
    if (implementation.type !== "managed") {
      diagnostics.error("BDEF012", `with ${implementation.saving.variant} save is only possible in a managed BDEF`, at(implementation.loc));
    } else {
      behavior.saving = { kind: implementation.saving.variant, fullData: implementation.saving.fullData };
    }
  }
  for (const header of ast.headers) {
    switch (header.kind) {
      case "implementation":
        break;
      case "strict":
        behavior.strict = header.version;
        break;
      case "withDraft":
        behavior.draft = true;
        if (header.collaborative === true) {
          // with collaborative draft: several users edit the draft, invited by Share (D59)
          behavior.collaborativeDraft = true;
        }
        break;
      case "privilegedMode":
        behavior.privilegedMode = true;
        break;
      case "use":
        if (header.what.includes("draft")) {
          behavior.draft = true;
        } else if (header.what === "side effects" && behavior.implementationType === "projection") {
          // the side effects of the base BDEF, exposed by the projection as on SAP (D86)
          behavior.useSideEffects = true;
        } else {
          diagnostics.warning("BDEF003", `use ${header.what} is ignored`, at(header.loc));
        }
        break;
      case "foreignEntity":
        diagnostics.warning("BDEF003", `foreign entity ${header.name.text} is ignored`, at(header.loc));
        break;
      case "unknown":
        diagnostics.warning("BDEF003", `unknown BDEF header statement ignored: ${header.text}`, at(header.loc));
        break;
    }
  }
  for (const other of ast.others) {
    diagnostics.warning("BDEF003", `statement ignored: ${other.text}`, at(other.loc));
  }
  for (const definition of ast.behaviors) {
    const entityBehavior = buildEntityBehavior(behavior, definition, at, ctx);
    if (entityBehavior !== undefined) {
      behavior.entities.push(entityBehavior);
    }
  }
  checkChangeDocuments(behavior, ctx);
  if (behavior.implementationType === "managed" && behavior.implementationClass === undefined && behavior.entities.every((e) => e.implementationClass === undefined)) {
    const needsCode = behavior.entities.some((e) => e.determinations.length + e.validations.length + e.actions.length > 0);
    if (needsCode) {
      diagnostics.error("BDEF011", "a behavior pool is required (implementation in class … unique) for determinations, validations and actions", at(implementation.loc));
    }
  }
  return behavior;
}

function buildEntityBehavior(
  behavior: BehaviorModel,
  ast: BehaviorAst,
  at: (loc: Loc) => { file: string; line: number; column: number },
  ctx: BehaviorContext,
): EntityBehaviorModel | undefined {
  const { diagnostics } = ctx;
  const entity = ctx.entity(ast.entity.text);
  if (entity === undefined) {
    diagnostics.error("BDEF004", `unknown CDS entity ${ast.entity.text}`, at(ast.entity.loc));
    return undefined;
  }
  // a projection or a BO interface (D160): both reuse the behavior of their base with use
  const isProjection = behavior.implementationType !== "managed";
  const model: EntityBehaviorModel = {
    entity: entity.name,
    alias: ast.alias?.text ?? entity.name,
    root: entity.root,
    earlyNumbering: false,
    operations: [],
    associations: [],
    fieldCharacteristics: {},
    determinations: [],
    validations: [],
    actions: [],
    sideEffects: [],
    useEtag: false,
    precheckHandlers: {},
    src: at(ast.loc),
  };
  const checkField = (name: string, loc: Loc, what: string): string | undefined => {
    const field = findField(entity, name);
    if (field === undefined) {
      diagnostics.error("BDEF005", `${what}: ${entity.name} has no element ${name}`, at(loc));
      return undefined;
    }
    return field.name;
  };
  const checkAssociation = (name: string, loc: Loc, what: string): string | undefined => {
    const association = findAssociation(entity, name);
    if (association === undefined) {
      diagnostics.error("BDEF006", `${what}: ${entity.name} has no association ${name}`, at(loc));
      return undefined;
    }
    return association.name;
  };

  for (const option of ast.options) {
    switch (option.kind) {
      case "persistentTable":
        if (isProjection) {
          diagnostics.error("BDEF012", "a projection BDEF has no persistent table", at(option.loc));
        } else if (!ctx.dictionary.hasTable(option.table.text)) {
          diagnostics.error("BDEF007", `unknown persistent table ${option.table.text}`, at(option.table.loc));
        } else {
          model.persistentTable = option.table.text.toLowerCase();
        }
        break;
      case "lockMaster":
        if (option.unmanaged) {
          diagnostics.error("BDEF002", "lock master unmanaged is not supported", at(option.loc));
        }
        model.lock = { kind: "master" };
        break;
      case "lockDependent": {
        const by = option.by === undefined ? parentAssociation(entity) : checkAssociation(option.by.text, option.by.loc, "lock dependent");
        if (by !== undefined) {
          model.lock = { kind: "dependent", by };
        }
        break;
      }
      case "authorizationMaster": {
        const values = option.values.map((v) => v.toLowerCase());
        if (values.includes("none")) {
          break;
        }
        model.authorization = { kind: "master", global: values.includes("global"), instance: values.includes("instance") };
        for (const v of values.filter((x) => !["global", "instance"].includes(x))) {
          diagnostics.warning("BDEF003", `authorization master option ${v} is ignored`, at(option.loc));
        }
        break;
      }
      case "authorizationDependent": {
        const by = option.by === undefined ? parentAssociation(entity) : checkAssociation(option.by.text, option.by.loc, "authorization dependent");
        if (by !== undefined) {
          model.authorization = { kind: "dependent", by };
        }
        break;
      }
      case "etagMaster": {
        const field = checkField(option.field.text, option.field.loc, "etag master");
        if (field !== undefined) {
          model.etag = { kind: "master", field };
        }
        break;
      }
      case "etagDependent": {
        const by = option.by === undefined ? parentAssociation(entity) : checkAssociation(option.by.text, option.by.loc, "etag dependent");
        if (by !== undefined) {
          model.etag = { kind: "dependent", by };
        }
        break;
      }
      case "totalEtag": {
        // D188: compared when a draft whose lock has expired is resumed; in BDL an
        // addition of lock master (lock master [unmanaged] total etag Field), refused by SAP elsewhere (D85)
        const index = ast.options.indexOf(option);
        if (ast.options[index - 1]?.kind !== "lockMaster") {
          diagnostics.error("BDEF031", `${entity.name}: total etag is an addition of lock master: write lock master total etag ${option.field.text}`, at(option.loc));
        }
        const total = checkField(option.field.text, option.field.loc, "total etag");
        if (total !== undefined) {
          model.totalEtag = total;
        }
        break;
      }
      case "draftTable":
        model.draftTable = option.table.text.toLowerCase();
        break;
      case "earlyNumbering":
        model.earlyNumbering = true;
        break;
      case "lateNumbering":
        // D109: the final keys come from adjust_numbers of the saver class
        if (isProjection) {
          diagnostics.error("BDEF012", "late numbering is reused from the base BDEF: it cannot be specified in a projection BDEF", at(option.loc));
        } else {
          model.lateNumbering = { inPlace: option.inPlace };
        }
        break;
      case "implementationInClass":
        model.implementationClass = option.className.text.toUpperCase();
        break;
      case "withSave":
        if (isProjection) {
          diagnostics.error("BDEF012", `with ${option.variant} save is only possible in a managed BDEF`, at(option.loc));
        } else {
          model.saving = { kind: option.variant, fullData: option.fullData };
        }
        break;
      case "useEtag":
        if (!isProjection) {
          diagnostics.error("BDEF012", "use etag is only allowed in a projection BDEF", at(option.loc));
        }
        model.useEtag = true;
        break;
      case "changeDocumentsMaster":
      case "changeDocumentsDependent": {
        // D119: RAP change documents, written by the managed runtime
        if (isProjection) {
          diagnostics.error("BDEF012", "change documents are defined in the base BDEF: a projection reuses them without a statement", at(option.loc));
          break;
        }
        if (model.changeDocuments !== undefined) {
          diagnostics.error("BDEF035", `${entity.name}: changedocuments is specified twice`, at(option.loc));
          break;
        }
        const changeDocuments: ChangeDocumentsModel = { kind: option.kind === "changeDocumentsMaster" ? "master" : "dependent", logging: { create: "key", update: "data", delete: "key" }, fields: [] };
        if (option.kind === "changeDocumentsMaster") {
          changeDocuments.object = option.object.text.toUpperCase();
          if (!ctx.dictionary.hasChangeDocumentObject(option.object.text)) {
            diagnostics.error("BDEF037", `unknown change document object ${option.object.text} (add its abapGit file ${option.object.text.toLowerCase()}.chdo.xml to the sources)`, at(option.object.loc));
          }
          const seen = new Set<string>();
          const words = option.additions.map((a) => a.text.toLowerCase());
          for (const [index, addition] of option.additions.entries()) {
            const word = addition.text.toLowerCase();
            if ((word === "asynchronous" || word === "utc") && !seen.has(word)) {
              seen.add(word);
              changeDocuments[word] = true;
            } else if (word === "for" && words.slice(index, index + 3).join(" ") === "for persistent tables") {
              diagnostics.error("BDEF035", `${entity.name}: changedocuments master for persistent tables is not available in ABAP Cloud`, at(addition.loc));
              break;
            } else {
              diagnostics.error("BDEF035", `${entity.name}: unexpected ${addition.text} in changedocuments master (asynchronous, utc, then the change document object in parentheses)`, at(addition.loc));
              break;
            }
          }
        } else if (option.by !== undefined) {
          const by = checkAssociation(option.by.text, option.by.loc, "changedocuments dependent");
          if (by !== undefined) {
            changeDocuments.by = by;
          }
        } else {
          // the ancestor association: here the to-parent association, up to the master
          const parent = parentAssociation(entity);
          if (parent !== undefined) {
            changeDocuments.by = parent;
          }
        }
        model.changeDocuments = changeDocuments;
        changeDocumentLocs.set(model, at(option.loc));
        break;
      }
      case "unknown":
        diagnostics.warning("BDEF003", `entity option ignored: ${option.text}`, at(option.loc));
        break;
    }
  }

  for (const item of ast.items) {
    buildItem(model, item, entity, behavior, at, ctx, checkField, checkAssociation);
  }
  applyChangeDocumentOptions(model, entity, ctx);
  // draft determine action Prepare (D81): the validations and determinations of the entity it names
  if (model.draftPrepare !== undefined) {
    for (const [kind, names, known] of [
      ["validation", model.draftPrepare.validations, model.validations.map((v) => v.name)],
      ["determination", model.draftPrepare.determinations, model.determinations.map((d) => d.name)],
    ] as const) {
      for (const name of names.filter((n) => !n.includes("~") && !known.some((k) => k.toUpperCase() === n.toUpperCase()))) {
        diagnostics.error("BDEF030", `${entity.name}: draft determine action Prepare names the ${kind} ${name}, which the entity does not define`, prepareLocs.get(model) ?? at(ast.loc));
      }
    }
  }

  if (!isProjection) {
    const unmanagedSave = (model.saving ?? behavior.saving)?.kind === "unmanaged";
    if (entity.kind === "custom" && unmanagedSave) {
      // Open RAP Runtime only (D43): instances read by the query class, written by save_modified;
      // an extension of the enhanced mode (D45)
      if (ctx.mode === "enhanced") {
        diagnostics.info(
          "BDEF027",
          `${entity.name}: managed BO with unmanaged save on a custom entity (enhanced mode): it cannot be activated on SAP (unmanaged BO there)`,
          at(ast.entity.loc),
        );
      } else {
        diagnostics.error(
          "BDEF027",
          `${entity.name}: a managed BO with unmanaged save on a custom entity is an extension of Open RAP Runtime: set "mode": "enhanced" in rapt/config.json (on SAP, an unmanaged BO)`,
          at(ast.entity.loc),
        );
      }
    } else if (entity.kind !== "view") {
      diagnostics.error("BDEF013", `${entity.name}: a managed BDEF must be defined on a view entity, not a ${entity.kind}${entity.kind === "custom" ? " (except with unmanaged save, D43)" : ""}`, at(ast.entity.loc));
    }
    if (model.persistentTable === undefined && !unmanagedSave && entity.tableEntity === true && entity.source !== undefined) {
      // a table entity is its own persistence (D55)
      model.persistentTable = entity.source;
    }
    if (model.persistentTable === undefined && !unmanagedSave) {
      diagnostics.error("BDEF014", `${entity.name}: a managed entity needs a persistent table (or with unmanaged save)`, at(ast.loc));
    }
    if (model.persistentTable !== undefined && unmanagedSave) {
      diagnostics.warning("BDEF003", `${entity.name}: with unmanaged save, the persistent table is not written by the RAP runtime (save_modified writes)`, at(ast.loc));
    }
    if (model.lock === undefined) {
      diagnostics.error("BDEF015", `${entity.name}: lock master or lock dependent is required`, at(ast.loc));
    } else if (model.lock.kind === "master" && !entity.root) {
      diagnostics.error("BDEF015", `${entity.name}: only the root entity can be lock master`, at(ast.loc));
    }
    if (behavior.strict !== undefined && behavior.strict >= 1 && model.authorization === undefined) {
      diagnostics.warning("BDEF016", `${entity.name}: strict mode requires an authorization definition`, at(ast.loc));
    }
    for (const [field, characteristics] of Object.entries(model.fieldCharacteristics)) {
      if (characteristics.includes("numberingManaged")) {
        const f = findField(entity, field);
        if (f !== undefined && !f.key) {
          diagnostics.error("BDEF017", `${entity.name}.${field}: numbering : managed applies to key fields`, at(ast.loc));
        } else if (f !== undefined && !(f.type.kind === "raw" && f.type.length === 16)) {
          diagnostics.error("BDEF017", `${entity.name}.${field}: numbering : managed needs a RAW(16) UUID field`, at(ast.loc));
        }
      }
    }
    checkMapping(model, entity, at, ctx);
  }
  return model;
}

function parentAssociation(entity: EntityModel): string | undefined {
  return entity.associations.find((a) => a.kind === "toParent")?.name;
}

function features(options: OperationOptionAst[], at: (loc: Loc) => object, ctx: BehaviorContext, what: string): { features?: FeatureControl; precheck: boolean } {
  const result: { features?: FeatureControl; precheck: boolean } = { precheck: false };
  for (const option of options) {
    if (option.name === "features" && (option.value === "instance" || option.value === "global")) {
      result.features = option.value;
    } else if (option.name === "precheck") {
      result.precheck = true;
    } else if (option.name === "authorization" && (option.value === "update" || option.value === "none")) {
      ctx.diagnostics.warning("BDEF003", `${what}: authorization : ${option.value} is ignored`, at(option.loc));
    } else {
      ctx.diagnostics.warning("BDEF003", `${what}: option ${option.name}${option.value ? ` : ${option.value}` : ""} is ignored`, at(option.loc));
    }
  }
  return result;
}

/** Where `draft determine action Prepare` is written, for its diagnostics. */
const prepareLocs = new WeakMap<EntityBehaviorModel, object>();
/** D119: where `changedocuments master|dependent` is written, for the checks of the BDEF. */
const changeDocumentLocs = new WeakMap<EntityBehaviorModel, { file: string; line: number; column: number }>();
/** D119: the logging options `changedocuments ( … );` of the body, applied once the entity is read. */
const changeDocumentOptions = new WeakMap<EntityBehaviorModel, { options: OperationOptionAst[]; loc: { file: string; line: number; column: number } }>();

/**
 * D134: `event Name [parameter P];` (RAP business event): a flat parameter is a CDS abstract
 * entity; `deep parameter` is out of scope (BDEF002); a projection BDEF cannot reuse events
 * (BDEF012, as on SAP).
 */
function businessEvent(
  text: string,
  loc: { file: string; line: number; column: number },
  model: EntityBehaviorModel,
  isProjection: boolean,
  ctx: BehaviorContext,
  diagnostics: Diagnostics,
): void {
  if (isProjection) {
    diagnostics.error("BDEF012", "RAP business events cannot be reused in a projection BDEF", loc);
    return;
  }
  const m = /^event\s+([A-Za-z_][\w]*)(?:\s+(deep\s+)?parameter\s+([\w/]+))?\s*;?\s*$/i.exec(text.trim());
  if (m === null) {
    diagnostics.error("BDEF001", `malformed event: ${text.trim()} (event Name [parameter AbstractEntity];)`, loc);
    return;
  }
  const [, name = "", deep, parameter] = m;
  if (deep !== undefined) {
    diagnostics.error("BDEF002", `event ${name}: a deep parameter (abstract BDEF with hierarchy) is not supported; use a flat parameter (a CDS abstract entity)`, loc);
    return;
  }
  const events = (model.events ??= []);
  if (events.some((e) => same(e.name, name)) || model.actions.some((a) => same(a.name, name))) {
    diagnostics.error("BDEF038", `event ${name}: an event or action of ${model.alias} has the same name`, loc);
    return;
  }
  const event: EventModel = { name, src: loc };
  if (parameter !== undefined) {
    const entity = ctx.entity(parameter);
    if (entity === undefined) {
      diagnostics.error("BDEF021", `event ${name}: unknown parameter entity ${parameter}`, loc);
    } else if (entity.kind !== "abstract") {
      diagnostics.error("BDEF038", `event ${name}: the parameter ${entity.name} must be a CDS abstract entity`, loc);
    }
    event.parameter = entity?.name ?? parameter;
  }
  events.push(event);
}

function buildItem(
  model: EntityBehaviorModel,
  item: BodyItemAst,
  entity: EntityModel,
  behavior: BehaviorModel,
  at: (loc: Loc) => { file: string; line: number; column: number },
  ctx: BehaviorContext,
  checkField: (name: string, loc: Loc, what: string) => string | undefined,
  checkAssociation: (name: string, loc: Loc, what: string) => string | undefined,
): void {
  const { diagnostics } = ctx;
  // a projection or a BO interface (D160): both reuse the behavior of their base with use
  const isProjection = behavior.implementationType !== "managed";
  const triggers = (t: TriggerAst, what: string): TriggerModel => ({
    create: t.create,
    update: t.update,
    delete: t.delete,
    fields: t.fields.map((f) => checkField(f.text, f.loc, what)).filter((f): f is string => f !== undefined),
  });
  switch (item.kind) {
    case "operation": {
      if (isProjection) {
        diagnostics.error("BDEF012", `a projection BDEF reuses operations with use ${item.op}`, at(item.loc));
        return;
      }
      const { features: f, precheck } = features(item.options, at, ctx, item.op);
      const operation: OperationModel = { kind: item.op, internal: item.internal, precheck };
      if (f !== undefined) {
        operation.features = f;
      }
      if (item.op === "create" && !entity.root) {
        diagnostics.warning("BDEF018", `${entity.name}: child entities are created by association (association _X { create; })`, at(item.loc));
      }
      model.operations.push(operation);
      return;
    }
    case "useOperation": {
      const { features: f, precheck } = features(item.options, at, ctx, `use ${item.op}`);
      const operation: OperationModel = { kind: item.op, internal: false, precheck, use: true };
      if (f !== undefined) {
        operation.features = f;
      }
      model.operations.push(operation);
      return;
    }
    case "association": {
      const name = checkAssociation(item.name.text, item.name.loc, "association");
      if (name === undefined) {
        return;
      }
      const createFeatures = item.create === undefined ? { precheck: false } : features(item.create.options, at, ctx, `association ${name} create`);
      const association: BehaviorAssociationModel = {
        name,
        create: item.create !== undefined,
        createInternal: item.create?.internal ?? false,
        createPrecheck: createFeatures.precheck,
        internal: item.internal,
      };
      if (createFeatures.features !== undefined) {
        association.createFeatures = createFeatures.features;
      }
      const cds = findAssociation(entity, name);
      if (association.create && cds?.kind !== "composition") {
        diagnostics.error("BDEF019", `${entity.name}.${name}: only compositions can be created by association`, at(item.loc));
      }
      model.associations.push(association);
      return;
    }
    case "useAssociation": {
      const name = checkAssociation(item.name.text, item.name.loc, "use association");
      if (name !== undefined) {
        model.associations.push({ name, create: item.create, createInternal: false, createPrecheck: false, internal: false, use: true });
      }
      return;
    }
    case "field": {
      const characteristics: FieldCharacteristic[] = [];
      for (const c of item.characteristics) {
        const mapped = FIELD_CHARACTERISTICS[c.text.replace(/\s/g, "")];
        if (/^notrigger(\[warn\])?$/i.test(c.text.replace(/\s/g, ""))) {
          continue; // D168: a check of the triggers of the determinations and validations, not made
        }
        if (mapped === undefined) {
          diagnostics.warning("BDEF003", `field characteristic ${c.text} is ignored`, at(c.loc));
        } else {
          characteristics.push(mapped);
        }
      }
      for (const f of item.fields) {
        const name = checkField(f.text, f.loc, "field");
        if (name !== undefined) {
          const existing = model.fieldCharacteristics[name] ?? [];
          if (isProjection && characteristics.length > 0) {
            const locations = projectionCharacteristics.get(model) ?? new Map<string, ReturnType<typeof at>>();
            projectionCharacteristics.set(model, locations.set(name, at(f.loc)));
          }
          model.fieldCharacteristics[name] = [...new Set([...existing, ...characteristics])];
        }
      }
      return;
    }
    case "determination": {
      if (isProjection) {
        diagnostics.error("BDEF012", "determinations belong to the base BDEF", at(item.loc));
        return;
      }
      const determination: DeterminationModel = {
        name: item.name.text,
        on: item.on,
        internal: item.internal,
        triggers: triggers(item.triggers, `determination ${item.name.text}`),
        src: at(item.loc),
      };
      if (!item.triggers.create && !item.triggers.update && !item.triggers.delete && item.triggers.fields.length === 0) {
        diagnostics.warning("BDEF020", `determination ${item.name.text} has no trigger`, at(item.loc));
      }
      model.determinations.push(determination);
      return;
    }
    case "validation": {
      if (isProjection) {
        diagnostics.error("BDEF012", "validations belong to the base BDEF", at(item.loc));
        return;
      }
      const validation: ValidationModel = { name: item.name.text, triggers: triggers(item.triggers, `validation ${item.name.text}`), src: at(item.loc) };
      model.validations.push(validation);
      return;
    }
    case "action": {
      if (isProjection) {
        diagnostics.error("BDEF012", "a projection BDEF reuses actions with use action", at(item.loc));
        return;
      }
      const { features: f, precheck } = features(item.options, at, ctx, `${item.actionKind} ${item.name.text}`);
      const action: ActionModel = {
        name: item.name.text,
        kind: item.actionKind,
        static: item.static,
        factory: item.factory,
        internal: item.internal,
        precheck,
        src: at(item.loc),
      };
      if (f !== undefined) {
        action.features = f;
      }
      if (item.parameter !== undefined) {
        const parameter = item.parameter.text;
        if (parameter.toLowerCase() !== "$self" && ctx.entity(parameter) === undefined) {
          diagnostics.error("BDEF021", `${item.name.text}: unknown parameter entity ${parameter}`, at(item.parameter.loc));
        }
        action.parameter = ctx.entity(parameter)?.name ?? parameter;
      }
      if (item.result !== undefined) {
        const target = item.result.entity.text;
        if (target.toLowerCase() !== "$self" && ctx.entity(target) === undefined) {
          diagnostics.error("BDEF021", `${item.name.text}: unknown result entity ${target}`, at(item.result.entity.loc));
        }
        action.result = {
          cardinality: item.result.cardinality,
          entity: target.toLowerCase() === "$self" ? "$self" : (ctx.entity(target)?.name ?? target),
          selective: item.result.selective,
        };
      }
      if (item.factoryCardinality !== undefined) {
        action.factoryCardinality = item.factoryCardinality;
      }
      if (action.factory && action.result !== undefined) {
        diagnostics.error("BDEF022", `factory action ${action.name}: a factory action returns the created instance, it has no result`, at(item.loc));
      }
      if (item.actionKind === "function" && item.result === undefined) {
        diagnostics.error("BDEF022", `function ${action.name}: a function needs a result`, at(item.loc));
      }
      model.actions.push(action);
      return;
    }
    case "useAction": {
      if (DRAFT_ACTIONS.has(item.name.text.toLowerCase())) {
        return; // use action Edit, Activate… of a draft BO: the actions of the draft (D54)
      }
      model.actions.push({ name: item.name.text, kind: item.actionKind, static: false, factory: false, internal: false, precheck: false, use: true, src: at(item.loc) });
      if (item.alias !== undefined) {
        diagnostics.warning("BDEF003", `use ${item.actionKind} ${item.name.text} as ${item.alias.text}: the alias is ignored`, at(item.loc));
      }
      return;
    }
    case "copyAction":
      // D118: SAP accepts a copy action only in the curly brackets of instance hierarchy
      diagnostics.error("BDEF034", `copy action ${item.name.text}: a copy action is defined in an instance hierarchy (instance hierarchy CDSHierarchy { copy action ${item.name.text}; })`, at(item.loc));
      return;
    case "instanceHierarchy": {
      if (isProjection) {
        diagnostics.error("BDEF012", "instance hierarchy belongs to the base BDEF: a projection BDEF reuses its hierarchy actions with use action", at(item.loc));
        return;
      }
      if (model.instanceHierarchy !== undefined) {
        diagnostics.error("BDEF033", `${entity.name}: instance hierarchy is defined once per entity`, at(item.loc));
        return;
      }
      // the CDS hierarchy of the entity: a define hierarchy whose source is the entity (D108)
      const target = ctx.entity(item.hierarchy.text);
      if (target?.hierarchy === undefined) {
        diagnostics.error("BDEF033", `instance hierarchy ${item.hierarchy.text}: ${target === undefined ? "unknown CDS entity" : `${target.name} is not a CDS hierarchy`}`, at(item.hierarchy.loc));
      } else if (!same(target.source ?? "", entity.name)) {
        diagnostics.error("BDEF033", `instance hierarchy ${target.name}: the source of the hierarchy is ${target.source ?? "unknown"}, not ${entity.name}`, at(item.hierarchy.loc));
      }
      const hierarchy: NonNullable<EntityBehaviorModel["instanceHierarchy"]> = { hierarchy: target?.name ?? item.hierarchy.text };
      for (const statement of item.items) {
        if (statement.kind === "unknown") {
          diagnostics.warning("BDEF003", `instance hierarchy: not supported yet and ignored: ${statement.text}`, at(statement.loc));
          continue;
        }
        if (hierarchy.copyAction !== undefined) {
          diagnostics.error("BDEF034", `copy action ${statement.name.text}: an instance hierarchy has one copy action (${hierarchy.copyAction})`, at(statement.loc));
          continue;
        }
        const { features: f, precheck } = features(statement.options, at, ctx, `copy action ${statement.name.text}`);
        // an instance-bound factory action creating one instance, implemented in the behavior pool
        const action: ActionModel = {
          name: statement.name.text,
          kind: "action",
          static: false,
          factory: true,
          internal: false,
          precheck,
          factoryCardinality: { min: 1, max: 1 },
          copy: true,
          src: at(statement.loc),
        };
        if (f !== undefined) {
          action.features = f;
        }
        if (statement.external !== undefined) {
          diagnostics.warning("BDEF003", `copy action ${action.name}: external '${statement.external}' is ignored (the OData name is ${action.name})`, at(statement.loc));
        }
        if (model.actions.some((a) => same(a.name, action.name))) {
          diagnostics.error("BDEF034", `copy action ${action.name}: ${entity.name} already has an action ${action.name}`, at(statement.loc));
          continue;
        }
        hierarchy.copyAction = action.name;
        model.actions.push(action);
      }
      model.instanceHierarchy = hierarchy;
      return;
    }
    case "mapping": {
      if (isProjection) {
        diagnostics.error("BDEF012", "mappings belong to the base BDEF", at(item.loc));
        return;
      }
      const fields: Record<string, string> = {};
      for (const pair of item.pairs) {
        const field = checkField(pair.field.text, pair.field.loc, "mapping");
        if (field !== undefined) {
          fields[field] = pair.column.text.toLowerCase();
        }
      }
      model.mapping = { table: item.table.text.toLowerCase(), corresponding: item.corresponding, fields };
      return;
    }
    case "sideEffects": {
      for (const sideEffect of item.items) {
        const effect: SideEffectModel = {
          trigger: { kind: sideEffect.trigger.kind === "determineAction" ? "action" : sideEffect.trigger.kind, name: sideEffect.trigger.name.text },
          targets: [],
        };
        for (const target of sideEffect.targets) {
          if (target.kind === "unknown") {
            diagnostics.warning("BDEF003", `side effect target ignored: ${target.path}`, at(sideEffect.loc));
          } else {
            effect.targets.push({ kind: target.kind, path: target.path });
          }
        }
        model.sideEffects.push(effect);
      }
      return;
    }
    case "changeDocumentsOptions":
      if (isProjection) {
        diagnostics.error("BDEF012", "change documents are defined in the base BDEF", at(item.loc));
      } else if (changeDocumentOptions.has(model)) {
        diagnostics.error("BDEF036", `${entity.name}: the logging options of the change documents are specified twice`, at(item.loc));
      } else {
        changeDocumentOptions.set(model, { options: item.options, loc: at(item.loc) });
      }
      return;
    case "unsupported":
      if (item.what === "draft") {
        // draft action Edit, Activate, Discard, Resume; draft determine action Prepare (D54)
        // D168: the draft actions may have characteristics, as `( features : instance )`
        const draftAction = /^draft\s+(determine\s+)?action\s*(?:\(([^)]*)\))?\s*(Edit|Activate|Discard|Resume|Prepare|Share)\b/i.exec(item.text);
        const features = /\bfeatures\s*:\s*(instance|global)\b/i.exec(draftAction?.[2] ?? "")?.[1]?.toLowerCase() as "instance" | "global" | undefined;
        if (draftAction === null) {
          diagnostics.warning("BDEF003", `draft statement ignored: ${item.text}`, at(item.loc));
        } else if (/^Edit$/i.test(draftAction[3] ?? "")) {
          model.draftEdit = features === undefined ? {} : { features };
        } else if (/^Share$/i.test(draftAction[3] ?? "")) {
          model.draftShare = true;
        } else if (draftAction[1] !== undefined && /^Prepare$/i.test(draftAction[3] ?? "")) {
          const prepare = { validations: [] as string[], determinations: [] as string[] };
          for (const m of (/\{([^}]*)\}/.exec(item.text)?.[1] ?? "").matchAll(/\b(validation|determination)\s+([\w~/]+)\s*;/gi)) {
            (/^validation$/i.test(m[1] ?? "") ? prepare.validations : prepare.determinations).push(m[2] ?? "");
          }
          model.draftPrepare = prepare;
          prepareLocs.set(model, at(item.loc));
        }
      } else if (item.what === "event") {
        businessEvent(item.text, at(item.loc), model, isProjection, ctx, diagnostics);
      } else {
        diagnostics.warning("BDEF003", `${item.what} is not supported yet and is ignored: ${item.text}`, at(item.loc));
      }
      return;
    case "unknown":
      diagnostics.warning("BDEF003", `unknown statement ignored: ${item.text}`, at(item.loc));
      return;
  }
}

/**
 * D119: the logging options of the body (`changedocuments ( create : key, update : data, delete :
 * none );`, BDEF036 as SAP refuses them), and the elements relevant for change documents.
 */
function applyChangeDocumentOptions(model: EntityBehaviorModel, entity: EntityModel, ctx: BehaviorContext): void {
  const options = changeDocumentOptions.get(model);
  const changeDocuments = model.changeDocuments;
  if (options !== undefined && changeDocuments === undefined) {
    ctx.diagnostics.error("BDEF036", `${entity.name}: logging options need changedocuments master or changedocuments dependent in the entity behavior characteristics`, options.loc);
  }
  if (changeDocuments === undefined) {
    return;
  }
  if (options !== undefined) {
    if (options.options.length === 0) {
      ctx.diagnostics.error("BDEF036", `${entity.name}: changedocuments ( … ) needs at least one option (create, update, delete)`, options.loc);
    }
    const seen = new Set<string>();
    for (const option of options.options) {
      const where = { file: options.loc.file, line: option.loc.line, column: option.loc.column };
      const operation = option.name;
      const value = option.value;
      if (operation !== "create" && operation !== "update" && operation !== "delete") {
        ctx.diagnostics.error("BDEF036", `${entity.name}: unknown logging option ${operation} (create, update, delete)`, where);
      } else if (seen.has(operation)) {
        ctx.diagnostics.error("BDEF036", `${entity.name}: the logging option of ${operation} is specified twice`, where);
      } else if (value !== "none" && value !== "key" && value !== "data") {
        ctx.diagnostics.error("BDEF036", `${entity.name}: ${operation} : ${value ?? ""} is not a logging option (none, key, data)`, where);
      } else if (operation === "update" && value === "key") {
        ctx.diagnostics.error("BDEF036", `${entity.name}: update : key is not possible, update logs none or data`, where);
      } else {
        seen.add(operation);
        if (operation === "update") {
          changeDocuments.logging.update = value as "none" | "data";
        } else {
          changeDocuments.logging[operation] = value as ChangeDocumentLogging;
        }
      }
    }
  }
  changeDocuments.fields = entity.fields
    .filter((f) => f.expression === undefined && f.draft !== true && f.type.dataElement !== undefined && ctx.dictionary.dataElement(f.type.dataElement)?.changeDocument === true)
    .map((f) => f.name);
}

/**
 * D119: the rules of SAP on change documents in a BDEF (BDEF035): strict mode, a persistent table,
 * one change documents master, the dependent entities under it and forming a tree with it.
 */
function checkChangeDocuments(behavior: BehaviorModel, ctx: BehaviorContext): void {
  const enabled = behavior.entities.filter((e) => e.changeDocuments !== undefined);
  if (enabled.length === 0 || behavior.implementationType !== "managed") {
    return;
  }
  const where = (e: EntityBehaviorModel): { file: string; line: number; column: number } | undefined => changeDocumentLocs.get(e) ?? e.src;
  const error = (e: EntityBehaviorModel, message: string): void => {
    ctx.diagnostics.error("BDEF035", message, where(e));
  };
  if (behavior.strict === undefined) {
    error(enabled[0] as EntityBehaviorModel, "change documents need BDEF strict mode (strict or strict ( 2 ))");
  }
  for (const e of enabled) {
    if (e.persistentTable === undefined) {
      error(e, `${e.entity}: change documents need a persistent table`);
    }
  }
  const masters = enabled.filter((e) => e.changeDocuments?.kind === "master");
  for (const extra of masters.slice(1)) {
    error(extra, `${extra.entity}: a RAP BO has at most one change documents master entity (${masters[0]?.entity ?? ""} is one)`);
  }
  const master = masters[0];
  const parentOf = (e: EntityBehaviorModel): EntityBehaviorModel | undefined => {
    const parent = ctx.entity(e.entity)?.associations.find((a) => a.kind === "toParent");
    return parent === undefined ? undefined : behavior.entities.find((b) => same(b.entity, parent.target));
  };
  for (const e of enabled.filter((x) => x.changeDocuments?.kind === "dependent")) {
    if (master === undefined) {
      error(e, `${e.entity}: changedocuments dependent needs a change documents master entity in the BO`);
      continue;
    }
    // below the master in the composition tree
    let ancestor = parentOf(e);
    const seen = new Set<EntityBehaviorModel>();
    while (ancestor !== undefined && ancestor !== master && !seen.has(ancestor)) {
      seen.add(ancestor);
      ancestor = parentOf(ancestor);
    }
    if (ancestor !== master) {
      error(e, `${e.entity}: a change documents dependent entity is below its master ${master.entity} in the composition tree`);
      continue;
    }
    // the enabled entities form a tree: the parent of a dependent is enabled too
    const parent = parentOf(e);
    if (parent !== undefined && parent.changeDocuments === undefined) {
      error(e, `${e.entity}: the change documents-enabled entities form a tree: its parent ${parent.entity} is not enabled for change documents`);
      continue;
    }
    // by _Assoc: an association to the master (or the to-parent association, up to it)
    const by = e.changeDocuments?.by;
    const association = by === undefined ? undefined : ctx.entity(e.entity)?.associations.find((a) => same(a.name, by));
    if (association === undefined) {
      error(e, `${e.entity}: no association to the change documents master entity ${master.entity}`);
    } else if (association.kind !== "toParent" && !same(association.target, master.entity)) {
      error(e, `${e.entity}: changedocuments dependent by ${association.name}: the association must lead to the change documents master entity ${master.entity}, not ${association.target}`);
    }
  }
}

/** BDEF mapping and CDS select list must agree on the persistent table columns. */
function checkMapping(model: EntityBehaviorModel, entity: EntityModel, at: (loc: Loc) => object, ctx: BehaviorContext): void {
  const table = model.persistentTable === undefined ? undefined : ctx.dictionary.table(model.persistentTable);
  if (table === undefined) {
    return;
  }
  const loc = model.src === undefined ? undefined : model.src;
  if (model.mapping !== undefined && model.mapping.table !== table.name) {
    ctx.diagnostics.error("BDEF008", `${entity.name}: mapping for ${model.mapping.table} does not match the persistent table ${table.name}`, loc);
  }
  for (const field of entity.fields) {
    if (field.expression !== undefined) {
      // a calculated element (D67) has no column: read-only, so never the key an instance is saved with (D214)
      if (field.key && !["column", "literal"].includes(field.expression.kind)) {
        ctx.diagnostics.error("BDEF009", `${entity.name}.${field.name}: a calculated key element has no column of ${table.name}: the business object cannot be saved with it`, field.src ?? loc);
      }
      continue;
    }
    const column = model.mapping?.fields[field.name] ?? (entity.source === table.name ? field.column : undefined) ?? (model.mapping?.corresponding ? field.name.toLowerCase() : undefined);
    if (column === undefined) {
      ctx.diagnostics.error("BDEF009", `${entity.name}.${field.name}: no column of ${table.name} is mapped to this element`, loc);
    } else if (!table.columns.some((c) => c.name === column)) {
      ctx.diagnostics.error("BDEF009", `${entity.name}.${field.name}: ${table.name} has no column ${column}`, loc);
    } else if (entity.source === table.name && field.column !== undefined && field.column !== column) {
      ctx.diagnostics.error("BDEF008", `${entity.name}.${field.name}: the BDEF maps it to ${column}, the CDS view selects ${field.column}`, loc);
    }
  }
  void at;
}
