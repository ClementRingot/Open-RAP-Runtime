/**
 * RAP business events (decision D134): the local consumers (RAP event handler classes, `FOR
 * EVENTS OF`, whose local classes inherit from cl_abap_behavior_event_handler and declare methods
 * `FOR ENTITY EVENT`) and the event bindings (EVTB, `<name>.evtb.json` of abap-file-formats).
 */

import * as abaplint from "@abaplint/core";
import { same, type BehaviorModel, type EntityBehaviorModel, type EventBindingModel, type EventHandlerModel } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";

interface EventRef {
  behavior: BehaviorModel;
  entity: EntityBehaviorModel;
  event: string;
}

/** The managed BDEF of `FOR EVENTS OF x`: x is the name of the BDEF (its root entity). */
function bdefOf(behaviors: readonly BehaviorModel[], name: string): BehaviorModel | undefined {
  return behaviors.find((b) => b.implementationType === "managed" && (same(b.name, name) || b.entities.some((e) => e.root && same(e.entity, name))));
}

/** `entity~event`: the entity by its alias in the BDEF, or by its name in any managed BDEF. */
function eventOf(behaviors: readonly BehaviorModel[], bdef: BehaviorModel | undefined, path: string): EventRef | string {
  const m = /^(.+)~([^~]+)$/.exec(path);
  if (m === null) {
    return `cannot read the event ${path} (entity~event)`;
  }
  const [, head = "", name = ""] = m;
  const candidates = [...(bdef === undefined ? [] : [bdef]), ...behaviors.filter((b) => b !== bdef && b.implementationType === "managed")];
  for (const behavior of candidates) {
    const entity = behavior.entities.find((e) => (behavior === bdef && same(e.alias, head)) || same(e.entity, head));
    if (entity !== undefined) {
      const event = (entity.events ?? []).find((e) => same(e.name, name));
      return event === undefined ? `${entity.alias} has no event ${name}` : { behavior, entity, event: event.name };
    }
  }
  return `unknown entity ${head}: it must be an entity of a managed BDEF of the service`;
}

/** The event handler methods of the RAP event handler classes of the project. */
export function findEventHandlers(registry: abaplint.Registry, project: Project, behaviors: readonly BehaviorModel[], diagnostics: Diagnostics): EventHandlerModel[] {
  const handlers: EventHandlerModel[] = [];
  for (const object of registry.getObjects()) {
    if (!(object instanceof abaplint.Objects.Class)) {
      continue;
    }
    const files = object.getABAPFiles();
    const main = files.find((f) => /\.clas\.abap$/i.test(f.getFilename()));
    const header = main?.getStatements().find((s) => s.get() instanceof abaplint.Statements.ClassDefinition);
    const headerText = (header?.concatTokens() ?? "").replace(/\s+/g, " ");
    const forEvents = /\bFOR EVENTS OF (\S+?)\s*\.?$/i.exec(headerText);
    const pathOf = (file: abaplint.ABAPFile): string => project.files.find((f) => f.fileName === file.getFilename())?.path ?? file.getFilename();
    const globalClass = object.getName().toUpperCase();
    let bdef: BehaviorModel | undefined;
    if (forEvents !== null) {
      bdef = bdefOf(behaviors, forEvents[1] ?? "");
      if (bdef === undefined) {
        diagnostics.error("ABP006", `${globalClass}: FOR EVENTS OF ${forEvents[1] ?? ""}: no managed behavior definition of this name in the service`, { file: main === undefined ? "" : pathOf(main), line: header?.getStart().getRow() ?? 1, column: header?.getStart().getCol() ?? 1 });
        continue;
      }
    }
    for (const file of files) {
      const handled = new Set<string>();
      for (const definition of file.getStructure()?.findAllStructures(abaplint.Structures.ClassDefinition) ?? []) {
        const classHeader = (definition.findFirstStatement(abaplint.Statements.ClassDefinition)?.concatTokens() ?? "").replace(/\s+/g, " ");
        const className = (/^CLASS (\S+) DEFINITION/i.exec(classHeader)?.[1] ?? "").toUpperCase();
        const eventHandler = /INHERITING FROM CL_ABAP_BEHAVIOR_EVENT_HANDLER\b/i.test(classHeader);
        for (const statement of definition.findAllStatements(abaplint.Statements.MethodDef)) {
          const text = statement.concatTokens().replace(/\s+/g, " ").replace(/\s*\.$/, "");
          const m = /^METHODS (\S+)(?: FINAL)? FOR ENTITY EVENT (?:IMPORTING )?(.+)$/i.exec(text);
          if (m === null) {
            continue;
          }
          const at = { file: pathOf(file), line: statement.getStart().getRow(), column: statement.getStart().getCol() };
          if (!eventHandler || forEvents === null || file === main) {
            diagnostics.error("ABP013", `${className}->${(m[1] ?? "").toLowerCase()}: a RAP event handler method belongs to a local class inheriting from cl_abap_behavior_event_handler, in a global class FOR EVENTS OF a BDEF`, at);
            continue;
          }
          for (const pair of (m[2] ?? "").matchAll(/(?:REFERENCE\s*\(\s*(\S+?)\s*\)|(\S+))\s+FOR\s+(\S+)/gi)) {
            const param = (pair[1] ?? pair[2] ?? "").toLowerCase();
            const found = eventOf(behaviors, bdef, pair[3] ?? "");
            if (typeof found === "string") {
              diagnostics.error("ABP006", `${className}->${(m[1] ?? "").toLowerCase()}: ${found}`, at);
              continue;
            }
            const key = `${found.behavior.name}~${found.entity.alias}~${found.event}`.toUpperCase();
            if (handled.has(key)) {
              diagnostics.error("ABP013", `${className}->${(m[1] ?? "").toLowerCase()}: the event ${found.entity.alias}~${found.event} is handled twice in the class ${globalClass}`, at);
              continue;
            }
            handled.add(key);
            handlers.push({
              globalClass,
              classKey: `CLAS-${globalClass}-${className}`,
              className,
              method: (m[1] ?? "").toLowerCase(),
              bdef: found.behavior.name,
              entity: found.entity.alias,
              event: found.event,
              param,
              src: at,
            });
          }
        }
      }
    }
  }
  return handlers;
}

/** The event bindings of the project (`<name>.evtb.json`, abap-file-formats). */
export function loadEventBindings(project: Project, behaviors: readonly BehaviorModel[], diagnostics: Diagnostics): EventBindingModel[] {
  const bindings: EventBindingModel[] = [];
  for (const file of project.files.filter((f) => f.type === "EVTB" && f.extension === "json")) {
    const at = { file: file.path, line: 1 };
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(file.content) as Record<string, unknown>;
    } catch (error) {
      diagnostics.error("EVTB001", `${file.name}: unreadable event binding (${(error as Error).message})`, at);
      continue;
    }
    const text = (key: string): string => (typeof json[key] === "string" ? (json[key] as string).trim() : "");
    const namespace = text("producerNamespace");
    const boName = text("boName");
    const operation = text("boOperation");
    if (namespace === "" || boName === "" || operation === "") {
      diagnostics.error("EVTB001", `${file.name}: producerNamespace, boName and boOperation are required`, at);
      continue;
    }
    const events = Array.isArray(json["events"]) ? (json["events"] as Array<Record<string, unknown>>) : [];
    if (events.length === 0) {
      diagnostics.error("EVTB001", `${file.name}: the event binding has no event (events)`, at);
      continue;
    }
    for (const entry of events) {
      const entityName = typeof entry["entityName"] === "string" ? entry["entityName"] : "";
      const eventName = typeof entry["entityEventName"] === "string" ? entry["entityEventName"] : "";
      const version = Number.parseInt(String(entry["eventVersion"] ?? "1"), 10);
      const found = eventOf(behaviors, undefined, `${entityName}~${eventName}`);
      if (typeof found === "string") {
        diagnostics.error("EVTB002", `${file.name}: ${found}`, at);
        continue;
      }
      bindings.push({
        name: file.name,
        type: `${namespace}.${boName}.${operation}.v${Number.isNaN(version) || version < 1 ? 1 : version}`,
        bdef: found.behavior.name,
        entity: found.entity.alias,
        event: found.event,
      });
    }
  }
  return bindings;
}
