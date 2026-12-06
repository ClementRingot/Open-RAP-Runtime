/**
 * Freestyle OpenUI5 applications written by hand (decision D125): the folders `webapps/<name>/`
 * of a project, each a UI5 `webapp` (manifest.json, Component.js, views, controllers…) on the
 * OData V4 service of the project, as a freestyle SAPUI5 application next to a RAP service on SAP.
 * The compiler checks their manifest.json and copies them as they are to `ui/webapps/<name>/` of
 * the generated application; the launchpad opens them by a tile (`"webapp": "<name>"`).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { webappPath, type ServiceModel, type WebappModel } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";

/** The folder of the freestyle applications in a project. */
export const WEBAPPS_FOLDER = "webapps";

const NAME = /^[a-z][a-z0-9-]*$/;

interface Manifest {
  "sap.app"?: { id?: unknown; title?: unknown; description?: unknown; dataSources?: Record<string, { uri?: unknown; type?: unknown }> };
}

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
    const at = { file: `${WEBAPPS_FOLDER}/${name}/manifest.json`, line: 1 };
    if (!NAME.test(name)) {
      diagnostics.error("WAPP001", `${WEBAPPS_FOLDER}/${name}: the folder of a freestyle application is named with lower-case letters, digits and "-"`, { file: `${WEBAPPS_FOLDER}/${name}`, line: 1 });
      continue;
    }
    const file = path.join(dir, "manifest.json");
    if (!existsSync(file)) {
      diagnostics.error("WAPP001", `${WEBAPPS_FOLDER}/${name}: a freestyle application needs its manifest.json (the descriptor of a UI5 application)`, { file: `${WEBAPPS_FOLDER}/${name}`, line: 1 });
      continue;
    }
    let manifest: Manifest;
    try {
      manifest = JSON.parse(readFileSync(file, "utf8")) as Manifest;
    } catch (error) {
      diagnostics.error("WAPP001", `manifest.json is not valid JSON: ${(error as Error).message}`, at);
      continue;
    }
    const app = manifest?.["sap.app"];
    const id = typeof app?.id === "string" && /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(app.id) ? app.id : undefined;
    if (id === undefined) {
      diagnostics.error("WAPP001", `manifest.json: sap.app.id is the namespace of the application (my.app), found ${JSON.stringify(app?.id)}`, at);
      continue;
    }
    const other = ids.get(id);
    if (other !== undefined) {
      diagnostics.error("WAPP001", `manifest.json: sap.app.id ${id} is already the id of ${WEBAPPS_FOLDER}/${other}`, at);
      continue;
    }
    ids.set(id, name);
    const servicePath = service.path.replace(/\/?$/, "/");
    for (const [key, source] of Object.entries(app?.dataSources ?? {})) {
      if (source?.type !== undefined && source.type !== "OData") {
        continue;
      }
      const uri = typeof source?.uri === "string" ? source.uri.replace(/\/?$/, "/") : undefined;
      if (uri !== servicePath) {
        diagnostics.warning("WAPP002", `manifest.json: the data source ${key} (${JSON.stringify(source?.uri)}) is not the service of the project, ${servicePath}: the application does not serve it`, at);
      }
    }
    if (!existsSync(path.join(dir, "index.html"))) {
      diagnostics.warning("WAPP003", `${WEBAPPS_FOLDER}/${name}: no index.html, the page rapt dev and the launchpad open (rapt freestyle writes one)`, at);
    }
    const description = manifestText(app?.description, dir);
    webapps.push({ name, id, title: manifestText(app?.title, dir) ?? name, ...(description === undefined ? {} : { description }), path: webappPath(name) });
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
  return folderFiles(path.join(root, WEBAPPS_FOLDER, name));
}
