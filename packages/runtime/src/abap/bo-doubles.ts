/**
 * The test doubles of the business objects (decision D194), the RAP BO Test Double Framework:
 * `cl_botd_txbufdbl_bo_test_env` replaces a business object by a buffer in memory with generic
 * operations, `cl_botd_mockemlapi_bo_test_env` by the responses the test gives for whole EML
 * statements. The EML of the running test on a doubled business object, its own handlers included,
 * goes to the double (rap/kernel.ts) and never to the transaction.
 *
 * The ABAP objects of the framework (framework-bo-doubles.ts) are empty: `parts` says what each of
 * them stands for, and every method they have calls ZRAP_EML=>unit_bo.
 */

import { randomUUID } from "node:crypto";
import { derivedType, derivedTypesInterfaceName, findEntity, same, type ActionModel, type BehaviorModel } from "@open-rap/model";
import { keyOf, keyString, type BoAssociation, type BoEntity } from "../rap/bo.js";
import type { RapRuntime } from "../rap/runtime.js";
import { consumerMayWrite, preliminaryKeys, type ActionRequest, type ActionResult, type CreateByAssociationRequest, type CreateRequest, type DeleteRequest, type UpdateRequest } from "../rap/transaction.js";
import { RapRuntimeError, Responses, type AccessMode, type FailCause, type FailedOperation, type Row } from "../rap/types.js";
import { initialValue, isInitial } from "../values.js";
import { abapGlobal, abapString, appendRow, component, rowsOf, type AbapData } from "./convert.js";
import { UnitStop } from "./unit.js";

type Variant = "txbufdbl" | "mockemlapi";

/** What the EML kernel needs of the target of a statement: the transaction, or a buffer double. */
export interface EmlTarget {
  read(bo: BoEntity, keys: Array<{ key: Row; cidRef?: string }>): Promise<{ rows: Array<Row | undefined>; responses: Responses }>;
  readByAssociation(bo: BoEntity, association: BoAssociation, keys: Row[]): Promise<{ results: Array<{ source: Row; target: Row }>; responses: Responses }>;
  create(bo: BoEntity, requests: CreateRequest[], mode: AccessMode): Promise<Responses>;
  createByAssociation(bo: BoEntity, association: BoAssociation, requests: CreateByAssociationRequest[], mode: AccessMode): Promise<Responses>;
  update(bo: BoEntity, requests: UpdateRequest[], mode: AccessMode): Promise<Responses>;
  delete(bo: BoEntity, requests: DeleteRequest[], mode: AccessMode): Promise<Responses>;
  execute(bo: BoEntity, action: ActionModel, requests: ActionRequest[], mode: AccessMode): Promise<{ results: ActionResult[]; responses: Responses }>;
  endModify(): Promise<Responses>;
}

/** An operation of an EML statement, as the configurations of the tests name them. */
type OperationKind = "create" | "create_ba" | "update" | "delete" | "action" | "read" | "read_ba" | "function";

/** An instance of an operation, in a form that can be compared. */
interface CallInstance {
  key?: Row;
  cid?: string;
  cidRef?: string;
  /** The fields given (`%control`). */
  values?: Row;
  param?: Row;
  targets?: CallInstance[];
}

interface CallOperation {
  bo: BoEntity;
  kind: OperationKind;
  /** The association, the action or the function. */
  name?: string;
  /** AUTO FILL CID, with an instance that has no %cid of its own. */
  autoFillCid?: boolean;
  instances: CallInstance[];
}

/** Where an operation of a running statement puts its result. */
interface CallOutput {
  result?: AbapData;
  link?: AbapData;
}

/** The parameters of the responses of a statement. */
export interface ResponseTargets {
  failed?: AbapData;
  reported?: AbapData;
  mapped?: AbapData;
}

interface OutputConfig {
  part: "output";
  bo?: BoEntity;
  mapped?: AbapData;
  reported?: AbapData;
  failed?: AbapData;
  results: Array<{ kind: OperationKind; table: AbapData; source?: string; association?: string }>;
}

/** The outputs of a configuration: one after the other, the last one until it was given `times` times. */
interface Outputs {
  configs: Array<{ output: OutputConfig; times?: number }>;
  calls: number;
}

interface BufferInput {
  part: "buffer-input";
  read: boolean;
  data?: AbapData;
}
interface MockInput {
  part: "mock-input";
  read: boolean;
  operations: CallOperation[];
}
interface EntityPart {
  part: "entity";
  entity: string;
  operations: CallOperation[];
}
interface BehaviorConfig {
  part: "behavior";
  double: BufferDouble;
  kind: OperationKind;
  outputs?: Outputs;
}
interface CallConfig {
  part: "call";
  double: MockDouble;
  read: boolean;
  outputs?: Outputs;
}
interface Verification {
  part: "verification";
  double: MockDouble;
  /** Undefined: the statements of both kinds. */
  read?: boolean;
  input?: MockInput;
}
interface EnvironmentConfig {
  part: "config";
  variant: Variant;
  dependencies: string[];
  draft: string[];
}
interface Environment {
  part: "environment";
  variant: Variant;
  doubles: Array<BufferDouble | MockDouble>;
}
type Part = EnvironmentConfig | Environment | { part: "double"; double: BufferDouble | MockDouble } | { part: "builder"; read?: boolean } | BufferInput | MockInput | EntityPart | OutputConfig | BehaviorConfig | CallConfig | Verification;

type Input = Record<string, AbapData> | undefined;

/** What the derived type of an instance says: `ZRAP_DT_ZI_TRAVEL=>TS_E1_B1_CRE`. */
interface InstanceType {
  bo: BoEntity;
  association?: BoAssociation;
  action?: ActionModel;
}

const plural = (n: number): string => `${n} ${n === 1 ? "time" : "times"}`;

export class BoDoubles {
  private readonly parts = new WeakMap<object, Part>();
  private readonly environments: Environment[] = [];

  public constructor(private readonly runtime: RapRuntime) {}

  /** The double of a business object the running test has. */
  public find(bdef: string): BufferDouble | MockDouble | undefined {
    for (const environment of this.environments) {
      const double = environment.doubles.find((d) => same(d.bdef, bdef));
      if (double !== undefined) {
        return double;
      }
    }
    return undefined;
  }

  /** ZRAP_EML=>unit_bo: a method of an object of the framework. */
  public async call(input: Input): Promise<AbapData> {
    const method = abapString(input?.["method"]);
    const variant = abapString(input?.["variant"]);
    const object = input?.["object"]?.get?.() as object | undefined;
    const part = object === undefined ? undefined : this.parts.get(object);
    const result = object === undefined ? this.start(method, variant as Variant, input) : await this.continue(method, part, input);
    if (result === undefined) {
      return new (abapGlobal().types.ABAPObject)();
    }
    return result === part ? input?.["object"] : this.object(result, this.variantOf(object, variant));
  }

  // -------------------------------------------------------------------------------------------
  // the objects of the framework

  private variantOf(object: object | undefined, variant: string): Variant {
    return object === undefined ? (variant as Variant) : (object.constructor as { INTERNAL_NAME?: string }).INTERNAL_NAME === "ZRAP_CL_BO_MOCK_DOUBLE" ? "mockemlapi" : "txbufdbl";
  }

  private async object(part: Part, variant: Variant): Promise<AbapData> {
    const abap = abapGlobal();
    const FrameworkObject = abap.Classes[variant === "txbufdbl" ? "ZRAP_CL_BO_BUFFER_DOUBLE" : "ZRAP_CL_BO_MOCK_DOUBLE"];
    const object = await new FrameworkObject().constructor_({});
    this.parts.set(object, part);
    const ref = new abap.types.ABAPObject();
    ref.set(object);
    return ref;
  }

  private other<P extends Part["part"]>(input: Input, part: P): Extract<Part, { part: P }> {
    const object = input?.["other"]?.get?.() as object | undefined;
    const found = object === undefined ? undefined : this.parts.get(object);
    if (found?.part !== part) {
      throw new RapRuntimeError("test double of a business object: the configuration is initial");
    }
    return found as Extract<Part, { part: P }>;
  }

  /** The static methods of the framework. */
  private start(method: string, variant: Variant, input: Input): Part {
    switch (method) {
      case "prepare_environment_config":
        return { part: "config", variant, dependencies: [], draft: [] };
      case "create":
        return this.createEnvironment(this.other(input, "config"));
      default:
        // get_input_config_builder, get_output_config_builder
        return { part: "builder" };
    }
  }

  private async continue(method: string, part: Part | undefined, input: Input): Promise<Part | undefined> {
    switch (part?.part) {
      case "config":
        (method === "handle_draft" ? part.draft : part.dependencies).push(...rowsOf(pointee(input?.["data"])).map((row) => abapString(row).trim()));
        return part;
      case "environment":
        return this.onEnvironment(part, method, input);
      case "double":
        return part.double instanceof BufferDouble ? this.onBuffer(part.double, method, input) : this.onMock(part.double, method);
      case "builder":
        return this.onBuilder(part, method, input);
      case "buffer-input":
        part.data = pointee(input?.["data"]).clone();
        return part;
      case "mock-input":
        part.operations = merged([...part.operations, ...this.other(input, "entity").operations]);
        return part;
      case "entity":
        part.operations.push(this.configured(part, method.replace("set_instances_for_", "") as OperationKind, input));
        return part;
      case "output":
        return this.onOutput(part, method, input);
      case "behavior":
      case "call":
        return this.onConfiguration(part, method, input);
      case "verification":
        return this.onVerification(part, method, input);
      default:
        throw new RapRuntimeError(`test double of a business object: ${method} without its object`);
    }
  }

  private createEnvironment(config: EnvironmentConfig): Environment {
    const model = this.runtime.bo;
    const bdefOf = (name: string): string => {
      const behaviors = model.model.behaviors;
      const named = behaviors.find((b) => same(b.name, name)) ?? behaviors.find((b) => b.implementationType === "managed" && b.entities.some((e) => e.root && same(e.entity, name)));
      const bdef = named?.implementationType === "interface" ? named.base : named?.implementationType === "managed" ? named.name : undefined;
      if (bdef === undefined || !model.entities.some((e) => same(e.bdef.name, bdef))) {
        throw new RapRuntimeError(`${name.toUpperCase()} is no root entity of a managed business object or of its interface: it cannot get a test double`);
      }
      return bdef;
    };
    if (config.dependencies.length === 0) {
      throw new RapRuntimeError("the environment has no business object to double (set_bdef_dependencies)");
    }
    const draft = new Set(config.draft.map(bdefOf));
    const listed = new Set(config.dependencies.map(bdefOf));
    for (const bdef of draft) {
      if (!listed.has(bdef)) {
        throw new RapRuntimeError(`handle_draft: ${bdef.toUpperCase()} is not in set_bdef_dependencies`);
      }
    }
    for (const bdef of listed) {
      if (this.find(bdef) !== undefined) {
        throw new RapRuntimeError(`${bdef.toUpperCase()} already has a test double in another environment: destroy it first`);
      }
    }
    const environment: Environment = {
      part: "environment",
      variant: config.variant,
      doubles: [...listed].map((bdef) => (config.variant === "txbufdbl" ? new BufferDouble(this.runtime, bdef, draft.has(bdef)) : new MockDouble(this.runtime, bdef, draft.has(bdef)))),
    };
    this.environments.push(environment);
    return environment;
  }

  private onEnvironment(environment: Environment, method: string, input: Input): Part | undefined {
    const at = this.environments.indexOf(environment);
    if (at < 0) {
      throw new RapRuntimeError("the test environment is destroyed");
    }
    switch (method) {
      case "get_test_double": {
        const name = abapString(input?.["name"]).trim();
        const behavior = this.runtime.model.behaviors.find((b) => same(b.name, name) || b.entities.some((e) => e.root && same(e.entity, name)));
        const double = environment.doubles.find((d) => same(d.bdef, behavior?.implementationType === "interface" ? (behavior.base ?? "") : (behavior?.name ?? name)));
        if (double === undefined) {
          throw new RapRuntimeError(`${name.toUpperCase()} has no test double in this environment`);
        }
        return { part: "double", double };
      }
      case "clear_doubles":
        environment.doubles.forEach((d) => d.clear());
        return undefined;
      default:
        this.environments.splice(at, 1);
        return undefined;
    }
  }

  private async onBuffer(double: BufferDouble, method: string, input: Input): Promise<Part | undefined> {
    const behavior = /^for_(?:modify_)?(create|create_ba|update|delete|read|read_ba)$/.exec(method)?.[1];
    if (behavior !== undefined) {
      return { part: "behavior", double, kind: behavior as OperationKind };
    }
    switch (method) {
      case "create_modify_input_config":
      case "create_read_input_config":
        return { part: "buffer-input", read: method === "create_read_input_config" };
      case "create_modify_output_config":
      case "create_read_output_config":
        return { part: "output", results: [] };
      case "configure_additional_behavior":
        return { part: "double", double };
      case "set_fields_handler":
        double.fieldsHandler = input?.["other"]?.get?.();
        return undefined;
      case "insert_test_data":
        await double.insertTestData(pointee(input?.["data"]), (row) => this.typeOf(row));
        return undefined;
      default:
        double.clear();
        return undefined;
    }
  }

  private onMock(double: MockDouble, method: string): Part | undefined {
    switch (method) {
      case "configure_call":
        return { part: "double", double };
      case "for_read":
      case "for_modify":
        return { part: "call", double, read: method === "for_read" };
      case "verify":
        return { part: "verification", double };
      default:
        double.clear();
        return undefined;
    }
  }

  private onBuilder(builder: { read?: boolean }, method: string, input: Input): Part {
    switch (method) {
      case "for_read":
      case "for_modify":
        return { part: "builder", read: method === "for_read" };
      case "build_entity_part":
        return { part: "entity", entity: abapString(input?.["name"]).trim(), operations: [] };
      case "build_input_for_eml":
        return { part: "mock-input", read: builder.read === true, operations: [] };
      default:
        return { part: "output", results: [] };
    }
  }

  private onOutput(output: OutputConfig, method: string, input: Input): Part {
    const data = pointee(input?.["data"]).clone();
    const result = /^set_result_for_(\w+)$/.exec(method)?.[1];
    if (result !== undefined) {
      const source = abapString(input?.["name"]).trim();
      const association = abapString(input?.["association"]).trim();
      output.results.push({ kind: result as OperationKind, table: data, ...(source === "" ? {} : { source }), ...(association === "" ? {} : { association }) });
    } else {
      output[method.replace("set_", "") as "mapped" | "reported" | "failed"] = data;
    }
    return output;
  }

  private onConfiguration(config: BehaviorConfig | CallConfig, method: string, input: Input): Part {
    if (method === "then_set_output") {
      config.outputs?.configs.push({ output: this.other(input, "output") });
      return config;
    }
    if (method === "for_times") {
      const last = config.outputs?.configs.at(-1);
      if (last === undefined) {
        throw new RapRuntimeError("for_times comes after then_set_output");
      }
      last.times = Number(input?.["times"]?.get?.() ?? 1);
      return config;
    }
    config.outputs = { configs: [], calls: 0 };
    if (config.part === "behavior") {
      const given = this.other(input, "buffer-input");
      const type = given.data === undefined ? undefined : this.typeOf(given.data);
      if (given.data === undefined || type === undefined) {
        throw new RapRuntimeError("the input configuration has no instance of a derived type of the business object (set_instance)");
      }
      config.double.configure(this.operation(type, config.kind, [given.data], false), config.outputs);
    } else {
      const matching = method === "ignore_input" ? "ignore" : method === "when_partial_input" ? "partial" : "exact";
      const given = matching === "ignore" ? undefined : this.other(input, "mock-input");
      config.double.configure({ read: config.read, matching, operations: given?.operations ?? [], outputs: config.outputs });
    }
    return config;
  }

  /** `is_called_times( 2 )`…: a check of ABAP Unit, which ends the test when it does not hold. */
  private onVerification(verification: Verification, method: string, input: Input): Part | undefined {
    if (method === "modify" || method === "read") {
      const given = input?.["other"]?.get?.() === undefined ? undefined : this.other(input, "mock-input");
      return { part: "verification", double: verification.double, read: method === "read", ...(given === undefined ? {} : { input: given }) };
    }
    const actual = verification.double.count(verification.read, verification.input?.operations);
    const times = Number(input?.["times"]?.get?.() ?? 0);
    const [holds, expected] =
      method === "is_called_at_least" ? [actual >= times, `at least ${plural(times)}`] : method === "is_called_at_most" ? [actual <= times, `at most ${plural(times)}`] : [actual === times, method === "is_never_called" ? "never" : plural(times)];
    if (!holds) {
      const recorder = this.runtime.context().background?.unit?.recorder;
      const statement = verification.read === undefined ? "EML" : verification.read ? "READ ENTITIES" : "MODIFY ENTITIES";
      const alert = { message: `${statement} on ${verification.double.bdef.toUpperCase()}${verification.input === undefined ? "" : " with the given input"}`, expected, actual: plural(actual) };
      recorder?.alerts.push({ ...alert, ...recorder.position(new Error()) });
      throw new UnitStop("test");
    }
    return undefined;
  }

  // -------------------------------------------------------------------------------------------
  // the instances of the configurations

  /**
   * The entity and the operation of an instance or of a table of instances, from the name of its
   * derived type; for a BO interface (D160), those of the base business object.
   */
  private typeOf(data: AbapData): InstanceType | undefined {
    const name = String(data?.getRowType?.()?.getQualifiedName?.() ?? data?.getQualifiedName?.() ?? "").toUpperCase();
    const match = /^(.+)=>TS_E(\d+)(?:_([AB])(\d+))?_[A-Z]+$/.exec(name);
    const behavior = match === null ? undefined : this.runtime.model.behaviors.find((b) => derivedTypesInterfaceName(b.name).toUpperCase() === match[1]);
    const entity = behavior?.entities[Number(match?.[2]) - 1];
    if (match === null || behavior === undefined || entity === undefined) {
      return undefined;
    }
    const bo = this.runtime.bo.find(this.baseEntity(behavior, entity.entity) ?? "");
    if (bo === undefined) {
      return undefined;
    }
    const index = Number(match[4]);
    if (match[3] === "B") {
      const association = behavior.implementationType === "interface" ? this.interfaceAssociation(behavior, entity.entity, bo, index) : bo.associations[index - 1];
      return { bo, ...(association === undefined ? {} : { association }) };
    }
    // an action of a BO interface has the position it has among those the interface uses
    const used = behavior.implementationType === "interface" ? bo.behavior.actions.filter((a) => !a.internal && entity.actions.some((u) => same(u.name, a.name))) : bo.behavior.actions;
    const action = match[3] === "A" ? used[index - 1] : undefined;
    return { bo, ...(action === undefined ? {} : { action }) };
  }

  private baseEntity(behavior: BehaviorModel, entity: string): string | undefined {
    return behavior.implementationType === "interface" ? findEntity(this.runtime.model, entity)?.source : entity;
  }

  private interfaceAssociation(behavior: BehaviorModel, entity: string, bo: BoEntity, index: number): BoAssociation | undefined {
    const inBdef = findEntity(this.runtime.model, entity)?.associations.filter((a) => behavior.entities.some((e) => same(e.entity, a.target))) ?? [];
    const association = inBdef[index - 1];
    return association === undefined ? undefined : this.runtime.bo.association(bo, association.baseAssociation ?? association.name);
  }

  /** The operation `set_instances_for_…( instances )` configures. */
  private configured(part: EntityPart, kind: OperationKind, input: Input): CallOperation {
    const table = pointee(input?.["data"]);
    const type = this.typeOf(table);
    if (type === undefined) {
      throw new RapRuntimeError(`set_instances_for_${kind}: the instances have no derived type of a business object (TYPE TABLE FOR …)`);
    }
    if (!same(type.bo.entity.name, part.entity) && !same(type.bo.behavior.alias, part.entity) && !this.runtime.model.behaviors.some((b) => b.entities.some((e) => same(e.entity, part.entity) && same(this.baseEntity(b, e.entity) ?? "", type.bo.entity.name)))) {
      throw new RapRuntimeError(`set_instances_for_${kind}: the instances are of ${type.bo.behavior.alias}, the entity part of ${part.entity}`);
    }
    return this.operation(type, kind, rowsOf(table), abapString(input?.["flag"]) !== "");
  }

  /** The operation of instances with a derived type: their %control says the fields given. */
  private operation(type: InstanceType, kind: OperationKind, rows: AbapData[], autoFillCid: boolean): CallOperation {
    const { bo, association, action } = type;
    const bridge = this.runtime.bridge;
    const text = (row: AbapData, name: "%cid" | "%cid_ref"): string => bridge.readText(row, name).trim();
    const controlled = (row: AbapData, of: BoEntity): CreateRequest => ({ cid: text(row, "%cid"), values: bridge.readRow(row, of), fields: bridge.readControl(row, of) ?? new Set() });
    const keyed = (row: AbapData): { key: Row; cidRef: string } => ({ key: bridge.readKey(row, bo), cidRef: text(row, "%cid_ref") });
    if ((kind === "create_ba" || kind === "read_ba") && association === undefined) {
      throw new RapRuntimeError(`the instances for ${kind} have no derived type of an association (TYPE TABLE FOR … \\_Association)`);
    }
    if ((kind === "action" || kind === "function") && action === undefined) {
      throw new RapRuntimeError(`the instances for the ${kind} have no derived type of it (TYPE TABLE FOR ${kind === "action" ? "ACTION IMPORT" : "FUNCTION IMPORT"} …)`);
    }
    switch (kind) {
      case "create":
        return createCall(bo, rows.map((row) => controlled(row, bo)), autoFillCid);
      case "create_ba":
        return createByAssociationCall(
          bo,
          association as BoAssociation,
          rows.map((row) => ({ ...keyed(row), targets: rowsOf(component(row, "%target")).map((t) => controlled(t, (association as BoAssociation).target)) })),
          autoFillCid,
        );
      case "update":
        return updateCall(bo, rows.map((row) => ({ ...keyed(row), values: bridge.readRow(row, bo), fields: withoutKeys(bo, bridge.readControl(row, bo) ?? new Set()) })));
      case "delete":
        return deleteCall(bo, rows.map(keyed));
      case "read":
      case "read_ba":
        return readCall(bo, rows.map((row) => keyed(row).key), association);
      default:
        return actionCall(bo, action as ActionModel, rows.map((row) => actionRequest(this.runtime, bo, action as ActionModel, row, text(row, "%cid"), text(row, "%cid_ref"))));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// operations that can be compared

const cidOf = (cid: string | undefined): { cid?: string } => (cid === undefined || cid === "" || cid.startsWith(AUTO_CID) ? {} : { cid });
const cidRefOf = (cidRef: string | undefined): { cidRef?: string } => (cidRef === undefined || cidRef === "" ? {} : { cidRef });

/** The content IDs AUTO FILL CID gives. */
export const AUTO_CID = "%AUTO-";

const withoutKeys = (bo: BoEntity, fields: Set<string>): Set<string> => new Set([...fields].filter((f) => !bo.keys.some((k) => k.name === f)));

const given = (request: { values: Row; fields: Set<string> }): Row => {
  const values: Row = {};
  for (const name of [...request.fields].sort()) {
    values[name] = request.values[name] ?? null;
  }
  if (request.values["%is_draft"] === true) {
    values["%is_draft"] = true;
  }
  return values;
};

const created = (request: CreateRequest): CallInstance => ({ ...cidOf(request.cid), values: given(request) });

/** AUTO FILL CID counts when an instance has no content ID of its own. */
const autoFilled = (auto: boolean, requests: CreateRequest[]): { autoFillCid?: true } => (auto && requests.some((r) => cidOf(r.cid).cid === undefined) ? { autoFillCid: true } : {});

export const createCall = (bo: BoEntity, requests: CreateRequest[], auto: boolean): CallOperation => ({ bo, kind: "create", ...autoFilled(auto, requests), instances: requests.map(created) });

export const createByAssociationCall = (bo: BoEntity, association: BoAssociation, requests: CreateByAssociationRequest[], auto: boolean): CallOperation => ({
  bo,
  kind: "create_ba",
  name: association.name,
  ...autoFilled(auto, requests.flatMap((r) => r.targets)),
  instances: requests.map((r) => ({ key: r.key, ...cidRefOf(r.cidRef), targets: r.targets.map(created) })),
});

export const updateCall = (bo: BoEntity, requests: UpdateRequest[]): CallOperation => ({ bo, kind: "update", instances: requests.map((r) => ({ key: r.key, ...cidRefOf(r.cidRef), values: given({ values: { ...r.values, "%is_draft": false }, fields: r.fields }) })) });

export const deleteCall = (bo: BoEntity, requests: DeleteRequest[]): CallOperation => ({ bo, kind: "delete", instances: requests.map((r) => ({ key: r.key, ...cidRefOf(r.cidRef) })) });

/** The fields read are not part of the input: the examples of SAP configure the keys only. */
export const readCall = (bo: BoEntity, keys: Row[], association?: BoAssociation): CallOperation => ({ bo, kind: association === undefined ? "read" : "read_ba", ...(association === undefined ? {} : { name: association.name }), instances: keys.map((key) => ({ key })) });

export const actionCall = (bo: BoEntity, action: ActionModel, requests: ActionRequest[]): CallOperation => ({
  bo,
  kind: action.kind,
  name: action.name,
  instances: requests.map((r) => ({ ...(r.key === undefined ? {} : { key: r.key }), ...cidOf(r.cid), ...cidRefOf(r.cidRef), param: r.param })),
});

/** An instance of the input of an action, with the content IDs given. */
export function actionRequest(runtime: RapRuntime, bo: BoEntity, action: ActionModel, row: AbapData, cid: string | undefined, cidRef: string | undefined): ActionRequest {
  const parameter = action.parameter === undefined || action.parameter === "$self" ? undefined : runtime.model.entities.find((e) => same(e.name, action.parameter ?? ""));
  return {
    ...(action.static ? {} : { key: runtime.bridge.readKey(row, bo) }),
    ...(cid === undefined || !(action.static || action.factory) ? {} : { cid }),
    ...(cidRef === undefined || action.static ? {} : { cidRef }),
    param: parameter === undefined ? {} : runtime.bridge.readParameter(row, parameter.fields),
  };
}

/** The same operation given several times in a statement: one, with all the instances. */
function merged(operations: CallOperation[]): CallOperation[] {
  const result: CallOperation[] = [];
  for (const operation of operations) {
    const other = result.find((o) => sameOperation(o, operation));
    if (other === undefined) {
      result.push({ ...operation, instances: [...operation.instances] });
    } else {
      other.instances.push(...operation.instances);
    }
  }
  return result;
}

const sameOperation = (a: CallOperation, b: CallOperation): boolean => a.bo === b.bo && a.kind === b.kind && same(a.name ?? "", b.name ?? "") && (a.autoFillCid === true) === (b.autoFillCid === true);

/** An instance as text, its components in one order. */
function textOf(instance: unknown): string {
  return JSON.stringify(instance, (_name, value: unknown) =>
    typeof value === "bigint" ? String(value) : value !== null && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : value,
  );
}

const sameInstances = (a: CallInstance[], b: CallInstance[]): boolean => textOf(a) === textOf(b);

/** Whether the statement has the operations and instances of the input, and nothing else. */
function matchesExactly(statement: CallOperation[], input: CallOperation[]): boolean {
  return statement.length === input.length && input.every((i) => statement.some((s) => sameOperation(s, i) && sameInstances(s.instances, i.instances)));
}

/** Whether the instance has at least what the input gives. */
function contains(actual: unknown, input: unknown): boolean {
  if (Array.isArray(input)) {
    const rest = Array.isArray(actual) ? [...(actual as unknown[])] : [];
    return input.every((i) => {
      const at = rest.findIndex((a) => contains(a, i));
      if (at >= 0) rest.splice(at, 1);
      return at >= 0;
    });
  }
  if (input !== null && typeof input === "object") {
    return actual !== null && typeof actual === "object" && Object.entries(input).every(([name, value]) => contains((actual as Record<string, unknown>)[name], value));
  }
  return actual === input;
}

const matchesPartially = (statement: CallOperation[], input: CallOperation[]): boolean => input.every((i) => statement.some((s) => sameOperation(s, i) && contains(s.instances, i.instances)));

/** The next output of a configuration, undefined when it was given as many times as it says. */
function nextOutput(outputs: Outputs): OutputConfig | undefined {
  let left = outputs.calls;
  for (const [i, { output, times }] of outputs.configs.entries()) {
    const count = times ?? (i === outputs.configs.length - 1 ? Number.POSITIVE_INFINITY : 1);
    if (left < count) {
      outputs.calls++;
      return output;
    }
    left -= count;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// the doubles

abstract class Double {
  public constructor(
    protected readonly runtime: RapRuntime,
    /** The managed BDEF. */
    public readonly bdef: string,
    protected readonly draft: boolean,
  ) {}

  public abstract clear(): void;

  /** The instances of a draft business object can be drafts only after handle_draft. */
  protected checkDraft(row: Row | undefined): void {
    if (row?.["%is_draft"] === true && !this.draft) {
      throw new RapRuntimeError(`the test double of ${this.bdef.toUpperCase()} does not handle drafts: name it in handle_draft( ) of the environment configuration`);
    }
  }
}

interface BufferRow {
  bo: BoEntity;
  row: Row;
  pid?: string;
}

/** `cl_botd_txbufdbl_bo_test_env`: generic operations on a buffer in memory, without the logic of the business object. */
export class BufferDouble extends Double implements EmlTarget {
  public fieldsHandler: AbapData;
  private rows: BufferRow[] = [];
  private readonly cids = new Map<string, { bo: BoEntity; key: Row }>();
  private behavior: Array<{ operation: CallOperation; outputs: Outputs }> = [];
  private pidCounter = 0;

  public clear(): void {
    this.rows = [];
    this.cids.clear();
    this.behavior = [];
    this.fieldsHandler = undefined;
  }

  /** `configure_additional_behavior( )->for_…( )->when_input( )`: of one instance; the last one wins. */
  public configure(operation: CallOperation, outputs: Outputs): void {
    this.behavior.unshift({ operation, outputs });
  }

  /** `insert_test_data`: as given, read-only fields included; only when EML cannot create the instances. */
  public async insertTestData(table: AbapData, typeOf: (row: AbapData) => InstanceType | undefined): Promise<void> {
    const type = typeOf(table);
    if (type === undefined || !same(type.bo.bdef.name, this.bdef)) {
      throw new RapRuntimeError(`insert_test_data: the instances have no derived type of ${this.bdef.toUpperCase()} (TYPE TABLE FOR CREATE …)`);
    }
    const { bo, association } = type;
    const internal = association === undefined ? bo.behavior.operations.some((o) => o.kind === "create" && o.internal === true) : association.behavior?.createInternal === true;
    if (!internal) {
      throw new RapRuntimeError(`insert_test_data: the create of ${bo.behavior.alias}${association === undefined ? "" : `\\${association.name}`} is not internal, use MODIFY ENTITIES`);
    }
    const bridge = this.runtime.bridge;
    const insert = (of: BoEntity, source: AbapData, foreign: Row): void => {
      const values = bridge.readRow(source, of);
      const fields = new Set([...(bridge.readControl(source, of) ?? []), ...of.keys.map((k) => k.name)]);
      const row = { ...this.initial(of), ...Object.fromEntries([...fields].map((f) => [f, values[f] ?? null])), ...foreign, "%is_draft": values["%is_draft"] === true };
      this.checkDraft(row);
      if (this.instance(of, row) !== undefined) {
        throw new RapRuntimeError(`insert_test_data: ${of.behavior.alias} ${of.keys.map((k) => String(row[k.name as keyof typeof row])).join(" ")} exists already`);
      }
      this.rows.push({ bo: of, row });
    };
    for (const source of rowsOf(table)) {
      if (association === undefined) {
        insert(bo, source, {});
        continue;
      }
      const parent = this.instance(bo, bridge.readKey(source, bo));
      if (parent === undefined) {
        throw new RapRuntimeError(`insert_test_data: the ${bo.behavior.alias} of the instances does not exist in the test double`);
      }
      rowsOf(component(source, "%target")).forEach((target) => insert(association.target, target, foreignKey(association, parent.row)));
    }
  }

  // -------------------------------------------------------------------------------------------
  // the operations

  public async create(bo: BoEntity, requests: CreateRequest[], mode: AccessMode): Promise<Responses> {
    const responses = new Responses();
    const rest: CreateRequest[] = [];
    const outputs = new Map<CreateRequest, OutputConfig>();
    for (const request of requests) {
      if (await this.configured(createCall(bo, [request], false), responses, (output) => outputs.set(request, output))) {
        rest.push(request);
      }
    }
    if (rest.length === 0) {
      return responses;
    }
    const table = this.runtime.bridge.data(bo, derivedType.create(bo.index));
    rest.forEach((r) => appendRow(table, (row) => this.fillCreate(row, bo, r)));
    const handled = await this.handleFields(bo, "C", table, rowsOf);
    for (const [i, request] of rest.entries()) {
      await this.withOutput(responses, bo, outputs.get(request), () => this.insert(bo, request, handled[i], mode));
    }
    return responses;
  }

  public async createByAssociation(bo: BoEntity, association: BoAssociation, requests: CreateByAssociationRequest[], mode: AccessMode): Promise<Responses> {
    const responses = new Responses();
    const operation: FailedOperation = { kind: "association", name: association.name };
    const target = association.target;
    const pending: Array<{ parent: BufferRow; request: CreateByAssociationRequest; children: CreateRequest[] }> = [];
    const outputs = new Map<CreateRequest, OutputConfig>();
    for (const request of requests) {
      this.checkDraft(request.key);
      const children: CreateRequest[] = [];
      for (const child of request.targets) {
        // a configuration has one instance, with one target
        if (await this.configured(createByAssociationCall(bo, association, [{ ...request, targets: [child] }], false), responses, (output) => outputs.set(child, output))) {
          children.push(child);
        }
      }
      if (children.length === 0 && request.targets.length > 0) {
        continue;
      }
      const parent = this.resolve(bo, request.key, request.cidRef);
      if (parent === undefined) {
        fail(responses, bo, "not_found", request, operation);
        children.forEach((child) => fail(responses, target, "dependency", { ...(child.cid === undefined ? {} : { cid: child.cid }) }, { kind: "create" }));
        continue;
      }
      pending.push({ parent, request, children });
    }
    if (pending.length === 0) {
      return responses;
    }
    const table = this.runtime.bridge.data(bo, derivedType.assocCreate(bo.index, association.index));
    for (const { parent, request, children } of pending) {
      appendRow(table, (row) => {
        this.runtime.bridge.fillKey(row, bo, keyWithDraft(bo, parent.row));
        component(row, "%cid_ref")?.set(request.cidRef ?? "");
        children.forEach((child) => appendRow(component(row, "%target"), (r) => this.fillCreate(r, target, child)));
      });
    }
    const handled = await this.handleFields(target, "B", table, (t) => rowsOf(t).flatMap((row) => rowsOf(component(row, "%target"))), { bo, association });
    let i = 0;
    for (const { parent, children } of pending) {
      const foreign: Row = { ...foreignKey(association, parent.row), "%is_draft": parent.row["%is_draft"] ?? false };
      for (const child of children) {
        const values = { ...handled[i++], ...foreign };
        await this.withOutput(responses, target, outputs.get(child), () => this.insert(target, child, values, mode));
      }
    }
    return responses;
  }

  public async update(bo: BoEntity, requests: UpdateRequest[], mode: AccessMode): Promise<Responses> {
    return this.each(requests, (request) => updateCall(bo, [request]), bo, (request) => {
      const responses = new Responses();
      const instance = this.resolve(bo, request.key, request.cidRef);
      if (instance === undefined) {
        fail(responses, bo, "not_found", request, { kind: "update" });
        return responses;
      }
      for (const field of request.fields) {
        if (consumerMayWrite(this.runtime.bo, bo, field, mode, false)) {
          instance.row[field] = request.values[field] ?? initialValue((this.runtime.bo.field(bo, field) as BoEntity["fields"][number]).type);
        }
      }
      return responses;
    });
  }

  public async delete(bo: BoEntity, requests: DeleteRequest[]): Promise<Responses> {
    return this.each(requests, (request) => deleteCall(bo, [request]), bo, (request) => {
      const responses = new Responses();
      const instance = this.resolve(bo, request.key, request.cidRef);
      if (instance === undefined) {
        fail(responses, bo, "not_found", request, { kind: "delete" });
      } else {
        this.remove(instance);
      }
      return responses;
    });
  }

  public async read(bo: BoEntity, keys: Array<{ key: Row; cidRef?: string }>): Promise<{ rows: Array<Row | undefined>; responses: Responses }> {
    const responses = new Responses();
    const rows: Array<Row | undefined> = [];
    for (const request of keys) {
      let found: Row | undefined;
      await this.one(readCall(bo, [request.key]), bo, responses, () => {
        const own = new Responses();
        found = this.resolve(bo, request.key, request.cidRef)?.row;
        if (found === undefined) {
          fail(own, bo, "not_found", request);
        }
        return own;
      });
      rows.push(found === undefined ? undefined : { ...found });
    }
    return { rows, responses };
  }

  public async readByAssociation(bo: BoEntity, association: BoAssociation, keys: Row[]): Promise<{ results: Array<{ source: Row; target: Row }>; responses: Responses }> {
    const responses = new Responses();
    const results: Array<{ source: Row; target: Row }> = [];
    for (const key of keys) {
      await this.one(readCall(bo, [key], association), bo, responses, () => {
        const own = new Responses();
        const instance = this.resolve(bo, key, undefined);
        if (instance === undefined) {
          fail(own, bo, "not_found", { key }, { kind: "association", name: association.name });
        } else {
          results.push(...this.associated(association, instance).map((target) => ({ source: keyWithDraft(bo, instance.row), target: { ...target.row } })));
        }
        return own;
      });
    }
    return { results, responses };
  }

  public async execute(bo: BoEntity, action: ActionModel): Promise<never> {
    throw new RapRuntimeError(`EXECUTE ${action.name} on the test double of ${this.bdef.toUpperCase()}: the transactional buffer double has no actions and functions, use cl_botd_mockemlapi_bo_test_env for ${bo.behavior.alias}`);
  }

  /** No determinations and validations: a double has none of the logic of the business object. */
  public async endModify(): Promise<Responses> {
    return new Responses();
  }

  // -------------------------------------------------------------------------------------------

  private async each<R>(requests: R[], call: (request: R) => CallOperation, bo: BoEntity, run: (request: R) => Responses): Promise<Responses> {
    const responses = new Responses();
    for (const request of requests) {
      await this.one(call(request), bo, responses, () => run(request));
    }
    return responses;
  }

  private async one(call: CallOperation, bo: BoEntity, responses: Responses, run: () => Responses): Promise<void> {
    this.checkDraft(call.instances[0]?.key);
    let output: OutputConfig | undefined;
    if (await this.configured(call, responses, (o) => (output = o))) {
      await this.withOutput(responses, bo, output, async () => run());
    }
  }

  /**
   * The configured behavior of an instance: with a failed response the operation does not run
   * (false); the mapped and reported ones are added when it ran.
   */
  private async configured(call: CallOperation, responses: Responses, keep: (output: OutputConfig) => void): Promise<boolean> {
    const found = this.behavior.find((b) => sameOperation(b.operation, call) && sameInstances(b.operation.instances, call.instances));
    const output = found === undefined ? undefined : nextOutput(found.outputs);
    if (output === undefined) {
      return true;
    }
    const failed = await this.runtime.bridge.readResponses(call.bo, output.failed, output.reported, output.mapped);
    if (failed.failed.length > 0) {
      responses.add(failed);
      return false;
    }
    keep(output);
    return true;
  }

  private async withOutput(responses: Responses, bo: BoEntity, output: OutputConfig | undefined, run: () => Promise<Responses>): Promise<void> {
    const own = await run();
    if (output !== undefined && !own.hasFailed) {
      const given = await this.runtime.bridge.readResponses(bo, undefined, output.reported, output.mapped);
      if (given.mapped.length > 0) {
        own.mapped = [];
      }
      own.add(given);
    }
    responses.add(own);
  }

  private async insert(bo: BoEntity, request: CreateRequest, handled: Row | undefined, mode: AccessMode): Promise<Responses> {
    const responses = new Responses();
    const model = this.runtime.bo;
    const row = this.initial(bo);
    for (const field of request.fields) {
      if (model.field(bo, field) !== undefined && consumerMayWrite(model, bo, field, mode, true)) {
        row[field] = request.values[field] ?? row[field] ?? null;
      }
    }
    row["%is_draft"] = request.values["%is_draft"] === true;
    Object.assign(row, handled);
    this.checkDraft(row);
    for (const key of bo.fields) {
      if (model.characteristics(bo, key.name).includes("numberingManaged") && isInitial(key.type, row[key.name])) {
        row[key.name] = randomUUID();
      }
    }
    let pid: string | undefined;
    if (bo.behavior.lateNumbering !== undefined) {
      // D109: the double has no adjust_numbers, the key stays preliminary
      pid = (++this.pidCounter).toString(16).toUpperCase().padStart(32, "0");
      await preliminaryKeys(bo, row, this.pidCounter, async () => this.instance(bo, row) === undefined);
    }
    const key = keyWithDraft(bo, row);
    const cid = request.cid === undefined ? {} : { cid: request.cid };
    if (this.instance(bo, row) !== undefined) {
      fail(responses, bo, "conflict", { key, ...cid }, { kind: "create" });
      return responses;
    }
    this.rows.push({ bo, row, ...(pid === undefined ? {} : { pid }) });
    if (request.cid !== undefined && request.cid !== "") {
      this.cids.set(request.cid, { bo, key });
      responses.mapped.push({ entity: bo.entity.name, cid: request.cid, key: pid === undefined ? key : { ...key, "%pid": pid } });
    }
    return responses;
  }

  private fillCreate(target: AbapData, bo: BoEntity, request: CreateRequest): void {
    const bridge = this.runtime.bridge;
    component(target, "%cid")?.set(request.cid ?? "");
    bridge.fillRow(target, bo, { ...request.values, "%is_draft": request.values["%is_draft"] === true }, request.fields);
    bridge.fillControl(target, bo, request.fields);
  }

  /**
   * Calls the fields handler of the test for the instances of a create (`C`) or of a create by
   * association (`B`); returns for each created instance the fields the handler changed.
   */
  private async handleFields(created: BoEntity, operation: "C" | "B", table: AbapData, rows: (table: AbapData) => AbapData[], source?: { bo: BoEntity; association: BoAssociation }): Promise<Array<Row | undefined>> {
    const handler = this.fieldsHandler;
    if (handler === undefined) {
      return [];
    }
    const { types } = abapGlobal();
    const bridge = this.runtime.bridge;
    const before = rows(table).map((row) => bridge.readRow(row, created));
    await handler["if_botd_bufdbl_fields_handler$set_readonly_fields"]({
      entity_name: new types.Character(30).set((source?.bo ?? created).entity.name.toUpperCase()),
      operation: new types.Character(1).set(operation),
      ...(source === undefined ? {} : { association_name: new types.Character(30).set(source.association.name.toUpperCase()) }),
      instances: table,
    });
    const after = rows(table);
    if (after.length !== before.length) {
      throw new RapRuntimeError("the fields handler of the test double must not add or delete instances");
    }
    return after.map((row, i) => Object.fromEntries(Object.entries(bridge.readRow(row, created)).filter(([name, value]) => value !== before[i]?.[name])));
  }

  private initial(bo: BoEntity): Row {
    return Object.fromEntries(bo.fields.map((f) => [f.name, initialValue(f.type)]));
  }

  private instance(bo: BoEntity, key: Row): BufferRow | undefined {
    return this.rows.find((r) => r.bo === bo && (r.row["%is_draft"] === true) === (key["%is_draft"] === true) && keyString(bo, r.row) === keyString(bo, key));
  }

  private resolve(bo: BoEntity, key: Row, cidRef: string | undefined): BufferRow | undefined {
    const created = cidRef === undefined ? undefined : this.cids.get(cidRef);
    if (created?.bo === bo) {
      return this.instance(bo, created.key);
    }
    const pid = key["%pid"];
    return typeof pid === "string" ? this.rows.find((r) => r.bo === bo && r.pid === pid.toUpperCase()) : this.instance(bo, key);
  }

  private associated(association: BoAssociation, instance: BufferRow): BufferRow[] {
    const foreign = foreignKey(association, instance.row);
    return this.rows.filter((r) => r.bo === association.target && (r.row["%is_draft"] === true) === (instance.row["%is_draft"] === true) && Object.entries(foreign).every(([name, value]) => r.row[name] === value));
  }

  /** An instance and its children. */
  private remove(instance: BufferRow): void {
    for (const composition of instance.bo.compositions) {
      this.associated(composition, instance).forEach((child) => this.remove(child));
    }
    this.rows = this.rows.filter((r) => r !== instance);
  }
}

const keyWithDraft = (bo: BoEntity, row: Row): Row => ({ ...keyOf(bo, row), "%is_draft": row["%is_draft"] === true });

/** The fields of the target the ON condition of an association gives. */
function foreignKey(association: BoAssociation, source: Row): Row {
  const row: Row = {};
  for (const pair of association.on) {
    const name = association.target.fields.find((f) => same(f.name, pair.target))?.name ?? pair.target;
    row[name] = Object.entries(source).find(([field]) => same(field, pair.source))?.[1] ?? null;
  }
  return row;
}

function fail(responses: Responses, bo: BoEntity, cause: FailCause, instance: { key?: Row; cid?: string; cidRef?: string }, operation?: FailedOperation): void {
  const cid = instance.cid ?? instance.cidRef;
  responses.failed.push({ entity: bo.entity.name, cause, ...(instance.key === undefined ? {} : { key: instance.key }), ...(cid === undefined ? {} : { cid }), ...(operation === undefined ? {} : { operation }) });
}

interface MockConfiguration {
  read: boolean;
  matching: "exact" | "partial" | "ignore";
  operations: CallOperation[];
  outputs: Outputs;
}

/** A running EML statement on a mock: its operations, and where their results go. */
export class MockCall {
  public readonly operations: Array<CallOperation & CallOutput> = [];

  public add(operation: CallOperation, output: CallOutput = {}): void {
    output.result?.clear();
    output.link?.clear();
    this.operations.push({ ...operation, ...output });
  }

  public get read(): boolean {
    return this.operations.every((o) => o.kind === "read" || o.kind === "read_ba" || o.kind === "function");
  }
}

/** `cl_botd_mockemlapi_bo_test_env`: the responses the test configured for a whole EML statement. */
export class MockDouble extends Double {
  private configurations: MockConfiguration[] = [];
  private calls: Array<{ read: boolean; operations: CallOperation[] }> = [];

  public clear(): void {
    this.configurations = [];
    this.calls = [];
  }

  /** The last configuration of an input wins. */
  public configure(configuration: MockConfiguration): void {
    this.configurations.unshift(configuration);
  }

  /** The statements executed, of a kind, with an input. */
  public count(read?: boolean, input?: CallOperation[]): number {
    return this.calls.filter((c) => (read === undefined || c.read === read) && (input === undefined || matchesExactly(c.operations, input))).length;
  }

  /** The end of a statement: gives the configured results and responses; returns whether an instance failed. */
  public async end(call: MockCall, targets: ResponseTargets): Promise<boolean> {
    const operations = merged(call.operations.map(({ result: _result, link: _link, ...operation }) => operation));
    operations.forEach((o) => o.instances.forEach((i) => this.checkDraft(i.key ?? i.values)));
    this.calls.push({ read: call.read, operations });
    const candidates = (["exact", "partial", "ignore"] as const).flatMap((matching) =>
      this.configurations.filter((c) => c.read === call.read && c.matching === matching && (matching === "ignore" || (matching === "exact" ? matchesExactly : matchesPartially)(operations, c.operations))),
    );
    let output: OutputConfig | undefined;
    for (const candidate of candidates) {
      output = nextOutput(candidate.outputs);
      if (output !== undefined) break;
    }
    targets.failed?.clear();
    targets.reported?.clear();
    targets.mapped?.clear();
    for (const { kind, table, source, association } of output?.results ?? []) {
      this.resultTarget(call, kind, table, source, association)?.set(table);
    }
    const bo = this.runtime.bo.entities.find((e) => same(e.bdef.name, this.bdef)) as BoEntity;
    for (const name of ["failed", "reported", "mapped"] as const) {
      const given = output?.[name];
      const target = targets[name];
      if (given === undefined || target === undefined) {
        continue;
      }
      if (given.getQualifiedName?.() === target.getQualifiedName?.()) {
        target.set(given);
      } else {
        // the response of another phase (LATE) or of the BO interface: by the names of its components
        const responses = await this.runtime.bridge.readResponses(bo, ...(["failed", "reported", "mapped"].map((n) => (n === name ? given : undefined)) as [AbapData, AbapData, AbapData]));
        await this.runtime.bridge.writeResponses(bo, responses, ...(["failed", "reported", "mapped"].map((n) => (n === name ? target : undefined)) as [AbapData, AbapData, AbapData]));
      }
    }
    return output?.failed !== undefined && (await this.runtime.bridge.readResponses(bo, output.failed)).hasFailed;
  }

  /** The result parameter a configured result is for: of the operation with its type, else of the only one. */
  private resultTarget(call: MockCall, kind: OperationKind, table: AbapData, source: string | undefined, association: string | undefined): AbapData | undefined {
    const candidates = call.operations.filter((o) => o.kind === kind && o.result !== undefined);
    const typeName = (data: AbapData): string => String(data.getRowType?.()?.getQualifiedName?.() ?? "");
    const named =
      association === undefined
        ? candidates.filter((o) => typeName(o.result) === typeName(table))
        : candidates.filter((o) => same(o.name ?? "", association.replace(/^\\/, "")) && (same(o.bo.entity.name, source ?? "") || same(o.bo.behavior.alias, source ?? "")));
    return (named.length > 0 ? named : candidates.length === 1 ? candidates : [])[0]?.result;
  }
}

/** The data object behind field symbols. */
function pointee(data: AbapData): AbapData {
  let value = data;
  while (typeof value?.getPointer === "function" && value.constructor?.name === "FieldSymbol") {
    value = value.getPointer();
  }
  return value;
}
