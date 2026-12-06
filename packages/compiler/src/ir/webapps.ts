/**
 * Freestyle SAPUI5 applications written by hand (decision D125): the folders `webapps/<name>/`
 * of a project, each a UI5 `webapp` folder (manifest.json, Component.js, views, controllers…), or
 * a whole project of the SAP Fiori tools with its `webapp/` folder, on the OData V4 service of the
 * project, as a freestyle SAPUI5 application next to a RAP service on SAP. The compiler checks
 * their manifest.json and copies the `webapp` folder as it is to `ui/webapps/<name>/` of the
 * generated application, which serves the OpenUI5 resources next to it (`resources/`, as the UI5
 * tooling does); the launchpad opens them by a tile (`"webapp": "<name>"`).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { webappPath, type ServiceModel, type WebappModel } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";

/** The folder of the freestyle applications in a project. */
export const WEBAPPS_FOLDER = "webapps";

const NAME = /^[a-z][a-z0-9-]*$/;
/** A semantic object or an action of an intent (the intents of the launchpad, D37). */
const NAVIGATION_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

interface Manifest {
  "sap.app"?: {
    id?: unknown;
    title?: unknown;
    description?: unknown;
    dataSources?: Record<string, { uri?: unknown; type?: unknown }>;
    crossNavigation?: { inbounds?: Record<string, { semanticObject?: unknown; action?: unknown; title?: unknown } | null> };
  };
  "sap.ui5"?: { dependencies?: { libs?: Record<string, { lazy?: unknown } | undefined> } };
}

/** The OpenUI5 libraries the application serves (OPENUI5_LIBRARIES of the runtime, ui/resources.ts). */
const SERVED_LIBRARIES = new Set(["sap.ui.core", "sap.m", "sap.f", "sap.uxap", "sap.ui.layout", "sap.ui.unified", "sap.ui.table", "sap.ui.fl"]);

/** The `{{key}}` of a manifest text, resolved from i18n/i18n.properties when it is there. */
function manifestText(value: unknown, dir: string): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const key = /^\{\{(.+)\}\}$/.exec(value.trim())?.[1];
  if (key === undefined) {
    return value.trim();
  }
  const file = path.join(dir, "i18n", "i18n.properties");
  if (!existsSync(file)) {
    return undefined;
  }
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([^#!=:\s][^=:]*?)\s*[=:]\s*(.*)$/.exec(line);
    if (match?.[1] === key) {
      return match[2]?.trim() || undefined;
    }
  }
  return undefined;
}

/**
 * The `webapp` folder of a freestyle application: `webapps/<name>/webapp/` for a project of the
 * SAP Fiori tools (package.json, ui5.yaml, webapp/), else `webapps/<name>/` itself.
 */
export function webappDir(root: string, name: string): string {
  const dir = path.join(root, WEBAPPS_FOLDER, name);
  return existsSync(path.join(dir, "webapp", "manifest.json")) ? path.join(dir, "webapp") : dir;
}

/** Checks the freestyle applications of the project (WAPP001 to WAPP003) and describes them. */
export function loadWebapps(project: Project, service: ServiceModel, diagnostics: Diagnostics): WebappModel[] {
  const folder = path.join(project.root, WEBAPPS_FOLDER);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    return [];
  }
  const webapps: WebappModel[] = [];
  const ids = new Map<string, string>();
  for (const name of readdirSync(folder).sort()) {
    const dir = path.join(folder, name);
    if (name.startsWith(".") || !statSync(dir).isDirectory()) {
      continue;
    }
    if (!NAME.test(name)) {
      diagnostics.error("WAPP001", `${WEBAPPS_FOLDER}/${name}: the folder of a freestyle application is named with lower-case letters, digits and "-"`, { file: `${WEBAPPS_FOLDER}/${name}`, line: 1 });
      continue;
    }
    const app = webappDir(project.root, name);
    const relative = path.relative(project.root, app).split(path.sep).join("/");
    const at = { file: `${relative}/manifest.json`, line: 1 };
    const file = path.join(app, "manifest.json");
    if (!existsSync(file)) {
      diagnostics.error("WAPP001", `${WEBAPPS_FOLDER}/${name}: a freestyle application needs its manifest.json (the descriptor of a UI5 application), in the folder or in webapp/`, { file: `${WEBAPPS_FOLDER}/${name}`, line: 1 });
      continue;
    }
    let manifest: Manifest;
    try {
      manifest = JSON.parse(readFileSync(file, "utf8")) as Manifest;
    } catch (error) {
      diagnostics.error("WAPP001", `manifest.json is not valid JSON: ${(error as Error).message}`, at);
      continue;
    }
    const sapApp = manifest?.["sap.app"];
    const id = typeof sapApp?.id === "string" && /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(sapApp.id) ? sapApp.id : undefined;
    if (id === undefined) {
      diagnostics.error("WAPP001", `manifest.json: sap.app.id is the namespace of the application (my.app), found ${JSON.stringify(sapApp?.id)}`, at);
      continue;
    }
    const other = ids.get(id);
    if (other !== undefined) {
      diagnostics.error("WAPP001", `manifest.json: sap.app.id ${id} is already the id of ${WEBAPPS_FOLDER}/${other}`, at);
      continue;
    }
    ids.set(id, name);
    const servicePath = service.path.replace(/\/?$/, "/");
    for (const [key, source] of Object.entries(sapApp?.dataSources ?? {})) {
      if (source?.type !== undefined && source.type !== "OData") {
        continue;
      }
      const uri = typeof source?.uri === "string" ? source.uri.replace(/\/?$/, "/") : undefined;
      if (uri !== servicePath) {
        diagnostics.warning("WAPP002", `manifest.json: the data source ${key} (${JSON.stringify(source?.uri)}) is not the service of the project, ${servicePath}: the application does not serve it`, at);
      }
    }
    const libraries = Object.entries(manifest?.["sap.ui5"]?.dependencies?.libs ?? {})
      .filter(([, settings]) => settings?.lazy !== true)
      .map(([library]) => library)
      .filter((library) => !SERVED_LIBRARIES.has(library));
    if (libraries.length > 0) {
      diagnostics.warning("WAPP004", `manifest.json: ${libraries.join(", ")} not served by the application, which serves ${[...SERVED_LIBRARIES].join(", ")} of OpenUI5 (a library of SAPUI5 only does not run on OpenUI5)`, at);
    }
    if (!existsSync(path.join(app, "index.html"))) {
      diagnostics.warning("WAPP003", `${relative}: no index.html, the page rapt dev and the launchpad open (the SAP Fiori tools and rapt freestyle write one)`, at);
    }
    const description = manifestText(sapApp?.description, app);
    // D132: the navigation targets of the application, as in the SAP Fiori launchpad
    const inbounds: NonNullable<WebappModel["inbounds"]> = [];
    for (const [key, inbound] of Object.entries(sapApp?.crossNavigation?.inbounds ?? {})) {
      const semanticObject = inbound?.semanticObject;
      const action = inbound?.action;
      if (typeof semanticObject !== "string" || !NAVIGATION_NAME.test(semanticObject) || typeof action !== "string" || !NAVIGATION_NAME.test(action)) {
        diagnostics.warning("WAPP005", `manifest.json: the inbound ${key} of sap.app.crossNavigation needs a semanticObject and an action (letters, digits and _), found ${JSON.stringify(semanticObject)} and ${JSON.stringify(action)}: it is left out`, at);
        continue;
      }
      const title = manifestText(inbound?.title, app);
      if (!inbounds.some((i) => i.intent === `${semanticObject}-${action}`)) {
        inbounds.push({ intent: `${semanticObject}-${action}`, ...(title === undefined ? {} : { title }) });
      }
    }
    webapps.push({
      name,
      id,
      title: manifestText(sapApp?.title, app) ?? name,
      ...(description === undefined ? {} : { description }),
      path: webappPath(name),
      ...(inbounds.length === 0 ? {} : { inbounds }),
    });
  }
  return webapps;
}

/** Files read as text; the others are copied as bytes. */
const TEXT = new Set([".html", ".js", ".mjs", ".json", ".xml", ".css", ".less", ".properties", ".svg", ".md", ".txt", ".csv"]);

/**
 * The files of a folder of the project (a freestyle application, D125; the extension files, D126),
 * relative to it, as they are: text in `content`, the bytes of the other files (images, fonts) in
 * `data`.
 */
export function folderFiles(base: string): Array<{ path: string; content: string; data?: Buffer }> {
  const files: Array<{ path: string; content: string; data?: Buffer }> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const relative = path.relative(base, full).split(path.sep).join("/");
        files.push(TEXT.has(path.extname(entry.name).toLowerCase()) ? { path: relative, content: readFileSync(full, "utf8") } : { path: relative, content: "", data: readFileSync(full) });
      }
    }
  };
  if (existsSync(base)) {
    walk(base);
  }
  return files;
}

/** The files of a freestyle application. */
export function webappFiles(root: string, name: string): Array<{ path: string; content: string; data?: Buffer }> {
  return folderFiles(webappDir(root, name));
}
