/**
 * Attachments (decision D133): an element of type RAWSTRING with `@Semantics.largeObject`, as in
 * RAP, is an OData property of type Edm.Stream: its content is read and written at its own URL
 * (`Travel(…)/Attachment`), with the element giving its MIME type (`mimeType`), its file name
 * (`fileName`), how the browser shows it (`contentDispositionPreference`) and the MIME types it
 * accepts (`acceptableMimeTypes`).
 */

import { getAnnotation, type AnnotationValue, type Annotations } from "./annotations.js";

export interface MediaProperty {
  /** The element giving the MIME type of the content (`@Semantics.mimeType: true`). */
  mimeType?: string;
  /** The element giving the file name. */
  fileName?: string;
  /** `#ATTACHMENT` (download) or `#INLINE` (shown by the browser). */
  disposition: "attachment" | "inline";
  /** `acceptableMimeTypes`: `image/*`, `application/pdf`…; none: every type. */
  acceptableMimeTypes?: string[];
}

const text = (v: AnnotationValue | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** The `@Semantics.largeObject` of an element; undefined without it. */
export function largeObjectOf(annotations: Annotations | undefined): MediaProperty | undefined {
  const value = getAnnotation(annotations, "Semantics.largeObject");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const mimeType = text(value["mimetype"]);
  const fileName = text(value["filename"]);
  const accepted = value["acceptablemimetypes"];
  const acceptableMimeTypes = (Array.isArray(accepted) ? accepted : accepted === undefined ? [] : [accepted]).map(text).filter((t): t is string => t !== undefined);
  return {
    ...(mimeType === undefined ? {} : { mimeType }),
    ...(fileName === undefined ? {} : { fileName }),
    disposition: text(value["contentdispositionpreference"])?.toUpperCase() === "#INLINE" ? "inline" : "attachment",
    ...(acceptableMimeTypes.length === 0 ? {} : { acceptableMimeTypes }),
  };
}

/** Whether a MIME type is one of the acceptable ones (`image/*` accepts `image/png`). */
export function acceptsMimeType(media: MediaProperty, type: string): boolean {
  if (media.acceptableMimeTypes === undefined) {
    return true;
  }
  const actual = type.split(";")[0]?.trim().toLowerCase() ?? "";
  return media.acceptableMimeTypes.some((accepted) => {
    const pattern = accepted.toLowerCase();
    return pattern === "*/*" || pattern === actual || (pattern.endsWith("/*") && actual.startsWith(pattern.slice(0, -1)));
  });
}
