/**
 * Extensions of the generated UI (decision D126), the counterpart of the flexible programming
 * model of SAP Fiori elements: custom sections of an object page, custom columns of a list report,
 * custom actions, and a controller extension, written by hand in the `ext/` folder of the project
 * (XML fragments, JavaScript modules) and placed by `ui.extensions` of rapt/config.json, with the
 * vocabulary of the manifest of SAP Fiori elements (`template`, `position`, `placement`, `anchor`,
 * `press`).
 *
 * ```json
 * { "ui": { "extensions": { "Travel": {
 *   "objectPage": {
 *     "sections": { "Planning": { "title": "Planning", "template": "ext/fragment/Planning", "position": { "placement": "After", "anchor": "General" } } },
 *     "actions": { "print": { "text": "Print", "press": "ext/controller/Travel.print" } },
 *     "controller": "ext/controller/TravelObjectPage"
 *   },
 *   "listReport": { "columns": { "Days": { "header": "Days", "template": "ext/fragment/Days", "position": { "placement": "After", "anchor": "EndDate" } } } }
 * } } } }
 * ```
 */

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Model, UiCustomAction, UiCustomColumn, UiCustomSection, UiEntitySetExtensions, UiExtensionPosition, UiPageExtensions } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";
import { buildUiLayout, type UiSection } from "../gen/ui/layout.js";

/** The folder of the extension files in a project, copied to `ui/ext/`. */
export const EXTENSIONS_FOLDER = "ext";

const CONFIG = "rapt/config.json";
const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FILE = /^ext(\/[A-Za-z_][A-Za-z0-9_-]*)+$/;
const PRESS = /^(ext(?:\/[A-Za-z_][A-Za-z0-9_-]*)+)\.([A-Za-z_$][A-Za-z0-9_$]*)$/;

type At = { file: string; line: number };

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** `ui.extensions` of rapt/config.json, read (UIX001 for what is malformed). */
export function readExtensions(value: unknown, diagnostics: Diagnostics, at: At): Record<string, UiEntitySetExtensions> | undefined {
  const error = (where: string, message: string): void => diagnostics.error("UIX001", `${CONFIG}: ui.extensions${where} ${message}`, at);
  if (!record(value)) {
    error("", "must be an object: entity set → { listReport, objectPage }");
    return undefined;
  }
  const result: Record<string, UiEntitySetExtensions> = {};
  for (const [set, pages] of Object.entries(value)) {
    if (!record(pages)) {
      error(`.${set}`, "must be an object { listReport, objectPage }");
      continue;
    }
    const entry: UiEntitySetExtensions = {};
    for (const [kind, raw] of Object.entries(pages)) {
      if (kind !== "listReport" && kind !== "objectPage") {
        error(`.${set}.${kind}`, "is unknown: listReport or objectPage");
        continue;
      }
      const page = readPage(raw, kind, `.${set}.${kind}`, error);
      if (page !== undefined) entry[kind] = page;
    }
    result[set] = entry;
  }
  return result;
}

function readPosition(raw: unknown, where: string, error: (where: string, message: string) => void): UiExtensionPosition | undefined | null {
  if (raw === undefined) return undefined;
  if (!record(raw) || (raw["placement"] !== "Before" && raw["placement"] !== "After") || (raw["anchor"] !== undefined && text(raw["anchor"]) === undefined)) {
    error(`${where}.position`, 'is { "placement": "Before" | "After", "anchor": "<id>" }');
    return null;
  }
  const anchor = text(raw["anchor"]);
  return { placement: raw["placement"], ...(anchor === undefined ? {} : { anchor }) };
}

function readPage(raw: unknown, kind: "listReport" | "objectPage", where: string, error: (where: string, message: string) => void): UiPageExtensions | undefined {
  if (!record(raw)) {
    error(where, "must be an object");
    return undefined;
  }
  const page: UiPageExtensions = {};
  const items = (name: string): Array<[string, Record<string, unknown>]> => {
    const value = raw[name];
    if (value === undefined) return [];
    if (!record(value)) {
      error(`${where}.${name}`, "must be an object: key → settings");
      return [];
    }
    return Object.entries(value).flatMap(([key, item]): Array<[string, Record<string, unknown>]> => {
      if (!KEY.test(key) || !record(item)) {
        error(`${where}.${name}.${key}`, "needs a key of letters, digits and _, and an object of settings");
        return [];
      }
      return [[key, item]];
    });
  };
  for (const name of Object.keys(raw)) {
    const allowed = kind === "objectPage" ? ["sections", "actions", "controller"] : ["columns", "actions", "controller"];
    if (!allowed.includes(name)) error(`${where}.${name}`, `is unknown here: ${allowed.join(", ")}`);
  }
  if (kind === "objectPage") {
    const sections: UiCustomSection[] = [];
    for (const [key, item] of items("sections")) {
      const template = text(item["template"]);
      const position = readPosition(item["position"], `${where}.sections.${key}`, error);
      if (template === undefined || !FILE.test(template)) {
        error(`${where}.sections.${key}.template`, "is the path of an XML fragment in ext/, without .fragment.xml (ext/fragment/Planning)");
        continue;
      }
      if (position === null) continue;
      sections.push({ key, title: text(item["title"]) ?? key, template, ...(position === undefined ? {} : { position }) });
    }
    if (sections.length > 0) page.sections = sections;
  } else {
    const columns: UiCustomColumn[] = [];
    for (const [key, item] of items("columns")) {
      const template = text(item["template"]);
      const position = readPosition(item["position"], `${where}.columns.${key}`, error);
      if (template === undefined || !FILE.test(template)) {
        error(`${where}.columns.${key}.template`, "is the path of an XML fragment in ext/, without .fragment.xml (ext/fragment/Days)");
        continue;
      }
      if (position === null) continue;
      const width = text(item["width"]);
      columns.push({ key, header: text(item["header"]) ?? key, template, ...(width === undefined ? {} : { width }), ...(position === undefined ? {} : { position }) });
    }
    if (columns.length > 0) page.columns = columns;
  }
  const actions: UiCustomAction[] = [];
  for (const [key, item] of items("actions")) {
    const press = text(item["press"]);
    if (press === undefined || !PRESS.test(press)) {
      error(`${where}.actions.${key}.press`, "is a module of ext/ and its function: ext/controller/Handlers.print");
      continue;
    }
    actions.push({ key, text: text(item["text"]) ?? key, press, ...(item["requiresSelection"] === true && kind === "listReport" ? { requiresSelection: true } : {}) });
  }
  if (actions.length > 0) page.actions = actions;
  if (raw["controller"] !== undefined) {
    const controller = text(raw["controller"]);
    if (controller === undefined || !FILE.test(controller)) {
      error(`${where}.controller`, "is the path of a module in ext/, without .js (ext/controller/TravelObjectPage)");
    } else {
      page.controller = controller;
    }
  }
  return page;
}

/** The ids of the sections of a page, nested ones included (the anchors of the custom sections). */
function sectionIds(sections: UiSection[]): string[] {
  return sections.flatMap((s) => (s.kind === "collection" ? [s.id, ...sectionIds(s.sections)] : [s.id]));
}

/**
 * D146: `ui.changeHistory: true` in standard mode (UIX005): the change history section is an
 * extension of Open RAP Runtime that SAP Fiori elements does not have; ignored.
 */
export function checkChangeHistory(model: Model, diagnostics: Diagnostics): void {
  if (model.ui?.changeHistory === true && model.mode !== "enhanced") {
    diagnostics.warning(
      "UIX005",
      `${CONFIG}: ui.changeHistory needs the enhanced mode ("mode": "enhanced"): the change history section of the object page is an extension of Open RAP Runtime, which SAP Fiori elements does not have; ignored. In standard mode, read the change documents with cl_chdo_read_tools in a function of the BO`,
      { file: CONFIG, line: 1 },
    );
  }
}

/**
 * The extensions against the service and the files of the project: an entity set of the service
 * with that page (UIX001), the fragments and modules in ext/ (UIX002), the anchors (UIX003).
 */
export function checkExtensions(project: Project, model: Model, diagnostics: Diagnostics): void {
  const extensions = model.ui?.extensions;
  if (extensions === undefined) return;
  const at = { file: CONFIG, line: 1 };
  if (model.mode !== "enhanced") {
    // D126: not the flexible programming model of SAP (sap.fe, SAPUI5): an extension of Open RAP
    // Runtime, which a Fiori elements application on SAP does not take as it is
    diagnostics.error(
      "UIX004",
      `${CONFIG}: ui.extensions needs the enhanced mode ("mode": "enhanced"): these extensions are those of Open RAP Runtime, not the flexible programming model of SAP Fiori elements (sap.fe), and a Fiori elements application on SAP does not take them as they are. In standard mode, write the screen as a freestyle SAPUI5 application (rapt freestyle), which runs as it is on SAP`,
      at,
    );
    return;
  }
  if (model.service.webApi === true) {
    diagnostics.error("UIX001", `${CONFIG}: ui.extensions: the service is an OData V4 - Web API, without generated UI`, at);
    return;
  }
  const layout = buildUiLayout(model);
  const exists = (relative: string, suffix: string): boolean => existsSync(path.join(project.root, ...`${relative}${suffix}`.split("/")));
  for (const [set, pages] of Object.entries(extensions)) {
    const page = layout.pages.find((p) => p.set === set);
    if (page === undefined) {
      diagnostics.error("UIX001", `${CONFIG}: ui.extensions: no entity set ${set} with a page in the service`, at);
      continue;
    }
    if (pages.listReport !== undefined && page.list === undefined) {
      diagnostics.error("UIX001", `${CONFIG}: ui.extensions.${set}.listReport: ${set} has no list report (not a root entity set)`, at);
    }
    for (const [kind, ext] of [["listReport", pages.listReport], ["objectPage", pages.objectPage]] as const) {
      if (ext === undefined) continue;
      const files = [
        ...(ext.sections ?? []).map((s) => [s.template, ".fragment.xml"] as const),
        ...(ext.columns ?? []).map((c) => [c.template, ".fragment.xml"] as const),
        ...(ext.actions ?? []).map((a) => [(PRESS.exec(a.press)?.[1] ?? a.press), ".js"] as const),
        ...(ext.controller === undefined ? [] : [[ext.controller, ".js"] as const]),
      ];
      for (const [file, suffix] of files) {
        if (!exists(file, suffix)) {
          diagnostics.error("UIX002", `${CONFIG}: ui.extensions.${set}.${kind}: no file ${file}${suffix} in the project`, at);
        }
      }
      const keys = [...(ext.sections ?? []), ...(ext.columns ?? []), ...(ext.actions ?? [])].map((e) => e.key);
      const anchors = new Set([...keys, ...(kind === "objectPage" ? sectionIds(page.sections) : (page.list?.table.columns ?? []).map((c) => c.property))]);
      for (const item of [...(ext.sections ?? []), ...(ext.columns ?? [])]) {
        const anchor = item.position?.anchor;
        if (anchor !== undefined && !anchors.has(anchor)) {
          diagnostics.warning("UIX003", `${CONFIG}: ui.extensions.${set}.${kind}: ${item.key}: no ${kind === "objectPage" ? "section" : "column"} ${anchor} (${[...anchors].join(", ")}); placed at the ${item.position?.placement === "Before" ? "start" : "end"}`, at);
        }
      }
    }
  }
}

/** Whether the project has an ext/ folder (copied to ui/ext/). */
export function hasExtensionFiles(root: string): boolean {
  const dir = path.join(root, EXTENSIONS_FOLDER);
  return existsSync(dir) && readdirSync(dir).length > 0;
}

/** The module path of an extension file in the application: `ext/fragment/X` → `rapt/app/ext/fragment/X`. */
export function extensionModule(file: string): string {
  return `rapt/app/${file}`;
}
