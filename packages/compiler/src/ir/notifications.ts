/**
 * Launchpad notifications (decision D137): the notification providers of the project. A provider
 * is a class implementing /IWNGW/IF_NOTIF_PROVIDER (its texts, actions and parameters, called back
 * when the notifications are read); /IWNGW/CL_NOTIFICATION_API names it by a provider ID. On SAP,
 * the ID is registered in customizing (/IWNGW/BEP_NPREG), outside the sources; here
 * `rapt/notification-providers.json`, next to the abapGit sources, registers them:
 *
 * ```json
 * { "ZRT_TRAVEL": "ZCL_RT_TRAVEL_NOTIF_PROVIDER" }
 * ```
 *
 * A provider class registered under no ID gets its own name as ID.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as abaplint from "@abaplint/core";
import type { NotificationProviderModel } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project } from "../input/project.js";

export const NOTIFICATION_PROVIDERS_FILE = "rapt/notification-providers.json";

export const PROVIDER_INTERFACE = "/IWNGW/IF_NOTIF_PROVIDER";

/** Whether a class of the registry implements /IWNGW/IF_NOTIF_PROVIDER. */
function isProvider(registry: abaplint.Registry, className: string): boolean | undefined {
  const clas = registry.getObject("CLAS", className.toUpperCase());
  if (!(clas instanceof abaplint.Objects.Class)) {
    return undefined;
  }
  return (clas.getClassDefinition()?.interfaces ?? []).some((i) => i.name.toUpperCase() === PROVIDER_INTERFACE);
}

/** The line of the first occurrence of a text in the registration file, for the diagnostics. */
function lineOf(content: string, text: string): number {
  const index = content.indexOf(`"${text}"`);
  return index < 0 ? 1 : content.slice(0, index).split("\n").length;
}

/** The notification providers of the project: those registered, then the other provider classes. */
export function loadNotificationProviders(project: Project, registry: abaplint.Registry, diagnostics: Diagnostics): NotificationProviderModel[] {
  const providers: NotificationProviderModel[] = [];
  const file = path.join(project.root, NOTIFICATION_PROVIDERS_FILE);
  if (existsSync(file)) {
    const content = readFileSync(file, "utf8");
    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch (error) {
      diagnostics.error("NTF001", `${NOTIFICATION_PROVIDERS_FILE} is not valid JSON: ${(error as Error).message}`, { file: NOTIFICATION_PROVIDERS_FILE, line: 1 });
      json = {};
    }
    if (typeof json !== "object" || json === null || Array.isArray(json)) {
      diagnostics.error("NTF001", `${NOTIFICATION_PROVIDERS_FILE} must be an object: provider ID → class implementing ${PROVIDER_INTERFACE}`, { file: NOTIFICATION_PROVIDERS_FILE, line: 1 });
      json = {};
    }
    for (const [id, value] of Object.entries(json as Record<string, unknown>)) {
      const at = { file: NOTIFICATION_PROVIDERS_FILE, line: lineOf(content, id), column: 1 };
      if (id.trim() === "" || id.length > 32 || typeof value !== "string" || value.trim() === "") {
        diagnostics.error("NTF001", `${id}: a provider ID has 1 to 32 characters and names a class`, at);
        continue;
      }
      const className = value.trim().toUpperCase();
      const provider = isProvider(registry, className);
      if (provider !== true) {
        diagnostics.error("NTF002", `${id}: ${provider === undefined ? `the class ${className} is not in the sources` : `the class ${className} does not implement ${PROVIDER_INTERFACE}`}`, at);
        continue;
      }
      providers.push({ id: id.trim().toUpperCase(), className, src: at });
    }
  }
  // the provider classes registered under no ID: their own name
  for (const clas of project.files.filter((f) => f.type === "CLAS" && f.extension === "abap")) {
    const className = clas.name.toUpperCase();
    if (isProvider(registry, className) === true && !providers.some((p) => p.className === className) && !providers.some((p) => p.id === className)) {
      providers.push({ id: className, className, src: { file: clas.path, line: 1, column: 1 } });
    }
  }
  return providers;
}
