/**
 * Background processing (bgPF, decision D41): cl_bgmc_process_factory saves a process in the LUW
 * of the request (table rapt_background_process, state NEW); once that LUW is committed, the
 * operation runs in a LUW of its own, as the same user, after the request. A controlled operation
 * (if_bgmc_op_single) writes the database after cl_abap_tx=>save( ) and its EML changes are saved
 * at its end; an uncontrolled one (if_bgmc_op_single_tx_uncontr) writes when it wants and saves
 * its EML changes with COMMIT ENTITIES. The process then ends SUCCESSFUL or ERRONEOUS.
 *
 * The operation object stays in memory: a process that has not run when the application stops
 * is not run again (see KNOWN_GAPS.md).
 */

import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { same } from "@open-rap/model";
import type { AfterCommit, RapRuntime } from "../rap/runtime.js";
import { RapRuntimeError } from "../rap/types.js";
import { setSubrc } from "./bridge.js";
import { abapGlobal, abapString, component, getAbapValue, setAbapValue, type AbapData } from "./convert.js";
import type { CanonicalValue } from "../values.js";

type Input = Record<string, AbapData> | undefined;

class RolledBack extends Error {}

const flag = (value: AbapData | undefined): boolean => value !== undefined && abapString(value) !== "";

export function installBackground(kernel: AbapData, runtime: RapRuntime): void {
  const abap = abapGlobal();

  const errorText = (error: unknown): string => {
    const name = (error as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
    if (name !== undefined) {
      return `${name}: ${runtime.bridge.exceptionText(error)}`;
    }
    return error instanceof Error ? error.message : String(error);
  };

  const finish = async (luw: Parameters<AfterCommit>[0], id: string, state: string, error: string): Promise<void> => {
    await runtime.transaction(luw.db, luw.user, luw.language, async (tx) => {
      await sql`UPDATE rapt_background_process SET state = ${state}, error_text = ${error}, finished_at = now() WHERE process_id = ${id}`.execute(tx.db);
    });
  };

  kernel.bgmc_save = async (input: Input): Promise<AbapData> => {
    const context = runtime.context();
    const id = randomUUID().replace(/-/g, "").toUpperCase();
    const name = abapString(input?.["name"]);
    const controlled = flag(input?.["controlled"]);
    // the reference of the operation, kept until the process runs
    const operation = new abap.types.ABAPObject().set(input?.["operation"]);
    if (operation.get() === undefined) {
      throw new RapRuntimeError("save_for_execution: the process has no operation (set_operation or set_operation_tx_uncontrolled)");
    }
    await sql`INSERT INTO rapt_background_process (process_id, process_name, state, process_user, created_at)
      VALUES (${id}, ${name}, 'NEW', ${context.user.abapName}, now())`.execute(context.tx.db);
    context.afterCommit.push(async (luw) => {
      const background = { controlled, committed: false, rolledBack: false };
      let state = "SUCCESSFUL";
      let error = "";
      try {
        await runtime.transaction(
          luw.db,
          luw.user,
          luw.language,
          async (tx) => {
            await abap.Classes["ZRAP_CL_BGMC_PROCESS"].zrap_run({ operation, controlled: new abap.types.Character(1).set(controlled ? "X" : "") });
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
          },
          { background },
        );
      } catch (e) {
        if (!(e instanceof RolledBack)) {
          state = "ERRONEOUS";
          error = errorText(e);
          process.stderr.write(`open-rap-runtime: background process ${name || id} failed: ${error}\n`);
        }
      }
      await finish(luw, id, state, error);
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
