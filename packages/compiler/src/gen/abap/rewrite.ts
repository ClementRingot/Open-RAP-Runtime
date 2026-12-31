/**
 * The ABAP rewrite pass (decision D2): turns the behavior pools into standard ABAP that abaplint
 * types completely and the transpiler accepts, without changing their meaning.
 *
 * - `FOR BEHAVIOR OF` is removed from the global class;
 * - the RAP handler definitions (`METHODS x FOR VALIDATE ON SAVE …`) become plain methods whose
 *   parameters are typed with the derived types of the BDEF;
 * - `TYPE TABLE|STRUCTURE|RESPONSE FOR …` become references to the derived types interface;
 * - every EML statement becomes a sequence of calls to the kernel class ZRAP_EML, with the `#`
 *   of its operands made explicit and its inline declarations (`RESULT DATA(x)`) hoisted.
 *
 * Every replacement keeps the line count of the text it replaces, so that diagnostics on the
 * rewritten sources point to the original lines.
 */

import type * as abaplint from "@abaplint/core";
import {
  derivedType,
  derivedTypesInterfaceName,
  findEntity,
  same,
  type ActionModel,
  type BehaviorModel,
  type EntityBehaviorModel,
  type EntityModel,
  type HandlerParamRole,
  type Model,
} from "@open-rap/model";
import type { Diagnostics } from "../../diagnostics.js";
import { classifyMethodDefinition } from "../../ir/handlers.js";
import { bdefAssociations } from "./derived-types.js";
import {
  EmlSyntaxError,
  inferredTypeToken,
  inlineDeclaration,
  isEmlStatement,
  parseEml,
  type EmlStatement,
  type FieldSpec,
  type Operand,
} from "./eml.js";
import { bareOperandsInExpressions, MATH_FUNCTIONS } from "./bridges.js";
import { KERNEL_CLASS } from "./framework.js";
import { adjacent, joinTokens, SourceEdits, toks, type Tok } from "./tokens.js";

// ---------------------------------------------------------------------------------------------
// Catalog of the managed BDEFs

/**
 * D160: the behavior a BO interface gives to EML: the behavior of each base entity, under the
 * name and alias of the interface entity, restricted to the operations, actions and
 * associations the interface uses. `base` maps each interface entity to its base entity.
 */
export function interfaceBehavior(model: Model, iface: BehaviorModel): { behavior: BehaviorModel; base: Map<string, string> } | undefined {
  const base = model.behaviors.find((b) => b.implementationType === "managed" && same(b.name, iface.base ?? ""));
  if (base === undefined) {
    return undefined;
  }
  const map = new Map<string, string>();
  const entities: EntityBehaviorModel[] = [];
  for (const used of iface.entities) {
    const view = findEntity(model, used.entity);
    const baseEntity = base.entities.find((e) => view?.source !== undefined && same(e.entity, view.source));
    if (view === undefined || baseEntity === undefined) {
      continue;
    }
    map.set(used.entity, baseEntity.entity);
    entities.push({
      ...baseEntity,
      entity: used.entity,
      alias: used.alias,
      root: used.root,
      operations: baseEntity.operations.filter((o) => !o.internal && used.operations.some((u) => u.kind === o.kind)),
      actions: baseEntity.actions.filter((a) => !a.internal && used.actions.some((u) => same(u.name, a.name))),
      associations: used.associations.flatMap((u) => {
        const baseName = view.associations.find((a) => same(a.name, u.name))?.baseAssociation ?? u.name;
        const found = baseEntity.associations.find((a) => same(a.name, baseName));
        return found === undefined ? [] : [{ ...found, name: u.name, create: u.create && found.create && !found.createInternal }];
      }),
    });
  }
  return { behavior: { ...base, name: iface.name, implementationType: "interface", entities, ...(iface.draft === true || base.draft === true ? { draft: true } : {}) }, base: map };
}

export interface EntityInfo {
  bdef: BdefInfo;
  behavior: EntityBehaviorModel;
  cds: EntityModel;
  /** 1-based index of the entity in the BDEF (the `eN` of the derived type names). */
  index: number;
  /** The entity the runtime runs: its own, or the base entity of a BO interface (D160). */
  runtime: string;
}

export interface BdefInfo {
  behavior: BehaviorModel;
  /** Name of the derived types interface, lower case. */
  iface: string;
  entities: EntityInfo[];
  /** The BDEF the runtime runs: its own, or the base of a BO interface (D160). */
  runtime: string;
  /** D160: a BO interface (`interface;`) on the managed BDEF `runtime`; D227: a projection BDEF, run as one. */
  isInterface?: true;
}

export interface AssociationInfo {
  name: string;
  /** The association the runtime follows (of the base entity, for a BO interface). */
  runtime: string;
  /** 1-based index among the associations of the source entity (the `bN`). */
  index: number;
  target: EntityInfo;
}

export class BdefCatalog {
  public readonly bdefs: BdefInfo[] = [];

  /** D227: the projection BDEFs EML cannot run, with the reason. */
  private readonly refused = new Map<string, string>();

  /** `projections`: the projection BDEFs the ABAP names (upper case): EML runs them on their base (D227). */
  public constructor(
    public readonly model: Model,
    projections: ReadonlySet<string> = new Set(),
  ) {
    for (const behavior of model.behaviors.filter((b) => b.implementationType === "managed")) {
      const info: BdefInfo = { behavior, iface: derivedTypesInterfaceName(behavior.name).toLowerCase(), entities: [], runtime: behavior.name };
      behavior.entities.forEach((entity, i) => {
        const cds = findEntity(model, entity.entity);
        if (cds !== undefined) {
          info.entities.push({ bdef: info, behavior: entity, cds, index: i + 1, runtime: entity.entity });
        }
      });
      this.bdefs.push(info);
    }
    // D160: the BO interfaces, with the behavior of their base restricted to what they use; D227:
    // the projection BDEFs the same way
    const reused = model.behaviors.flatMap((b) => (b.implementationType === "interface" && b.base !== undefined ? [b] : b.implementationType === "projection" && projections.has(b.name.toUpperCase()) ? this.projection(b) : []));
    for (const behavior of reused) {
      const effective = interfaceBehavior(model, behavior);
      if (effective === undefined) {
        continue;
      }
      const info: BdefInfo = { behavior: effective.behavior, iface: derivedTypesInterfaceName(behavior.name).toLowerCase(), entities: [], runtime: behavior.base as string, isInterface: true };
      effective.behavior.entities.forEach((entity, i) => {
        const cds = findEntity(model, entity.entity);
        const runtime = effective.base.get(entity.entity);
        if (cds !== undefined && runtime !== undefined) {
          info.entities.push({ bdef: info, behavior: entity, cds, index: i + 1, runtime });
        }
      });
      this.bdefs.push(info);
    }
  }

  /** D227: a projection BDEF with its base; none when its elements have other names than those of the base. */
  private projection(behavior: BehaviorModel): BehaviorModel[] {
    const root = behavior.entities.map((e) => findEntity(this.model, e.entity)).find((e) => e?.source !== undefined);
    const base = this.model.behaviors.find((b) => b.implementationType === "managed" && b.entities.some((e) => same(e.entity, root?.source ?? "")));
    const renamed = behavior.entities.flatMap((e) => (findEntity(this.model, e.entity)?.fields ?? []).filter((f) => f.expression === undefined && f.draft !== true && f.baseField !== undefined && !same(f.baseField, f.name)).map((f) => `${e.entity}.${f.name}`));
    if (base === undefined) return [];
    if (renamed.length > 0) {
      this.refused.set(behavior.name.toUpperCase(), `it renames elements of its base (${renamed.join(", ")})`);
      return [];
    }
    return [{ ...behavior, base: base.name }];
  }

  /** Why EML cannot run a projection BDEF (D227). */
  public refusal(name: string): string {
    return this.refused.get(name.toUpperCase()) ?? "it has no managed base";
  }

  public bdef(name: string): BdefInfo | undefined {
    return this.bdefs.find((b) => same(b.behavior.name, name));
  }

  public isProjection(name: string): boolean {
    return this.model.behaviors.some((b) => b.implementationType === "projection" && same(b.name, name));
  }

  public entityOf(bdef: BdefInfo, name: string): EntityInfo | undefined {
    return bdef.entities.find((e) => same(e.behavior.alias, name) || same(e.behavior.entity, name));
  }

  /** An entity by its CDS name, in any managed BDEF. */
  public entityByName(name: string): EntityInfo | undefined {
    for (const bdef of this.bdefs) {
      const found = bdef.entities.find((e) => same(e.behavior.entity, name));
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }

  public associations(entity: EntityInfo): AssociationInfo[] {
    const result: AssociationInfo[] = [];
    for (const a of bdefAssociations(this.model, entity.bdef.behavior, entity.behavior)) {
      const target = entity.bdef.entities.find((e) => e.index === a.targetIndex);
      if (target !== undefined) {
        const runtime = entity.bdef.isInterface === true ? (entity.cds.associations.find((c) => same(c.name, a.name))?.baseAssociation ?? a.name) : a.name;
        result.push({ name: a.name, index: a.index, target, runtime });
      }
    }
    return result;
  }

  public association(entity: EntityInfo, name: string): AssociationInfo | undefined {
    return this.associations(entity).find((a) => same(a.name, name.replace(/^\\/, "")));
  }

  public action(entity: EntityInfo, name: string): { action: ActionModel; index: number } | undefined {
    const index = entity.behavior.actions.findIndex((a) => same(a.name, name));
    const action = entity.behavior.actions[index];
    return action === undefined ? undefined : { action, index: index + 1 };
  }
}

// ---------------------------------------------------------------------------------------------
// Errors

class RewriteError extends Error {
  public constructor(
    public readonly code: string,
    message: string,
    public readonly token?: Tok,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------------------------
// Paths of derived types: `zr_travel\\travel\_booking`, `travel~accept`, `zr_travel`

interface ResolvedPath {
  entity: EntityInfo;
  association?: AssociationInfo;
  action?: { action: ActionModel; index: number };
}

function resolvePath(catalog: BdefCatalog, token: Tok, pool: BdefInfo | undefined): ResolvedPath {
  const text = token.str;
  const m = /^([^\\~]+)(?:\\\\([^\\~]+))?(?:\\([^\\~]+))?(?:~(.+))?$/.exec(text);
  if (m === null) {
    throw new RewriteError("ABP006", `cannot read the entity path ${text}`, token);
  }
  const [, head = "", alias, association, action] = m;
  let entity: EntityInfo | undefined;
  if (alias !== undefined) {
    const bdef = catalog.bdef(head);
    if (bdef === undefined) {
      throw unknownBdef(catalog, head, token);
    }
    entity = catalog.entityOf(bdef, alias);
    if (entity === undefined) {
      throw new RewriteError("ABP006", `${bdef.behavior.name} has no entity ${alias}`, token);
    }
  } else {
    entity = (pool === undefined ? undefined : catalog.entityOf(pool, head)) ?? catalog.entityByName(head);
    if (entity === undefined) {
      const bdef = catalog.bdef(head);
      entity = bdef?.entities.find((e) => e.behavior.root) ?? bdef?.entities[0];
    }
    if (entity === undefined) {
      throw unknownBdef(catalog, head, token);
    }
  }
  const result: ResolvedPath = { entity };
  if (association !== undefined) {
    const found = catalog.association(entity, association);
    if (found === undefined) {
      throw new RewriteError("ABP006", `${entity.behavior.alias} has no association ${association} to an entity of ${entity.bdef.behavior.name}`, token);
    }
    result.association = found;
  }
  if (action !== undefined) {
    const found = catalog.action(entity, action);
    if (found === undefined) {
      throw new RewriteError("ABP006", `${entity.behavior.alias} has no action or function ${action}`, token);
    }
    result.action = found;
  }
  return result;
}

function unknownBdef(catalog: BdefCatalog, name: string, token: Tok): RewriteError {
  if (catalog.isProjection(name)) {
    return new RewriteError("ABP007", `EML and derived types of the projection ${name.toUpperCase()} are not supported, ${catalog.refusal(name)}: use the base behavior definition`, token);
  }
  return new RewriteError("ABP006", `unknown behavior definition or entity ${name} (it must be a managed BDEF of the service)`, token);
}

/** D134: an event of a path `entity~event` (entity name or alias of the BDEF of the class). */
function resolveEvent(catalog: BdefCatalog, token: Tok, pool: BdefInfo | undefined): { entity: EntityInfo; index: number; name: string } {
  const m = /^(.+)~([^~\\]+)$/.exec(token.str);
  if (m === null) {
    throw new RewriteError("ABP006", `cannot read the event ${token.str} (entity~event)`, token);
  }
  const { entity } = resolvePath(catalog, { ...token, str: m[1] ?? "" }, pool);
  const index = (entity.behavior.events ?? []).findIndex((e) => same(e.name, m[2] ?? ""));
  const event = entity.behavior.events?.[index];
  if (event === undefined) {
    throw new RewriteError("ABP006", `${entity.behavior.alias} has no event ${m[2] ?? ""}`, token);
  }
  return { entity, index: index + 1, name: event.name };
}

// ---------------------------------------------------------------------------------------------
// TYPE TABLE|STRUCTURE|RESPONSE|REQUEST FOR …

const TYPE_KINDS = new Set(["TABLE", "STRUCTURE", "RESPONSE", "REQUEST"]);

/** Derived type of `TYPE <shape> FOR <words> <path>`, as `iface=>name`. */
function derivedTypeName(catalog: BdefCatalog, shape: string, words: string[], pathToken: Tok, pool: BdefInfo | undefined): string {
  const key = words.join(" ");
  const fail = (): never => {
    throw new RewriteError("ABP007", `TYPE ${shape} FOR ${key} is not supported`, pathToken);
  };
  if (shape === "REQUEST") {
    if (key !== "CHANGE" && key !== "DELETE") {
      return fail();
    }
    const path = resolvePath(catalog, pathToken, pool);
    return `${path.entity.bdef.iface}=>${key === "CHANGE" ? derivedType.requestChange : derivedType.requestDelete}`;
  }
  if (shape === "RESPONSE") {
    const m = /^(FAILED|REPORTED|MAPPED)(?: (EARLY|LATE))?$/.exec(key);
    if (m === null) {
      return fail();
    }
    const path = resolvePath(catalog, pathToken, pool);
    const late = m[2] === "LATE";
    const name = { FAILED: late ? derivedType.failedLate : derivedType.failedEarly, REPORTED: late ? derivedType.reportedLate : derivedType.reportedEarly, MAPPED: late ? derivedType.mappedLate : derivedType.mappedEarly }[m[1] as "FAILED" | "REPORTED" | "MAPPED"];
    return `${path.entity.bdef.iface}=>${name}`;
  }
  const table = shape === "TABLE";
  if (key === "EVENT") {
    // D134: TYPE TABLE|STRUCTURE FOR EVENT entity~event
    const event = resolveEvent(catalog, pathToken, pool);
    const e = event.entity.index;
    return `${event.entity.bdef.iface}=>${table ? derivedType.event(e, event.index) : derivedType.eventRow(e, event.index)}`;
  }
  const path = resolvePath(catalog, pathToken, pool);
  const e = path.entity.index;
  const b = path.association?.index;
  const a = path.action?.index;
  const needAssociation = (): number => b ?? fail();
  const needAction = (): number => a ?? fail();
  const response = key.replace(/ (EARLY|LATE)$/, "");
  let name: string;
  switch (response) {
    case "CHANGE":
      name = table ? derivedType.change(e) : derivedType.changeRow(e);
      break;
    case "CREATE":
      name = b === undefined ? (table ? derivedType.create(e) : derivedType.createRow(e)) : table ? derivedType.assocCreate(e, b) : `ts_e${e}_b${b}_cre`;
      break;
    case "UPDATE":
      name = table ? derivedType.update(e) : derivedType.updateRow(e);
      break;
    case "DELETE":
      name = table ? derivedType.delete(e) : `ts_e${e}_del`;
      break;
    case "LOCK":
      name = table ? derivedType.lock(e) : `ts_e${e}_lock`;
      break;
    case "READ IMPORT":
      name = b === undefined ? (table ? derivedType.readImport(e) : `ts_e${e}_rimp`) : table ? derivedType.assocReadImport(e, b) : `ts_e${e}_b${b}_rimp`;
      break;
    case "READ RESULT":
      name =
        b === undefined
          ? table
            ? derivedType.readResult(e)
            : derivedType.readResultRow(e)
          : table
            ? derivedType.assocReadResult(e, b)
            : derivedType.readResultRow((path.association as AssociationInfo).target.index);
      break;
    case "READ LINK":
      name = table ? derivedType.assocLink(e, needAssociation()) : `ts_e${e}_b${needAssociation()}_link`;
      break;
    case "ACTION IMPORT":
    case "FUNCTION IMPORT":
      name = table ? derivedType.actionImport(e, needAction()) : `ts_e${e}_a${needAction()}_imp`;
      break;
    case "ACTION RESULT":
    case "FUNCTION RESULT":
      name = table ? derivedType.actionResult(e, needAction()) : `ts_e${e}_a${needAction()}_res`;
      break;
    case "FAILED":
      name = table ? derivedType.failedRows(e) : `ts_e${e}_failr`;
      break;
    case "REPORTED":
      name = table ? derivedType.reportedRows(e) : `ts_e${e}_repr`;
      break;
    case "MAPPED":
      name = table ? derivedType.mappedRows(e) : `ts_e${e}_mapr`;
      break;
    case "DETERMINATION":
    case "VALIDATION":
    case "KEY OF":
    case "AUTHORIZATION KEY":
    case "INSTANCE AUTHORIZATION KEY":
    case "INSTANCE FEATURES KEY":
    case "PERMISSIONS KEY":
      name = table ? derivedType.keys(e) : `ts_e${e}_keys`;
      break;
    case "AUTHORIZATION REQUEST":
    case "INSTANCE AUTHORIZATION REQUEST":
      name = table ? fail() : derivedType.instanceAuthRequest(e);
      break;
    case "AUTHORIZATION RESULT":
    case "INSTANCE AUTHORIZATION RESULT":
      name = table ? derivedType.instanceAuthResult(e) : `ts_e${e}_iauth_r`;
      break;
    case "GLOBAL AUTHORIZATION REQUEST":
      name = table ? fail() : derivedType.globalAuthRequest(e);
      break;
    case "GLOBAL AUTHORIZATION RESULT":
      name = table ? fail() : derivedType.globalAuthResult(e);
      break;
    case "INSTANCE FEATURES REQUEST":
      name = table ? fail() : derivedType.instanceFeaturesRequest(e);
      break;
    case "INSTANCE FEATURES RESULT":
      name = table ? derivedType.instanceFeaturesResult(e) : `ts_e${e}_ifeat_r`;
      break;
    case "PERMISSIONS REQUEST":
      name = table ? fail() : derivedType.permissionsRequest(e);
      break;
    case "PERMISSIONS RESULT":
      name = table ? fail() : derivedType.permissionsResult(e);
      break;
    case "GLOBAL FEATURES REQUEST":
      name = table ? fail() : derivedType.globalFeaturesRequest(e);
      break;
    case "GLOBAL FEATURES RESULT":
      name = table ? fail() : derivedType.globalFeaturesResult(e);
      break;
    default:
      return fail();
  }
  return `${path.entity.bdef.iface}=>${name}`;
}

const TYPE_WORDS = new Set([
  "CREATE",
  "UPDATE",
  "DELETE",
  "LOCK",
  "READ",
  "IMPORT",
  "RESULT",
  "LINK",
  "ACTION",
  "FUNCTION",
  "FAILED",
  "REPORTED",
  "MAPPED",
  "EARLY",
  "LATE",
  "DETERMINATION",
  "VALIDATION",
  "KEY",
  "OF",
  "INSTANCE",
  "GLOBAL",
  "AUTHORIZATION",
  "FEATURES",
  "REQUEST",
  "CHANGE",
  "PERMISSIONS",
  "HIERARCHY",
  "EVENT",
  "ONLY",
  "ENTITY",
]);

/** Glues a path token with the tokens written against it (`zr_travel`, `\`, `\travel`). */
function gluePath(tokens: Tok[], start: number): { token: Tok; next: number } {
  const first = tokens[start] as Tok;
  let last = first;
  let text = first.str;
  let i = start + 1;
  for (; i < tokens.length; i++) {
    const t = tokens[i] as Tok;
    if (!(last.endRow === t.row && last.endCol === t.col) || t.str === "." || t.str === ",") {
      break;
    }
    text += t.str;
    last = t;
  }
  return { token: { ...first, str: text, upper: text.toUpperCase(), endRow: last.endRow, endCol: last.endCol }, next: i };
}

// ---------------------------------------------------------------------------------------------
// The pass

export interface RewriteContext {
  catalog: BdefCatalog;
  diagnostics: Diagnostics;
  /** Path of the original file, for the diagnostics. */
  file: string;
  /** The BDEF the behavior pool implements, for the paths written with an alias only. */
  pool?: BdefInfo;
  /** Saver classes of the object (upper case) and whether they inherit from cl_abap_behavior_saver_failed. */
  saverClasses?: Map<string, boolean>;
  /** The class whose definition or implementation is being rewritten. */
  current?: { name: string; part: "definition" | "implementation" } | undefined;
  /** Consumption model classes of a service consumption model (SCM2), upper case. */
  modelProviders?: Set<string>;
  /** SELECT loops being rewritten (D102): true when the loop became INTO TABLE and LOOP AT. */
  selectLoops?: boolean[];
  /** Counter of the variables the rewrite declares. */
  generated?: number;
  /**
   * D185: the local classes of a test include the generation leaves out (upper case): the
   * production code only names them as friends (CLASS ltc DEFINITION DEFERRED FOR TESTING).
   */
  testClasses?: Set<string>;
  /** D185: the file is a test include or a global test class: it may write the database. */
  testCode?: boolean;
  /** D212: a handler class of an HTTP service, which ends its LUWs itself: it may write tables. */
  tableWrites?: boolean;
  /** Methods the file defines (upper case): a call of one is not a built-in function (D180). */
  methods?: Set<string>;
}

/**
 * Consumption model classes generated by a service consumption model (SCM2): `INHERITING FROM
 * /iwbep/cl_v4_abs_pm_model_prov`. Their model definition uses the /iwbep/if_v4_pm_* interfaces of
 * the SAP Gateway; the client proxy of the application reads the $metadata of the remote service
 * instead, so the rewrite keeps the types and constants of these classes only (D31).
 */
export function findModelProviders(files: readonly abaplint.ABAPFile[]): Set<string> {
  const providers = new Set<string>();
  for (const file of files) {
    for (const statement of file.getStatements()) {
      if (statement.get().constructor.name !== "ClassDefinition") {
        continue;
      }
      const m = /^CLASS (\S+) DEFINITION .*INHERITING FROM \/IWBEP\/CL_V4_ABS_PM_MODEL_PROV\b/i.exec(statement.concatTokens().replace(/\s+/g, " "));
      if (m !== null) {
        providers.add((m[1] ?? "").toUpperCase());
      }
    }
  }
  return providers;
}

/** Statements of the definition of a consumption model class that stay: its types and constants. */
const MODEL_PROVIDER_KEPT = new Set(["ClassDefinition", "Public", "Protected", "Private", "Type", "TypeBegin", "TypeEnd", "TypeEnumBegin", "TypeEnumEnd", "Constant", "ConstantBegin", "ConstantEnd", "EndClass", "ClassImplementation"]);

/** Local saver classes of an object: `INHERITING FROM cl_abap_behavior_saver[_failed]`. */
export function findSaverClasses(files: readonly abaplint.ABAPFile[]): Map<string, boolean> {
  const savers = new Map<string, boolean>();
  for (const file of files) {
    for (const statement of file.getStatements()) {
      if (statement.get().constructor.name !== "ClassDefinition") {
        continue;
      }
      const text = statement.concatTokens().replace(/\s+/g, " ");
      const m = /^CLASS (\S+) DEFINITION .*INHERITING FROM (CL_ABAP_BEHAVIOR_SAVER(?:_FAILED)?)\b/i.exec(text);
      if (m !== null) {
        savers.set((m[1] ?? "").toUpperCase(), (m[2] ?? "").toUpperCase().endsWith("_FAILED"));
      }
    }
  }
  return savers;
}

const KERNEL = KERNEL_CLASS.toLowerCase();

const literal = (s: string): string => `\`${s.toUpperCase()}\``;

/** Rewrites one ABAP file of a class or interface; returns the new source. */
export function rewriteAbapFile(file: abaplint.ABAPFile, context: RewriteContext): string {
  const edits = new SourceEdits(file.getRaw());
  context.methods = definedMethods(file);
  let methodStart: Tok | undefined;
  for (const statement of file.getStatements()) {
    const tokens = toks(statement.getTokens());
    if (tokens.length === 0) {
      continue;
    }
    const kind = statement.get().constructor.name;
    if (kind === "ClassDefinition" || kind === "ClassImplementation") {
      context.current = { name: (tokens[1]?.str ?? "").toUpperCase(), part: kind === "ClassDefinition" ? "definition" : "implementation" };
    } else if (kind === "EndClass") {
      context.current = undefined;
    }
    if (context.current !== undefined && context.modelProviders?.has(context.current.name) === true) {
      // a consumption model class: its types and constants only
      if (kind === "MethodImplementation") {
        methodStart = tokens[0];
      } else if (kind === "EndMethod" && methodStart !== undefined) {
        edits.replace(methodStart, tokens[tokens.length - 1] as Tok, "");
        methodStart = undefined;
      } else if (methodStart === undefined && !MODEL_PROVIDER_KEPT.has(kind) && kind !== "Comment" && kind !== "Empty") {
        edits.replace(tokens[0] as Tok, tokens[tokens.length - 1] as Tok, "");
      }
      continue;
    }
    try {
      rewriteStatement(kind, tokens, edits, context);
      if (!NO_EXPRESSION_BRIDGES.has(kind) && !isEmlStatement(tokens)) {
        for (const [token, text] of bridgedExpressions(tokens, context)) {
          edits.replaceRange({ row: token.row, col: token.col }, { row: token.endRow, col: token.endCol }, text);
        }
      }
    } catch (error) {
      if (error instanceof RewriteError) {
        const at = error.token ?? tokens[0];
        context.diagnostics.error(error.code, error.message, { file: context.file, line: at?.row ?? 1, column: at?.col ?? 1 });
      } else if (error instanceof EmlSyntaxError) {
        const at = error.token ?? tokens[tokens.length - 1];
        context.diagnostics.error("ABP005", `EML: ${error.message}`, { file: context.file, line: at?.row ?? 1, column: at?.col ?? 1 });
      } else {
        throw error;
      }
    }
  }
  return edits.size === 0 ? file.getRaw() : edits.apply();
}

/**
 * D180: statements whose expressions are not ABAP expressions (ABAP SQL, declarations) or that the
 * rewrite writes whole; the bridges of expressions leave them as they are.
 */
const NO_EXPRESSION_BRIDGES = new Set([
  "Select",
  "SelectLoop",
  "InsertDatabase",
  "UpdateDatabase",
  "ModifyDatabase",
  "DeleteDatabase",
  "OpenCursor",
  "With",
  "WithLoop",
  "MethodDef",
  "ClassDefinition",
  "ClassImplementation",
  "Comment",
  "Empty",
  "Unknown",
]);

/** Methods defined or implemented in the file, upper case (an interface method by its own name). */
function definedMethods(file: abaplint.ABAPFile): Set<string> {
  const methods = new Set<string>();
  for (const statement of file.getStatements()) {
    const kind = statement.get().constructor.name;
    if (kind === "MethodDef" || kind === "MethodImplementation") {
      const name = statement.getTokens()[1]?.getStr().toUpperCase() ?? "";
      methods.add(name.slice(name.lastIndexOf("~") + 1));
    }
  }
  return methods;
}

/**
 * D180, the bridges in the expressions of a statement abaplint parses: IS NOT INITIAL after a data
 * object written as a condition of xsdbool( ), boolc( ) or COND (9.19), and the kernel method of a
 * built-in function of 9.15 and 9.16 (factorial( ), erf( ), …) unless the class defines a method
 * of that name.
 */
function bridgedExpressions(tokens: readonly Tok[], context: RewriteContext): Map<Tok, string> {
  const result = bareOperandsInExpressions(tokens);
  tokens.forEach((t, i) => {
    const next = tokens[i + 1];
    const previous = tokens[i - 1];
    if (
      MATH_FUNCTIONS.has(t.upper) &&
      next !== undefined &&
      next.str === "(" &&
      adjacent(t, next) &&
      !(previous !== undefined && ["->", "=>", "~", "-"].includes(previous.str) && adjacent(previous, t)) &&
      context.methods?.has(t.upper) !== true
    ) {
      result.set(t, `${KERNEL_CLASS.toLowerCase()}=>math_${t.str.toLowerCase()}${(result.get(t) ?? t.str).slice(t.str.length)}`);
    }
  });
  return result;
}

/**
 * abaplint statements of ABAP SQL that a behavior pool cannot use (decision D26): the writes (a
 * managed business object is written by the RAP runtime, the code changes it with EML) and the
 * common table expressions, which the transpiler does not translate. SELECT and the cursors read
 * the tables and CDS entities of the application.
 */
const SQL_WRITES = new Set(["InsertDatabase", "UpdateDatabase", "ModifyDatabase", "DeleteDatabase"]);
const SQL_CTE = new Set(["WithLoop", "With"]);

function rewriteStatement(kind: string, tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const last = tokens[tokens.length - 1] as Tok;
  if (isEmlStatement(tokens)) {
    if (last.str !== ".") {
      throw new RewriteError("ABP005", "EML statements cannot be chained", tokens[0]);
    }
    const statement = parseEml(tokens.slice(0, -1));
    edits.replace(tokens[0] as Tok, last, emlCode(statement, context));
    return;
  }
  // ABAP for Cloud Development (D91): the system fields are read-only, function modules are not
  // released (the message of SAP BTP for sy-subrc)
  if ((kind === "Move" || kind === "Clear") && tokens.length > 1) {
    // the target, as tokens: sy - subrc
    const start = kind === "Move" ? 0 : 1;
    const target = tokens[start];
    const field = tokens[start + 2];
    if (target?.upper === "SY" && tokens[start + 1]?.str === "-" && field !== undefined && (kind === "Clear" || tokens[start + 3]?.str === "=")) {
      throw new RewriteError("ABP012", `Only reads can be performed on the field "SY-${field.upper}" in the current ABAP language version.`, target);
    }
  }
  if (kind === "CallFunction") {
    throw new RewriteError("ABP012", `CALL FUNCTION ${tokens[2]?.str ?? ""}: a function module is not released for ABAP for Cloud Development; call a released class instead`, tokens[0]);
  }
  const inSaver = context.current !== undefined && context.saverClasses?.has(context.current.name) === true;
  if (SQL_WRITES.has(kind)) {
    if (context.testCode !== true && context.tableWrites !== true && (!inSaver || context.current?.part !== "implementation")) {
      throw new RewriteError("ABP007", `${tokens[0]?.upper ?? ""} on a database table is only possible in the saver class (save_modified, with additional or unmanaged save): the RAP runtime writes the business object, change it with EML (MODIFY ENTITIES)`, tokens[0]);
    }
    const mapping = tokens.some((t, n) => t.upper === "MAPPING" && tokens[n + 1]?.upper === "FROM" && tokens[n + 2]?.upper === "ENTITY");
    if (mapping) {
      lowerEntityMapping(tokens, edits);
    } else {
      lowerTableWrite(tokens, edits);
    }
    return;
  }
  if (kind === "MethodDef" && inSaver && context.current?.part === "definition" && rewriteSaverMethod(tokens, edits, context)) {
    return;
  }
  if (kind === "With") {
    commonTableExpressions(tokens, edits, context);
    return;
  }
  if (SQL_CTE.has(kind)) {
    throw new RewriteError("ABP007", "WITH into a work area or in a loop (ENDWITH) is not supported: read the result INTO TABLE", tokens[0]);
  }
  if (kind === "EndSelect") {
    if (context.selectLoops?.pop() === true) {
      edits.replace(tokens[0] as Tok, tokens[0] as Tok, "ENDLOOP");
    }
    return;
  }
  if (kind === "Select" || kind === "SelectLoop") {
    tokens = bindUnion(tokens, edits, context);
    bindSelectHosts(tokens, edits, context);
    bindViewParameters(tokens, edits);
    plainColumns(tokens, edits);
    bindOffset(tokens, edits);
    checkNamedSqlFunctions(tokens);
  }
  if (kind === "SelectLoop") {
    const rewritten = !selectsAllFields(tokens);
    if (rewritten) {
      selectLoopAsTable(tokens, edits, context);
    }
    (context.selectLoops ??= []).push(rewritten);
    return;
  }
  if (kind === "Select") {
    declareSelectTarget(tokens, edits);
    return;
  }
  if (kind === "Loop") {
    loopBoundsAsIntegers(tokens, edits);
    return;
  }
  const head = `${tokens[0]?.upper ?? ""} ${tokens[1]?.upper ?? ""}`;
  if (head === "RAISE ENTITY" && tokens[2]?.upper === "EVENT") {
    rewriteRaiseEvent(tokens, edits, context);
    return;
  }
  if (kind === "ClassDeferred" && context.testClasses?.has(tokens[1]?.upper ?? "") === true) {
    edits.replace(tokens[0] as Tok, last, "");
    return;
  }
  if (kind === "ClassDefinition") {
    dropTestFriends(tokens, edits, context);
    // FOR BEHAVIOR OF (behavior pool), FOR EVENTS OF (RAP event handler class, D134)
    const i = tokens.findIndex((t, n) => t.upper === "FOR" && (tokens[n + 1]?.upper === "BEHAVIOR" || tokens[n + 1]?.upper === "EVENTS") && tokens[n + 2]?.upper === "OF");
    if (i >= 0 && tokens[i + 3] !== undefined) {
      edits.replace(tokens[i] as Tok, tokens[i + 3] as Tok, "");
    }
    return;
  }
  if (kind === "MethodDef" && tokens[2]?.upper === "FOR" && tokens[3]?.upper === "ENTITY" && tokens[4]?.upper === "EVENT") {
    rewriteEventHandlerDefinition(tokens, edits, context);
    return;
  }
  if (kind === "MethodDef" && rewriteHandlerDefinition(tokens, edits, context)) {
    return;
  }
  rewriteDerivedTypes(tokens, edits, context);
}

/** D185: the test classes left out of the production code, out of the FRIENDS of a class definition. */
function dropTestFriends(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const friends = tokens.findIndex((t) => t.upper === "FRIENDS");
  if (friends < 0 || context.testClasses === undefined) {
    return;
  }
  const names = tokens.slice(friends + 1, -1);
  const dropped = names.filter((t) => context.testClasses?.has(t.upper) === true);
  if (dropped.length === 0) {
    return;
  }
  if (dropped.length < names.length) {
    dropped.forEach((t) => edits.replace(t, t, ""));
    return;
  }
  const first = tokens[friends - 1]?.upper === "GLOBAL" ? friends - 1 : friends;
  edits.replace(tokens[first] as Tok, names[names.length - 1] as Tok, "");
}

/**
 * The saver methods of a managed BO with additional or unmanaged save, declared by redefinition:
 * save_modified gets its parameters typed with the derived types of the BDEF (REQUEST FOR CHANGE,
 * REQUEST FOR DELETE, RESPONSE FOR REPORTED/FAILED LATE), the others become plain methods.
 */
function rewriteSaverMethod(tokens: Tok[], edits: SourceEdits, context: RewriteContext): boolean {
  const name = tokens[1];
  const redefinition = tokens[2];
  if (name === undefined || redefinition?.upper !== "REDEFINITION") {
    return false;
  }
  const method = name.upper;
  if (method === "ADJUST_NUMBERS") {
    // D109: late numbering, CHANGING mapped (MAPPED LATE: %pre with %pid and %tmp, %key) and reported
    const pool = context.pool;
    if (pool === undefined) {
      throw new RewriteError("ABP007", "adjust_numbers outside of the behavior pool of a BDEF", name);
    }
    const t = (type: string): string => `${pool.iface}=>${type}`;
    const failed = context.saverClasses?.get(context.current?.name ?? "") === true ? ` failed TYPE ${t(derivedType.failedLate)}` : "";
    edits.replace(redefinition, redefinition, `CHANGING mapped TYPE ${t(derivedType.mappedLate)} reported TYPE ${t(derivedType.reportedLate)}${failed}`);
    return true;
  }
  if (method !== "SAVE_MODIFIED") {
    edits.replace(redefinition, redefinition, "");
    return true;
  }
  const pool = context.pool;
  if (pool === undefined) {
    throw new RewriteError("ABP007", "save_modified outside of the behavior pool of a BDEF", name);
  }
  const t = (type: string): string => `${pool.iface}=>${type}`;
  const failed = context.saverClasses?.get(context.current?.name ?? "") === true ? ` failed TYPE ${t(derivedType.failedLate)}` : "";
  edits.replace(
    redefinition,
    redefinition,
    `IMPORTING create TYPE ${t(derivedType.requestChange)} update TYPE ${t(derivedType.requestChange)} delete TYPE ${t(derivedType.requestDelete)} CHANGING reported TYPE ${t(derivedType.reportedLate)}${failed}`,
  );
  return true;
}

/**
 * `INSERT|UPDATE|MODIFY|DELETE dbtab FROM [TABLE] @src [INDICATORS SET STRUCTURE %control]
 * MAPPING FROM ENTITY`: the BDEF mapping of the entity to the table is applied by the kernel, which
 * writes the rows (the transpiler does not know these RAP additions). Other writes are left to the
 * transpiler.
 */
function lowerEntityMapping(tokens: Tok[], edits: SourceEdits): void {
  const mapping = tokens.findIndex((t, n) => t.upper === "MAPPING" && tokens[n + 1]?.upper === "FROM" && tokens[n + 2]?.upper === "ENTITY");
  if (mapping < 0) {
    return;
  }
  const operation = tokens[0]?.upper ?? "";
  const table = tokens[1];
  const from = tokens[2];
  if (table === undefined || from?.upper !== "FROM") {
    throw new RewriteError("ABP007", `${operation} … MAPPING FROM ENTITY: only the form ${operation} dbtab FROM [TABLE] @source is supported`, tokens[0]);
  }
  const isTable = tokens[3]?.upper === "TABLE";
  const sourceStart = isTable ? 4 : 3;
  const indicators = tokens.findIndex((t, n) => t.upper === "INDICATORS" && n > sourceStart);
  const sourceEnd = indicators >= 0 ? indicators : mapping;
  const source = tokens.slice(sourceStart, sourceEnd);
  if (source[0]?.str !== "@" || source.length < 2) {
    throw new RewriteError("ABP007", `${operation} … MAPPING FROM ENTITY: the source must be a host variable (@source)`, tokens[sourceStart]);
  }
  let operand = joinTokens(source.slice(1));
  if (source[1]?.str === "(" && source[source.length - 1]?.str === ")") {
    operand = joinTokens(source.slice(2, -1));
  }
  const last = tokens[tokens.length - 1] as Tok;
  const end = last.str === "." ? (tokens[tokens.length - 2] as Tok) : last;
  const flags = indicators >= 0 ? " indicators = abap_true" : "";
  edits.replace(tokens[0] as Tok, end, `${KERNEL}=>sql_write( operation = ${literal(operation)} table = ${literal(table.str)} ${isTable ? "rows" : "row"} = ${operand}${flags} )`);
}

/**
 * `INSERT|UPDATE|MODIFY|DELETE dbtab FROM [TABLE] @source` and `INSERT INTO dbtab VALUES @source`
 * (D102): written by the kernel, which reads the rows by the columns of the table with their exact
 * values. The transpiler passes packed numbers (amounts, TIMESTAMPL) through JavaScript numbers
 * (about 15 significant digits) and drops the work area of `DELETE dbtab FROM @wa` (the statement
 * would delete every row). The other forms (`UPDATE dbtab SET … WHERE`, `DELETE FROM dbtab WHERE`,
 * a subquery, a dynamic table) are left to the transpiler.
 */
function lowerTableWrite(tokens: Tok[], edits: SourceEdits): void {
  const operation = tokens[0]?.upper ?? "";
  const last = tokens[tokens.length - 1] as Tok;
  const end = last.str === "." ? tokens.length - 1 : tokens.length;
  let table: Tok | undefined;
  let sourceStart: number;
  let isTable = false;
  if (operation === "INSERT" && tokens[1]?.upper === "INTO" && tokens[3]?.upper === "VALUES") {
    table = tokens[2];
    sourceStart = 4;
  } else if (tokens[2]?.upper === "FROM" && tokens[1] !== undefined && tokens[1].upper !== "FROM" && tokens[1].str !== "(") {
    table = tokens[1];
    isTable = tokens[3]?.upper === "TABLE";
    sourceStart = isTable ? 4 : 3;
  } else {
    if (operation === "UPDATE" && tokens[2]?.upper === "SET") {
      exactSetValues(tokens, edits);
    }
    return;
  }
  const source = tokens.slice(sourceStart, end);
  if (table === undefined || source[0]?.str !== "@" || source.length < 2) {
    return;
  }
  let operand: string;
  if (source[1]?.str === "(") {
    if (source[source.length - 1]?.str !== ")") return;
    operand = joinTokens(source.slice(2, -1));
  } else {
    // a plain host variable, possibly with components: nothing else may follow it
    if (!source.slice(1).every((t, n) => n % 2 === 0 ? /^[A-Za-z_%/][\w%/]*$/.test(t.str) : t.str === "-" || t.str === "->")) return;
    operand = joinTokens(source.slice(1));
  }
  const close = last.str === "." ? (tokens[tokens.length - 2] as Tok) : last;
  edits.replace(tokens[0] as Tok, close, `${KERNEL}=>sql_write_table( operation = ${literal(operation)} table = ${literal(table.str)} ${isTable ? "rows" : "row"} = ${operand} )`);
}

/**
 * `UPDATE dbtab SET col = @value, … WHERE …` (D218): the transpiler writes a packed number (an
 * amount, a TIMESTAMPL) through a JavaScript number, about 15 significant digits. A host variable
 * alone on the right of a SET becomes `@( zrap_eml=>sql_value( value ) )`, its exact value as
 * text; the database converts it to the type of the column.
 */
function exactSetValues(tokens: Tok[], edits: SourceEdits): void {
  for (let i = 3; i < tokens.length && tokens[i]?.upper !== "WHERE"; i++) {
    if (tokens[i]?.str !== "=" || tokens[i + 1]?.str !== "@" || tokens[i + 2]?.str === "(") continue;
    let last = i + 2;
    while ((tokens[last + 1]?.str === "-" || tokens[last + 1]?.str === "->") && tokens[last + 2] !== undefined && adjacent(tokens[last] as Tok, tokens[last + 1] as Tok)) {
      last += 2;
    }
    const after = tokens[last + 1];
    if (after === undefined || after.str === "," || after.str === "." || after.upper === "WHERE" || tokens[last + 2]?.str === "=") {
      edits.replace(tokens[i + 1] as Tok, tokens[last] as Tok, `@( ${KERNEL}=>sql_value( ${joinTokens(tokens.slice(i + 2, last + 1))} ) )`);
    }
  }
}

/**
 * `SELECT <fields> … INTO [CORRESPONDING FIELDS OF] @target … ENDSELECT` (D102): the transpiler
 * moves whole rows into the target, so a loop with a field list becomes `SELECT … INTO TABLE` of a
 * table like the target, then `LOOP AT … INTO target` (its ENDSELECT becomes ENDLOOP). The forms
 * that do not map (an inline declaration, a list of targets, PACKAGE SIZE, APPENDING) are refused.
 */
function selectLoopAsTable(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const refuse = (detail: string, at?: Tok): never => {
    throw new RewriteError("ABP007", `SELECT … ENDSELECT with a field list ${detail}: use SELECT *, or INTO TABLE and LOOP AT`, at ?? tokens[0]);
  };
  const into = tokens.findIndex((t) => t.upper === "INTO");
  if (into < 0) refuse("needs INTO");
  if (tokens.some((t, n) => (t.upper === "PACKAGE" && tokens[n + 1]?.upper === "SIZE") || t.upper === "APPENDING")) refuse("and PACKAGE SIZE or APPENDING is not supported");
  let target = into + 1;
  const corresponding = tokens[target]?.upper === "CORRESPONDING";
  if (corresponding) {
    if (tokens[target + 1]?.upper !== "FIELDS" || tokens[target + 2]?.upper !== "OF") refuse("is not supported in this form", tokens[target]);
    target += 3;
  }
  if (tokens[target]?.str !== "@") refuse("into a list of targets is not supported", tokens[target]);
  const name = tokens[target + 1];
  if (name === undefined || name.upper === "DATA" || name.upper === "FINAL" || name.str === "(") refuse("into an inline declaration is not supported", name);
  let last = target + 1;
  while ((tokens[last + 1]?.str === "-" || tokens[last + 1]?.str === "->") && tokens[last + 2] !== undefined && adjacent(tokens[last] as Tok, tokens[last + 1] as Tok)) {
    last += 2;
  }
  const variable = joinTokens(tokens.slice(target + 1, last + 1));
  const table = `lt_rapt_select_${(context.generated = (context.generated ?? 0) + 1)}`;
  edits.replace(tokens[target] as Tok, tokens[last] as Tok, `TABLE @${table}`);
  edits.replace(tokens[0] as Tok, tokens[0] as Tok, `DATA ${table} LIKE STANDARD TABLE OF ${variable} WITH EMPTY KEY. ${tokens[0]?.str ?? "SELECT"}`);
  const period = tokens[tokens.length - 1] as Tok;
  if (period.str === ".") {
    edits.replace(period, period, `. LOOP AT ${table} INTO ${variable}.`);
  }
}

/** Nesting depth change of a token of ABAP SQL: `(`, `)`, also inside a token (`(*)`, `*)`). */
const parenDelta = (t: Tok): number => (/^['`|]/.test(t.str) ? 0 : t.str.split("(").length - t.str.split(")").length);

/** The tokens of the select list: after FIELDS, or between SELECT and FROM. */
function selectList(tokens: Tok[]): Tok[] {
  let depth = 0;
  let start = -1;
  const from = tokens.findIndex((t) => {
    depth += parenDelta(t);
    return depth === 0 && t.upper === "FROM";
  });
  if (from < 0) return [];
  const fields = tokens.findIndex((t, n) => n > from && t.upper === "FIELDS" && tokens[n - 1]?.upper !== "CORRESPONDING");
  if (fields < 0) {
    start = 1;
    while (tokens[start]?.upper === "SINGLE" || tokens[start]?.upper === "DISTINCT" || (tokens[start]?.upper === "FOR" && tokens[start + 1]?.upper === "UPDATE")) {
      start += tokens[start]?.upper === "FOR" ? 2 : 1;
    }
    return tokens.slice(start, from);
  }
  depth = 0;
  let end = fields + 1;
  for (; end < tokens.length; end++) {
    const t = tokens[end] as Tok;
    depth += parenDelta(t);
    if (depth === 0 && (SELECT_CLAUSES.has(t.upper) || t.str === ".")) break;
  }
  return tokens.slice(fields + 1, end);
}

/**
 * The host variables inside the expressions of a select list (`division( fee, @rate, 2 )`,
 * `fee * @factor`, `CASE WHEN fee > @limit …`): the transpiler writes their name into the SQL
 * (D217). Each one becomes a literal that stands for it, `'#rapt:n#'`, whose value the kernel
 * takes in front of the statement (`zrap_eml=>sql_bind( )`) and writes into the SQL. A host
 * variable alone (`@abap_true AS found`) is left to the transpiler.
 */
function bindSelectHosts(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const list = selectList(tokens);
  let binds = "";
  let depth = 0;
  for (let i = 0; i < list.length; i++) {
    const t = list[i] as Tok;
    depth += parenDelta(t);
    if (t.str !== "@") continue;
    let last = i + 1;
    let source: string;
    if (list[last]?.str === "(") {
      let inner = 0;
      do {
        inner += parenDelta(list[last] as Tok);
        last++;
      } while (inner > 0 && last < list.length);
      last--;
      source = joinTokens(list.slice(i + 2, last));
    } else {
      while (["-", "->", "=>"].includes(list[last + 1]?.str ?? "") && list[last + 2] !== undefined && adjacent(list[last] as Tok, list[last + 1] as Tok) && adjacent(list[last + 1] as Tok, list[last + 2] as Tok)) {
        last += 2;
      }
      source = joinTokens(list.slice(i + 1, last + 1));
    }
    const before = list[i - 1];
    const after = list[last + 1];
    const alone = depth === 0 && (before === undefined || before.str === ",") && (after === undefined || after.str === "," || after.upper === "AS");
    if (!alone) {
      const name = `#rapt:${(context.generated = (context.generated ?? 0) + 1)}#`;
      edits.replace(t, list[last] as Tok, `'${name}'`);
      binds += `${KERNEL}=>sql_bind( name = \`${name}\` value = ${source} ). `;
    }
    i = last;
  }
  if (binds !== "") {
    edits.insertBefore(tokens[0] as Tok, binds);
  }
}

/**
 * D224: `FROM view( p_a = value, p_b = @host ) [AS alias]`, also in a join: the transpiler drops
 * the actual parameters, so the kernel takes them in front of the statement and sets them for it.
 */
function bindViewParameters(tokens: Tok[], edits: SourceEdits): void {
  tokens.forEach((t, i) => {
    const view = tokens[i + 1];
    const open = tokens[i + 2];
    if ((t.upper !== "FROM" && t.upper !== "JOIN") || view === undefined || !/^[\w/]+$/.test(view.str) || open?.str !== "(" || !adjacent(view, open)) {
      return;
    }
    let depth = 0;
    let start = i + 3;
    let binds = "";
    const add = (end: number): void => {
      const [name, equals, ...value] = tokens.slice(start, end);
      if (name === undefined || equals?.str !== "=" || value.length === 0) return;
      const source = value[0]?.str === "@" ? (value[1]?.str === "(" ? value.slice(2, -1) : value.slice(1)) : value;
      binds += `${KERNEL}=>sql_parameter( view = ${literal(view.str)} name = ${literal(name.str)} value = ${joinTokens(source)} ). `;
    };
    let j = i + 2;
    for (; j < tokens.length; j++) {
      depth += parenDelta(tokens[j] as Tok);
      if (depth === 1 && tokens[j]?.str === ",") {
        add(j);
        start = j + 1;
      }
      if (depth === 0) break;
    }
    add(j);
    edits.replace(open, tokens[j] as Tok, "");
    edits.insertBefore(tokens[0] as Tok, binds);
  });
}

/**
 * `SELECT FROM dbtab AS t FIELDS t~a, t~b`: abaplint does not type the inline declaration of the
 * result when the only source has an alias; without a join, the prefix says nothing, so it goes.
 */
function plainColumns(tokens: Tok[], edits: SourceEdits): void {
  const from = tokens.findIndex((t) => t.upper === "FROM");
  let as = from + 2;
  if (tokens[as]?.str === "(") {
    while (as < tokens.length && tokens[as]?.str !== ")") as++;
    as++;
  }
  const alias = tokens[as]?.upper === "AS" ? tokens[as + 1]?.upper : undefined;
  if (from < 0 || alias === undefined || tokens.some((t) => t.upper === "JOIN")) return;
  const list = selectList(tokens);
  list.forEach((t, i) => {
    // whole items only: the edits of the expressions (their host variables) are others
    const whole = (i === 0 || list[i - 1]?.str === ",") && (list[i + 1] === undefined || list[i + 1]?.str === "," || list[i + 1]?.upper === "AS");
    if (whole && t.upper.startsWith(`${alias}~`)) edits.replace(t, t, t.str.slice(alias.length + 1));
  });
}

/** The host variable or expression that begins at `at` (`@var`, `@struct-comp`, `@( expression )`): its ABAP source and its last token. */
function hostAt(tokens: readonly Tok[], at: number): { source: string; last: number } {
  let last = at + 1;
  if (tokens[last]?.str === "(") {
    let inner = 0;
    do {
      inner += parenDelta(tokens[last] as Tok);
      last++;
    } while (inner > 0 && last < tokens.length);
    last--;
    return { source: joinTokens(tokens.slice(at + 2, last)), last };
  }
  while (["-", "->", "=>"].includes(tokens[last + 1]?.str ?? "") && tokens[last + 2] !== undefined && adjacent(tokens[last] as Tok, tokens[last + 1] as Tok) && adjacent(tokens[last + 1] as Tok, tokens[last + 2] as Tok)) {
    last += 2;
  }
  return { source: joinTokens(tokens.slice(at + 1, last + 1)), last };
}

/**
 * D234: a part of an ABAP SQL query as the text the database client translates, for what the
 * transpiler does not write: the tables with the schema of the ABAP SQL views (`"@"`), the host
 * variables as the literals that stand for their values (D217), FIELDS in front of FROM, the names
 * of the common table expressions in quotes. `binds`: the statements that give the values.
 */
function queryText(tokens: readonly Tok[], context: RewriteContext): { text: string; binds: string } {
  let binds = "";
  /** The text of the tokens from `from` up to the parenthesis that closes them. */
  const query = (list: readonly Tok[]): string => {
    let text = "";
    let previous: Tok | undefined;
    const put = (t: Tok, str: string, last = t): void => {
      text += previous !== undefined && adjacent(previous, t) ? str : `${text === "" ? "" : " "}${str}`;
      previous = last;
    };
    let condition = false;
    let from = -1;
    for (let i = 0; i < list.length; i++) {
      const t = list[i] as Tok;
      const next = list[i + 1];
      if (t.upper === "SELECT") {
        condition = false;
        put(t, t.str);
        if (["DISTINCT", "SINGLE"].includes(next?.upper ?? "")) {
          if (next?.upper === "SINGLE") throw new RewriteError("ABP007", "SELECT SINGLE in a set operation or a common table expression is not supported", next);
          put(next as Tok, (next as Tok).str);
          i++;
        }
        from = text.length;
        continue;
      }
      if (t.upper === "FIELDS" && from >= 0) {
        // SELECT FROM source FIELDS list: the list goes before FROM
        const source = text.slice(from);
        text = text.slice(0, from);
        let depth = 0;
        let end = i + 1;
        for (; end < list.length; end++) {
          const f = list[end] as Tok;
          if (depth === 0 && (SELECT_CLAUSES.has(f.upper) || f.str === ")" || f.upper === "UNION" || f.upper === "INTERSECT" || f.upper === "EXCEPT")) break;
          depth += parenDelta(f);
        }
        previous = undefined;
        text += ` ${query(list.slice(i + 1, end))}${source}`;
        from = -1;
        i = end - 1;
        previous = undefined;
        continue;
      }
      if (t.upper === "WHERE" || t.upper === "HAVING" || t.upper === "ON" || t.upper === "WHEN") condition = true;
      if (t.upper === "THEN" || t.upper === "GROUP" || t.upper === "UNION") condition = false;
      if (t.str === "@") {
        if (list[i - 1]?.upper === "IN") throw new RewriteError("ABP007", "a ranges table (IN @range) in a set operation or a common table expression is not supported", t);
        const { source, last } = hostAt(list, i);
        const name = `#rapt:${(context.generated = (context.generated ?? 0) + 1)}#`;
        binds += `${KERNEL}=>sql_bind( name = \`${name}\` value = ${source}${condition ? " quoted = abap_true" : ""} ). `;
        put(t, `'${name}'`, list[last]);
        i = last;
        continue;
      }
      if ((t.upper === "FROM" || t.upper === "JOIN") && next !== undefined && next.str !== "(") {
        put(t, t.str);
        const after = list[i + 2];
        if (after?.str === "(" && adjacent(next, after)) {
          throw new RewriteError("ABP007", "a view with parameters in a set operation or a common table expression is not supported", next);
        }
        if (next.str === "+" || next.str.startsWith("+")) continue;
        put(next, `"@"."${next.str.toLowerCase()}"`);
        i++;
        continue;
      }
      if (t.upper === "INITIAL" || t.upper === "CORRESPONDING") {
        throw new RewriteError("ABP007", `${t.upper === "INITIAL" ? "IS INITIAL" : t.upper} in a set operation or a common table expression is not supported`, t);
      }
      if (t.str === "+" && next !== undefined && adjacent(t, next) && (list[i - 1] === undefined || !adjacent(list[i - 1] as Tok, t))) {
        // +name, +name~column
        put(t, next.str.replace(/^\w+/, (n) => `"+${n.toLowerCase()}"`), next);
        i++;
        continue;
      }
      if (/^\+\w/.test(t.str)) {
        put(t, t.str.replace(/^\+(\w+)/, (_, n: string) => `"+${n.toLowerCase()}"`));
        continue;
      }
      put(t, t.str.startsWith("`") ? `'${t.str.slice(1, -1).replace(/``/g, "`").replace(/'/g, "''")}'` : t.str);
    }
    return text;
  };
  return { text: query(tokens), binds };
}

/** A text as an ABAP expression, in parts that fit a literal. */
function textLiteral(text: string): string {
  return (text.match(/[\s\S]{1,200}/g) ?? [""]).map((part) => `\`${part.replace(/`/g, "``")}\``).join(" && ");
}

/** The first token outside of parentheses that `test` accepts, from `start` on. */
function topLevel(tokens: readonly Tok[], start: number, test: (t: Tok, i: number) => boolean): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    const t = tokens[i] as Tok;
    depth += parenDelta(t);
    if (depth === 0 && test(t, i)) return i;
  }
  return -1;
}

/**
 * D234: `SELECT … UNION [ALL|DISTINCT] SELECT …`, also INTERSECT and EXCEPT: the transpiler reads the
 * first SELECT only. The others go to the kernel in front of the statement, and the database client
 * writes them behind the first. Returns the tokens of the statement without them.
 */
function bindUnion(tokens: Tok[], edits: SourceEdits, context: RewriteContext): Tok[] {
  const start = topLevel(tokens, 1, (t, i) => ["UNION", "INTERSECT", "EXCEPT"].includes(t.upper) && (tokens[i + 1]?.str === "(" || ["SELECT", "ALL", "DISTINCT"].includes(tokens[i + 1]?.upper ?? "")));
  if (start < 0) return tokens;
  const end = topLevel(tokens, start, (t, i) => t.str === "." || ["INTO", "APPENDING", "OFFSET"].includes(t.upper) || (t.upper === "ORDER" && tokens[i + 1]?.upper === "BY") || (t.upper === "UP" && tokens[i + 1]?.upper === "TO"));
  const { text, binds } = queryText(tokens.slice(start, end), context);
  edits.replace(tokens[start] as Tok, tokens[end - 1] as Tok, "");
  edits.insertBefore(tokens[0] as Tok, `${binds}${KERNEL}=>sql_set_operations( ${textLiteral(text)} ). `);
  return [...tokens.slice(0, start), ...tokens.slice(end)];
}

/**
 * D234: `WITH +name AS ( SELECT … ) SELECT … INTO TABLE …`: the whole query is run by the kernel,
 * which fills the internal table. abaplint reads any other target as a loop, WITH … ENDWITH.
 */
function commonTableExpressions(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const period = tokens.length - 1;
  const into = topLevel(tokens, 1, (t) => t.upper === "INTO" || t.upper === "APPENDING");
  const corresponding = tokens[into + 1]?.upper === "CORRESPONDING";
  const at = into + (corresponding ? 5 : 2);
  const name = tokens[at + 1];
  if (into < 0 || tokens[at - 1]?.upper !== "TABLE") {
    throw new RewriteError("ABP007", "WITH is supported with INTO TABLE only", tokens[into] ?? tokens[0]);
  }
  if (tokens[at]?.str !== "@" || name === undefined || /^(DATA|FINAL)(\(|$)/.test(name.upper)) {
    throw new RewriteError("ABP007", "WITH … INTO TABLE an inline declaration is not supported: declare the table before", tokens[at]);
  }
  const { source, last } = hostAt(tokens, at);
  // what follows INTO: UP TO n ROWS, OFFSET n
  const { text, binds } = queryText([...tokens.slice(0, into), ...tokens.slice(last + 1, period)], context);
  edits.replace(
    tokens[0] as Tok,
    tokens[period] as Tok,
    `${binds}${KERNEL}=>sql_query( EXPORTING text = ${textLiteral(text)}${corresponding ? " corresponding = abap_true" : ""}${tokens[into]?.upper === "APPENDING" ? " appending = abap_true" : ""} CHANGING result = ${source} ).`,
  );
}

/** D224: `OFFSET n` of the main query, which the transpiler drops: taken by the kernel, written by the database client. */
function bindOffset(tokens: Tok[], edits: SourceEdits): void {
  let depth = 0;
  tokens.forEach((t, i) => {
    depth += parenDelta(t);
    if (depth !== 0 || t.upper !== "OFFSET" || i < 3) return;
    let last = i + 1;
    let source: Tok[];
    if (tokens[last]?.str === "@") {
      last++;
      if (tokens[last]?.str === "(") {
        let inner = 0;
        const open = last;
        do {
          inner += parenDelta(tokens[last] as Tok);
          last++;
        } while (inner > 0 && last < tokens.length);
        last--;
        source = tokens.slice(open + 1, last);
      } else {
        while (["-", "->", "=>"].includes(tokens[last + 1]?.str ?? "") && tokens[last + 2] !== undefined && adjacent(tokens[last] as Tok, tokens[last + 1] as Tok)) last += 2;
        source = tokens.slice(i + 2, last + 1);
      }
    } else if (/^\d+$/.test(tokens[last]?.str ?? "")) {
      source = tokens.slice(last, last + 1);
    } else {
      return;
    }
    edits.replace(t, tokens[last] as Tok, "");
    edits.insertBefore(tokens[0] as Tok, `${KERNEL}=>sql_bind( name = \`#rapt:offset#\` value = CONV i( ${joinTokens(source)} ) ). `);
  });
}

/** The keyword parameters of the time stamp functions of ABAP SQL, in the order of their documentation. */
const NAMED_SQL_FUNCTIONS: Record<string, string[]> = {
  TSTMP_SECONDS_BETWEEN: ["TSTMP1", "TSTMP2"],
  TSTMP_ADD_SECONDS: ["TSTMP", "SECONDS"],
  TSTMP_TO_DATS: ["TSTMP", "TZONE"],
  TSTMP_TO_TIMS: ["TSTMP", "TZONE"],
  TSTMP_TO_DST: ["TSTMP", "TZONE"],
  DATS_TIMS_TO_TSTMP: ["DATE", "TIME", "TZONE"],
  CURRENCY_CONVERSION: ["AMOUNT", "SOURCE_CURRENCY", "TARGET_CURRENCY", "EXCHANGE_RATE_DATE"],
  UNIT_CONVERSION: ["QUANTITY", "SOURCE_UNIT", "TARGET_UNIT"],
};

/**
 * Outside of the select list, the transpiler writes the arguments of these functions without their
 * names and drops on_error (D217): only the documented order without on_error means the same.
 */
function checkNamedSqlFunctions(tokens: Tok[]): void {
  const list = new Set(selectList(tokens));
  tokens.forEach((t, i) => {
    const parameters = NAMED_SQL_FUNCTIONS[t.upper];
    if (parameters === undefined || tokens[i + 1]?.str !== "(" || list.has(t)) return;
    const names: string[] = [];
    let depth = 0;
    for (let j = i + 1; j < tokens.length; j++) {
      depth += parenDelta(tokens[j] as Tok);
      if (depth === 0) break;
      if (depth === 1 && tokens[j + 1]?.str === "=" && (tokens[j - 1]?.str === "(" || tokens[j - 1]?.str === ",")) names.push((tokens[j] as Tok).upper);
    }
    if (names.some((n, k) => n !== parameters[k])) {
      throw new RewriteError("ABP007", `${t.upper} outside of the select list: only its parameters ${parameters.join(", ").toLowerCase()}, in this order, are supported (no on_error)`, t);
    }
  });
}

const LOOP_CLAUSES = new Set(["FROM", "TO", "STEP", "WHERE", "USING", "INTO", "ASSIGNING", "REFERENCE", "TRANSPORTING", "GROUP", "."]);

/**
 * `LOOP AT itab … FROM n TO m` (D102): the runtime mixes BigInt and numbers when a bound is an
 * int8 (the paging of a query gives int8), so the bounds become `CONV i( … )`; an index is an
 * integer in ABAP anyway.
 */
function loopBoundsAsIntegers(tokens: Tok[], edits: SourceEdits): void {
  for (const keyword of ["FROM", "TO"]) {
    const start = tokens.findIndex((t, n) => t.upper === keyword && n > 2 && tokens[n - 1]?.upper !== "REFERENCE");
    if (start < 0) continue;
    let end = start + 1;
    let depth = 0;
    while (end < tokens.length) {
      const t = tokens[end] as Tok;
      if (t.str.endsWith("(")) depth++;
      if (t.str.startsWith(")")) depth--;
      if (depth === 0 && end > start + 1 && LOOP_CLAUSES.has(t.upper)) break;
      if (depth === 0 && end === start + 1 && LOOP_CLAUSES.has(t.upper)) break;
      end++;
    }
    const operand = tokens.slice(start + 1, end);
    if (operand.length === 0 || (operand.length === 1 && /^\d+$/.test(operand[0]?.str ?? ""))) continue;
    edits.replace(operand[0] as Tok, operand[operand.length - 1] as Tok, `CONV i( ${joinTokens(operand)} )`);
  }
}

/** `SELECT *` or `SELECT FROM … FIELDS *`. */
function selectsAllFields(tokens: Tok[]): boolean {
  let i = 1;
  while (tokens[i]?.upper === "SINGLE" || tokens[i]?.upper === "DISTINCT") {
    i++;
  }
  if (tokens[i]?.upper !== "FROM") {
    return tokens[i]?.str === "*";
  }
  const fields = tokens.findIndex((t) => t.upper === "FIELDS");
  return fields >= 0 && tokens[fields + 1]?.str === "*";
}

const SELECT_CLAUSES = new Set(["WHERE", "GROUP", "HAVING", "ORDER", "INTO", "APPENDING", "UP", "FOR", "BYPASSING", "CLIENT", "USING", "%_HINTS"]);

/**
 * The result of a SELECT that abaplint does not type, in its two most common forms (decision
 * D26): the literal of an existence check (`SELECT SINGLE @abap_true … INTO @DATA(exists)`) and a
 * single MAX or MIN of one table or entity (`SELECT SINGLE FROM t FIELDS MAX( id ) INTO
 * @DATA(max_id)`). The inline declaration becomes a declaration in front of the statement, on the
 * same line, with the type ABAP gives the result: abap_boolean, the column's type. Other untyped
 * results are reported by the check (ABP009).
 */
function declareSelectTarget(tokens: Tok[], edits: SourceEdits): void {
  const into = tokens.findIndex((t, n) => t.upper === "INTO" && tokens[n + 1]?.str === "@" && (tokens[n + 2]?.upper === "DATA" || tokens[n + 2]?.upper === "FINAL") && tokens[n + 3]?.str === "(" && tokens[n + 5]?.str === ")");
  const from = tokens.findIndex((t) => t.upper === "FROM");
  const name = tokens[into + 4];
  const source = tokens[from + 1];
  if (into < 0 || from < 0 || name === undefined || source === undefined || tokens.some((t) => t.upper === "JOIN")) {
    return;
  }
  const alias = tokens[from + 2]?.upper === "AS" ? tokens[from + 3]?.upper : undefined;
  const fields = tokens.findIndex((t) => t.upper === "FIELDS");
  let list: Tok[];
  if (fields >= 0) {
    const end = tokens.findIndex((t, n) => n > fields && SELECT_CLAUSES.has(t.upper));
    list = tokens.slice(fields + 1, end < 0 ? tokens.length - 1 : end);
  } else {
    list = tokens.slice(tokens[1]?.upper === "SINGLE" ? 2 : 1, from);
  }
  // an alias of the result does not change its type
  if (list.length >= 4 && list[list.length - 2]?.upper === "AS") {
    list = list.slice(0, -2);
  }
  if (list.length !== 2 && list.length !== 4 && !(list.length === 5 && list[2]?.upper === "DISTINCT")) {
    return;
  }
  let type: string | undefined;
  const [first, second, column, close] = list;
  if (list.length === 2 && first?.str === "@" && (second?.upper === "ABAP_TRUE" || second?.upper === "ABAP_FALSE")) {
    type = "abap_boolean";
  } else if (first?.upper === "COUNT" && second?.str === "(" && list[list.length - 1]?.str === ")") {
    // COUNT( * ), COUNT( col ), COUNT( DISTINCT col ): int8
    type = "int8";
  } else if (list.length === 4 && (first?.upper === "MAX" || first?.upper === "MIN" || first?.upper === "SUM" || first?.upper === "AVG") && second?.str === "(" && close?.str === ")" && column !== undefined) {
    const [prefix, field] = column.str.includes("~") ? column.str.split("~") : [undefined, column.str];
    if (prefix === undefined || prefix.toUpperCase() === alias || prefix.toUpperCase() === source.upper) {
      // MAX, MIN: the type of the column; SUM: the type of the column (ABAP widens INT1/INT2 and
      // DEC lengths, the values are the same); AVG: FLTP when no type is given with AS
      type = first.upper === "AVG" ? "f" : `${source.str}-${field}`;
    }
  }
  if (type === undefined) {
    return;
  }
  edits.replace(tokens[into + 1] as Tok, tokens[into + 5] as Tok, `@${name.str}`);
  edits.replace(tokens[0] as Tok, tokens[0] as Tok, `DATA ${name.str} TYPE ${type}. ${tokens[0]?.str ?? "SELECT"}`);
}

/** `TYPE TABLE FOR UPDATE zr_travel\\travel` → `TYPE zrap_dt_zr_travel=>tt_e1_upd`. */
function rewriteDerivedTypes(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  for (let i = 0; i + 3 < tokens.length; i++) {
    const type = tokens[i] as Tok;
    const shape = tokens[i + 1] as Tok;
    if (type.upper !== "TYPE" || !TYPE_KINDS.has(shape.upper) || tokens[i + 2]?.upper !== "FOR") {
      continue;
    }
    const words: string[] = [];
    let j = i + 3;
    while (j < tokens.length && TYPE_WORDS.has((tokens[j] as Tok).upper) && j + 1 < tokens.length && tokens[j + 1]?.str !== "." && tokens[j + 1]?.str !== ",") {
      words.push((tokens[j] as Tok).upper);
      j++;
    }
    if (j >= tokens.length) {
      throw new RewriteError("ABP007", `TYPE ${shape.upper} FOR ${words.join(" ")}: entity missing`, shape);
    }
    const { token: path, next } = gluePath(tokens, j);
    const name = derivedTypeName(context.catalog, shape.upper, words, path, context.pool);
    edits.replace(type, tokens[next - 1] as Tok, `TYPE ${name}`);
    i = next - 1;
  }
}

// ---------------------------------------------------------------------------------------------
// RAP business events (D134)

/**
 * `RAISE ENTITY EVENT entity~event FROM tab.`: a call of the kernel, which checks the phase (the
 * late save phase, as on SAP) and keeps the events until the LUW is committed.
 */
function rewriteRaiseEvent(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const last = tokens[tokens.length - 1] as Tok;
  if (last.str !== "." || tokens[3] === undefined) {
    throw new RewriteError("ABP005", "RAISE ENTITY EVENT entity~event FROM tab: statements cannot be chained", tokens[0]);
  }
  const { token: path, next } = gluePath(tokens, 3);
  if (tokens[next]?.upper !== "FROM" || next + 1 >= tokens.length - 1) {
    throw new RewriteError("ABP005", "RAISE ENTITY EVENT entity~event FROM tab: FROM missing", tokens[next] ?? path);
  }
  const event = resolveEvent(context.catalog, path, context.pool);
  const operand = { tokens: tokens.slice(next + 1, -1) };
  const hash = inferredTypeToken(operand);
  const type = `${event.entity.bdef.iface}=>${derivedType.event(event.entity.index, event.index)}`;
  const events = joinTokens(operand.tokens, hash === undefined ? undefined : new Map([[hash, type]]));
  edits.replace(
    tokens[0] as Tok,
    last,
    `${KERNEL}=>raise_event( bdef = ${literal(event.entity.bdef.behavior.name)} entity = ${literal(event.entity.behavior.alias)} event = ${literal(event.name)} events = ${events} ).`,
  );
}

/**
 * `METHODS m [FINAL] FOR ENTITY EVENT [IMPORTING] p FOR entity~event [q FOR entity~other …]`: a
 * plain method with an importing parameter per event, typed TABLE FOR EVENT (optional when the
 * method handles several events).
 */
function rewriteEventHandlerDefinition(tokens: Tok[], edits: SourceEdits, context: RewriteContext): void {
  const last = tokens[tokens.length - 1] as Tok;
  const end = last.str === "." || last.str === "," ? tokens[tokens.length - 2] : last;
  if (end === undefined) {
    return;
  }
  const params: Array<[string, string]> = [];
  let i = 5;
  if (tokens[i]?.upper === "IMPORTING") {
    i++;
  }
  while (i < tokens.length && tokens[i] !== last) {
    let name = tokens[i] as Tok;
    // REFERENCE(p)
    if (name.upper === "REFERENCE(" || (name.upper === "REFERENCE" && tokens[i + 1]?.str === "(")) {
      const at = name.upper === "REFERENCE(" ? i + 1 : i + 2;
      name = tokens[at] as Tok;
      i = at + 1;
      while (tokens[i] !== undefined && tokens[i]?.str !== ")") i++;
    }
    if (tokens[i + 1]?.upper !== "FOR" || tokens[i + 2] === undefined) {
      throw new RewriteError("ABP005", "METHODS … FOR ENTITY EVENT p FOR entity~event: malformed definition", tokens[i] ?? tokens[0]);
    }
    const { token: path, next } = gluePath(tokens, i + 2);
    const event = resolveEvent(context.catalog, path, context.pool);
    params.push([name.str.toLowerCase(), `${event.entity.bdef.iface}=>${derivedType.event(event.entity.index, event.index)}`]);
    i = next;
  }
  if (params.length === 0) {
    throw new RewriteError("ABP005", "METHODS … FOR ENTITY EVENT without event", tokens[2]);
  }
  const optional = params.length > 1 ? " OPTIONAL" : "";
  edits.replace(tokens[2] as Tok, end, `IMPORTING ${params.map(([n, t]) => `${n} TYPE ${t}${optional}`).join(" ")}`);
}

// ---------------------------------------------------------------------------------------------
// Handler definitions

function rewriteHandlerDefinition(tokens: Tok[], edits: SourceEdits, context: RewriteContext): boolean {
  const classified = classifyMethodDefinition(joinTokens(tokens));
  if (classified === undefined) {
    return false;
  }
  const { kind, params } = classified;
  if (kind.kind === "other") {
    if (/^(EVENT|TESTING)\b/i.test(kind.text)) {
      return false;
    }
    throw new RewriteError("ABP007", `handler method FOR ${kind.text.split(" ").slice(0, 3).join(" ")} is not supported in a managed behavior pool`, tokens[2]);
  }
  const forIndex = tokens.findIndex((t, n) => n >= 2 && t.upper === "FOR");
  const last = tokens[tokens.length - 1] as Tok;
  const end = last.str === "." || last.str === "," ? tokens[tokens.length - 2] : last;
  if (forIndex < 0 || end === undefined) {
    return false;
  }
  const aliasText = kind.alias.split("\\")[0] ?? kind.alias;
  const entity = resolveHandlerEntity(context, aliasText, tokens[forIndex] as Tok);
  const t = (name: string): string => `${entity.bdef.iface}=>${name}`;
  const e = entity.index;
  const importing: Array<[string, string]> = [];
  const changing: Array<[string, string]> = [];
  const param = (role: HandlerParamRole, fallback: string): string => params[role] ?? fallback;
  const responses = (late: boolean, mapped: boolean): void => {
    if (mapped) {
      changing.push(["mapped", t(late ? derivedType.mappedLate : derivedType.mappedEarly)]);
    }
    changing.push(["failed", t(late ? derivedType.failedLate : derivedType.failedEarly)]);
    changing.push(["reported", t(late ? derivedType.reportedLate : derivedType.reportedEarly)]);
  };
  const actionOf = (name: string): { action: ActionModel; index: number } => {
    const found = context.catalog.action(entity, name);
    if (found === undefined) {
      throw new RewriteError("ABP006", `${entity.behavior.alias} has no action or function ${name}`, tokens[forIndex]);
    }
    return found;
  };
  switch (kind.kind) {
    case "validation":
      importing.push([param("keys", "keys"), t(derivedType.keys(e))]);
      responses(true, false);
      break;
    case "determination": {
      const determination = entity.behavior.determinations.find((d) => same(d.name, kind.name));
      importing.push([param("keys", "keys"), t(derivedType.keys(e))]);
      responses(determination?.on === "save", false);
      break;
    }
    case "action":
    case "function": {
      const { index: a } = actionOf(kind.name);
      importing.push([param("keys", "keys"), t(derivedType.actionImport(e, a))]);
      if (params.result !== undefined) {
        changing.push([params.result, t(derivedType.actionResult(e, a))]);
      }
      responses(false, kind.kind === "action");
      break;
    }
    case "globalAuthorization":
      importing.push([param("requested", "requested_authorizations"), t(derivedType.globalAuthRequest(e))]);
      changing.push([param("result", "result"), t(derivedType.globalAuthResult(e))]);
      responses(false, false);
      break;
    case "instanceAuthorization":
      importing.push([param("keys", "keys"), t(derivedType.keys(e))]);
      importing.push([param("requested", "requested_authorizations"), t(derivedType.instanceAuthRequest(e))]);
      changing.push([param("result", "result"), t(derivedType.instanceAuthResult(e))]);
      responses(false, false);
      break;
    case "globalFeatures":
      importing.push([param("requested", "requested_features"), t(derivedType.globalFeaturesRequest(e))]);
      changing.push([param("result", "result"), t(derivedType.globalFeaturesResult(e))]);
      responses(false, false);
      break;
    case "instanceFeatures":
      importing.push([param("keys", "keys"), t(derivedType.keys(e))]);
      importing.push([param("requested", "requested_features"), t(derivedType.instanceFeaturesRequest(e))]);
      changing.push([param("result", "result"), t(derivedType.instanceFeaturesResult(e))]);
      responses(false, false);
      break;
    case "numbering": {
      const association = kind.alias.includes("\\") ? kind.alias.slice(kind.alias.indexOf("\\") + 1) : undefined;
      const found = association === undefined ? undefined : context.catalog.association(entity, association);
      if (association !== undefined && found === undefined) {
        throw new RewriteError("ABP006", `${entity.behavior.alias} has no association ${association}`, tokens[forIndex]);
      }
      importing.push([param("entities", "entities"), t(found === undefined ? derivedType.create(e) : derivedType.assocCreate(e, found.index))]);
      responses(false, true);
      break;
    }
    case "precheck": {
      const [operation = "", detail] = kind.operation.split(":");
      let type: string;
      if (operation === "action") {
        type = derivedType.actionImport(e, actionOf(detail ?? "").index);
      } else if (operation === "create" && detail !== undefined) {
        const found = context.catalog.association(entity, detail);
        if (found === undefined) {
          throw new RewriteError("ABP006", `${entity.behavior.alias} has no association ${detail}`, tokens[forIndex]);
        }
        type = derivedType.assocCreate(e, found.index);
      } else if (operation === "create") {
        type = derivedType.create(e);
      } else if (operation === "update") {
        type = derivedType.update(e);
      } else {
        type = derivedType.delete(e);
      }
      importing.push([param("entities", "entities"), t(type)]);
      responses(false, false);
      break;
    }
  }
  const signature = [
    importing.length === 0 ? "" : `IMPORTING ${importing.map(([n, ty]) => `${n} TYPE ${ty}`).join(" ")}`,
    changing.length === 0 ? "" : `CHANGING ${changing.map(([n, ty]) => `${n} TYPE ${ty}`).join(" ")}`,
  ]
    .filter((s) => s !== "")
    .join(" ");
  edits.replace(tokens[forIndex] as Tok, end, signature);
  return true;
}

function resolveHandlerEntity(context: RewriteContext, alias: string, at: Tok): EntityInfo {
  const { catalog, pool } = context;
  const entity =
    (pool === undefined ? undefined : catalog.entityOf(pool, alias)) ??
    catalog.entityByName(alias) ??
    catalog.bdefs.map((b) => catalog.entityOf(b, alias)).find((e) => e !== undefined);
  if (entity === undefined) {
    throw new RewriteError("ABP006", `handler for ${alias}: no entity with this alias in the managed behavior definitions`, at);
  }
  return entity;
}

// ---------------------------------------------------------------------------------------------
// EML

function emlCode(statement: EmlStatement, context: RewriteContext): string {
  const { catalog } = context;
  const declarations: string[] = [];
  const calls: string[] = [];

  const source = (operand: Operand, iface: string, type: string): string => {
    const hash = inferredTypeToken(operand);
    return joinTokens(operand.tokens, hash === undefined ? undefined : new Map([[hash, `${iface}=>${type}`]]));
  };
  const target = (operand: Operand, iface: string, type: string): string => {
    const name = inlineDeclaration(operand);
    if (name !== undefined) {
      declarations.push(`DATA ${name} TYPE ${iface}=>${type}.`);
      return name;
    }
    return joinTokens(operand.tokens);
  };
  /** The operands of the dynamic forms (D239) have a type of the dictionary. */
  const dynamicOperand = (operand: Operand, type: string): string => {
    const hash = inferredTypeToken(operand);
    return joinTokens(operand.tokens, hash === undefined ? undefined : new Map([[hash, type]]));
  };
  const dynamicTarget = (operand: Operand | undefined): string | undefined => {
    const name = operand === undefined ? undefined : inlineDeclaration(operand);
    if (name === undefined) return operand === undefined ? undefined : joinTokens(operand.tokens);
    declarations.push(`DATA ${name} TYPE abp_behv_response_tab.`);
    return name;
  };
  const changingPart = (pairs: Array<[string, string | undefined]>): string => {
    const given = pairs.filter((p): p is [string, string] => p[1] !== undefined);
    return given.length === 0 ? "" : ` CHANGING ${given.map(([n, v]) => `${n} = ${v}`).join(" ")}`;
  };
  /** `name( a = 1 b = 2 )`, or `name( EXPORTING a = 1 CHANGING c = x )` when there are changing parameters. */
  const call = (method: string, exporting: string, changing: string): string =>
    `${KERNEL}=>${method}(${changing === "" ? exporting : `${exporting === "" ? "" : ` EXPORTING${exporting}`}${changing}`} ).`;

  if (statement.kind === "rollback") {
    return `${KERNEL}=>rollback( ).`;
  }
  if (statement.kind === "commitEnd") {
    return `${KERNEL}=>commit_end( ).`;
  }
  if (statement.kind === "convertKey") {
    // D150: the final key of a %pid (or of a %pre with TEMPORARY), known after adjust_numbers
    if (statement.entity === undefined) {
      // D239: CONVERT KEY OF (name): the entity is known when it runs
      if (statement.name === undefined || statement.temporary || inlineDeclaration(statement.to) !== undefined || inferredTypeToken(statement.from) !== undefined) {
        throw new RewriteError("ABP005", "CONVERT KEY OF (name): FROM a declared %pid TO a declared key, without TEMPORARY", statement.to.tokens[0]);
      }
      return `${KERNEL}=>convert_key( EXPORTING bdef = \`\` entity = CONV string( ${joinTokens(statement.name.tokens)} ) pre = ${joinTokens(statement.from.tokens)} CHANGING key = ${joinTokens(statement.to.tokens)} ).`;
    }
    const resolved = resolvePath(catalog, statement.entity, undefined);
    if (resolved.association !== undefined || resolved.action !== undefined) {
      throw new RewriteError("ABP005", `CONVERT KEY OF names an entity: ${statement.entity.str}`, statement.entity);
    }
    const entity = resolved.entity;
    if (entity.behavior.lateNumbering === undefined) {
      throw new RewriteError("ABP006", `CONVERT KEY OF ${statement.entity.str}: the entity has no late numbering`, statement.entity);
    }
    const key = target(statement.to, entity.bdef.iface, derivedType.key(entity.index));
    // `FROM TEMPORARY VALUE #( %pid = … %tmp = … )`: the # is the %pre of the entity
    const pre = statement.temporary ? source(statement.from, entity.bdef.iface, `ts_e${entity.index}_pre`) : joinTokens(statement.from.tokens);
    const exporting = ` EXPORTING bdef = ${literal(entity.bdef.runtime)} entity = ${literal(entity.runtime)}${statement.temporary ? " temporary = abap_true" : ""} pre = ${pre}`;
    return [...declarations, `${KERNEL}=>convert_key(${exporting} CHANGING key = ${key} ).`].join(" ");
  }
  if (statement.kind === "commit") {
    calls.push(`${KERNEL}=>commit(${statement.simulation ? " simulation = abap_true" : ""}${statement.begin === true ? " begin = abap_true" : ""} ).`);
    for (const response of statement.responses) {
      const bdef = catalog.bdef(response.bdef.str);
      if (bdef === undefined) {
        throw unknownBdef(catalog, response.bdef.str, response.bdef);
      }
      const failed = response.failed === undefined ? undefined : target(response.failed, bdef.iface, derivedType.failedLate);
      const reported = response.reported === undefined ? undefined : target(response.reported, bdef.iface, derivedType.reportedLate);
      calls.push(call("commit_response", ` bdef = ${literal(bdef.runtime)}`, changingPart([["failed", failed], ["reported", reported]])));
    }
    if (statement.dynamic !== undefined) {
      const { roots, failed, reported } = statement.dynamic;
      calls.push(call("commit_responses", roots === undefined ? "" : ` roots = ${dynamicOperand(roots, "abp_entity_name_tab")}`, changingPart([["failed", dynamicTarget(failed)], ["reported", dynamicTarget(reported)]])));
    }
    return [...declarations, ...calls].join(" ");
  }
  if (statement.kind === "operations") {
    // D239: the entities are known when it runs
    const table = { modify: "abp_behv_changes_tab", read: "abp_behv_retrievals_tab", permissions: "abp_behv_permissions_tab", locks: "abp_behv_locks_tab" }[statement.statement];
    const mode = statement.mode === "local" ? " local = abap_true" : statement.mode === "privileged" ? " privileged = abap_true" : "";
    calls.push(
      call(
        "operations",
        ` statement = \`${statement.statement.toUpperCase()}\`${mode}${statement.only === "" ? "" : ` only = ${literal(statement.only)}`} operations = ${dynamicOperand(statement.operations, table)}`,
        changingPart([["mapped", dynamicTarget(statement.mapped)], ["failed", dynamicTarget(statement.failed)], ["reported", dynamicTarget(statement.reported)]]),
      ),
    );
    return [...declarations, ...calls].join(" ");
  }

  // the BDEF of the statement and the entities of its groups
  let bdef: BdefInfo | undefined;
  const groupEntity: EntityInfo[] = [];
  if (statement.bdef !== undefined) {
    bdef = catalog.bdef(statement.bdef.str);
    if (bdef === undefined) {
      throw unknownBdef(catalog, statement.bdef.str, statement.bdef);
    }
    for (const group of statement.groups) {
      const entity = catalog.entityOf(bdef, group.entity.str);
      if (entity === undefined) {
        throw new RewriteError("ABP006", `${bdef.behavior.name} has no entity ${group.entity.str}`, group.entity);
      }
      groupEntity.push(entity);
    }
  } else {
    const group = statement.groups[0];
    if (group === undefined) {
      throw new RewriteError("ABP005", "EML statement without entity");
    }
    const resolved = resolvePath(catalog, group.entity, undefined);
    if (resolved.association !== undefined || resolved.action !== undefined) {
      throw new RewriteError("ABP005", `the entity of a short EML form is written without association or action: ${group.entity.str}`, group.entity);
    }
    bdef = resolved.entity.bdef;
    groupEntity.push(resolved.entity);
  }
  const iface = bdef.iface;
  const B = literal(bdef.runtime);
  if (bdef.isInterface === true && statement.mode === "local") {
    throw new RewriteError("ABP006", `IN LOCAL MODE is not allowed on the BO interface ${bdef.behavior.name}: it is for the business object in its own implementation`, statement.bdef ?? statement.groups[0]?.entity);
  }

  const fieldArgs = (spec: FieldSpec, entity: EntityInfo, operation: "read" | "modify"): string => {
    switch (spec.kind) {
      case "all":
        return " fields = `*`";
      case "set":
        if (operation === "read") {
          throw new RewriteError("ABP005", "SET FIELDS WITH is not allowed in READ ENTITIES");
        }
        return " set_fields = abap_true";
      case "from":
        return "";
      case "list": {
        for (const field of spec.fields) {
          if (!entity.cds.fields.some((f) => same(f.name, field.str))) {
            throw new RewriteError("ABP006", `${entity.behavior.alias} has no field ${field.str}`, field);
          }
        }
        return ` fields = ${literal(spec.fields.map((f) => f.str).join(" "))}`;
      }
    }
  };

  statement.groups.forEach((group, g) => {
    const entity = groupEntity[g] as EntityInfo;
    const e = entity.index;
    const E = literal(entity.runtime);
    const head = ` bdef = ${B} entity = ${E}`;
    // D160: EML on a BO interface runs only what the interface uses
    const used = (kind: "create" | "update" | "delete"): void => {
      if (bdef?.isInterface === true && !entity.behavior.operations.some((o) => o.kind === kind)) {
        throw new RewriteError("ABP006", `${entity.behavior.alias} of the BO interface ${bdef.behavior.name} has no use ${kind}`, group.entity);
      }
    };
    if (!("operations" in group)) {
      const keys = group.keys === undefined ? "" : ` keys = ${source(group.keys, iface, derivedType.keys(e))}`;
      if ("request" in group && statement.kind === "permissions") {
        const result = target(group.result, iface, derivedType.permissionsResult(e));
        calls.push(call("permissions", `${head} only = ${literal(statement.only)}${keys} request = ${source(group.request, iface, derivedType.permissionsRequest(e))}`, changingPart([["result", result]])));
      } else {
        calls.push(call("set_locks", `${head}${keys}`, ""));
      }
      return;
    }
    for (const operation of group.operations) {
      if (operation.kind === "create" || operation.kind === "update" || operation.kind === "delete") {
        used(operation.kind);
      }
      switch (operation.kind) {
        case "read": {
          const result = operation.result === undefined ? undefined : target(operation.result, iface, derivedType.readResult(e));
          calls.push(call("read", `${head}${fieldArgs(operation.fields, entity, "read")} keys = ${source(operation.source, iface, derivedType.readImport(e))}`, changingPart([["result", result]])));
          break;
        }
        case "readBy": {
          const association = catalog.association(entity, operation.association.str);
          if (association === undefined) {
            throw new RewriteError("ABP006", `${entity.behavior.alias} has no association ${operation.association.str.replace(/^\\/, "")} to an entity of ${bdef?.behavior.name ?? ""}`, operation.association);
          }
          const b = association.index;
          const result = operation.result === undefined ? undefined : target(operation.result, iface, derivedType.assocReadResult(e, b));
          const link = operation.link === undefined ? undefined : target(operation.link, iface, derivedType.assocLink(e, b));
          calls.push(
            call(
              "read_by_association",
              `${head} association = ${literal(association.runtime)}${fieldArgs(operation.fields, association.target, "read")} keys = ${source(operation.source, iface, derivedType.assocReadImport(e, b))}`,
              changingPart([["result", result], ["link", link]]),
            ),
          );
          break;
        }
        case "function":
        case "execute": {
          const found = catalog.action(entity, operation.name.str);
          const expected = operation.kind === "function" ? "function" : "action";
          if (found === undefined || found.action.kind !== expected) {
            throw new RewriteError("ABP006", `${entity.behavior.alias} has no ${expected} ${operation.name.str}`, operation.name);
          }
          const a = found.index;
          const result = operation.result === undefined ? undefined : target(operation.result, iface, derivedType.actionResult(e, a));
          const autoFill = operation.kind === "execute" && operation.autoFillCid ? " auto_fill_cid = abap_true" : "";
          calls.push(call("execute", `${head} action = ${literal(found.action.name)}${autoFill} rows = ${source(operation.source, iface, derivedType.actionImport(e, a))}`, changingPart([["result", result]])));
          break;
        }
        case "create": {
          const autoFill = operation.autoFillCid ? " auto_fill_cid = abap_true" : "";
          calls.push(call("modify", `${head} operation = \`CREATE\`${fieldArgs(operation.fields, entity, "modify")}${autoFill} rows = ${source(operation.source, iface, derivedType.create(e))}`, ""));
          break;
        }
        case "createBy": {
          const association = catalog.association(entity, operation.association.str);
          if (association === undefined) {
            throw new RewriteError("ABP006", `${entity.behavior.alias} has no association ${operation.association.str.replace(/^\\/, "")} to an entity of ${bdef?.behavior.name ?? ""}`, operation.association);
          }
          if (bdef?.isInterface === true && !entity.behavior.associations.some((a) => same(a.name, association.name) && a.create)) {
            throw new RewriteError("ABP006", `${entity.behavior.alias} of the BO interface ${bdef.behavior.name} has no use association ${association.name} { create; }`, operation.association);
          }
          const autoFill = operation.autoFillCid ? " auto_fill_cid = abap_true" : "";
          calls.push(
            call(
              "create_by_association",
              `${head} association = ${literal(association.runtime)}${fieldArgs(operation.fields, association.target, "modify")}${autoFill} rows = ${source(operation.source, iface, derivedType.assocCreate(e, association.index))}`,
              "",
            ),
          );
          break;
        }
        case "update":
          calls.push(call("modify", `${head} operation = \`UPDATE\`${fieldArgs(operation.fields, entity, "modify")} rows = ${source(operation.source, iface, derivedType.update(e))}`, ""));
          break;
        case "delete":
          calls.push(call("modify", `${head} operation = \`DELETE\` rows = ${source(operation.source, iface, derivedType.delete(e))}`, ""));
          break;
      }
    }
  });

  const mapped = statement.kind === "modify" && statement.mapped !== undefined ? target(statement.mapped, iface, derivedType.mappedEarly) : undefined;
  const failed = statement.failed === undefined ? undefined : target(statement.failed, iface, derivedType.failedEarly);
  const reported = statement.reported === undefined ? undefined : target(statement.reported, iface, derivedType.reportedEarly);
  const mode = statement.mode === "local" ? " local = abap_true" : statement.mode === "privileged" ? " privileged = abap_true" : "";
  return [
    ...declarations,
    call("begin", ` bdef = ${B}${mode}`, ""),
    ...calls,
    call("end", "", changingPart([["mapped", mapped], ["failed", failed], ["reported", reported]])),
  ].join(" ");
}

/** The BDEF a class implements: `FOR BEHAVIOR OF x` (or `FOR EVENTS OF x`, D134) in its definition, or the model. */
export function poolBdefOf(catalog: BdefCatalog, className: string, mainFile: abaplint.ABAPFile | undefined): BdefInfo | undefined {
  for (const statement of mainFile?.getStatements() ?? []) {
    const tokens = toks(statement.getTokens());
    const i = tokens.findIndex((t, n) => t.upper === "FOR" && (tokens[n + 1]?.upper === "BEHAVIOR" || tokens[n + 1]?.upper === "EVENTS") && tokens[n + 2]?.upper === "OF");
    if (i >= 0 && tokens[i + 3] !== undefined) {
      const found = catalog.bdef((tokens[i + 3] as Tok).str);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return catalog.bdefs.find((b) => same(b.behavior.implementationClass ?? "", className) || b.behavior.entities.some((e) => same(e.implementationClass ?? "", className)));
}
