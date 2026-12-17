/**
 * Business configuration maintenance objects (decision D168): `<name>.smbc.json` of
 * abap-file-formats (format `smbc-v1`). The object declares the service binding of the
 * application as relevant for business configuration: the launchpad lists it in the app *Custom
 * Business Configurations*, which opens its root entity set (or, with `skipRootEntity`, the object
 * page of its one instance).
 */

import { findEntity, type BusinessConfigurationModel, type Model } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project, SourceFile } from "../input/project.js";

type Json = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const object = (value: unknown): Json => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});

/** The line of the first occurrence of a property in the file, for the diagnostics. */
function lineOf(file: SourceFile, property: string): number {
  const index = file.content.indexOf(`"${property}"`);
  return index < 0 ? 1 : file.content.slice(0, index).split("\n").length;
}

/** The key of the one instance of a root entity whose keys are literals (`SingletonID=1,IsActiveEntity=true`). */
function singletonKey(model: Model, entityName: string): string | undefined {
  const entity = findEntity(model, entityName);
  if (entity === undefined) return undefined;
  const keys = entity.fields.filter((f) => f.key && f.draft !== true);
  const parts: string[] = [];
  for (const key of keys) {
    let expression = key.expression;
    // a projection reads the element of its source
    let source = entity;
    while (expression === undefined && source.kind === "projection" && source.source !== undefined) {
      const next = findEntity(model, source.source);
      if (next === undefined) break;
      source = next;
      expression = next.fields.find((f) => f.name.toUpperCase() === key.name.toUpperCase())?.expression;
    }
    if (expression?.kind !== "literal" || expression.value === null) return undefined;
    parts.push(`${key.name}=${typeof expression.value === "number" ? String(expression.value) : `'${expression.value.replace(/'/g, "''")}'`}`);
  }
  if (parts.length === 0) return undefined;
  // a draft BO (D54): the active instance
  if (entity.fields.some((f) => f.draft === true && f.key && f.name === "IsActiveEntity")) parts.push("IsActiveEntity=true");
  return parts.join(",");
}

/** The business configuration maintenance objects of the project, checked against its service. */
export function loadBusinessConfigurations(project: Project, model: Model, diagnostics: Diagnostics): BusinessConfigurationModel[] {
  const result: BusinessConfigurationModel[] = [];
  for (const file of project.files.filter((f) => f.type === "SMBC" && f.extension === "json" && f.component === undefined)) {
    const at = (property: string): { file: string; line: number; column: number } => ({ file: file.path, line: lineOf(file, property), column: 1 });
    let json: Json;
    try {
      json = object(JSON.parse(file.content));
    } catch (error) {
      diagnostics.error("SMBC001", `${file.name}: unreadable business configuration maintenance object (${(error as Error).message})`, { file: file.path, line: 1 });
      continue;
    }
    const header = object(json["header"]);
    const service = object(json["serviceConfiguration"]);
    const missing = ["serviceBinding", "serviceName", "serviceVersion", "rootEntitySet", "name"].filter((p) => text(service[p]) === "");
    if (text(json["formatVersion"]) === "" || Object.keys(header).length === 0 || missing.length > 0) {
      diagnostics.error("SMBC001", `${file.name}: the object needs formatVersion, header and serviceConfiguration with ${missing.length === 0 ? "its properties" : missing.join(", ")} (format smbc-v1)`, at(missing[0] ?? "serviceConfiguration"));
      continue;
    }
    const binding = text(service["serviceBinding"]).toUpperCase();
    // the app Custom Business Configurations opens the generated UI of an OData V4 UI binding: a
    // Web API binding served beside it (D158) has none, and its build leaves the object to the UI one
    const webApis = (model.service.webApis ?? []).map((api) => api.binding);
    if (model.service.webApi === true ? binding === model.service.binding : webApis.includes(binding)) {
      diagnostics.error("SMBC002", `${file.name}: the service binding ${binding} is a Web API binding: a business configuration needs the UI binding of the service`, at("serviceBinding"));
      continue;
    }
    if (model.service.webApi === true) continue;
    if (binding !== model.service.binding) {
      diagnostics.error("SMBC002", `${file.name}: the service binding ${binding} is not the binding of the application (${model.service.binding})`, at("serviceBinding"));
      continue;
    }
    const serviceName = text(service["serviceName"]).toUpperCase();
    if (serviceName !== model.service.name) {
      diagnostics.error("SMBC002", `${file.name}: the service ${serviceName} is not the service of the binding ${binding} (${model.service.name})`, at("serviceName"));
      continue;
    }
    if (Number(text(service["serviceVersion"])) !== Number(model.service.version)) {
      diagnostics.error("SMBC002", `${file.name}: the binding ${binding} has no version ${text(service["serviceVersion"])} of the service (${model.service.version})`, at("serviceVersion"));
      continue;
    }
    const setName = text(service["rootEntitySet"]);
    const set = model.service.entitySets.find((s) => s.name === setName);
    if (set === undefined || findEntity(model, set.entity)?.root !== true) {
      diagnostics.error("SMBC003", `${file.name}: ${setName} is not ${set === undefined ? "an entity set" : "a root entity set"} of the service ${model.service.name}`, at("rootEntitySet"));
      continue;
    }
    const name = text(service["name"]);
    if (name.length > 50) {
      diagnostics.error("SMBC001", `${file.name}: the name is longer than 50 characters`, at("name"));
      continue;
    }
    const description = text(header["description"]);
    const group = text(service["configurationGroup"]);
    let skipTo: string | undefined;
    if (service["skipRootEntity"] === true) {
      skipTo = singletonKey(model, set.entity);
      if (skipTo === undefined) {
        diagnostics.warning("SMBC004", `${file.name}: skipRootEntity opens the one instance of ${setName}, but its keys are not literals (a singleton root): the list is opened`, at("skipRootEntity"));
      }
    }
    result.push({
      name: file.name.toUpperCase(),
      title: name,
      ...(description === "" ? {} : { description }),
      entitySet: setName,
      ...(skipTo === undefined ? {} : { skipTo }),
      ...(group === "" ? {} : { group: group.toUpperCase() }),
      src: { file: file.path, line: 1, column: 1 },
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
