/**
 * The configuration of a project (decision D45): `rapt/config.json` next to the abapGit sources.
 *
 * ```json
 * { "mode": "enhanced" }
 * ```
 *
 * - `standard` (default): the sources behave as on SAP; what SAP refuses, Open RAP Runtime refuses.
 *   A project that builds in this mode can be imported and activated on SAP.
 * - `enhanced`: Open RAP Runtime extensions that SAP does not have: a managed BO with unmanaged save
 *   on a custom entity (D43), `field ( mandatory )` checked when saving without a validation, HTTP
 *   services callable without sign-in (D212).
 *
 * `rapt … --mode standard|enhanced` overrides the file.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Floorplan, HttpPublicAccessModel, OverviewCardModel, ProjectMode, UiConfigModel, UiPageSettings } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";
import { readExtensions } from "./ui-extensions.js";

export const CONFIG_FILE = "rapt/config.json";

export const MODES: readonly ProjectMode[] = ["standard", "enhanced"];

export interface ProjectConfig {
  mode: ProjectMode;
  /** `ui` of rapt/config.json (D53), checked against the service by the IR builder. */
  ui?: UiConfigModel;
  /** `http.services` of rapt/config.json (D212): HTTP service (upper case) → access without sign-in. */
  http?: Record<string, HttpPublicAccessModel>;
}

const FLOORPLANS: readonly Floorplan[] = ["listReport", "worklist", "analyticalListPage", "formEntry"];
const CARD_TYPES = ["list", "table", "chart", "kpi"];
const AGGREGATIONS = ["sum", "min", "max", "average", "count"];

/** `ui`: { floorplans: { Set: floorplan }, overview: { title, cards: [...] }, extensions, changeHistory, settings }. */
function readUi(value: unknown, diagnostics: Diagnostics, at: { file: string; line: number }): UiConfigModel | undefined {
  const error = (message: string): undefined => {
    diagnostics.error("CFG003", `${CONFIG_FILE}: ui${message}`, at);
    return undefined;
  };
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return error(" must be an object { floorplans, overview }");
  }
  const ui: UiConfigModel = {};
  for (const [name, item] of Object.entries(value)) {
    if (name === "floorplans") {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        return error(".floorplans must be an object: entity set → floorplan");
      }
      const floorplans: Record<string, Floorplan> = {};
      for (const [set, floorplan] of Object.entries(item)) {
        if (typeof floorplan !== "string" || !(FLOORPLANS as readonly string[]).includes(floorplan)) {
          return error(`.floorplans.${set} must be ${FLOORPLANS.join(", ")}`);
        }
        floorplans[set] = floorplan as Floorplan;
      }
      ui.floorplans = floorplans;
    } else if (name === "overview") {
      const overview = item as { title?: unknown; cards?: unknown } | null;
      if (typeof overview !== "object" || overview === null || !Array.isArray(overview.cards)) {
        return error(".overview must be { title, cards: [...] }");
      }
      const cards: OverviewCardModel[] = [];
      for (const [i, raw] of (overview.cards as unknown[]).entries()) {
        const card = raw as Record<string, unknown>;
        if (typeof card !== "object" || card === null || typeof card["type"] !== "string" || !CARD_TYPES.includes(card["type"]) || typeof card["entitySet"] !== "string") {
          return error(`.overview.cards[${i}] needs type (${CARD_TYPES.join(", ")}) and entitySet`);
        }
        const result: OverviewCardModel = { type: card["type"] as OverviewCardModel["type"], entitySet: card["entitySet"], title: typeof card["title"] === "string" ? card["title"] : card["entitySet"] };
        for (const key of ["subtitle", "filter", "orderby", "chart", "measure"] as const) {
          if (typeof card[key] === "string") result[key] = card[key];
        }
        if (typeof card["top"] === "number") result.top = card["top"];
        if (card["aggregation"] !== undefined) {
          if (typeof card["aggregation"] !== "string" || !AGGREGATIONS.includes(card["aggregation"])) {
            return error(`.overview.cards[${i}].aggregation must be ${AGGREGATIONS.join(", ")}`);
          }
          result.aggregation = card["aggregation"] as NonNullable<OverviewCardModel["aggregation"]>;
        }
        if (result.type === "kpi" && result.measure === undefined && result.aggregation !== "count") {
          return error(`.overview.cards[${i}]: a kpi card needs a measure (or aggregation "count")`);
        }
        cards.push(result);
      }
      ui.overview = { title: typeof overview.title === "string" ? overview.title : "Overview", cards };
    } else if (name === "extensions") {
      // the flexible programming model of the generated UI (D126)
      const extensions = readExtensions(item, diagnostics, at);
      if (extensions !== undefined) ui.extensions = extensions;
    } else if (name === "changeHistory") {
      // D146: the change history section of the object pages (enhanced mode)
      if (typeof item !== "boolean") {
        return error(".changeHistory must be true or false");
      }
      ui.changeHistory = item;
    } else if (name === "settings") {
      // D174: the page settings of the manifest of SAP Fiori elements, by entity set
      const settings = readSettings(item, error);
      if (settings === undefined) return undefined;
      ui.settings = settings;
    } else {
      diagnostics.warning("CFG002", `${CONFIG_FILE}: unknown setting ui.${name} ignored`, at);
    }
  }
  return ui;
}

const PAGE_SETTINGS: Record<string, readonly string[]> = { listReport: ["showClearButton", "liveMode"] };

/** `ui.settings`: { Set: { listReport: { showClearButton, liveMode } } } (D174, D179), CFG003 for what is malformed. */
function readSettings(value: unknown, error: (message: string) => undefined): Record<string, UiPageSettings> | undefined {
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObject(value)) return error(".settings must be an object: entity set → { listReport }");
  const result: Record<string, UiPageSettings> = {};
  for (const [set, pages] of Object.entries(value)) {
    if (!isObject(pages)) return error(`.settings.${set} must be an object { listReport }`);
    const settings: UiPageSettings = {};
    for (const [kind, page] of Object.entries(pages)) {
      const keys = PAGE_SETTINGS[kind];
      if (keys === undefined) return error(`.settings.${set}.${kind} is unknown: ${Object.keys(PAGE_SETTINGS).join(", ")}`);
      if (!isObject(page)) return error(`.settings.${set}.${kind} must be an object`);
      const listReport: NonNullable<UiPageSettings["listReport"]> = {};
      for (const [key, item] of Object.entries(page)) {
        if (!keys.includes(key)) return error(`.settings.${set}.${kind}.${key} is unknown: ${keys.join(", ")}`);
        if (typeof item !== "boolean") return error(`.settings.${set}.${kind}.${key} must be true or false`);
        listReport[key as keyof typeof listReport] = item;
      }
      settings.listReport = listReport;
    }
    result[set] = settings;
  }
  return result;
}

/** The access without sign-in to an HTTP service, when its settings leave something out. */
const PUBLIC_ACCESS = { requestsPerMinute: 120, maxBodyKB: 1024 };

/** `http`: { services: { NAME: { public: true | { user, roles, requestsPerMinute, maxBodyKB } } } } (D212). */
function readHttp(value: unknown, diagnostics: Diagnostics, at: { file: string; line: number }): Record<string, HttpPublicAccessModel> | undefined {
  const error = (message: string): undefined => {
    diagnostics.error("HTTP003", `${CONFIG_FILE}: http${message}`, at);
    return undefined;
  };
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObject(value) || Object.keys(value).some((k) => k !== "services") || !isObject(value["services"] ?? {})) {
    return error(" must be an object { services: { <HTTP service>: { public } } }");
  }
  const result: Record<string, HttpPublicAccessModel> = {};
  for (const [name, settings] of Object.entries((value["services"] ?? {}) as Record<string, unknown>)) {
    const where = `.services.${name}`;
    if (!isObject(settings) || Object.keys(settings).some((k) => k !== "public")) return error(`${where} must be an object { public }`);
    const access = settings["public"];
    if (access === undefined || access === false) continue;
    if (access !== true && !isObject(access)) return error(`${where}.public must be true, false or an object { user, roles, requestsPerMinute, maxBodyKB }`);
    const given = access === true ? {} : access;
    const unknown = Object.keys(given).find((k) => !["user", "roles", "requestsPerMinute", "maxBodyKB"].includes(k));
    if (unknown !== undefined) return error(`${where}.public.${unknown} is unknown: user, roles, requestsPerMinute, maxBodyKB`);
    const user = given["user"] ?? name.replace(/^.*\//, "").slice(0, 12);
    if (typeof user !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,11}$/.test(user)) return error(`${where}.public.user must be a user name: a letter, then letters, digits and _, at most 12 characters`);
    const roles = given["roles"] ?? [];
    if (!Array.isArray(roles) || roles.some((r) => typeof r !== "string" || r === "" || r === "*")) return error(`${where}.public.roles must be a list of business roles`);
    const limit = (key: keyof typeof PUBLIC_ACCESS, max: number): number | undefined => {
      const number = given[key] ?? PUBLIC_ACCESS[key];
      return typeof number === "number" && Number.isInteger(number) && number >= 1 && number <= max ? number : undefined;
    };
    const requestsPerMinute = limit("requestsPerMinute", 60_000);
    if (requestsPerMinute === undefined) return error(`${where}.public.requestsPerMinute must be a whole number from 1 to 60000`);
    const maxBodyKB = limit("maxBodyKB", 20_480);
    if (maxBodyKB === undefined) return error(`${where}.public.maxBodyKB must be a whole number from 1 to 20480`);
    result[name.toUpperCase()] = { user: user.toUpperCase(), roles: roles as string[], requestsPerMinute, maxBodyKB };
  }
  return result;
}

export function loadConfig(project: Project, diagnostics: Diagnostics, override?: string): ProjectConfig {
  const config: ProjectConfig = { mode: "standard" };
  const file = path.join(project.root, CONFIG_FILE);
  const at = { file: CONFIG_FILE, line: 1 };
  if (existsSync(file)) {
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      diagnostics.error("CFG001", `${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`, at);
      json = {};
    }
    if (typeof json !== "object" || json === null || Array.isArray(json)) {
      diagnostics.error("CFG001", `${CONFIG_FILE} must be an object, for example { "mode": "enhanced" }`, at);
    } else {
      for (const [name, value] of Object.entries(json)) {
        if (name === "mode") {
          if (typeof value === "string" && (MODES as readonly string[]).includes(value)) {
            config.mode = value as ProjectMode;
          } else {
            diagnostics.error("CFG001", `${CONFIG_FILE}: mode must be ${MODES.map((m) => `"${m}"`).join(" or ")}`, at);
          }
        } else if (name === "ui") {
          const ui = readUi(value, diagnostics, at);
          if (ui !== undefined) config.ui = ui;
        } else if (name === "http") {
          const http = readHttp(value, diagnostics, at);
          if (http !== undefined && Object.keys(http).length > 0) config.http = http;
        } else if (name === "components" || name === "released") {
          // D159: read with the sources of the project (input/components.ts)
        } else if (name !== "$schema") {
          diagnostics.warning("CFG002", `${CONFIG_FILE}: unknown setting ${name} ignored`, at);
        }
      }
    }
  }
  if (override !== undefined) {
    if ((MODES as readonly string[]).includes(override)) {
      config.mode = override as ProjectMode;
    } else {
      diagnostics.error("CFG001", `--mode must be ${MODES.join(" or ")}, not ${override}`);
    }
  }
  return config;
}
