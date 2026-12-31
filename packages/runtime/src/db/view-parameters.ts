/**
 * The settings of the transaction the views read their input parameters from (D107), for a read of
 * a parameterized view by OData or by ABAP SQL (D224): its own parameters, and those of the
 * parameterized views it reads in turn.
 */

import { findEntity, viewParameterSetting, type EntityModel, type Model } from "@open-rap/model";
import type { CanonicalValue } from "../values.js";

/** The user, the language and the date a parameter with `@Environment.systemField` takes. */
export interface ParameterSession {
  user: string;
  language: string;
  date: string;
}

/** `missing`: called for a parameter without a value nor a system field. */
export function viewParameterSettings(model: Model, view: EntityModel, given: ReadonlyMap<string, CanonicalValue>, session: ParameterSession, missing: (entity: EntityModel, parameter: string) => void): Array<[string, string]> {
  const settings: Array<[string, string]> = [];
  const system = (field: string | undefined): CanonicalValue | undefined =>
    field === "system_date" ? session.date : field === "user" ? session.user : field === "system_language" ? session.language : field === "client" ? "100" : undefined;
  const visit = (entity: EntityModel, values: ReadonlyMap<string, CanonicalValue>, depth: number): void => {
    for (const parameter of entity.parameters ?? []) {
      const value = values.get(parameter.name) ?? system(parameter.systemField);
      if (value === undefined || value === null) {
        missing(entity, parameter.name);
        continue;
      }
      settings.push([viewParameterSetting(entity.name, parameter.name), String(value)]);
    }
    const source = entity.source === undefined ? undefined : findEntity(model, entity.source);
    if (source !== undefined && depth < 20) {
      const next = new Map<string, CanonicalValue>();
      for (const { name, value } of entity.sourceParameters ?? []) {
        const v = value.kind === "literal" ? value.value : value.kind === "parameter" ? values.get(value.name) ?? system(entity.parameters?.find((p) => p.name === value.name)?.systemField) : value.kind === "session" ? system(value.variable) : undefined;
        if (v !== undefined && v !== null) next.set(name, typeof v === "number" ? v : String(v));
      }
      visit(source, next, depth + 1);
    }
  };
  visit(view, given, 0);
  return settings;
}
