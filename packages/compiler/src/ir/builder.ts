/** Builds the IR (model.json) from the sources of a project. */

import {
  findEntityBehavior,
  MODEL_FORMAT_VERSION,
  same,
  savingOf,
  sqlName,
  type BehaviorModel,
  type CdsExpression,
  type EntityModel,
  baseEntityOf,
  findEntity,
  getAnnotation,
  getArray,
  intentNavigation,
  largeObjectOf,
  type FieldModel,
  type Model,
  recursiveHierarchyName,
  recursiveHierarchyOf,
  type ServiceModel,
  type UiConfigModel,
  type TableModel,
  type MailTemplateModel,
} from "@open-rap/model";
import { parseBdef } from "../bdef/parser.js";
import type { BdefAst } from "../bdef/ast.js";
import { readMsagXml } from "../ddic/xml.js";
import { Diagnostics } from "../diagnostics.js";
import { filesOfType, STANDARD_FOLDER, type Project, type SourceFile } from "../input/project.js";
import { COMPILER_VERSION } from "../version.js";
import { buildBehavior, projectionCharacteristics } from "./behaviors.js";
import { Dictionary } from "./dictionary.js";
import { checkDraftTables, draftTableNames } from "./draft-tables.js";
import { EntityResolver } from "./entities.js";
import { loadAccessControls } from "./access-controls.js";
import { checkAuthorityChecks, loadAuthorizations, mergeAuthorizations } from "./authorizations.js";
import { loadNumberRanges, usedServices } from "./number-ranges.js";
import { abaplintRegistry, attachHandlers, syntaxCheck } from "./handlers.js";
import { loadHttpServices } from "./http-services.js";
import { loadJobCatalogs, loadJobTemplates } from "./jobs.js";
import { loadBusinessConfigurations } from "./configurations.js";
import { loadMailTemplates } from "./mail-templates.js";
import { findEventHandlers, loadEventBindings } from "./events.js";
import { selectService, type ServiceOptions } from "./service.js";
import { loadConfig } from "./config.js";
import { loadWebapps } from "./webapps.js";
import { loadFormDataProviders, loadForms } from "./forms.js";
import { checkChangeHistory, checkExtensions } from "./ui-extensions.js";
import { COMPONENT_SAVE_TYPES, componentInternalReads, componentUses, entitiesReadByAbap, isComponentPath, ownReleasedObjects, releaseFingerprint, type ComponentUse } from "../input/components.js";

/**
 * D159: an entity of a component as the application reads it: its plain associations only (its
 * compositions and its parent belong to the business object of the component).
 */
function readOnlyComponentEntity(entity: EntityModel): EntityModel {
  return { ...entity, root: false, associations: entity.associations.filter((a) => a.kind === "association") };
}

/**
 * D160: the business objects of the components behind the released BO interfaces the sources
 * name: the interface BDEF and its base BDEF (upper case), and the entities of both. The
 * application runs them itself, on the tables of the component (proxy views of its schema).
 */
interface ComponentBusinessObjects {
  bdefs: Map<string, string>;
  entities: Set<string>;
}

function componentBusinessObjects(project: Project, uses: ComponentUse[], entities: EntityResolver): ComponentBusinessObjects {
  const result: ComponentBusinessObjects = { bdefs: new Map(), entities: new Set() };
  const bdefFiles = filesOfType(project, "BDEF").filter((f) => f.component !== undefined && f.extension === "asbdef");
  const behaviorsOf = (file: SourceFile): string[] => [...withoutBdefComments(file.content).matchAll(/define\s+behavior\s+for\s+([A-Za-z0-9_/]+)/gi)].map((m) => (m[1] ?? "").toUpperCase());
  for (const use of uses) {
    const iface = bdefFiles.find((f) => f.name === use.name && f.released === true && /^\s*interface\s*;/.test(withoutBdefComments(f.content)));
    if (iface === undefined || result.bdefs.has(iface.name)) {
      continue;
    }
    const names = behaviorsOf(iface);
    const root = names[0] === undefined ? undefined : entities.resolve(names[0]);
    const baseRoot = root?.source?.toUpperCase();
    const base = baseRoot === undefined ? undefined : bdefFiles.find((f) => f.component === iface.component && f.name !== iface.name && behaviorsOf(f).includes(baseRoot));
    if (base === undefined) {
      continue; // the interface is not on a BO of the component: BDEF errors of the interface tell why
    }
    result.bdefs.set(iface.name, iface.component as string);
    result.bdefs.set(base.name, base.component as string);
    for (const name of [...names, ...behaviorsOf(base)]) {
      result.entities.add(name);
    }
  }
  return result;
}

export interface BuildOptions extends ServiceOptions {
  /** Mode of the project, overriding rapt/config.json (D45): standard or enhanced. */
  mode?: string;
}

export interface BuildResult {
  model?: Model;
  diagnostics: Diagnostics;
}

/**
 * The entities of the value helps of the exposed entities (`@Consumption.valueHelpDefinition`)
 * are exposed implicitly, read-only, as RAP does: the value help reads them from the service.
 */
function addValueHelps(service: ServiceModel, entities: EntityResolver, diagnostics: Diagnostics): void {
  const names = new Set(service.entitySets.map((s) => s.name.toUpperCase()));
  const exposedEntities = new Set(service.entitySets.map((s) => s.entity.toUpperCase()));
  for (const set of [...service.entitySets]) {
    const entity = entities.resolve(set.entity);
    for (const field of entity?.fields ?? []) {
      for (const definition of getArray(field.annotations, "Consumption.valueHelpDefinition") ?? []) {
        const target = typeof definition === "object" && definition !== null && !Array.isArray(definition) ? definition["entity"] : undefined;
        const name = typeof target === "object" && target !== null && !Array.isArray(target) ? target["name"] : undefined;
        if (typeof name !== "string" || exposedEntities.has(name.toUpperCase())) {
          continue;
        }
        const resolved = entities.resolve(name);
        if (resolved === undefined) {
          diagnostics.warning("CDS018", `${entity?.name ?? set.entity}.${field.name}: value help entity ${name} not found, the value help is omitted`, field.src);
          continue;
        }
        if (names.has(resolved.name.toUpperCase())) {
          continue;
        }
        service.entitySets.push({ name: resolved.name, entity: resolved.name, valueHelp: true });
        names.add(resolved.name.toUpperCase());
        exposedEntities.add(resolved.name.toUpperCase());
        // its text entity (`_Text` to an entity of data category #TEXT): the descriptions of the values
        for (const association of resolved.associations) {
          const text = entities.resolve(association.target);
          if (text === undefined || getAnnotation(text.annotations, "ObjectModel.dataCategory") !== "#TEXT" || names.has(text.name.toUpperCase())) {
            continue;
          }
          service.entitySets.push({ name: text.name, entity: text.name, valueHelp: true });
          names.add(text.name.toUpperCase());
          exposedEntities.add(text.name.toUpperCase());
        }
      }
    }
  }
}

/** The UI settings name entity sets of the service (D53): CFG003 otherwise. */
function checkUi(ui: UiConfigModel, service: ServiceModel, diagnostics: Diagnostics): UiConfigModel {
  const at = { file: "rapt/config.json", line: 1 };
  const sets = new Set(service.entitySets.map((s) => s.name));
  for (const set of Object.keys(ui.floorplans ?? {})) {
    if (!sets.has(set)) diagnostics.error("CFG003", `rapt/config.json: ui.floorplans: no entity set ${set} in the service`, at);
  }
  for (const set of Object.keys(ui.settings ?? {})) {
    // D174: the page settings name an entity set of the service
    if (!sets.has(set)) diagnostics.error("CFG003", `rapt/config.json: ui.settings: no entity set ${set} in the service`, at);
  }
  for (const card of ui.overview?.cards ?? []) {
    if (!sets.has(card.entitySet)) diagnostics.error("CFG003", `rapt/config.json: card ${card.title}: no entity set ${card.entitySet} in the service`, at);
  }
  return ui;
}

/**
 * The intent-based navigation of the UI annotations (D132) needs a semantic object: in the entry,
 * else `@Consumption.semanticObject` on the element (CDS023, the entry is left out).
 */
function checkIntentNavigation(service: ServiceModel, entities: EntityResolver, diagnostics: Diagnostics): void {
  for (const set of service.entitySets) {
    const entity = entities.resolve(set.entity);
    for (const field of entity?.fields ?? []) {
      for (const path of ["UI.lineItem", "UI.identification", "UI.fieldGroup"]) {
        for (const entry of getArray(field.annotations, path) ?? []) {
          if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
            continue;
          }
          const navigation = intentNavigation(field.annotations, entry);
          if (navigation !== undefined && navigation.semanticObject === "") {
            diagnostics.warning("CDS023", `${entity?.name ?? set.entity}.${field.name}: @${path} of type ${navigation.kind === "button" ? "#FOR_INTENT_BASED_NAVIGATION" : "#WITH_INTENT_BASED_NAVIGATION"} without semanticObject (nor @Consumption.semanticObject on the element): the navigation is left out`, field.src);
          }
        }
      }
    }
  }
}

/**
 * Attachments (D133): `@Semantics.largeObject` on a RAWSTRING element, its `mimeType` and
 * `fileName` elements of the entity (CDS024).
 */
function checkLargeObjects(service: ServiceModel, entities: EntityResolver, diagnostics: Diagnostics): void {
  for (const set of service.entitySets) {
    const entity = entities.resolve(set.entity);
    for (const field of entity?.fields ?? []) {
      if (getAnnotation(field.annotations, "Semantics.largeObject") === undefined) {
        continue;
      }
      const media = largeObjectOf(field.annotations);
      const name = `${entity?.name ?? set.entity}.${field.name}`;
      if (field.type.kind !== "rawstring" || media === undefined) {
        diagnostics.error("CDS024", `${name}: @Semantics.largeObject is for an element of type RAWSTRING with its settings ({ mimeType: '…', fileName: '…', contentDispositionPreference: #ATTACHMENT }); the element stays a ${field.type.kind.toUpperCase()}`, field.src);
        continue;
      }
      for (const [setting, element] of [["mimeType", media.mimeType], ["fileName", media.fileName]] as const) {
        if (element !== undefined && !(entity?.fields ?? []).some((f) => same(f.name, element))) {
          diagnostics.error("CDS024", `${name}: @Semantics.largeObject.${setting}: no element ${element} in ${entity?.name ?? set.entity}`, field.src);
        }
      }
    }
  }
}

export function buildModel(project: Project, options: BuildOptions = {}): BuildResult {
  const diagnostics = new Diagnostics();
  for (const issue of project.issues) {
    diagnostics.add(issue.severity, issue.code, issue.message, { file: issue.file, line: issue.line, column: issue.column });
  }
  const config = loadConfig(project, diagnostics, options.mode);
  // D159: the objects of the components the sources use must be released (C1)
  const uses = componentUses(project.files);
  for (const use of uses) {
    if (!use.released) {
      diagnostics.error("CMP001", `${use.name} of the component ${use.component} is not released for use in other software components (release it in the component: API state Use System-Internally (C1) in ADT, or "released" in its rapt/config.json)`, { file: use.file, line: use.line, column: use.column });
    } else if (use.deprecated) {
      diagnostics.warning("CMP006", `${use.name} of the component ${use.component} is deprecated (API state C1): use its successor`, { file: use.file, line: use.line, column: use.column });
    }
  }
  const dictionary = new Dictionary(project, diagnostics);
  const entities = new EntityResolver(project, dictionary, diagnostics);

  // ------------------------------------------------------------------------------- service
  const selection = selectService(project, options, diagnostics);
  if (selection === undefined) {
    return { diagnostics };
  }
  const { service } = selection;

  // ----------------------------------------------------------------- entities, from the service
  const required = new Map<string, EntityModel>();
  const queue: string[] = [];
  if (service.webApi !== true) {
    addValueHelps(service, entities, diagnostics); // a Web API has no value helps (D60)
    checkIntentNavigation(service, entities, diagnostics);
  }
  checkLargeObjects(service, entities, diagnostics);
  const exposed = new Set(service.entitySets.map((s) => s.entity.toUpperCase()));
  for (const set of service.entitySets) {
    const expose = selection.ast.exposes.find((e) => same(e.entity, set.entity));
    const entity = entities.resolve(set.entity);
    if (entity === undefined) {
      if (!entities.has(set.entity)) {
        diagnostics.error("SRVD005", `exposed entity ${set.entity} not found in the sources`, {
          file: selection.file.path,
          line: expose?.line ?? 1,
          column: expose?.column ?? 1,
        });
      }
      continue;
    }
    set.entity = entity.name;
    queue.push(entity.name);
  }
  // D160: the business objects of the components behind their released BO interfaces, run by the
  // application: their entities are its own, on the tables of the component
  const componentBos = componentBusinessObjects(project, uses, entities);
  queue.push(...componentBos.entities);
  // step 4: the objects these business objects save with (event bindings, application jobs,
  // e-mail templates), read for those components only
  const savingComponents = new Set(componentBos.bdefs.values());
  const saving: Project = { ...project, files: project.files.filter((f) => f.component === undefined || !COMPONENT_SAVE_TYPES.has(f.type) || savingComponents.has(f.component)) };
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (required.has(name.toUpperCase())) {
      continue;
    }
    const resolved = entities.resolve(name);
    if (resolved === undefined) {
      continue;
    }
    let entity = resolved;
    if (resolved.component !== undefined) {
      if (!componentBos.entities.has(resolved.name.toUpperCase())) {
        // D159: an entity of a component is read as it is, its sources and its business object are its own
        required.set(name.toUpperCase(), readOnlyComponentEntity(resolved));
        continue;
      }
      entity = { ...resolved };
      delete entity.component;
    }
    required.set(name.toUpperCase(), entity);
    // D165, D214: the entities its SQL reads, exposed or not
    queue.push(...readEntities(entity, dictionary, (target) => entities.resolve(target)));
    // D108: the CDS hierarchy of an OData recursive hierarchy, and the source of a hierarchy
    const hierarchy = recursiveHierarchyName(entity);
    if (hierarchy !== undefined) {
      queue.push(hierarchy);
    }
    if (entity.hierarchy !== undefined && entity.source !== undefined) {
      queue.push(entity.source);
    }
    for (const association of entity.associations) {
      // compositions and parents belong to the BO; other associations only matter when exposed
      if (association.kind !== "association" || exposed.has(association.target.toUpperCase())) {
        queue.push(association.target);
      }
    }
  }
  // D160: the BO interfaces of the business objects of the model, for the EML of the behavior
  // pools: their views, never exposed
  for (const file of filesOfType(project, "BDEF").filter((f) => f.extension === "asbdef" && (f.component === undefined || componentBos.bdefs.has(f.name)) && /^\s*interface\s*;/.test(withoutBdefComments(f.content)))) {
    for (const match of file.content.matchAll(/define\s+behavior\s+for\s+([A-Za-z0-9_/]+)/gi)) {
      const entity = entities.resolve(match[1] ?? "");
      if (entity !== undefined && entity.kind === "projection" && entity.source !== undefined && required.has(entity.source.toUpperCase()) && !required.has(entity.name.toUpperCase())) {
        required.set(entity.name.toUpperCase(), entity);
      }
    }
  }
  // D159: the released entities of the components the sources name (views, joins, associations,
  // ABAP SQL), each read through a view of the application on the view of its component
  for (const use of uses) {
    if (!use.released || required.has(use.name)) {
      continue;
    }
    const quiet = new Diagnostics();
    const entity = entities.resolveInto(use.name, quiet);
    if (entity === undefined || entity.kind === "abstract") {
      continue; // a simple type, or an abstract entity: a type, no data
    }
    const problem = quiet.items.find((d) => d.severity === "error");
    if (problem !== undefined) {
      diagnostics.error("CMP004", `${entity.name} of the component ${use.component} cannot be read by another application: ${problem.message}`, { file: use.file, line: use.line, column: use.column });
      continue;
    }
    required.set(use.name, readOnlyComponentEntity(entity));
  }
  // D160: the views of a component the classes of its business objects read with ABAP SQL (their
  // behavior pools and the classes they use), released or not: as on SAP, the code of the
  // component reads its own views; through views of the application on those of the component
  for (const use of componentInternalReads(project.files, savingComponents)) {
    if (required.has(use.name)) {
      continue;
    }
    const quiet = new Diagnostics();
    const entity = entities.resolveInto(use.name, quiet);
    if (entity === undefined || entity.kind === "abstract" || quiet.items.some((d) => d.severity === "error")) {
      continue;
    }
    required.set(use.name, readOnlyComponentEntity(entity));
  }
  // D165: the views the project releases are read by other applications in its database: they
  // are built, with what their SQL reads, even when its service does not reach them
  const ownReleased = ownReleasedObjects(project);
  // D225: and those its own classes read with ABAP SQL, or type their data with
  const releasedViews = entitiesReadByAbap(project.files);
  releasedViews.push(...filesOfType(project, "DDLS").filter((f) => f.component === undefined && f.standard !== true && ownReleased.has(f.name)).map((f) => f.name));
  while (releasedViews.length > 0) {
    const name = releasedViews.shift() as string;
    if (required.has(name.toUpperCase())) {
      continue;
    }
    const entity = entities.resolve(name);
    if (entity === undefined || entity.component !== undefined || entity.kind === "abstract" || entity.kind === "custom") {
      continue;
    }
    required.set(name.toUpperCase(), entity);
    releasedViews.push(...readEntities(entity, dictionary, (target) => entities.resolve(target)));
    for (const association of entity.associations) {
      if (association.kind === "association") releasedViews.push(association.target);
    }
  }
  // D159: what the application cannot read in the database of the component
  for (const [key, entity] of required) {
    const reason =
      entity.component === undefined
        ? undefined
        : entity.kind === "custom"
          ? "a custom entity is read by its query class, in the component"
          : entity.hierarchy !== undefined
            ? "a CDS hierarchy is computed by the component"
            : (entity.parameters ?? []).length > 0
              ? "an entity with parameters is read with the parameters of the component"
              : entity.sqlView === undefined && entity.kind !== "abstract"
                ? "it has no view in the database"
                : undefined;
    if (reason !== undefined) {
      const use = uses.find((u) => u.name === key);
      diagnostics.error("CMP004", `${entity.name} of the component ${entity.component ?? ""} cannot be read by another application: ${reason}`, use === undefined ? entity.src : { file: use.file, line: use.line, column: use.column });
      required.delete(key);
    }
  }
  for (const entity of required.values()) {
    if (entity.component !== undefined) {
      continue;
    }
    for (const association of entity.associations) {
      if (association.kind === "association" && !exposed.has(association.target.toUpperCase()) && association.src?.file.startsWith(STANDARD_FOLDER) !== true) {
        diagnostics.info("SRVD006", `${entity.name}.${association.name}: target ${association.target} is not exposed, the navigation is omitted`, association.src);
      }
    }
  }

  // D136: the e-mail templates and their CDS views, read by cl_smtg_email_templ_renderer
  let mailTemplates: MailTemplateModel[] | undefined;
  if (saving.files.some((f) => f.type === "SMTG" && f.extension === "xml")) {
    mailTemplates = loadMailTemplates(saving, (name) => entities.resolve(name), diagnostics);
    for (const template of mailTemplates) {
      let name: string | undefined = template.cdsView;
      while (name !== undefined && !required.has(name.toUpperCase())) {
        const entity = entities.resolve(name);
        if (entity === undefined) break;
        required.set(name.toUpperCase(), entity);
        name = entity.kind === "projection" || entity.kind === "view" ? entity.source : undefined;
      }
    }
  }

  // D145: the service definitions without binding, read by the RAP data services for print
  // forms: their entities, the ones they reach by their associations, and their sources
  const formDataProviders = loadFormDataProviders(project, service.name, (name) => entities.resolve(name));
  for (const provider of formDataProviders) {
    const pending = provider.entitySets.map((s) => s.entity);
    while (pending.length > 0) {
      const name = pending.shift() as string;
      if (required.has(name.toUpperCase())) continue;
      const entity = entities.resolve(name);
      if (entity === undefined) continue;
      required.set(name.toUpperCase(), entity);
      if (entity.source !== undefined && (entity.kind === "projection" || entity.kind === "view")) pending.push(entity.source);
      for (const association of entity.associations) {
        if (association.kind !== "association" || provider.entitySets.some((s) => same(s.entity, association.target))) pending.push(association.target);
      }
    }
  }

  // ------------------------------------------------------------------------------ behaviors
  const bdefs = new Map<string, { ast: BdefAst; file: SourceFile }>();
  // D160: of the components, the BDEFs of the business objects behind the released interfaces
  for (const file of filesOfType(project, "BDEF").filter((f) => f.extension === "asbdef" && (f.component === undefined || componentBos.bdefs.has(f.name)))) {
    const parsed = parseBdef(file.content);
    if (parsed.ast === undefined) {
      for (const e of parsed.errors) {
        diagnostics.error("BDEF001", e.message, { file: file.path, line: e.line, column: e.column });
      }
      continue;
    }
    bdefs.set(file.name, { ast: parsed.ast, file });
  }
  const behaviors: BehaviorModel[] = [];
  const extraEntities = new Map<string, EntityModel>();
  const resolveForBehavior = (name: string): EntityModel | undefined => {
    const entity = entities.resolve(name);
    if (entity !== undefined && !required.has(name.toUpperCase())) {
      extraEntities.set(name.toUpperCase(), entity);
    }
    return entity;
  };
  for (const [name, { ast, file }] of bdefs) {
    const relevant = ast.behaviors.some((b) => required.has(b.entity.text.toUpperCase()));
    if (!relevant) {
      continue;
    }
    const behavior = buildBehavior(name, ast, file, { diagnostics, dictionary, entity: resolveForBehavior, mode: config.mode });
    if (behavior !== undefined) {
      if (file.component !== undefined) {
        behavior.component = file.component;
      }
      behaviors.push(behavior);
    }
  }
  // entities used as action parameters or results, or as event parameters (D134), stay in the model
  for (const [key, entity] of extraEntities) {
    if (behaviors.some((b) => b.entities.some((e) => e.actions.some((a) => same(a.parameter ?? "", entity.name) || same(a.result?.entity ?? "", entity.name)) || (e.events ?? []).some((v) => same(v.parameter ?? "", entity.name))))) {
      required.set(key, entity);
    }
  }

  // the other abstract entities of the project (types of the ABAP code: an abstract entity
  // generated by a service consumption model types the data of a remote service, D31)
  for (const name of entities.abstractNames()) {
    if (required.has(name.toUpperCase())) {
      continue;
    }
    const quiet = new Diagnostics();
    const entity = entities.resolveInto(name, quiet);
    if (entity !== undefined && !quiet.hasErrors()) {
      required.set(name.toUpperCase(), entity);
    }
  }

  // D108: the CDS hierarchies of the project, read by the ABAP SQL of the behavior pools too,
  // with their sources
  for (const name of entities.hierarchyNames()) {
    if (required.has(name.toUpperCase())) {
      continue;
    }
    const quiet = new Diagnostics();
    const entity = entities.resolveInto(name, quiet);
    diagnostics.addAll(quiet);
    const source = entity?.source === undefined ? undefined : entities.resolve(entity.source);
    if (entity !== undefined && source !== undefined && !quiet.hasErrors()) {
      required.set(name.toUpperCase(), entity);
      required.set(source.name.toUpperCase(), source);
    }
  }

  checkBusinessObjects([...required.values()], behaviors, diagnostics);
  // D108: the recursive hierarchies of the exposed entities
  for (const set of service.entitySets) {
    const entity = required.get(set.entity.toUpperCase());
    if (entity === undefined || service.webApi === true) continue;
    const recursive = recursiveHierarchyOf({ entities: [...required.values()] } as unknown as Model, entity);
    if (recursive !== undefined && "error" in recursive) {
      diagnostics.error(recursive.code, `${entity.name}: ${recursive.error}`, entity.src);
    }
  }

  // ------------------------------------------------------- authorization objects and roles (D34)
  // D139: the IAM apps name the service bindings (or definitions) of the project
  let authorizations = loadAuthorizations(project, diagnostics, { services: [...new Set([...filesOfType(project, "SRVB"), ...filesOfType(project, "SRVD"), ...filesOfType(project, "HTTP")].map((f) => f.name))] });
  const numberRanges = loadNumberRanges(project, diagnostics);
  // D160: the authorizations and the number range objects of the components whose business
  // objects the application runs (their own diagnostics are those of the component)
  const boComponents = new Set(behaviors.flatMap((b) => (b.component === undefined ? [] : [b.component])));
  let componentNumberRanges: Record<string, string> | undefined;
  let componentReleases: Record<string, string> | undefined;
  let componentChangeDocuments: Record<string, string> | undefined;
  for (const component of project.components ?? []) {
    if (!boComponents.has(component.name)) {
      continue;
    }
    if (component.fingerprint !== undefined) {
      (componentReleases ??= {})[component.name] = component.fingerprint;
    }
    const own: Project = { root: component.root, sourceRoot: component.root, files: project.files.filter((f) => f.component === component.name).map(({ component: _, ...f }) => f), issues: [] };
    const quiet = new Diagnostics();
    authorizations = mergeAuthorizations(authorizations, loadAuthorizations(own, quiet));
    for (const interval of loadNumberRanges(own, quiet) ?? []) {
      (componentNumberRanges ??= {})[interval.object] = component.name;
    }
    for (const file of own.files.filter((f) => f.type === "CHDO" && f.extension === "xml")) {
      (componentChangeDocuments ??= {})[file.name.toUpperCase()] = component.name;
    }
  }
  let services = usedServices(project, boComponents);
  // D119: the tables of the change documents, written by the managed runtime
  // (D160: those of the business objects of a component are in its tables)
  if (behaviors.some((b) => b.component === undefined && b.implementationType === "managed" && b.entities.some((e) => e.changeDocuments !== undefined))) {
    services = { ...services, changeDocuments: true };
  }

  // --------------------------------------------------------------------- behavior pools (ABAP)
  const pools = behaviors.flatMap((b) => [b.implementationClass, ...b.entities.map((e) => e.implementationClass)]).filter((c): c is string => c !== undefined);
  if (pools.length > 0) {
    const registry = abaplintRegistry(project);
    syntaxCheck(project, registry, pools, diagnostics);
    for (const behavior of behaviors) {
      attachHandlers(behavior, registry, project, diagnostics, [...required.values()]);
    }
    checkAuthorityChecks(registry, project, authorizations, diagnostics);
  }
  // D134: the local consumers of the RAP business events and the event bindings
  let events: Model["events"];
  if (behaviors.some((b) => b.entities.some((e) => (e.events ?? []).length > 0))) {
    const handlers = findEventHandlers(abaplintRegistry(project), project, behaviors, diagnostics);
    const bindings = loadEventBindings(saving, behaviors, diagnostics);
    events = { handlers, bindings };
    services = { ...services, events: true };
    if (handlers.length > 0) {
      syntaxCheck(project, abaplintRegistry(project), [...new Set(handlers.map((h) => h.globalClass))], diagnostics);
    }
  }
  // D135: the application job catalog entries and templates
  let jobs: Model["jobs"];
  if (saving.files.some((f) => (f.type === "SAJC" || f.type === "SAJT") && f.extension === "json")) {
    const registry = abaplintRegistry(project);
    const catalogs = loadJobCatalogs(saving, registry, diagnostics);
    jobs = { catalogs, templates: loadJobTemplates(saving, catalogs, diagnostics) };
    // D160: the jobs of a component are scheduled in its table, and run by the component
    const own = catalogs.filter((c) => c.component === undefined);
    if (own.length > 0 || jobs.templates.some((t) => t.component === undefined)) {
      services = { ...services, jobs: true };
    }
    if (own.length > 0) {
      syntaxCheck(project, registry, [...new Set(own.map((c) => c.className))], diagnostics);
    }
  }
  // D212: the HTTP services and their handler classes
  let httpServices: Model["httpServices"];
  if (config.http !== undefined || project.files.some((f) => f.type === "HTTP" && f.extension === "xml" && f.component === undefined)) {
    const registry = abaplintRegistry(project);
    httpServices = loadHttpServices(project, registry, config, authorizations?.roles.map((r) => r.name) ?? [], diagnostics);
    if (httpServices.length > 0) {
      syntaxCheck(project, registry, [...new Set(httpServices.map((h) => h.className))], diagnostics);
    }
  }
  // query classes of the custom entities (D43)
  const queryClasses = [...required.values()].filter((e) => e.kind === "custom" && e.queryClass !== undefined);
  for (const entity of queryClasses) {
    if (!project.files.some((f) => f.type === "CLAS" && f.name === entity.queryClass)) {
      diagnostics.error("CDS017", `${entity.name}: query class ${entity.queryClass ?? ""} not found in the sources`, entity.src);
    }
  }
  if (queryClasses.length > 0) {
    syntaxCheck(project, abaplintRegistry(project), queryClasses.map((e) => e.queryClass ?? ""), diagnostics);
  }

  // --------------------------------------------------------------------------- tables, texts
  const tables = new Map<string, TableModel>();
  const addTable = (name: string | undefined, componentBo = false): void => {
    if (name === undefined || tables.has(name)) {
      return;
    }
    const table = dictionary.table(name);
    if (table === undefined) {
      return;
    }
    if (!isComponentPath(table.src?.file)) {
      tables.set(name, table);
    } else if (componentBo) {
      // D160: a table of a business object of a component, run by the application: a view of
      // the application on the table, in the schema of the component
      tables.set(name, { ...table, component: /^<component:([^>]+)>/.exec(table.src?.file ?? "")?.[1] ?? "" });
    }
    // D159: the other tables of a component are its own, read through its released views
  };
  for (const entity of required.values()) {
    if (entity.component === undefined && entity.kind === "view" && entity.source !== undefined && dictionary.hasTable(entity.source)) {
      addTable(entity.source, componentBos.entities.has(entity.name.toUpperCase()));
    }
  }
  for (const behavior of behaviors) {
    for (const entity of behavior.entities) {
      addTable(entity.persistentTable ?? entity.mapping?.table, behavior.component !== undefined);
    }
  }
  // the table entities of the project (D55): their tables, for the ABAP SQL of the behavior pools
  for (const name of entities.tableEntityNames()) {
    if (tables.has(sqlName(name))) {
      continue;
    }
    const quiet = new Diagnostics();
    const entity = entities.resolveInto(name, quiet);
    if (entity !== undefined && !quiet.hasErrors()) {
      addTable(entity.source);
    } else {
      diagnostics.addAll(quiet);
    }
  }
  // the other transparent tables of the project, for the ABAP SQL of the behavior pools (D26):
  // one that cannot be built is left out, the BO does not need it
  const draftTables = draftTableNames({ behaviors });
  for (const name of dictionary.transparentTableNames()) {
    const lower = sqlName(name);
    if (tables.has(lower)) {
      continue;
    }
    if (draftTables.has(name.toUpperCase())) {
      // D164: a draft table is for SAP, checked against its entity; Open RAP Runtime keeps its own (D54)
      diagnostics.info("DDIC005", `${name}: not created in the database: a draft table of the BDEF, for SAP; Open RAP Runtime keeps its own draft tables`, { file: dictionary.tableFile(name)?.path ?? "", line: 1 });
      continue;
    }
    const quiet = new Diagnostics();
    const table = dictionary.table(lower, quiet);
    const problem = quiet.items.find((d) => d.severity === "error");
    if (table !== undefined && problem === undefined) {
      tables.set(lower, table);
    } else {
      diagnostics.info("DDIC005", `${name}: not created in the database (${problem?.message ?? "not readable"}); no CDS entity or BDEF uses it`, problem?.file === undefined ? undefined : { file: problem.file, line: problem.line ?? 1 });
    }
  }
  const messageClasses: Record<string, Record<string, string>> = {};
  for (const file of filesOfType(project, "MSAG").filter((f) => f.extension === "xml")) {
    const msag = readMsagXml(file.content);
    if (msag !== undefined) {
      messageClasses[msag.name.toUpperCase()] = msag.texts;
    }
  }

  const sortedEntities = [...required.values()].sort((a, b) => a.name.localeCompare(b.name));
  finalizeProjectionAssociations(sortedEntities);
  deriveCompositionConditions(sortedEntities, diagnostics);
  const model: Model = {
    formatVersion: MODEL_FORMAT_VERSION,
    generator: { name: "open-rap-runtime", version: COMPILER_VERSION },
    ...(config.mode === "enhanced" ? { mode: config.mode } : {}),
    ...(config.ui === undefined ? {} : { ui: checkUi(config.ui, service, diagnostics) }),
    service,
    tables: [...tables.values()].sort((a, b) => a.name.localeCompare(b.name)),
    entities: sortedEntities,
    behaviors: behaviors.sort((a, b) => a.name.localeCompare(b.name)),
    messageClasses,
    ...(authorizations === undefined ? {} : { authorizations }),
    ...(numberRanges === undefined ? {} : { numberRanges }),
    ...(componentNumberRanges === undefined ? {} : { componentNumberRanges }),
    ...(componentReleases === undefined ? {} : { componentReleases }),
    ...(componentChangeDocuments === undefined ? {} : { componentChangeDocuments }),
    // D160, step 4: an application that defines BO interfaces writes the fingerprint of its release
    ...(behaviors.some((b) => b.component === undefined && b.implementationType === "interface") ? { release: releaseFingerprint(project.root, project.files) } : {}),
    ...(services === undefined ? {} : { services }),
    ...(events === undefined ? {} : { events }),
    ...(jobs === undefined ? {} : { jobs }),
    ...(httpServices === undefined || httpServices.length === 0 ? {} : { httpServices }),
    ...(mailTemplates === undefined || mailTemplates.length === 0 ? {} : { mailTemplates }),
  };
  const enumTypes = dictionary.cdsTypeEntries().flatMap((t) => (t.info.enum === undefined ? [] : [t.info.enum]));
  if (enumTypes.length > 0) {
    model.enumTypes = enumTypes.sort((a, b) => a.name.localeCompare(b.name));
  }
  checkExposedTypes(model, diagnostics);
  // D164: the draft tables SAP needs, checked before the draft fields are added to the entities
  checkDraftTables(model, dictionary, entities, config.mode, diagnostics);
  if (model.service.webApi !== true) {
    applyDraft(model, diagnostics); // a Web API exposes the active instances only (D60)
  }
  // access controls (DCL) of the exposed entities (D35)
  const accessControls = loadAccessControls(project, model, authorizations, diagnostics);
  if (accessControls.length > 0) {
    model.accessControls = accessControls;
  }
  // the extensions of the generated UI (D126)
  checkExtensions(project, model, diagnostics);
  checkChangeHistory(model, diagnostics);
  // the freestyle applications of the project (D125)
  const webapps = loadWebapps(project, model.service, diagnostics);
  if (webapps.length > 0) {
    model.webapps = webapps;
  }
  // D168: the business configuration maintenance objects of the service
  const configurations = loadBusinessConfigurations(project, model, diagnostics);
  if (configurations.length > 0) {
    model.businessConfigurations = configurations;
  }
  // D145: the form data providers and the print forms
  if (formDataProviders.length > 0) {
    model.formDataProviders = formDataProviders;
  }
  const forms = loadForms(project, config.mode, [service.name, ...formDataProviders.map((p) => p.name)], diagnostics);
  if (forms.length > 0) {
    model.forms = forms;
  }
  return diagnostics.hasErrors() ? { diagnostics, model } : { diagnostics, model };
}

/**
 * CDS enumerated types in the service (D55): SAP does not expose them in RAP OData services, the
 * enhanced mode exposes them as OData enumeration types. Exposed table entities need keys.
 */
function checkExposedTypes(model: Model, diagnostics: Diagnostics): void {
  for (const set of model.service.entitySets) {
    const entity = findEntity(model, set.entity);
    if (entity === undefined) {
      continue;
    }
    if (entity.fields.every((f) => !f.key)) {
      diagnostics.error("CDS011", `${entity.name}: an exposed entity needs key elements`, entity.src);
    }
    if (model.mode === "enhanced") {
      continue;
    }
    for (const field of entity.fields.filter((f) => f.type.enumType !== undefined)) {
      diagnostics.error(
        "CDS021",
        `${entity.name}.${field.name}: SAP does not expose CDS enumerated types (${field.type.enumType ?? ""}) in RAP OData services; set "mode": "enhanced" in rapt/config.json to expose an OData enumeration type`,
        field.src,
      );
    }
  }
}

/** The navigation of a draft entity to its administrative data (D54). */
export const DRAFT_ADMIN_NAVIGATION = "DraftAdministrativeData";
/** The entity of the administrative data, named as on SAP BTP (D87). */
export const DRAFT_ADMIN_ENTITY = "I_DraftAdministrativeData";
/** Its view: the table of the runtime in the shape of SAP (D87). */
export const DRAFT_ADMIN_VIEW = "rapt_draft_admin_v";
/** The navigation of a draft entity to its sibling (D81). */
export const SIBLING_ENTITY = "SiblingEntity";
/** The users of the collaborative drafts (D59). */
export const DRAFT_USER_ENTITY = "DraftAdministrativeUser";
export const DRAFT_USER_TABLE = "rapt_draft_user";
/** The value help of the users of the drafts (D96), named as on SAP BTP. */
export const DRAFT_USER_VH_ENTITY = "I_DraftAdministrativeUserVH";
export const DRAFT_USER_VH_VIEW = "rapt_draft_user_vh";

/**
 * Draft (D54): each exposed entity of a draft BO gets the key IsActiveEntity, HasActiveEntity,
 * HasDraftEntity and DraftUUID (to DraftAdministrativeData), its compositions join on
 * IsActiveEntity too, and it is read from a view of its active instances and its drafts.
 */
function applyDraft(model: Model, diagnostics: Diagnostics): void {
  const drafted = new Map<string, { table: string; root: boolean; collaborative: boolean; late: boolean }>();
  for (const behavior of model.behaviors.filter((b) => b.implementationType === "managed" && b.draft === true)) {
    const collaborative = behavior.collaborativeDraft === true;
    const root = behavior.entities.find((e) => e.root);
    if (collaborative && root !== undefined && root.draftShare !== true) {
      diagnostics.error("BDEF029", `${root.entity}: with collaborative draft needs the draft action Share (draft action Share;)`, root.src);
    }
    for (const entity of behavior.entities) {
      if (entity.draftTable === undefined) {
        diagnostics.error("BDEF028", `${entity.entity}: a draft BO needs a draft table for each entity (draft table <name>)`, entity.src);
        continue;
      }
      // D168: an entity with unmanaged save (as the singleton root entity of a business
      // configuration) is drafted too: its active instances are read through its CDS view (D30)
      if (entity.persistentTable === undefined && savingOf(behavior, entity) !== "unmanaged") {
        diagnostics.error("BDEF028", `${entity.entity}: draft needs a persistent table (or an unmanaged save)`, entity.src);
        continue;
      }
      drafted.set(entity.entity.toUpperCase(), { table: entity.draftTable, root: entity.root, collaborative, late: entity.lateNumbering !== undefined });
    }
  }
  if (drafted.size === 0) {
    return;
  }
  const exposed = model.service.entitySets.map((set) => findEntity(model, set.entity)).filter((e): e is EntityModel => e !== undefined);
  const isDrafted = (entity: EntityModel): boolean => drafted.has(baseEntityOf(model, entity).name.toUpperCase());
  const bool: FieldModel["type"] = { kind: "bool" };
  for (const entity of exposed.filter(isDrafted)) {
    const base = baseEntityOf(model, entity);
    const info = drafted.get(base.name.toUpperCase()) as { table: string; root: boolean; collaborative: boolean; late: boolean };
    const hidden = { ui: { hidden: true } };
    // D92: as on SAP BTP, the draft fields are not offered in the filter bar
    const unfiltered = { ...hidden, consumption: { filter: { hidden: true } } };
    // D94: the dates of a draft are filtered by a single interval (FilterExpressionRestrictions)
    const dates = { ...hidden, consumption: { filter: { hidden: true, selectiontype: "#INTERVAL", multipleselections: false } } };
    entity.fields.push(
      // D240: with late numbering, the key fields of a new draft are initial: as on SAP, DraftUUID is a key
      ...(info.late ? ([{ name: "DraftUUID", type: { kind: "raw", length: 16 }, key: true, annotations: { endusertext: { label: "Draft UUID" }, ...unfiltered }, draft: true }] satisfies FieldModel[]) : []),
      { name: "IsActiveEntity", type: bool, key: true, annotations: { endusertext: { label: "Is active" }, ...unfiltered }, draft: true },
      { name: "HasActiveEntity", type: bool, key: false, annotations: { endusertext: { label: "Has active" }, ...unfiltered }, draft: true },
      { name: "HasDraftEntity", type: bool, key: false, annotations: { endusertext: { label: "Has Draft" }, ...unfiltered }, draft: true },
      // D240: the draft an instance belongs to, and the draft of its parent, when DraftUUID is a key
      ...(info.late
        ? ([
            { name: "DraftAdminUUID", type: { kind: "raw", length: 16 }, key: false, annotations: { endusertext: { label: "Draft" }, ...hidden }, draft: true, internal: true },
            { name: "ParentDraftUUID", type: { kind: "raw", length: 16 }, key: false, annotations: { endusertext: { label: "Parent draft" }, ...hidden }, draft: true, internal: true },
          ] satisfies FieldModel[])
        : ([{ name: "DraftUUID", type: { kind: "raw", length: 16 }, key: false, annotations: { endusertext: { label: "Draft" }, ...hidden }, draft: true, internal: true }] satisfies FieldModel[])),
      // D87: as on SAP, the creation and last change of the draft instance (none for an active one)
      { name: "DraftEntityCreationDateTime", type: { kind: "timestampl" }, key: false, annotations: { endusertext: { label: "Draft Created On" }, ...dates }, draft: true },
      { name: "DraftEntityLastChangeDateTime", type: { kind: "timestampl" }, key: false, annotations: { endusertext: { label: "Draft Last Changed On" }, ...dates }, draft: true },
    );
    for (const association of entity.associations) {
      const target = exposed.find((e) => same(e.name, association.target));
      if ((association.kind === "composition" || association.kind === "toParent") && target !== undefined && isDrafted(target)) {
        association.on.push({ source: "IsActiveEntity", target: "IsActiveEntity" });
        // D240: the parent of a draft without final key (its children have late numbering too: BDEF032)
        const parent = association.kind === "composition" ? entity : target;
        if (drafted.get(baseEntityOf(model, parent).name.toUpperCase())?.late === true) {
          association.on.push(association.kind === "composition" ? { source: "DraftUUID", target: "ParentDraftUUID" } : { source: "ParentDraftUUID", target: "DraftUUID" });
        }
      }
    }
    entity.associations.push({ name: DRAFT_ADMIN_NAVIGATION, target: DRAFT_ADMIN_ENTITY, kind: "association", cardinality: { min: 0, max: 1 }, on: [{ source: info.late ? "DraftAdminUUID" : "DraftUUID", target: "DraftUUID" }] });
    // SiblingEntity (D81): the draft of an active instance, or the active instance of a draft
    const keys = entity.fields.filter((f) => f.key && f.draft !== true).map((f) => ({ source: f.name, target: f.name }));
    entity.associations.push({ name: SIBLING_ENTITY, target: entity.name, kind: "association", cardinality: { min: 0, max: 1 }, on: keys, sibling: true });
    entity.draft = { view: `${entity.sqlView ?? sqlName(entity.name)}_all`.slice(0, 63), table: info.table, base: base.name, root: info.root, ...(info.collaborative ? { collaborative: true as const } : {}), ...(info.late ? { late: true as const } : {}) };
  }
  const text = (length: number): FieldModel["type"] => ({ kind: "char", length });
  const stamp: FieldModel["type"] = { kind: "timestampl" };
  const label = (l: string): FieldModel["annotations"] => ({ endusertext: { label: l } });
  const hiddenLabel = (l: string): FieldModel["annotations"] => ({ endusertext: { label: l }, ui: { hidden: true } });
  const textOf = (annotations: FieldModel["annotations"], element: string): FieldModel["annotations"] => ({ ...annotations, objectmodel: { text: { element: [element] } } });
  const userHelp = (annotations: FieldModel["annotations"]): FieldModel["annotations"] => ({ ...annotations, consumption: { valuehelpdefinition: [{ entity: { name: DRAFT_USER_VH_ENTITY, element: "UserID" } }] } });
  model.entities.push({
    name: DRAFT_ADMIN_ENTITY,
    kind: "view",
    root: false,
    sqlView: DRAFT_ADMIN_VIEW,
    // D92: as on SAP BTP, only the users and the dates are shown, the users with their names
    // D87: the elements of I_DraftAdministrativeData on SAP BTP
    fields: [
      { name: "DraftUUID", type: { kind: "raw", length: 16 }, key: true, annotations: hiddenLabel("Draft (Technical ID)") },
      { name: "DraftEntityType", type: text(30), key: true, annotations: hiddenLabel("Draft Entity ID") },
      { name: "CreationDateTime", type: stamp, key: false, annotations: { ...label("Draft Created On"), consumption: { filter: { selectiontype: "#INTERVAL", multipleselections: false } } } },
      { name: "CreatedByUser", type: text(12), key: false, annotations: userHelp(textOf(label("Draft Created By"), "CreatedByUserDescription")) },
      { name: "LastChangeDateTime", type: stamp, key: false, annotations: { ...label("Draft Last Changed On"), consumption: { filter: { selectiontype: "#INTERVAL", multipleselections: false } } } },
      { name: "LastChangedByUser", type: text(12), key: false, annotations: userHelp(textOf(label("Draft Last Changed By"), "LastChangedByUserDescription")) },
      { name: "DraftAccessType", type: text(1), key: false, annotations: hiddenLabel("Draft Access Type") },
      { name: "ProcessingStartDateTime", type: stamp, key: false, annotations: hiddenLabel("Draft In Process Since") },
      { name: "InProcessByUser", type: text(12), key: false, annotations: textOf(hiddenLabel("Draft In Process By"), "InProcessByUserDescription") },
      { name: "DraftIsKeptByUser", type: { kind: "bool" }, key: false, annotations: hiddenLabel("Draft Is Kept By User") },
      { name: "EnqueueStartDateTime", type: stamp, key: false, annotations: hiddenLabel("Draft Locked Since") },
      { name: "DraftIsCreatedByMe", type: { kind: "bool" }, key: false, annotations: hiddenLabel("Draft Created By Me"), currentUserIn: "CreatedByUser" },
      { name: "DraftIsLastChangedByMe", type: { kind: "bool" }, key: false, annotations: hiddenLabel("Draft Last Changed By Me"), currentUserIn: "LastChangedByUser" },
      { name: "DraftIsProcessedByMe", type: { kind: "bool" }, key: false, annotations: hiddenLabel("Draft In Process By Me"), currentUserIn: "InProcessByUser" },
      { name: "CreatedByUserDescription", type: text(80), key: false, annotations: hiddenLabel("Draft Created By (Description)") },
      { name: "LastChangedByUserDescription", type: text(80), key: false, annotations: hiddenLabel("Draft Last Changed By (Description)") },
      { name: "InProcessByUserDescription", type: text(80), key: false, annotations: hiddenLabel("Draft In Process By (Description)") },
    ],
    associations: [],
    annotations: label("Draft Administration Data"),
    draft: { admin: true },
  });
  model.service.entitySets.push({ name: DRAFT_ADMIN_ENTITY, entity: DRAFT_ADMIN_ENTITY, draftAdministrativeData: true });
  // D96: the users of the drafts as a value help of the creator and of the last changer
  model.entities.push({
    name: DRAFT_USER_VH_ENTITY,
    kind: "view",
    root: false,
    sqlView: DRAFT_USER_VH_VIEW,
    fields: [
      { name: "UserID", type: text(12), key: true, annotations: { ...label("User"), objectmodel: { text: { element: ["UserDescription"] } } } },
      { name: "UserDescription", type: text(80), key: false, annotations: label("User Name") },
    ],
    associations: [],
    annotations: label("Draft User"),
    // a view of the runtime, not of the sources
    draft: { admin: true },
  });
  model.service.entitySets.push({ name: DRAFT_USER_VH_ENTITY, entity: DRAFT_USER_VH_ENTITY, valueHelp: true });
  if ([...drafted.values()].some((d) => d.collaborative)) {
    // collaborative draft (D59): the users of a draft, DraftAdministrativeData/DraftAdministrativeUser
    const admin = model.entities.find((e) => e.name === DRAFT_ADMIN_ENTITY) as EntityModel;
    admin.associations.push({ name: DRAFT_USER_ENTITY, target: DRAFT_USER_ENTITY, kind: "association", cardinality: { min: 0, max: "*" }, on: [{ source: "DraftUUID", target: "DraftUUID" }] });
    model.entities.push({
      name: DRAFT_USER_ENTITY,
      kind: "view",
      root: false,
      sqlView: DRAFT_USER_TABLE,
      fields: [
        { name: "DraftUUID", type: { kind: "raw", length: 16 }, key: true, annotations: label("Draft") },
        { name: "UserID", type: text(12), key: true, annotations: label("User") },
        { name: "UserDescription", type: text(80), key: false, annotations: label("User Name") },
        { name: "UserAccessRole", type: text(1), key: false, annotations: label("Access Role") },
        { name: "UserEditingState", type: text(1), key: false, annotations: label("Editing State") },
      ],
      associations: [],
      annotations: label("Draft Administrative User"),
      draft: { admin: true },
    });
    model.service.entitySets.push({ name: DRAFT_USER_ENTITY, entity: DRAFT_USER_ENTITY, draftAdministrativeData: true });
  }
}

/** The ON pairs of projection associations name the target fields as the target projection does. */
function finalizeProjectionAssociations(entities: EntityModel[]): void {
  for (const entity of entities.filter((e) => e.kind === "projection")) {
    for (const association of entity.associations) {
      const target = entities.find((e) => same(e.name, association.target));
      if (target === undefined) {
        continue;
      }
      for (const pair of association.on) {
        const field = target.fields.find((f) => same(f.baseField ?? f.name, pair.target) || same(f.name, pair.target));
        if (field !== undefined) {
          pair.target = field.name;
        }
      }
    }
  }
}

/**
 * A CDS composition has no ON condition: it is the inverse of the to-parent association of the
 * child (`association to parent X as _P on $projection.ParentKey = _P.Key`).
 */
function deriveCompositionConditions(entities: EntityModel[], diagnostics: Diagnostics): void {
  for (const entity of entities) {
    for (const composition of entity.associations.filter((a) => a.kind === "composition" && a.on.length === 0)) {
      const child = entities.find((e) => same(e.name, composition.target));
      const toParent = child?.associations.find((a) => a.kind === "toParent" && same(a.target, entity.name));
      if (toParent === undefined) {
        diagnostics.error("CDS015", `${entity.name}.${composition.name}: ${composition.target} has no association to parent ${entity.name}`, composition.src);
        continue;
      }
      composition.on = toParent.on.map((pair) => ({ source: pair.target, target: pair.source }));
    }
  }
}

/** Cross-object checks: composition trees, projections against their base behavior. */
function checkBusinessObjects(entities: EntityModel[], behaviors: BehaviorModel[], diagnostics: Diagnostics): void {
  const model = { behaviors };
  for (const behavior of behaviors.filter((b) => b.implementationType === "managed")) {
    for (const entityBehavior of behavior.entities) {
      const entity = entities.find((e) => same(e.name, entityBehavior.entity));
      if (entity === undefined) {
        continue;
      }
      for (const composition of entity.associations.filter((a) => a.kind === "composition")) {
        if (!behavior.entities.some((e) => same(e.entity, composition.target))) {
          diagnostics.error("BDEF024", `${entity.name}.${composition.name}: the composition child ${composition.target} has no behavior in ${behavior.name}`, entityBehavior.src);
        }
      }
      if (!entity.root && !entity.associations.some((a) => a.kind === "toParent")) {
        diagnostics.error("BDEF025", `${entity.name}: a child entity needs an association to parent`, entityBehavior.src);
      }
      // D109: as on SAP, the direct children of an entity with late numbering have late numbering too
      if (entityBehavior.lateNumbering !== undefined) {
        for (const composition of entity.associations.filter((a) => a.kind === "composition")) {
          const child = behavior.entities.find((e) => same(e.entity, composition.target));
          if (child !== undefined && child.lateNumbering === undefined) {
            diagnostics.error("BDEF032", `${child.entity}: the child of ${entity.name}, which has late numbering, needs late numbering too`, child.src);
          }
        }
        if (entityBehavior.earlyNumbering) {
          diagnostics.error("BDEF032", `${entity.name}: early numbering and late numbering exclude each other`, entityBehavior.src);
        }
      }
    }
  }
  for (const behavior of behaviors.filter((b) => b.implementationType === "projection" || b.implementationType === "interface")) {
    const isInterface = behavior.implementationType === "interface";
    for (const projected of behavior.entities) {
      const entity = entities.find((e) => same(e.name, projected.entity));
      if (entity === undefined || entity.kind !== "projection" || entity.source === undefined) {
        diagnostics.error("BDEF026", `${projected.entity}: a ${isInterface ? "BO interface" : "projection BDEF"} must be defined on a projection view`, projected.src);
        continue;
      }
      // D160: a BO interface is defined on views with provider contract transactional_interface
      // (written on the root view; its child views have none, as on SAP)
      if (isInterface && (entity.root ? entity.providerContract !== "transactional_interface" : entity.providerContract !== undefined && entity.providerContract !== "transactional_interface")) {
        diagnostics.error("BDEF026", `${projected.entity}: a BO interface must be defined on a projection view with provider contract transactional_interface`, projected.src);
        continue;
      }
      const base = findEntityBehavior(model, entity.source);
      if (base === undefined || base.behavior.implementationType !== "managed") {
        diagnostics.error("BDEF026", `${projected.entity}: the projected entity ${entity.source} has no managed behavior`, projected.src);
        continue;
      }
      if (isInterface) {
        if (behavior.base !== undefined && behavior.base !== base.behavior.name) {
          diagnostics.error("BDEF026", `${projected.entity}: a BO interface is defined on one business object (${behavior.base}, not ${base.behavior.name})`, projected.src);
          continue;
        }
        behavior.base = base.behavior.name;
        // EML on the interface reads and writes the elements of the base by their names
        for (const field of entity.fields.filter((f) => f.draft !== true)) {
          if (field.expression !== undefined || (field.baseField !== undefined && !same(field.baseField, field.name))) {
            diagnostics.error("BDEF026", `${entity.name}.${field.name}: an element of a BO interface keeps the name of the element of ${entity.source} it projects (renamed and calculated elements are not supported, D160)`, field.src ?? projected.src);
          }
        }
        if (projected.alias !== projected.entity && !same(projected.alias, base.entity.alias)) {
          diagnostics.error("BDEF026", `${projected.entity}: the alias ${projected.alias} of a BO interface is the alias of its base entity (${base.entity.alias}, D160)`, projected.src);
        }
      }
      // D228: a projection BDEF gives a characteristic to a field that has none in the base (D207)
      for (const [name, location] of projectionCharacteristics.get(projected) ?? []) {
        const field = entity.fields.find((f) => same(f.name, name));
        const baseName = field?.baseField ?? name;
        const own = base.entity.fieldCharacteristics[baseName] ?? [];
        if (own.length > 0) {
          diagnostics.warning("BDEF040", `${projected.entity}: ${base.entity.entity} already gives field characteristics to ${baseName}; SAP refuses others in the projection BDEF (both are applied here)`, location);
        }
      }
      for (const operation of projected.operations) {
        const baseOperation = base.entity.operations.find((o) => o.kind === operation.kind);
        if (baseOperation === undefined || baseOperation.internal) {
          diagnostics.error("BDEF023", `${projected.entity}: use ${operation.kind}, but ${base.entity.entity} has no public ${operation.kind}`, projected.src);
        }
      }
      for (const action of projected.actions) {
        const baseAction = base.entity.actions.find((a) => same(a.name, action.name));
        if (baseAction === undefined || baseAction.internal) {
          diagnostics.error("BDEF023", `${projected.entity}: use ${action.kind} ${action.name}, but ${base.entity.entity} has no public ${action.kind} ${action.name}`, action.src);
        }
      }
      for (const association of projected.associations) {
        const projectedAssociation = entity.associations.find((a) => same(a.name, association.name));
        const baseName = projectedAssociation?.baseAssociation ?? association.name;
        const baseAssociation = base.entity.associations.find((a) => same(a.name, baseName));
        if (association.create && (baseAssociation === undefined || !baseAssociation.create || baseAssociation.createInternal)) {
          diagnostics.error("BDEF023", `${projected.entity}: use association ${association.name} { create; }, but the base does not allow it`, projected.src);
        }
      }
    }
  }
}

/** A BDEF source without its comments (D160: its header). */
function withoutBdefComments(source: string): string {
  return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
}

/**
 * The entities the SQL of a view reads: its data source, the ones it joins (D165), those of the
 * branches of a UNION (D106), and the targets of its path expressions (D100, `_Stats.NoShows`).
 */
function readEntities(entity: EntityModel, dictionary: Dictionary, resolve: (name: string) => EntityModel | undefined): string[] {
  const names = pathTargets(entity, resolve);
  if (entity.source !== undefined && (entity.kind === "projection" || (entity.kind === "view" && !dictionary.hasTable(entity.source)))) {
    names.push(entity.source);
  }
  for (const joined of entity.joins?.sources ?? []) {
    if (joined.entity !== undefined) names.push(joined.entity);
  }
  return [...names, ...(entity.union ?? []).flatMap(({ branch }) => readEntities(branch, dictionary, resolve))];
}

/**
 * D100: the entities the path expressions of an entity reach (its calculated elements, its WHERE
 * condition, the conditions of its joins), hop after hop: `from: "source"` starts at the source of
 * a projection.
 */
function pathTargets(entity: EntityModel, resolve: (name: string) => EntityModel | undefined): string[] {
  const paths: Array<Extract<CdsExpression, { kind: "path" }>> = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) collect(item);
    } else if (typeof value === "object" && value !== null) {
      const node = value as { kind?: unknown; associations?: unknown };
      if (node.kind === "path" && Array.isArray(node.associations)) {
        paths.push(value as Extract<CdsExpression, { kind: "path" }>);
      }
      for (const child of Object.values(value)) collect(child);
    }
  };
  collect(entity.fields.map((f) => f.expression));
  collect(entity.where);
  collect(entity.joins?.sources.map((j) => j.on));
  const targets: string[] = [];
  for (const path of paths) {
    let current: EntityModel | undefined = path.from === "self" ? entity : entity.source === undefined ? undefined : resolve(entity.source);
    for (const name of path.associations) {
      const association = current?.associations.find((a) => a.name.toUpperCase() === name.toUpperCase());
      if (association === undefined) break;
      targets.push(association.target);
      current = resolve(association.target);
    }
  }
  return targets;
}

