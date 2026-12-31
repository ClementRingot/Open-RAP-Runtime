/**
 * The EML kernel: JavaScript implementation of the static methods of the clean-room class
 * ZRAP_EML, which the rewrite pass calls for every EML statement of the behavior pools
 * (decision D2). The methods run in the LUW of the handler that executes the statement.
 */

import { randomUUID } from "node:crypto";
import { componentRuntimeTable, same, type ActionModel } from "@open-rap/model";
import { sql } from "kysely";
import { setSubrc } from "../abap/bridge.js";
import { releaseMismatch } from "../db/component-schema.js";
import { installCommunicationArrangements } from "../abap/communication-arrangements.js";
import { installHttp } from "../abap/http.js";
import { installHttpServices } from "../abap/http-services.js";
import { installODataClient } from "../abap/odata-client.js";
import { installRefreshTokenStore } from "../abap/oauth-store.js";
import { actionCall, actionRequest, AUTO_CID, BufferDouble, createByAssociationCall, createCall, deleteCall, MockCall, MockDouble, readCall, updateCall, type EmlTarget } from "../abap/bo-doubles.js";
import { installUnit } from "../abap/unit.js";
import { installUtilities } from "../abap/utils.js";
import { installBridges } from "../abap/bridges.js";
import { installBackground } from "../abap/background.js";
import { installMail } from "../abap/mail.js";
import { installEvents } from "../abap/events.js";
import { installJobs } from "../abap/jobs.js";
import { installMailTemplates } from "../abap/mail-templates.js";
import { installForms } from "../abap/forms.js";
import { installNotifications } from "../abap/notifications.js";
import { abapGlobal, abapString, appendRow, component, getAbapValue, rowsOf, type AbapData } from "../abap/convert.js";
import { viewParameterSettings } from "../db/view-parameters.js";
import { isInitial, type CanonicalValue } from "../values.js";
import { entityOfTable, type BoEntity } from "./bo.js";
import type { RapRuntime, Statement } from "./runtime.js";
import { SET_OPERATIONS, type AbapSqlClient } from "../abap/sql.js";
import { operationId, type CreateRequest } from "./transaction.js";
import { RapRuntimeError, Responses, type FailedOperation, type Row } from "./types.js";

type Input = Record<string, AbapData> | undefined;

const isTrue = (value: AbapData | undefined): boolean => value !== undefined && String(value.get?.() ?? value).trim() !== "";

export function installKernel(runtime: RapRuntime): void {
  const abap = abapGlobal();
  const kernel = abap.Classes["ZRAP_EML"];
  if (kernel === undefined) {
    throw new Error("the kernel class ZRAP_EML is not loaded");
  }
  const { bo: model, bridge } = runtime;

  const statement = (): Statement => {
    const statements = runtime.context().statements;
    const current = statements[statements.length - 1];
    if (current === undefined) {
      throw new RapRuntimeError("EML operation outside of an EML statement");
    }
    return current;
  };
  /** Where the operations of the statement run: the transaction, or the buffer double of the business object (D194). */
  const target = (st: Statement): EmlTarget => (st.double instanceof BufferDouble ? st.double : runtime.context().tx);
  const entityOf = (input: Input): BoEntity => {
    const name = abapString(input?.["entity"]);
    const bo = model.find(name);
    if (bo === undefined) {
      throw new RapRuntimeError(`EML: unknown entity ${name}`);
    }
    return bo;
  };
  /** Fields requested by `FIELDS ( … )`, `ALL FIELDS` or the `%control` of a row (`FROM`). */
  const fieldsOf = (input: Input, bo: BoEntity, row: AbapData, values?: Row): Set<string> => {
    const spec = abapString(input?.["fields"]);
    if (spec === "*") {
      return new Set(bo.fields.map((f) => f.name));
    }
    if (spec !== "") {
      return new Set(spec.split(/\s+/).map((n) => bo.fields.find((f) => same(f.name, n))?.name ?? n));
    }
    if (isTrue(input?.["set_fields"]) && values !== undefined) {
      return new Set(bo.fields.filter((f) => !isInitial(f.type, values[f.name])).map((f) => f.name));
    }
    return bridge.readControl(row, bo) ?? new Set();
  };
  const cidOf = (input: Input, row: AbapData, name: "%cid" | "%cid_ref"): string | undefined => {
    const cid = bridge.readText(row, name);
    if (cid !== "") {
      return cid;
    }
    return name === "%cid" && isTrue(input?.["auto_fill_cid"]) ? `${AUTO_CID}${randomUUID()}` : undefined;
  };
  const createRequest = (input: Input, bo: BoEntity, row: AbapData): CreateRequest => {
    const values = bridge.readRow(row, bo);
    const request: CreateRequest = { values, fields: fieldsOf(input, bo, row, values) };
    const cid = cidOf(input, row, "%cid");
    if (cid !== undefined) {
      request.cid = cid;
    }
    return request;
  };
  const actionOf = (bo: BoEntity, input: Input): ActionModel => {
    const name = abapString(input?.["action"]);
    const action = bo.behavior.actions.find((a) => same(a.name, name));
    if (action === undefined) {
      throw new RapRuntimeError(`EML: ${bo.behavior.alias} has no action ${name}`);
    }
    return action;
  };

  kernel.begin = async (input: Input): Promise<void> => {
    const bdef = abapString(input?.["bdef"]);
    const mode = { local: isTrue(input?.["local"]), privileged: isTrue(input?.["privileged"]), external: false };
    // D194: the business object has a double in the running test
    const double = runtime.context().background?.unit?.boDoubles.find(bdef);
    if (double !== undefined) {
      runtime.context().statements.push({ bdef, mode, responses: new Responses(), double, ...(double instanceof MockDouble ? { mock: new MockCall() } : {}) });
      return;
    }
    // D160, step 4: the first EML of a LUW on a business object of a component checks that the
    // component runs the release the application is built on (started again from other sources)
    const owner = model.model.behaviors.find((b) => same(b.name, bdef))?.component;
    const expected = owner === undefined ? undefined : model.model.componentReleases?.[owner];
    const context = runtime.context();
    if (owner !== undefined && expected !== undefined && context.releases?.has(owner) !== true) {
      const { rows } = await sql<{ fingerprint: string }>`SELECT fingerprint FROM ${sql.table(componentRuntimeTable("rapt_release", owner))} WHERE release_key = 'BO_INTERFACES'`.execute(context.tx.db);
      if (rows[0]?.fingerprint !== expected) {
        throw new RapRuntimeError(`EML on ${bdef.toUpperCase()}: ${releaseMismatch(owner, expected, rows[0]?.fingerprint)}`);
      }
      (context.releases ??= new Set()).add(owner);
    }
    context.statements.push({ bdef, mode, responses: new Responses() });
  };

  kernel.end = async (input: Input): Promise<void> => {
    const current = runtime.context().statements.pop();
    if (current === undefined) {
      throw new RapRuntimeError("EML: end without begin");
    }
    if (current.mock !== undefined && current.double instanceof MockDouble) {
      setSubrc((await current.double.end(current.mock, { failed: input?.["failed"], reported: input?.["reported"], mapped: input?.["mapped"] })) ? 4 : 0);
      return;
    }
    if (current.modifies === true) {
      const session = runtime.context().background?.session;
      if (session !== undefined) session.modified = true;
      current.responses.add(await target(current).endModify());
    }
    const any = model.entities.find((e) => same(e.bdef.name, current.bdef));
    if (any !== undefined) {
      await bridge.writeResponses(any, current.responses, input?.["failed"], input?.["reported"], input?.["mapped"]);
    }
    setSubrc(current.responses.failed.length > 0 ? 4 : 0);
  };

  kernel.read = async (input: Input): Promise<void> => {
    const st = statement();
    const bo = entityOf(input);
    const rows = rowsOf(input?.["keys"]);
    const keys = rows.map((row) => bridge.readKey(row, bo));
    if (st.mock !== undefined) {
      return st.mock.add(readCall(bo, keys), { result: input?.["result"] });
    }
    const { rows: found, responses } = await target(st).read(
      bo,
      keys.map((key) => ({ key })),
    );
    st.responses.add(responses);
    const result = input?.["result"];
    if (result === undefined) {
      return;
    }
    result.clear();
    found.forEach((values, i) => {
      if (values !== undefined) {
        const fields = fieldsOf(input, bo, rows[i]);
        appendRow(result, (r) => bridge.fillRow(r, bo, values, [...bo.keys.map((k) => k.name), ...fields]));
      }
    });
  };

  // D239: the dynamic forms: the operations of each business object as a statement of their own
  kernel.operations = async (input: Input): Promise<void> => {
    const kind = abapString(input?.["statement"]);
    const name = { MODIFY: "MODIFY ENTITIES OPERATIONS", READ: "READ ENTITIES OPERATIONS", PERMISSIONS: "GET PERMISSIONS OPERATIONS" }[kind] ?? "SET LOCKS";
    const tables = { failed: input?.["failed"], reported: input?.["reported"], mapped: input?.["mapped"] };
    for (const table of Object.values(tables)) table?.clear();
    const statements = new Map<string, { bo: BoEntity; rows: AbapData[] }>();
    for (const row of rowsOf(input?.["operations"])) {
      const entity = bridge.readText(row, "entity_name");
      const bo = model.find(entity);
      if (bo === undefined) {
        throw new RapRuntimeError(`${name}: unknown entity ${entity}`);
      }
      const group = statements.get(bo.bdef.name) ?? { bo, rows: [] };
      group.rows.push(row);
      statements.set(bo.bdef.name, group);
    }
    let failed = false;
    for (const [bdef, { bo, rows }] of statements) {
      await kernel.begin({ bdef, local: input?.["local"], privileged: input?.["privileged"] });
      const st = statement();
      for (const row of rows) {
        const reference = (component: string, mandatory = false): AbapData | undefined => {
          const data = row.get()[component]?.getPointer?.();
          if (data === undefined && mandatory) {
            throw new RapRuntimeError(`${name}: ${component.toUpperCase()} of ${bridge.readText(row, "entity_name")} is not bound`);
          }
          return data;
        };
        const entity = bridge.readText(row, "entity_name");
        const sub = bridge.readText(row, "sub_name");
        const instances = reference("instances", kind !== "PERMISSIONS");
        if (kind === "LOCKS") {
          await kernel.set_locks({ entity, keys: instances });
        } else if (kind === "PERMISSIONS") {
          const only = abapString(input?.["only"]);
          if (instances === undefined && !only.startsWith("GLOBAL")) reference("instances", true);
          await kernel.permissions({ entity, only, keys: instances, request: reference("request", true), result: reference("results", true) });
        } else {
          const op = bridge.readText(row, "op");
          const calls: Record<string, string> = kind === "READ" ? { R: "read", N: "read_by_association", F: "execute" } : { C: "CREATE", U: "UPDATE", D: "DELETE", B: "create_by_association", A: "execute" };
          const call = calls[op];
          if (call === undefined) {
            throw new RapRuntimeError(`${name}: unknown operation ${op === "" ? "(OP is initial)" : op}, use the constants OP-${kind === "READ" ? "R" : "M"} of IF_ABAP_BEHV`);
          }
          const result = reference("results", kind === "READ");
          if (call === "read") await kernel.read({ entity, keys: instances, result });
          else if (call === "read_by_association") await kernel.read_by_association({ entity, association: sub, keys: instances, result, link: reference("links") });
          else if (call === "create_by_association") await kernel.create_by_association({ entity, association: sub, rows: instances });
          else if (call === "execute") await kernel.execute({ entity, action: sub, rows: instances, result });
          else await kernel.modify({ entity, operation: call, rows: instances });
        }
      }
      if (st.mock !== undefined) {
        throw new RapRuntimeError(`${name}: not supported on a mock of ${bdef}`);
      }
      await kernel.end({});
      failed ||= st.responses.failed.length > 0;
      await bridge.appendResponses(bo, st.responses, tables);
    }
    setSubrc(failed ? 4 : 0);
  };

  // D233: GET PERMISSIONS
  kernel.permissions = async (input: Input): Promise<void> => {
    const st = statement();
    const bo = entityOf(input);
    if (st.double !== undefined) {
      throw new RapRuntimeError(`GET PERMISSIONS: not supported on a test double of ${st.bdef}`);
    }
    const only = abapString(input?.["only"]).trim();
    const request = input?.["request"];
    const on = (structure: AbapData | undefined, name: string): boolean => {
      const data = structure === undefined ? undefined : component(structure, name);
      return data !== undefined && !/^0*$/.test(String(data.get()));
    };
    const operations: FailedOperation[] = [
      ...(["create", "update", "delete"] as const).filter((kind) => on(request, `%${kind}`)).map((kind) => ({ kind })),
      ...[...bo.behavior.actions.map((a) => a.name), ...(bo.behavior.draftEdit === undefined ? [] : ["Edit"])].filter((name) => on(component(request, "%action"), name)).map((name) => ({ kind: "action" as const, name })),
      ...bo.associations.filter((a) => on(component(request, "%assoc"), a.name)).map((a) => ({ kind: "association" as const, name: a.name })),
    ];
    const fields = bo.fields.map((f) => f.name).filter((name) => on(component(request, "%field"), name));
    const keys = rowsOf(input?.["keys"]).map((row) => bridge.readKey(row, bo));
    const { global, instances, responses } = await runtime.context().tx.permissions(bo, keys, operations, fields, only, st.mode);
    st.responses.add(responses);
    const fill = (structure: AbapData, codes: ReadonlyMap<string, number>): void => {
      for (const operation of operations) {
        const group = operation.kind === "action" ? component(structure, "%action") : operation.kind === "association" ? component(structure, "%assoc") : structure;
        const data = group === undefined ? undefined : component(group, operation.kind === "action" || operation.kind === "association" ? operation.name : `%${operation.kind}`);
        data?.set((codes.get(operationId(operation)) ?? 0).toString(16).padStart(2, "0"));
      }
      const group = component(structure, "%field");
      for (const name of fields) {
        if (group !== undefined) component(group, name)?.set((codes.get(`field:${name}`) ?? 0).toString(16).padStart(2, "0"));
      }
    };
    const result = input?.["result"];
    result.clear();
    fill(component(result, "global"), global);
    const table = component(result, "instances");
    for (const { key, codes } of instances) {
      appendRow(table, (row) => {
        bridge.fillKey(row, bo, key);
        fill(row, codes);
      });
    }
  };

  // D233: SET LOCKS
  kernel.set_locks = async (input: Input): Promise<void> => {
    const st = statement();
    const bo = entityOf(input);
    if (st.double !== undefined) {
      throw new RapRuntimeError(`SET LOCKS: not supported on a test double of ${st.bdef}`);
    }
    st.responses.add(await runtime.context().tx.setLocks(bo, rowsOf(input?.["keys"]).map((row) => bridge.readKey(row, bo)), st.mode));
  };

  kernel.read_by_association = async (input: Input): Promise<void> => {
    const st = statement();
    const bo = entityOf(input);
    const association = model.association(bo, abapString(input?.["association"]));
    if (association === undefined) {
      throw new RapRuntimeError(`EML: ${bo.behavior.alias} has no association ${abapString(input?.["association"])}`);
    }
    const rows = rowsOf(input?.["keys"]);
    const keys = rows.map((row) => bridge.readKey(row, bo));
    if (st.mock !== undefined) {
      return st.mock.add(readCall(bo, keys, association), { result: input?.["result"], link: input?.["link"] });
    }
    const { results, responses } = await target(st).readByAssociation(bo, association, keys);
    st.responses.add(responses);
    const fields = rows[0] === undefined ? new Set<string>() : fieldsOf(input, association.target, rows[0]);
    const result = input?.["result"];
    const link = input?.["link"];
    result?.clear();
    link?.clear();
    const seen = new Set<string>();
    for (const { source, target } of results) {
      const id = JSON.stringify(association.target.keys.map((k) => target[k.name]));
      if (result !== undefined && !seen.has(id)) {
        seen.add(id);
        appendRow(result, (r) => bridge.fillRow(r, association.target, target, [...association.target.keys.map((k) => k.name), ...fields]));
      }
      if (link !== undefined) {
        appendRow(link, (r) => {
          bridge.fillKey(component(r, "source"), bo, source);
          bridge.fillKey(component(r, "target"), association.target, target);
        });
      }
    }
  };

  kernel.modify = async (input: Input): Promise<void> => {
    const st = statement();
    st.modifies = true;
    const bo = entityOf(input);
    const operation = abapString(input?.["operation"]).toUpperCase();
    const rows = rowsOf(input?.["rows"]);
    if (operation === "CREATE") {
      const requests = rows.map((row) => createRequest(input, bo, row));
      if (st.mock !== undefined) {
        return st.mock.add(createCall(bo, requests, isTrue(input?.["auto_fill_cid"])));
      }
      st.responses.add(await target(st).create(bo, requests, st.mode));
    } else if (operation === "UPDATE") {
      const requests = rows.map((row) => {
        const values = bridge.readRow(row, bo);
        const fields = fieldsOf(input, bo, row, values);
        for (const k of bo.keys) {
          fields.delete(k.name);
        }
        const cidRef = cidOf(input, row, "%cid_ref");
        return { key: bridge.readKey(row, bo), values, fields, ...(cidRef === undefined ? {} : { cidRef }) };
      });
      if (st.mock !== undefined) {
        return st.mock.add(updateCall(bo, requests));
      }
      st.responses.add(await target(st).update(bo, requests, st.mode));
    } else if (operation === "DELETE") {
      const requests = rows.map((row) => {
        const cidRef = cidOf(input, row, "%cid_ref");
        return { key: bridge.readKey(row, bo), ...(cidRef === undefined ? {} : { cidRef }) };
      });
      if (st.mock !== undefined) {
        return st.mock.add(deleteCall(bo, requests));
      }
      st.responses.add(await target(st).delete(bo, requests, st.mode));
    } else {
      throw new RapRuntimeError(`EML: unknown operation ${operation}`);
    }
  };

  kernel.create_by_association = async (input: Input): Promise<void> => {
    const st = statement();
    st.modifies = true;
    const bo = entityOf(input);
    const association = model.association(bo, abapString(input?.["association"]));
    if (association === undefined) {
      throw new RapRuntimeError(`EML: ${bo.behavior.alias} has no association ${abapString(input?.["association"])}`);
    }
    const requests = rowsOf(input?.["rows"]).map((row) => {
      const cidRef = cidOf(input, row, "%cid_ref");
      return {
        key: bridge.readKey(row, bo),
        ...(cidRef === undefined ? {} : { cidRef }),
        targets: rowsOf(component(row, "%target")).map((target) => createRequest(input, association.target, target)),
      };
    });
    if (st.mock !== undefined) {
      return st.mock.add(createByAssociationCall(bo, association, requests, isTrue(input?.["auto_fill_cid"])));
    }
    st.responses.add(await target(st).createByAssociation(bo, association, requests, st.mode));
  };

  kernel.execute = async (input: Input): Promise<void> => {
    const st = statement();
    st.modifies = true;
    const bo = entityOf(input);
    const action = actionOf(bo, input);
    const requests = rowsOf(input?.["rows"]).map((row) => actionRequest(runtime, bo, action, row, cidOf(input, row, "%cid"), cidOf(input, row, "%cid_ref")));
    if (st.mock !== undefined) {
      return st.mock.add(actionCall(bo, action, requests), { result: input?.["result"] });
    }
    const { results, responses } = await target(st).execute(bo, action, requests, st.mode);
    st.responses.add(responses);
    const result = input?.["result"];
    if (result === undefined) {
      return;
    }
    result.clear();
    const resultBo = action.result === undefined || action.result.entity === "$self" ? bo : model.find(action.result.entity);
    const abstract = action.result !== undefined && resultBo === undefined ? model.model.entities.find((e) => same(e.name, action.result?.entity ?? "")) : undefined;
    for (const entry of results) {
      appendRow(result, (r) => {
        if (entry.key !== undefined) {
          bridge.fillKey(r, bo, entry.key);
        }
        component(r, action.static ? "%cid" : "%cid_ref")?.set((action.static ? entry.cid : entry.cidRef) ?? "");
        const param = component(r, "%param");
        if (param !== undefined && entry.value !== undefined) {
          if (resultBo !== undefined) {
            bridge.fillRow(param, resultBo, entry.value);
          } else if (abstract !== undefined) {
            bridge.fillParameter(r, abstract.fields, entry.value);
          }
        }
      });
    }
  };

  // COMMIT ENTITIES and ROLLBACK ENTITIES: only in a background operation (installBackground)

  kernel.message_text = async (input: Input): Promise<AbapData> => {
    const vars = ["v1", "v2", "v3", "v4"].map((v) => abapString(input?.[v]));
    return new abap.types.String().set(bridge.t100(abapString(input?.["id"]), abapString(input?.["number"]), vars));
  };

  // the T100 text of an exception object (if_t100_message), its attributes resolved by name
  kernel.exception_text = async (input: Input): Promise<AbapData> => {
    const object = input?.["exception"]?.get?.();
    return new abap.types.String().set(object === undefined ? "" : bridge.exceptionText(object));
  };

  kernel.uuid = async (): Promise<AbapData> => new abap.types.Hex({ length: 16 }).set(randomUUID().replace(/-/g, "").toUpperCase());

  // consumption of remote APIs: HTTP client and OData client proxy (D31)
  installHttp(kernel);
  installCommunicationArrangements(kernel);
  // the requests of the HTTP services (D212)
  installHttpServices(kernel, runtime);
  installODataClient(kernel);
  // the refresh tokens a provider replaced, kept in the database of the application (D123)
  installRefreshTokenStore(runtime);
  // D180: DELETE DUPLICATES and the built-in functions abaplint does not know yet
  installBridges(kernel);
  // utilities of ABAP Cloud: JSON, encodings, number ranges, application log, RTTS… (D40)
  installUtilities(kernel, {
    db: () => runtime.context().tx.db,
    user: () => runtime.context().user.abapName,
    enhanced: runtime.model.mode === "enhanced",
    // D160: the number range objects of a component whose business object the application runs
    numberRangeTable: (object) => componentRuntimeTable("rapt_number_range", runtime.model.componentNumberRanges?.[object]),
    simulatedDraws: () => runtime.context().simulatedDraws,
    changeDocumentTables: (object) => {
      const component = runtime.model.componentChangeDocuments?.[object];
      return { header: componentRuntimeTable("rapt_change_document", component), items: componentRuntimeTable("rapt_change_document_item", component) };
    },
  });
  // background processing (bgPF) and e-mails, after the commit of the LUW (D41)
  installBackground(kernel, runtime);
  installMail(kernel, runtime);
  // RAP business events, consumed after the commit of the LUW (D134)
  installEvents(kernel, runtime);
  installJobs(kernel, runtime);
  installMailTemplates(kernel, runtime);
  // print forms: cl_fp_fdp_services, cl_fp_form_reader, cl_fp_ads_util (D145)
  installForms(kernel, runtime);
  installNotifications(kernel, runtime);
  // the assertions of ABAP Unit (D185)
  installUnit(kernel, runtime);

  // AUTHORITY-CHECK: the transpiler calls the kernel class KERNEL_AUTHORITY_CHECK (D34)
  abap.Classes["KERNEL_AUTHORITY_CHECK"] = {
    call: async (input: { object?: AbapData; user?: AbapData; fields?: Array<{ id?: AbapData; field?: AbapData; dummy?: boolean }> }): Promise<void> => {
      const { user } = runtime.context();
      const forUser = input.user === undefined ? undefined : abapString(input.user).trim().toUpperCase();
      if (forUser !== undefined && forUser !== user.abapName) {
        // FOR USER: only the user of the request is known (40: unknown user)
        setSubrc(40);
        return;
      }
      const fields = (input.fields ?? []).map((f) => {
        const id = abapString(f.id).trim().toUpperCase();
        return f.dummy === true ? { id } : { id, value: abapString(f.field).trimEnd() };
      });
      setSubrc(runtime.authorizations.check(user, abapString(input.object).trim().toUpperCase(), fields));
    },
  };

  // INSERT|UPDATE|MODIFY|DELETE dbtab FROM [TABLE] @source … MAPPING FROM ENTITY (save_modified)
  kernel.sql_write = async (input: Input): Promise<void> => {
    const operation = abapString(input?.["operation"]).toUpperCase();
    const table = abapString(input?.["table"]);
    const bo = entityOfTable(model, table);
    if (bo === undefined) {
      throw new RapRuntimeError(`${operation} ${table} … MAPPING FROM ENTITY: no entity of a BDEF is mapped to ${table}`);
    }
    const single = input?.["rows"] === undefined;
    const source = single ? [input?.["row"]] : rowsOf(input?.["rows"]);
    const rows = source.map((row) => ({ values: bridge.readRow(row, bo), control: bridge.readControl(row, bo) }));
    const { subrc, dbcnt } = await runtime.context().tx.writeMapped(bo, operation, rows, single, isTrue(input?.["indicators"]));
    setSubrc(subrc);
    abap.builtin.sy.get().dbcnt.set(dbcnt);
  };

  // an enumerated object converted to text (D102): the name of its constant (30 characters, upper
  // case), `<illegal enum value>` for a value of no constant, as in ABAP
  kernel.enum_text = (input: Input): AbapData => {
    const value = abapString(input?.["value"]).trim();
    let members: Array<[string, string]> = [];
    try {
      members = JSON.parse(abapString(input?.["members"])) as Array<[string, string]>;
    } catch {
      members = [];
    }
    const member = members.find(([, v]) => v.trim() === value || (/^-?\d+$/.test(value) && /^-?\d+$/.test(v.trim()) && Number(v) === Number(value)));
    return new abap.types.String().set(member === undefined ? "<illegal enum value>" : member[0].slice(0, 30));
  };

  // a host variable of UPDATE dbtab SET col = @value (D218): a packed number keeps all its digits
  // (its value goes through a JavaScript number in the transpiled statement)
  const sqlText = (source: AbapData): string => {
    const value = source instanceof abap.types.FieldSymbol ? source.getPointer() : source;
    return value instanceof abap.types.Packed ? String(getAbapValue(value, { kind: "dec", length: 31, decimals: value.getDecimals() }) ?? "0") : abapString(value);
  };
  kernel.sql_value = (input: Input): AbapData => new abap.types.String().set(sqlText(input?.["value"]));

  // a host variable in an expression of a select list (D217): its value, as SQL, for the SELECT that follows
  kernel.sql_bind = (input: Input): void => {
    const source = input?.["value"];
    const value = source instanceof abap.types.FieldSymbol ? source.getPointer() : source;
    const text = sqlText(value);
    const number = value instanceof abap.types.Packed || value instanceof abap.types.Integer || value instanceof abap.types.Integer8;
    (runtime.context().sqlValues ??= new Map()).set(abapString(input?.["name"]), number && !isTrue(input?.["quoted"]) ? text.trim() : `'${text.replace(/'/g, "''")}'`);
  };

  // D234: the SELECTs behind the first of a set operation; WITH
  kernel.sql_set_operations = (input: Input): void => {
    (runtime.context().sqlValues ??= new Map()).set(SET_OPERATIONS, abapString(input?.["text"]));
  };
  kernel.sql_query = async (input: Input): Promise<void> => {
    const { rows } = await (abap.context.databaseConnections["DEFAULT"] as AbapSqlClient).select({ select: abapString(input?.["text"]) });
    const result = input?.["result"];
    const table = result instanceof abap.types.FieldSymbol ? result.getPointer() : result;
    const set = (target: AbapData, value: unknown): void => void (value === null || value === undefined ? target.clear() : target.set(value));
    if (!isTrue(input?.["appending"])) table.clear();
    for (const row of rows) {
      appendRow(table, (line) => {
        const components = (line instanceof abap.types.Structure ? line.get() : undefined) as Record<string, AbapData> | undefined;
        if (components === undefined) {
          set(line, Object.values(row)[0]);
        } else if (isTrue(input?.["corresponding"])) {
          for (const [name, value] of Object.entries(row)) if (components[name.toLowerCase()] !== undefined) set(components[name.toLowerCase()], value);
        } else {
          const values = Object.values(row);
          Object.values(components).slice(0, values.length).forEach((c, n) => set(c, values[n]));
        }
      });
    }
    abap.builtin.sy.get().dbcnt.set(rows.length);
    setSubrc(rows.length === 0 ? 4 : 0);
  };

  // an actual parameter of a view entity: SELECT … FROM view( p = @value ) (D224)
  kernel.sql_parameter = (input: Input): void => {
    const view = abapString(input?.["view"]);
    const name = abapString(input?.["name"]);
    const entity = model.model.entities.find((e) => same(e.name, view));
    const parameter = entity?.parameters?.find((p) => same(p.name, name));
    if (entity === undefined || parameter === undefined) {
      throw new RapRuntimeError(`SELECT … FROM ${view}( ${name} = … ): ${view} has no parameter ${name}`);
    }
    const source = input?.["value"];
    const value = getAbapValue(source instanceof abap.types.FieldSymbol ? source.getPointer() : source, parameter.type);
    const context = runtime.context();
    const views = (context.sqlViews ??= new Map());
    const given = views.get(entity.name) ?? new Map<string, CanonicalValue>();
    views.set(entity.name, given.set(parameter.name, value));
    const session = { user: context.user.abapName, language: context.language, date: new Date().toISOString().slice(0, 10) };
    // the parameters with a system field may be left out; those of the views it reads follow
    for (const [setting, text] of viewParameterSettings(model.model, entity, given, session, () => undefined)) {
      (context.sqlParameters ??= new Map()).set(setting, text);
    }
  };

  // INSERT|UPDATE|MODIFY|DELETE dbtab FROM [TABLE] @source, without MAPPING FROM ENTITY (D102)
  kernel.sql_write_table = async (input: Input): Promise<void> => {
    const operation = abapString(input?.["operation"]).toUpperCase();
    const name = abapString(input?.["table"]);
    const table = model.model.tables.find((t) => same(t.name, name));
    if (table === undefined) {
      throw new RapRuntimeError(`${operation} ${name}: no table ${name} in the application`);
    }
    const single = input?.["rows"] === undefined;
    const source = single ? [input?.["row"]] : rowsOf(input?.["rows"]);
    const rows = source.map((row) => {
      const values: Row = {};
      for (const column of table.columns) {
        const data = row === undefined ? undefined : component(row, column.name);
        if (!column.client && data !== undefined) {
          values[column.name] = getAbapValue(data, column.type);
        }
      }
      return values;
    });
    const { subrc, dbcnt } = await runtime.context().tx.writeTable(table, operation, rows, single);
    setSubrc(subrc);
    abap.builtin.sy.get().dbcnt.set(dbcnt);
  };
}
