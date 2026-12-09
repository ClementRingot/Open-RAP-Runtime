/**
 * Intent-based navigation of the UI annotations (decision D132), as SAP Fiori elements reads it:
 * a `@UI.lineItem`, `@UI.identification` or `@UI.fieldGroup` entry of type
 * `#FOR_INTENT_BASED_NAVIGATION` (a button) or `#WITH_INTENT_BASED_NAVIGATION` (a link on the
 * value of the element), with its semantic object (`semanticObject`, else the
 * `@Consumption.semanticObject` of the element), its action (`semanticObjectAction`), its label,
 * `requiresContext` and `semanticObjectBinding` (the element of the context given under another
 * name). Shared by the CSDL ($metadata) and the generated UI.
 */

import { getAnnotation, type AnnotationObject, type AnnotationValue, type Annotations } from "./annotations.js";

export interface IntentNavigation {
  /** `#FOR_INTENT_BASED_NAVIGATION`: a button; `#WITH_INTENT_BASED_NAVIGATION`: a link. */
  kind: "button" | "link";
  /** Empty when the entry has none and the element no `@Consumption.semanticObject` (CDS023). */
  semanticObject: string;
  action?: string;
  label?: string;
  /** The button needs a selected row (default false, as in SAP Fiori elements). */
  requiresContext: boolean;
  /** `semanticObjectBinding`: an element of the context (`local`) given as a parameter `target`. */
  mapping: Array<{ local: string; target: string }>;
}

const isObject = (v: AnnotationValue | undefined): v is AnnotationObject => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: AnnotationValue | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** The intent-based navigation of an entry of a UI annotation; undefined for another type. */
export function intentNavigation(elementAnnotations: Annotations | undefined, entry: AnnotationObject): IntentNavigation | undefined {
  const type = text(entry["type"])?.toUpperCase();
  if (type !== "#FOR_INTENT_BASED_NAVIGATION" && type !== "#WITH_INTENT_BASED_NAVIGATION") {
    return undefined;
  }
  const mapping: IntentNavigation["mapping"] = [];
  const bindings = entry["semanticobjectbinding"];
  for (const binding of Array.isArray(bindings) ? bindings : bindings === undefined ? [] : [bindings]) {
    if (!isObject(binding)) {
      continue;
    }
    const local = text(binding["localelement"]);
    const target = text(binding["element"]);
    if (local !== undefined && target !== undefined) {
      mapping.push({ local, target });
    }
  }
  const action = text(entry["semanticobjectaction"]);
  const label = text(entry["label"]);
  return {
    kind: type === "#FOR_INTENT_BASED_NAVIGATION" ? "button" : "link",
    semanticObject: text(entry["semanticobject"]) ?? text(getAnnotation(elementAnnotations, "Consumption.semanticObject")) ?? "",
    ...(action === undefined ? {} : { action }),
    ...(label === undefined ? {} : { label }),
    requiresContext: entry["requirescontext"] === true,
    mapping,
  };
}

/** The intent of a semantic object and an action, as the tiles of the launchpad name it: `Travel-manage`. */
export function intentOf(semanticObject: string, action: string): string {
  return `${semanticObject}-${action}`;
}
