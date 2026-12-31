/**
 * RAP business events (decision D134). RAISE ENTITY EVENT, in the late save phase only (else the
 * runtime error BEHAVIOR_ILLEGAL_STATEMENT, as on SAP), keeps one row per instance in the table
 * rapt_event of the LUW (state NEW): a rolled back LUW raises nothing. Once the LUW is committed:
 *
 * - each RAP event handler method of the event (local consumption) is called with the instances
 *   of the statement, as the same user, in a LUW of its own: the interaction phase, then the save
 *   phase after cl_abap_tx=>save( ); its EML changes are saved at its end (as bgPF does, D41);
 * - with an event binding (EVTB), each instance is sent as a CloudEvent (structured JSON) to
 *   EVENTS_URL; without EVENTS_URL the event stays in rapt_event (STORED), to be read.
 *
 * The event ends PROCESSED, or ERROR with the reason of the first failure.
 *
 * D230: the events left NEW by an application that stopped are processed at its next start, each
 * handler once (its changes and the note that it ran are committed together); a delivery that
 * failed is tried again after 1, 5, 15 and 60 minutes, with the same id of the CloudEvent.
 */

import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { abapName, findEntity, same, type EventHandlerModel } from "@open-rap/model";
import type { User } from "../auth/user.js";
import type { BoEntity } from "../rap/bo.js";
import type { BackgroundLuw, RapRuntime } from "../rap/runtime.js";
import { RapRuntimeError, type Row } from "../rap/types.js";
import { abapString, appendRow, component, getAbapValue, rowsOf, setAbapValue, type AbapData } from "./convert.js";

import { DELIVERY_ATTEMPTS, HANDOVER_SECONDS, registerOutbox, retryDelay, wakeOutbox } from "./outbox.js";

type Input = Record<string, AbapData> | undefined;

interface RaisedEvent {
  id: string;
  key: Row;
  param: Row;
}

/** The CloudEvent of an instance of an event (CloudEvents 1.0, structured mode). */
export function cloudEvent(type: string, event: RaisedEvent, source: string, time: Date): Record<string, unknown> {
  return {
    specversion: "1.0",
    id: event.id,
    source,
    type,
    time: time.toISOString(),
    datacontenttype: "application/json",
    data: { ...event.key, ...event.param },
  };
}

interface Luw {
  db: Kysely<unknown>;
  user: User;
  language: string;
}

interface EventRow {
  event_id: string;
  bdef: string;
  entity: string;
  event: string;
  event_key: Row;
  payload: Row;
  consumed: string[];
  delivery: string;
  attempts: number;
}

/** Seconds a delivery may take before another instance believes that it stopped. */
const LEASE_SECONDS = 600;

const handlerName = (handler: EventHandlerModel): string => `${handler.globalClass}=>${handler.className}->${handler.method}`;

/** The payload fields of an event: the fields of the abstract entity of its parameter. */
function eventFields(runtime: RapRuntime, bo: BoEntity, event: string) {
  const parameter = (bo.behavior.events ?? []).find((e) => same(e.name, event))?.parameter;
  return parameter === undefined ? [] : (findEntity(runtime.model, parameter)?.fields ?? []);
}

/** Notes that a handler ran for a batch, with the reason of its failure. */
async function consumed(db: Kysely<unknown>, batch: string, handler: EventHandlerModel, error = ""): Promise<void> {
  await sql`UPDATE rapt_event SET consumed = consumed || ${JSON.stringify([handlerName(handler)])}::jsonb, error_text = CASE WHEN error_text = '' THEN ${error} ELSE error_text END
    WHERE batch = ${batch} AND state = 'NEW'`.execute(db);
}

/** The processing of the events raised by a runtime. */
function eventProcessing(runtime: RapRuntime): { parameterFields: (bo: BoEntity, event: string) => ReturnType<typeof eventFields>; process: (luw: Luw, batch: string) => Promise<void> } {
  const model = runtime.model;

  const errorText = (error: unknown): string => {
    const name = (error as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
    if (name !== undefined) {
      return `${name}: ${runtime.bridge.exceptionText(error)}`;
    }
    return error instanceof Error ? error.message : String(error);
  };

  /** The payload fields of an event: the fields of the abstract entity of its parameter. */
  const parameterFields = (bo: BoEntity, event: string) => eventFields(runtime, bo, event);

  /** Calls one event handler method in a LUW of its own; the error text, or undefined. */
  const consume = async (luw: Luw, batch: string, handler: EventHandlerModel, bo: BoEntity, version: number, events: RaisedEvent[]): Promise<string | undefined> => {
    const background: BackgroundLuw = { controlled: true, committed: false, rolledBack: false };
    try {
      await runtime.transaction(
        luw.db,
        luw.user,
        luw.language,
        async (tx) => {
          // once: another instance that calls the handler holds the rows of the batch
          const { rows } = await sql<{ consumed: string[] }>`SELECT consumed FROM rapt_event WHERE batch = ${batch} AND state = 'NEW' ORDER BY batch_position FOR UPDATE SKIP LOCKED`.execute(tx.db);
          if (rows.length === 0 || rows.some((r) => r.consumed.includes(handlerName(handler)))) return;
          const table = runtime.bridge.data(bo, `tt_e${bo.index}_v${version}_evt`);
          const fields = parameterFields(bo, handler.event);
          for (const event of events) {
            appendRow(table, (row) => {
              runtime.bridge.fillKey(row, bo, event.key);
              const key = component(row, "%key");
              if (key !== undefined) runtime.bridge.fillKey(key, bo, event.key);
              const param = component(row, "%param");
              for (const field of fields) {
                const data = param === undefined ? undefined : component(param, abapName(field.name));
                if (data !== undefined) setAbapValue(data, field.type, event.param[field.name] ?? null);
              }
            });
          }
          await runtime.bridge.call({ classKey: handler.classKey, className: handler.className, method: handler.method, params: {} }, { [handler.param]: table });
          if (background.rolledBack) {
            return;
          }
          // the changes of the handler's EML are saved at its end, as by the RAP framework
          const responses = await tx.save();
          if (responses.hasFailed) {
            throw new Error(`the save sequence failed: ${responses.reported.map((r) => r.message.text).join("; ") || "failed instances"}`);
          }
          await consumed(tx.db, batch, handler);
        },
        { background },
      );
      return undefined;
    } catch (error) {
      const text = `${handlerName(handler)}: ${errorText(error)}`;
      process.stderr.write(`open-rap-runtime: event handler ${text}\n`);
      // a handler that fails is not called again, as a bgPF operation without retry settings
      await consumed(luw.db, batch, handler, text);
      return text;
    }
  };

  /** Sends the instances of an event to EVENTS_URL, one CloudEvent each; the error text, or undefined. */
  const deliver = async (types: string[], events: RaisedEvent[]): Promise<{ delivery: string; error?: string }> => {
    const url = process.env["EVENTS_URL"];
    if (url === undefined || url === "") {
      return { delivery: "STORED" };
    }
    const source = process.env["EVENTS_SOURCE"] || "/default/open-rap-runtime";
    const authorization = process.env["EVENTS_AUTHORIZATION"];
    try {
      for (const type of types) {
        for (const event of events) {
          const response = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/cloudevents+json", ...(authorization ? { authorization } : {}) },
            body: JSON.stringify(cloudEvent(type, event, source, new Date())),
          });
          if (!response.ok) {
            throw new Error(`${url}: HTTP ${response.status} ${response.statusText}`);
          }
        }
      }
      return { delivery: "SENT" };
    } catch (error) {
      const text = `delivery: ${error instanceof Error ? error.message : String(error)}`;
      process.stderr.write(`open-rap-runtime: event ${text}\n`);
      return { delivery: "ERROR", error: text };
    }
  };

  /** Calls the handlers that did not run yet, then sends the events; ends the batch unless a retry is due. */
  const process_ = async (luw: Luw, batch: string): Promise<void> => {
    const { rows } = await sql<EventRow>`SELECT event_id, bdef, entity, event, event_key, payload, consumed, delivery, attempts FROM rapt_event WHERE batch = ${batch} AND state = 'NEW' ORDER BY batch_position`.execute(luw.db);
    const [first] = rows;
    if (first === undefined) return;
    const bo = runtime.bo.entities.find((e) => same(e.bdef.name, first.bdef) && same(e.behavior.alias, first.entity));
    const version = (bo?.behavior.events ?? []).findIndex((e) => same(e.name, first.event)) + 1;
    const events: RaisedEvent[] = rows.map((r) => ({ id: r.event_id, key: r.event_key, param: r.payload }));
    const matches = (e: { bdef: string; entity: string; event: string }): boolean => same(e.bdef, first.bdef) && same(e.entity, first.entity) && same(e.event, first.event);
    if (bo !== undefined && version > 0) {
      for (const handler of (model.events?.handlers ?? []).filter(matches)) {
        if (!first.consumed.includes(handlerName(handler))) await consume(luw, batch, handler, bo, version, events);
      }
    }
    const types = (model.events?.bindings ?? []).filter(matches).map((b) => b.type);
    let delivery = "";
    if (types.length > 0) {
      const taken = await sql<{ attempts: number }>`UPDATE rapt_event SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS})
        WHERE batch = ${batch} AND state = 'NEW' AND (attempts = 0 OR next_attempt_at <= now()) RETURNING attempts`.execute(luw.db);
      const attempts = taken.rows[0]?.attempts;
      if (attempts === undefined) return;
      const sent = await deliver(types, events);
      delivery = sent.delivery;
      if (sent.error !== undefined && attempts < DELIVERY_ATTEMPTS) {
        const delay = retryDelay(attempts);
        await sql`UPDATE rapt_event SET delivery = 'WAITING', error_text = CASE WHEN error_text = '' OR delivery = 'WAITING' THEN ${sent.error} ELSE error_text END,
          next_attempt_at = now() + make_interval(secs => ${delay}) WHERE batch = ${batch} AND state = 'NEW'`.execute(luw.db);
        wakeOutbox(runtime, luw.db, delay);
        return;
      }
      if (sent.error !== undefined) {
        await sql`UPDATE rapt_event SET error_text = ${sent.error} WHERE batch = ${batch} AND state = 'NEW' AND (error_text = '' OR delivery = 'WAITING')`.execute(luw.db);
      } else {
        // the reason of a delivery that failed before this one
        await sql`UPDATE rapt_event SET error_text = '' WHERE batch = ${batch} AND state = 'NEW' AND error_text LIKE 'delivery: %'`.execute(luw.db);
      }
    }
    await sql`UPDATE rapt_event SET state = CASE WHEN error_text = '' THEN 'PROCESSED' ELSE 'ERROR' END, delivery = ${delivery}, processed_at = now()
      WHERE batch = ${batch} AND state = 'NEW'`.execute(luw.db);
  };
  return { parameterFields, process: process_ };
}

registerOutbox(
  (runtime) => runtime.model.services?.events === true,
  async (runtime, db) => {
    const { rows } = await sql<{ batch: string; event_identity: User | null; event_language: string }>`SELECT batch, event_identity, event_language FROM rapt_event
      WHERE state = 'NEW' AND next_attempt_at <= now() AND batch <> '' GROUP BY batch, event_identity, event_language ORDER BY min(created_at)`.execute(db);
    for (const { batch, event_identity: user, event_language: language } of rows) {
      if (user !== null) await eventProcessing(runtime).process({ db, user, language }, batch);
    }
  },
);

export function installEvents(kernel: AbapData, runtime: RapRuntime): void {
  const { parameterFields, process: processBatch } = eventProcessing(runtime);

  kernel.raise_event = async (input: Input): Promise<void> => {
    const context = runtime.context();
    const bdef = abapString(input?.["bdef"]);
    const alias = abapString(input?.["entity"]);
    const name = abapString(input?.["event"]);
    if (!context.tx.lateSave) {
      throw new RapRuntimeError(`BEHAVIOR_ILLEGAL_STATEMENT: RAISE ENTITY EVENT ${alias}~${name} is allowed in the late save phase only (save_modified of the saver class)`);
    }
    const bo = runtime.bo.entities.find((e) => same(e.bdef.name, bdef) && same(e.behavior.alias, alias));
    const version = (bo?.behavior.events ?? []).findIndex((e) => same(e.name, name)) + 1;
    if (bo === undefined || version === 0) {
      throw new RapRuntimeError(`RAISE ENTITY EVENT: unknown event ${bdef}~${alias}~${name}`);
    }
    const event = bo.behavior.events?.[version - 1]?.name ?? name;
    const fields = parameterFields(bo, event);
    const raised: RaisedEvent[] = rowsOf(input?.["events"]).map((row) => {
      const data = row;
      const keyGroup = component(data, "%key") ?? data;
      const key = runtime.bridge.readRow(keyGroup, bo, bo.keys.map((k) => k.name));
      delete key["%is_draft"];
      const param: Row = {};
      const group = component(data, "%param");
      for (const field of fields) {
        const value = group === undefined ? undefined : component(group, abapName(field.name));
        if (value !== undefined) param[field.name] = getAbapValue(value, field.type);
      }
      return { id: randomUUID(), key, param };
    });
    if (raised.length === 0) {
      return;
    }
    // the instances of the statement: a handler gets them together
    const batch = randomUUID();
    const identity: User = { ...context.user };
    delete identity.session;
    for (const r of raised) {
      await sql`INSERT INTO rapt_event (event_id, bdef, entity, event, event_key, payload, state, event_user, created_at, batch, batch_position, event_identity, event_language, next_attempt_at)
        VALUES (${r.id}, ${bo.bdef.name.toUpperCase()}, ${bo.behavior.alias}, ${event}, ${JSON.stringify(r.key)}, ${JSON.stringify(r.param)}, 'NEW', ${context.user.abapName}, now(), ${batch}, ${raised.indexOf(r)}, ${JSON.stringify(identity)}, ${context.language}, now() + make_interval(secs => ${HANDOVER_SECONDS}))`.execute(context.tx.db);
    }
    context.afterCommit.push(async (luw) => {
      await processBatch(luw, batch);
    });
  };
}
