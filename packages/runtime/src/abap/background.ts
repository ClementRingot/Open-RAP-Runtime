/**
 * Background processing (bgPF, decision D41): cl_bgmc_process_factory saves a process in the LUW
 * of the request (table rapt_background_process, state NEW); once that LUW is committed, the
 * operation runs in a LUW of its own, as the same user, after the request. A controlled operation
 * (if_bgmc_op_single) writes the database after cl_abap_tx=>save( ) and its EML changes are saved
 * at its end; an uncontrolled one (if_bgmc_op_single_tx_uncontr) writes when it wants and saves
 * its EML changes with COMMIT ENTITIES. The process then ends SUCCESSFUL or ERRONEOUS.
 *
 * D230: the operation is kept with the process (serialize.ts): a process that has not run when the
 * application stops runs at its next start, once; an operation that raises CX_BGMC_OPERATION with
 * RETRY_SETTINGS runs again after the delay, up to three times.
 */

import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { same } from "@open-rap/model";
import type { User } from "../auth/user.js";
import type { RapRuntime } from "../rap/runtime.js";
import { RapRuntimeError } from "../rap/types.js";
import { setSubrc } from "./bridge.js";
import { abapGlobal, abapString, component, getAbapValue, rowsOf, setAbapValue, type AbapData } from "./convert.js";
import { HANDOVER_SECONDS, registerOutbox, wakeOutbox } from "./outbox.js";
import { deserializeObject, serializeObject } from "./serialize.js";
import type { CanonicalValue } from "../values.js";

type Input = Record<string, AbapData> | undefined;

class RolledBack extends Error {}

const flag = (value: AbapData | undefined): boolean => value !== undefined && abapString(value) !== "";

/** Retries of an operation that asks for them (SAP: up to three). */
const MAX_RETRIES = 3;

/** The operations of this process of Node.js that could not be serialized, by process. */
const kept = new WeakMap<RapRuntime, Map<string, AbapData>>();

interface ProcessRow {
  process_id: string;
  process_name: string;
  controlled: boolean;
  operation: string | null;
  operation_error: string;
  attempts: number;
}

interface Luw {
  db: Kysely<unknown>;
  user: User;
  language: string;
}

/** The delay in seconds of an exception that asks for a retry, or undefined. */
function retryOf(error: unknown): number | undefined {
  const settings = (error as { retry_settings?: AbapData } | undefined)?.retry_settings;
  if (settings === undefined || !flag(component(settings, "do_retry"))) return undefined;
  return Math.max(0, Number(abapString(component(settings, "delay_time")) || "0"));
}

/**
 * Runs a process that is NEW, in a LUW of its own that also ends it: the operation and the state of
 * the process are committed together, so that it runs once. Another instance that runs it holds its row.
 */
async function runProcess(runtime: RapRuntime, luw: Luw, id: string, first?: AbapData): Promise<void> {
  const abap = abapGlobal();
  const background = { controlled: false, committed: false, rolledBack: false };
  let row: ProcessRow | undefined;
  try {
    await runtime.transaction(
      luw.db,
      luw.user,
      luw.language,
      async (tx) => {
        row = (
          await sql<ProcessRow>`SELECT process_id, process_name, controlled, operation, operation_error, attempts FROM rapt_background_process
            WHERE process_id = ${id} AND state = 'NEW' FOR UPDATE SKIP LOCKED`.execute(tx.db)
        ).rows[0];
        if (row === undefined) return;
        background.controlled = row.controlled;
        tx.inSaver = !row.controlled;
        let operation = first ?? kept.get(runtime)?.get(id);
        if (operation === undefined) {
          if (row.operation === null) throw new Error(`the application stopped before the process ran, and its operation holds ${row.operation_error}, which cannot be kept`);
          operation = new abap.types.ABAPObject().set(deserializeObject(row.operation));
        }
        await abap.Classes["ZRAP_CL_BGMC_PROCESS"].zrap_run({ operation, controlled: new abap.types.Character(1).set(row.controlled ? "X" : "") });
        if (background.rolledBack) {
          throw new RolledBack();
        }
        if (!background.committed) {
          // the changes of the operation's EML are saved at its end, as by the RAP framework
          const responses = await tx.save();
          if (responses.hasFailed) {
            throw new Error(`the save sequence failed: ${responses.reported.map((r) => r.message.text).join("; ") || "failed instances"}`);
          }
        }
        await sql`UPDATE rapt_background_process SET state = 'SUCCESSFUL', error_text = '', finished_at = now() WHERE process_id = ${id}`.execute(tx.db);
      },
      { background },
    );
    if (row !== undefined) kept.get(runtime)?.delete(id);
  } catch (e) {
    const attempts = row?.attempts ?? 0;
    if (e instanceof RolledBack) {
      await sql`UPDATE rapt_background_process SET state = 'SUCCESSFUL', error_text = '', finished_at = now() WHERE process_id = ${id}`.execute(luw.db);
      return;
    }
    const name = (e as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
    const error = name !== undefined ? `${name}: ${runtime.bridge.exceptionText(e)}` : e instanceof Error ? e.message : String(e);
    const delay = retryOf(e);
    if (delay !== undefined && attempts < MAX_RETRIES) {
      await sql`UPDATE rapt_background_process SET attempts = attempts + 1, error_text = ${error}, next_attempt_at = now() + make_interval(secs => ${delay}) WHERE process_id = ${id}`.execute(luw.db);
      wakeOutbox(runtime, luw.db, delay);
      return;
    }
    kept.get(runtime)?.delete(id);
    process.stderr.write(`open-rap-runtime: background process ${row?.process_name || id} failed: ${error}\n`);
    await sql`UPDATE rapt_background_process SET state = 'ERRONEOUS', error_text = ${error}, finished_at = now() WHERE process_id = ${id}`.execute(luw.db);
  }
}

registerOutbox(
  (runtime) => runtime.model.services?.background === true,
  async (runtime, db) => {
    const { rows } = await sql<{ process_id: string; process_identity: User | null; process_language: string }>`SELECT process_id, process_identity, process_language FROM rapt_background_process
      WHERE state = 'NEW' AND next_attempt_at <= now() ORDER BY created_at`.execute(db);
    for (const { process_id: id, process_identity: user, process_language: language } of rows) {
      // a process written before D230 kept neither its user nor its operation
      if (user === null) {
        await sql`UPDATE rapt_background_process SET state = 'ERRONEOUS', error_text = 'the application stopped before the process ran', finished_at = now() WHERE process_id = ${id} AND state = 'NEW'`.execute(db);
      } else {
        await runProcess(runtime, { db, user, language }, id);
      }
    }
  },
);

export function installBackground(kernel: AbapData, runtime: RapRuntime): void {
  const abap = abapGlobal();

  kernel.bgmc_save = async (input: Input): Promise<AbapData> => {
    const context = runtime.context();
    const id = randomUUID().replace(/-/g, "").toUpperCase();
    const name = abapString(input?.["name"]);
    const controlled = flag(input?.["controlled"]);
    // the reference of the operation, for the run right after the commit
    const operation = new abap.types.ABAPObject().set(input?.["operation"]);
    if (operation.get() === undefined) {
      throw new RapRuntimeError("save_for_execution: the process has no operation (set_operation or set_operation_tx_uncontrolled)");
    }
    let serialized: string | null = null;
    let reason = "";
    try {
      serialized = serializeObject(operation.get());
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    const identity: User = { ...context.user };
    delete identity.session;
    await sql`INSERT INTO rapt_background_process (process_id, process_name, state, process_user, created_at, controlled, operation, operation_error, process_identity, process_language, attempts, next_attempt_at)
      VALUES (${id}, ${name}, 'NEW', ${context.user.abapName}, now(), ${controlled}, ${serialized}, ${reason}, ${JSON.stringify(identity)}, ${context.language}, 0, now() + make_interval(secs => ${HANDOVER_SECONDS}))`.execute(context.tx.db);
    context.afterCommit.push(async (luw) => {
      if (serialized === null) {
        const operations = kept.get(runtime) ?? new Map<string, AbapData>();
        kept.set(runtime, operations);
        operations.set(id, operation);
      }
      await runProcess(runtime, luw, id, operation);
    });
    return new abap.types.String().set(id);
  };

  kernel.bgmc_state = async (input: Input): Promise<AbapData> => {
    const { rows } = await sql<{ state: string }>`SELECT state FROM rapt_background_process WHERE process_id = ${abapString(input?.["id"])}`.execute(runtime.context().tx.db);
    return new abap.types.String().set(rows[0]?.state ?? "");
  };

  // cl_abap_tx=>modify( ) / save( ): the transactional phase of a controlled operation
  kernel.tx_phase = async (input: Input): Promise<void> => {
    const context = runtime.context();
    if (context.background?.controlled === true) {
      context.tx.inSaver = abapString(input?.["phase"]) === "save";
    }
  };

  // D185: in an ABAP Unit test, a LUW ends inside the transaction of the test class. A commit that
  // fails keeps the transactional buffer, until ROLLBACK ENTITIES.
  const commitInTest = async (simulation: boolean, begin: boolean): Promise<number> => {
    const context = runtime.context();
    const background = context.background!;
    const db = context.tx.db;
    await sql`SAVEPOINT rapt_commit`.execute(db);
    const responses = await context.tx.save();
    background.responses = responses;
    background.committed = !simulation && !responses.hasFailed;
    background.commitBlock = begin;
    if (background.committed) {
      await runtime.commitWork();
    } else {
      await sql`ROLLBACK TO SAVEPOINT rapt_commit`.execute(db);
      context.afterCommit.length = 0;
    }
    // the final keys of late numbering stay until COMMIT ENTITIES END
    if (!responses.hasFailed && !begin) {
      runtime.renewTransaction();
    }
    return responses.hasFailed ? 4 : 0;
  };

  // D212: the handler class of an HTTP service commits as often as it wants, each time a database
  // commit. With BEGIN, the commit waits for COMMIT ENTITIES END: the final keys are read between.
  const commitInSession = async (simulation: boolean, begin: boolean): Promise<number> => {
    const context = runtime.context();
    const background = context.background!;
    const db = context.tx.db;
    const registered = context.afterCommit.length;
    await sql`SAVEPOINT rapt_commit`.execute(db);
    const responses = await context.tx.save();
    background.responses = responses;
    background.committed = !simulation && !responses.hasFailed;
    background.commitBlock = begin;
    if (!background.committed) {
      // the buffer of a refused commit stays, until ROLLBACK ENTITIES
      await sql`ROLLBACK TO SAVEPOINT rapt_commit`.execute(db);
      context.afterCommit.length = registered;
    }
    if (!responses.hasFailed && !begin) {
      await (simulation ? runtime.renewTransaction() : background.session?.commit());
    }
    return responses.hasFailed ? 4 : 0;
  };

  // COMMIT ENTITIES and ROLLBACK ENTITIES: only in a background operation
  const forbidden = (): never => {
    throw new RapRuntimeError("COMMIT ENTITIES and ROLLBACK ENTITIES are not allowed in a behavior implementation");
  };
  kernel.commit = async (input: Input): Promise<void> => {
    const context = runtime.context();
    const background = context.background;
    if (background === undefined) {
      forbidden();
      return;
    }
    if (background.unit !== undefined) {
      setSubrc(await commitInTest(flag(input?.["simulation"]), flag(input?.["begin"])));
      return;
    }
    if (background.session !== undefined) {
      setSubrc(await commitInSession(flag(input?.["simulation"]), flag(input?.["begin"])));
      return;
    }
    if (background.committed) {
      throw new RapRuntimeError("COMMIT ENTITIES: a background operation commits once");
    }
    const responses = await context.tx.save();
    background.responses = responses;
    if (!flag(input?.["simulation"]) && !responses.hasFailed) {
      background.committed = true;
    }
    // D150: COMMIT ENTITIES BEGIN keeps the final keys of late numbering for CONVERT KEY until END
    if (flag(input?.["begin"])) {
      background.commitBlock = true;
    }
    setSubrc(responses.hasFailed ? 4 : 0);
  };
  kernel.commit_end = async (): Promise<void> => {
    const background = runtime.context().background;
    if (background === undefined) {
      forbidden();
      return;
    }
    if (background.commitBlock !== true) {
      throw new RapRuntimeError("COMMIT ENTITIES END without COMMIT ENTITIES BEGIN");
    }
    background.commitBlock = false;
    if (background.unit !== undefined && background.committed) {
      runtime.renewTransaction();
    }
    if (background.committed) {
      await background.session?.commit();
    }
  };
  // D150: CONVERT KEY OF entity FROM [TEMPORARY] pre TO key
  kernel.convert_key = async (input: Input): Promise<void> => {
    const context = runtime.context();
    if (!context.tx.lateSave && context.background?.commitBlock !== true) {
      throw new RapRuntimeError("CONVERT KEY is allowed in the saver methods and between COMMIT ENTITIES BEGIN and COMMIT ENTITIES END");
    }
    const entity = abapString(input?.["entity"]);
    const bo = runtime.bo.entities.find((e) => same(e.entity.name, entity));
    const pre = input?.["pre"];
    const target = input?.["key"];
    if (bo === undefined || pre === undefined || target === undefined) {
      throw new RapRuntimeError(`CONVERT KEY OF ${entity}: unknown entity`);
    }
    // TEMPORARY: a %pre (%pid, and the preliminary key %tmp: its fields <key>_tmp)
    const temporary = flag(input?.["temporary"]);
    const pid = String((temporary ? component(pre, "%pid") : pre)?.get() ?? "");
    let tmp: Record<string, CanonicalValue> | undefined;
    if (temporary) {
      tmp = {};
      for (const key of bo.keys) {
        const data = component(pre, `${key.name}_tmp`);
        tmp[key.name] = data === undefined ? null : getAbapValue(data, key.type);
      }
    }
    const final = context.tx.convertKey(bo, pid, tmp);
    const value = target.get() as unknown;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      // a key structure (TYPE STRUCTURE FOR KEY): the key fields; no final key leaves it initial
      target.clear();
      if (final !== undefined) runtime.bridge.fillKey(target, bo, final);
    } else {
      const [key] = bo.keys;
      if (key === undefined || bo.keys.length !== 1) {
        throw new RapRuntimeError(`CONVERT KEY OF ${entity}: the target of a key of several fields is a structure`);
      }
      setAbapValue(target, key.type, final?.[key.name] ?? null);
    }
  };
  kernel.commit_response = async (input: Input): Promise<void> => {
    const background = runtime.context().background;
    if (background === undefined) {
      forbidden();
      return;
    }
    const bdef = abapString(input?.["bdef"]);
    const bo = runtime.bo.entities.find((e) => same(e.bdef.name, bdef));
    if (bo !== undefined && background.responses !== undefined) {
      await runtime.bridge.writeResponses(bo, background.responses, input?.["failed"], input?.["reported"]);
    }
  };
  // D239: COMMIT ENTITIES RESPONSES [OF roots]
  kernel.commit_responses = async (input: Input): Promise<void> => {
    const { background } = runtime.context();
    const tables = { failed: input?.["failed"], reported: input?.["reported"] };
    for (const table of Object.values(tables)) table?.clear();
    const responses = background?.responses;
    if (responses === undefined) {
      return;
    }
    const names = input?.["roots"] === undefined ? undefined : rowsOf(input["roots"]).map((row: AbapData) => abapString(row));
    for (const bo of runtime.bo.entities.filter((e) => e.parent === undefined)) {
      if (names === undefined || names.some((n: string) => same(n, bo.entity.name))) {
        await runtime.bridge.appendResponses(bo, responses, tables, true);
      }
    }
  };
  kernel.rollback = async (): Promise<void> => {
    const background = runtime.context().background;
    if (background === undefined) {
      forbidden();
      return;
    }
    if (background.unit !== undefined) {
      await runtime.rollbackWork();
      return;
    }
    if (background.session !== undefined) {
      await background.session.rollback();
      return;
    }
    background.rolledBack = true;
  };
}
