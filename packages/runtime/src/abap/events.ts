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
 */

import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { abapName, findEntity, same, type EventHandlerModel } from "@open-rap/model";
import type { BoEntity } from "../rap/bo.js";
import type { AfterCommit, BackgroundLuw, RapRuntime } from "../rap/runtime.js";
import { RapRuntimeError, type Row } from "../rap/types.js";
import { abapString, appendRow, component, getAbapValue, rowsOf, setAbapValue, type AbapData } from "./convert.js";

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

export function installEvents(kernel: AbapData, runtime: RapRuntime): void {
  const model = runtime.model;

  const errorText = (error: unknown): string => {
    const name = (error as { constructor?: { INTERNAL_NAME?: string } })?.constructor?.INTERNAL_NAME;
    if (name !== undefined) {
      return `${name}: ${runtime.bridge.exceptionText(error)}`;
    }
    return error instanceof Error ? error.message : String(error);
  };

  /** The payload fields of an event: the fields of the abstract entity of its parameter. */
  const parameterFields = (bo: BoEntity, event: string) => {
    const parameter = (bo.behavior.events ?? []).find((e) => same(e.name, event))?.parameter;
    return parameter === undefined ? [] : (findEntity(model, parameter)?.fields ?? []);
  };

  /** Calls one event handler method in a LUW of its own; the error text, or undefined. */
  const consume = async (luw: Parameters<AfterCommit>[0], handler: EventHandlerModel, bo: BoEntity, version: number, events: RaisedEvent[]): Promise<string | undefined> => {
    const background: BackgroundLuw = { controlled: true, committed: false, rolledBack: false };
    try {
      await runtime.transaction(
        luw.db,
        luw.user,
        luw.language,
        async (tx) => {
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
        },
        { background },
      );
      return undefined;
    } catch (error) {
      const text = `${handler.globalClass}=>${handler.className}->${handler.method}: ${errorText(error)}`;
      process.stderr.write(`open-rap-runtime: event handler ${text}\n`);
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
    for (const r of raised) {
      await sql`INSERT INTO rapt_event (event_id, bdef, entity, event, event_key, payload, state, event_user, created_at)
        VALUES (${r.id}, ${bo.bdef.name.toUpperCase()}, ${bo.behavior.alias}, ${event}, ${JSON.stringify(r.key)}, ${JSON.stringify(r.param)}, 'NEW', ${context.user.abapName}, now())`.execute(context.tx.db);
    }
    const handlers = (model.events?.handlers ?? []).filter((h) => same(h.bdef, bo.bdef.name) && same(h.entity, bo.behavior.alias) && same(h.event, event));
    const types = (model.events?.bindings ?? []).filter((b) => same(b.bdef, bo.bdef.name) && same(b.entity, bo.behavior.alias) && same(b.event, event)).map((b) => b.type);
    context.afterCommit.push(async (luw) => {
      const errors: string[] = [];
      for (const handler of handlers) {
        const error = await consume(luw, handler, bo, version, raised);
        if (error !== undefined) errors.push(error);
      }
      let delivery = "";
      if (types.length > 0) {
        const sent = await deliver(types, raised);
        delivery = sent.delivery;
        if (sent.error !== undefined) errors.push(sent.error);
      }
      await runtime.transaction(luw.db, luw.user, luw.language, async (tx) => {
        for (const r of raised) {
          await sql`UPDATE rapt_event SET state = ${errors.length === 0 ? "PROCESSED" : "ERROR"}, delivery = ${delivery}, error_text = ${errors[0] ?? ""}, processed_at = now()
            WHERE event_id = ${r.id}`.execute(tx.db);
        }
      });
    });
  };
}
