/**
 * Mass import of data (decision D144): the rows of a CSV, Excel (.xlsx) or JSON file created (or,
 * with `update`, changed) in an entity set of the service, one by one, through the OData service:
 * the behavior of the BO runs for each row as for a user of the UI (numbering, determinations,
 * validations, authorizations), a draft is activated, a child is created by its parent. A row that
 * fails is reported with its line and the messages of the BO; the others are saved.
 */

import { inflateRawSync } from "node:zlib";
import { XMLParser } from "fast-xml-parser";
import { findEntity, getAnnotation, type Model, type ODataEntitySet, type ODataEntityType, type ODataProperty, type ODataService } from "@open-rap/model";

/** A row of the file: its line (1 is the header of a table) and its values by column. */
export interface ImportRecord {
  line: number;
  values: Record<string, unknown>;
}

/** The answer of a request to the service. */
export interface ImportResponse {
  status: number;
  body: string;
}

/** Sends a request to the service (a path under the service, a JSON body). */
export type ImportSend = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, headers?: Record<string, string>) => Promise<ImportResponse>;

/** Any version: a draft, which its user alone changes. */
const ANY = { "if-match": "*" };

export interface ImportOptions {
  /** Rows whose keys name an instance change it; the others are created. */
  update?: boolean;
  /** The time zone of the dates and times without one (default UTC). */
  timeZone?: string;
  /** The labels of the columns of the generated UI (`ui/model/layout.json`), for a file it exported (D143). */
  layout?: ImportLayout;
}

export interface ImportResult {
  created: number;
  updated: number;
  failed: Array<{ line: number; message: string }>;
  /** Columns of the file not written: computed by the BO (read-only, managed numbering, calculated). */
  ignored: string[];
}

/** A file that cannot be imported (format, columns, entity set): nothing is written. */
export class ImportError extends Error {}

/** What the import reads of `ui/model/layout.json`: the labels and text arrangements of the columns. */
export interface ImportLayout {
  pages?: Array<{
    set?: string;
    list?: { table?: { set?: string; columns?: ImportLayoutField[] } };
    sections?: unknown[];
  }>;
}

interface ImportLayoutField {
  property: string;
  label: string;
  text?: { property: string; arrangement: string };
}

// ---------------------------------------------------------------------------------------------
// files

/** The rows of a file by its extension: .csv, .xlsx, .json (an array) or .jsonl. */
export function readImportFile(name: string, data: Buffer): ImportRecord[] {
  const extension = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();
  switch (extension) {
    case "csv":
    case "txt":
      return records(parseCsv(data.toString("utf8")));
    case "xlsx":
      return records(readXlsx(data));
    case "json": {
      let json: unknown;
      try {
        json = JSON.parse(data.toString("utf8"));
      } catch (error) {
        throw new ImportError(`${name}: not JSON (${(error as Error).message})`);
      }
      const rows = Array.isArray(json) ? json : (json as { value?: unknown })?.value;
      if (!Array.isArray(rows) || rows.some((r) => typeof r !== "object" || r === null || Array.isArray(r))) {
        throw new ImportError(`${name}: an array of objects is expected (or an OData collection, {"value": [...]})`);
      }
      return rows.map((values, i) => ({ line: i + 1, values: values as Record<string, unknown> }));
    }
    case "jsonl":
    case "ndjson":
      return data
        .toString("utf8")
        .split(/\r?\n/)
        .map((text, i) => ({ text, line: i + 1 }))
        .filter((l) => l.text.trim() !== "")
        .map((l) => {
          try {
            const values = JSON.parse(l.text) as unknown;
            if (typeof values !== "object" || values === null || Array.isArray(values)) throw new Error("an object is expected");
            return { line: l.line, values: values as Record<string, unknown> };
          } catch (error) {
            throw new ImportError(`${name}:${l.line}: ${(error as Error).message}`);
          }
        });
    default:
      throw new ImportError(`${name}: the file is .csv, .xlsx, .json or .jsonl`);
  }
}

/** The records of a table: the first row names the columns. */
function records(rows: Array<{ line: number; cells: unknown[] }>): ImportRecord[] {
  const [header, ...data] = rows;
  if (header === undefined) return [];
  const columns = header.cells.map((c) => (c === undefined || c === null ? "" : String(c).trim()));
  const duplicate = columns.find((c, i) => c !== "" && columns.indexOf(c) !== i);
  if (duplicate !== undefined) throw new ImportError(`the column ${duplicate} is twice in the header`);
  return data
    .filter((row) => row.cells.some((c) => c !== undefined && c !== null && c !== ""))
    .map((row) => {
      const values: Record<string, unknown> = {};
      columns.forEach((column, i) => {
        if (column !== "") values[column] = row.cells[i];
      });
      const extra = row.cells.findIndex((c, i) => i >= columns.length && c !== undefined && c !== null && c !== "");
      if (extra >= 0) throw new ImportError(`line ${row.line}: a value in column ${extra + 1}, which has no header`);
      return { line: row.line, values };
    });
}

/**
 * The rows of a CSV text (RFC 4180): quoted values with their quotes doubled and line breaks; the
 * separator of the header line (`,`, `;` as Excel writes it with a decimal comma, or a tab).
 */
export function parseCsv(text: string): Array<{ line: number; cells: string[] }> {
  const source = text.replace(/^﻿/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] ?? "";
  const count = (c: string): number => firstLine.replace(/"[^"]*"/g, "").split(c).length - 1;
  const separator = [",", ";", "\t"].reduce((best, c) => (count(c) > count(best) ? c : best), ",");
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let value = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < source.length; i++) {
    const c = source[i] as string;
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        value += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        if (c === "\n") line++;
        value += c;
      }
    } else if (c === '"' && value === "") {
      quoted = true;
    } else if (c === separator) {
      cells.push(value);
      value = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      cells.push(value);
      rows.push({ line: start, cells });
      cells = [];
      value = "";
      line++;
      start = line;
    } else {
      value += c;
    }
  }
  if (quoted) throw new ImportError(`line ${start}: a quote is not closed`);
  if (value !== "" || cells.length > 0) {
    cells.push(value);
    rows.push({ line: start, cells });
  }
  return rows;
}

/** The files of a ZIP archive (its central directory). */
function unzip(data: Buffer): Map<string, Buffer> {
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new ImportError("not an .xlsx file (no ZIP archive)");
  const files = new Map<string, Buffer>();
  let offset = data.readUInt32LE(end + 16);
  for (let i = 0, count = data.readUInt16LE(end + 10); i < count; i++) {
    if (data.readUInt32LE(offset) !== 0x02014b50) throw new ImportError("not an .xlsx file (a damaged ZIP archive)");
    const method = data.readUInt16LE(offset + 10);
    const size = data.readUInt32LE(offset + 20);
    const nameLength = data.readUInt16LE(offset + 28);
    const local = data.readUInt32LE(offset + 42);
    const name = data.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const packed = data.subarray(start, start + size);
    if (method === 0 || method === 8) files.set(name, method === 8 ? inflateRawSync(packed) : packed);
    offset += 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
  }
  return files;
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", removeNSPrefix: true, parseTagValue: false, trimValues: false, isArray: (name) => ["row", "c", "si", "r", "sheet", "Relationship"].includes(name) });

/** The text of a <t>, of the runs of a rich text, of a shared string. */
function textOf(node: unknown): string {
  if (node === undefined || node === null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  const value = node as { "#text"?: unknown; t?: unknown; r?: unknown[] };
  if (value.t !== undefined) return textOf(value.t);
  if (Array.isArray(value.r)) return value.r.map((r) => textOf((r as { t?: unknown }).t)).join("");
  return value["#text"] === undefined ? "" : String(value["#text"]);
}

/** The column of a cell reference: A → 0, AB → 27. */
function columnIndex(reference: string): number {
  let index = 0;
  for (const c of /^[A-Z]+/.exec(reference)?.[0] ?? "A") index = index * 26 + (c.charCodeAt(0) - 64);
  return index - 1;
}

/** The rows of the first sheet of a workbook: strings, numbers (dates are Excel serial numbers), booleans. */
export function readXlsx(data: Buffer): Array<{ line: number; cells: unknown[] }> {
  const files = unzip(data);
  const part = (name: string): Record<string, unknown> | undefined => {
    const content = files.get(name);
    return content === undefined ? undefined : (xml.parse(content.toString("utf8")) as Record<string, unknown>);
  };
  const workbook = part("xl/workbook.xml") as { workbook?: { sheets?: { sheet?: Array<{ id?: string }> } } } | undefined;
  const first = workbook?.workbook?.sheets?.sheet?.[0];
  const rels = part("xl/_rels/workbook.xml.rels") as { Relationships?: { Relationship?: Array<{ Id: string; Target: string }> } } | undefined;
  const target = rels?.Relationships?.Relationship?.find((r) => r.Id === first?.id)?.Target;
  if (target === undefined) throw new ImportError("not an .xlsx file (no sheet)");
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const shared = ((part("xl/sharedStrings.xml") as { sst?: { si?: unknown[] } } | undefined)?.sst?.si ?? []).map(textOf);
  const sheet = part(sheetPath) as { worksheet?: { sheetData?: { row?: Array<{ r?: string; c?: Array<Record<string, unknown>> }> } } } | undefined;
  return (sheet?.worksheet?.sheetData?.row ?? []).map((row, i) => {
    const cells: unknown[] = [];
    for (const cell of row.c ?? []) {
      const index = columnIndex(String(cell["r"] ?? ""));
      const v = cell["v"] === undefined ? undefined : textOf(cell["v"]);
      switch (cell["t"]) {
        case "s":
          cells[index] = shared[Number(v)];
          break;
        case "inlineStr":
          cells[index] = textOf(cell["is"]);
          break;
        case "str":
          cells[index] = v;
          break;
        case "b":
          cells[index] = v === "1";
          break;
        case "e":
          break;
        default:
          cells[index] = v === undefined || v === "" ? undefined : Number(v);
      }
    }
    return { line: row.r === undefined ? i + 1 : Number(row.r), cells };
  });
}

// ---------------------------------------------------------------------------------------------
// values

/** The date and time fields of an Excel serial number. */
function fromSerial(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86_400_000));
}

/** The instant of a local date and time in a time zone. */
function zonedInstant(local: string, timeZone: string): string {
  const naive = new Date(`${local}Z`);
  if (Number.isNaN(naive.getTime())) return local;
  const parts = (at: Date): number => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
        .formatToParts(at)
        .map((x) => [x.type, Number(x.value)]),
    ) as Record<string, number>;
    return Date.UTC(p["year"] ?? 1970, (p["month"] ?? 1) - 1, p["day"] ?? 1, p["hour"] ?? 0, p["minute"] ?? 0, p["second"] ?? 0);
  };
  // the offset of the zone at that time, corrected once around a change of offset
  let instant = naive.getTime() - (parts(naive) - naive.getTime());
  instant = naive.getTime() - (parts(new Date(instant)) - instant);
  return new Date(instant).toISOString().replace(".000Z", "Z");
}

/** A value of a cell or of a JSON file as the property takes it; an error message when it cannot. */
export function importValue(property: ODataProperty, value: unknown, timeZone = "UTC"): { value: unknown } | { error: string } {
  const type = property.edm.type;
  const text = typeof value === "string" ? value.trim() : undefined;
  const wrong = (): { error: string } => ({ error: `${property.name}: ${JSON.stringify(value)} is not a value of type ${type}` });
  switch (type) {
    case "Edm.Boolean": {
      if (typeof value === "boolean") return { value };
      const t = String(value).trim().toLowerCase();
      if (["true", "x", "yes", "1", "oui", "ja"].includes(t)) return { value: true };
      if (["false", "", "no", "0", "non", "nein", "-"].includes(t)) return { value: false };
      return wrong();
    }
    case "Edm.Byte":
    case "Edm.Int16":
    case "Edm.Int32":
    case "Edm.Int64": {
      const number = typeof value === "number" ? value : Number(text?.replace(/[\s ']/g, ""));
      if (!Number.isInteger(number)) return wrong();
      return { value: type === "Edm.Int64" ? String(number) : number };
    }
    case "Edm.Decimal":
    case "Edm.Double": {
      if (typeof value === "number") return { value: type === "Edm.Decimal" ? String(value) : value };
      let t = (text ?? "").replace(/[\s ']/g, "");
      // 1.234,56 and 1,5: a decimal comma; 1,234.56: a thousands separator
      if (/,\d*$/.test(t) && (t.match(/,/g) ?? []).length === 1) t = t.replace(/\./g, "").replace(",", ".");
      else t = t.replace(/,/g, "");
      if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return wrong();
      return { value: type === "Edm.Decimal" ? t : Number(t) };
    }
    case "Edm.Date": {
      if (typeof value === "number") return { value: fromSerial(value).toISOString().slice(0, 10) };
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "") ?? /^(\d{4})(\d{2})(\d{2})$/.exec(text ?? "");
      return iso === null ? wrong() : { value: `${iso[1]}-${iso[2]}-${iso[3]}` };
    }
    case "Edm.TimeOfDay": {
      if (typeof value === "number") return { value: fromSerial(value % 1).toISOString().slice(11, 19) };
      const time = /^(\d{2}):?(\d{2}):?(\d{2})?$/.exec(text ?? "");
      return time === null ? wrong() : { value: `${time[1]}:${time[2]}:${time[3] ?? "00"}` };
    }
    case "Edm.DateTimeOffset": {
      if (typeof value === "number") return { value: zonedInstant(fromSerial(value).toISOString().slice(0, 19), timeZone) };
      const t = (text ?? "").replace(" ", "T");
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[-+]\d{2}:?\d{2})$/.test(t)) return { value: new Date(t).toISOString().replace(".000Z", "Z") };
      if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(t)) return { value: zonedInstant(t.length === 10 ? `${t}T00:00:00` : t.length === 16 ? `${t}:00` : t, timeZone) };
      return wrong();
    }
    case "Edm.Guid": {
      const t = (text ?? String(value)).toLowerCase();
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(t) ? { value: t } : wrong();
    }
    default:
      return { value: typeof value === "number" ? String(value) : value };
  }
}

// ---------------------------------------------------------------------------------------------
// import

interface Column {
  header: string;
  property: ODataProperty;
  /** The text arrangement of the column in the UI: "Text (ID)" read back as ID. */
  arrangement?: string;
}

/** The fields of the layout of an entity set: the columns of its tables, the fields of its pages. */
function layoutFields(layout: ImportLayout | undefined, set: string): ImportLayoutField[] {
  const fields: ImportLayoutField[] = [];
  const visit = (node: unknown, inSet: boolean): void => {
    if (Array.isArray(node)) {
      node.forEach((n) => visit(n, inSet));
      return;
    }
    if (node === null || typeof node !== "object") return;
    const value = node as Record<string, unknown>;
    const own = typeof value["set"] === "string" ? value["set"] === set : inSet;
    if (own && typeof value["property"] === "string" && typeof value["label"] === "string") fields.push(value as unknown as ImportLayoutField);
    for (const [key, child] of Object.entries(value)) {
      if (key !== "valueHelp" && key !== "filterFields") visit(child, own);
    }
  };
  visit(layout?.pages ?? [], false);
  return fields;
}

/** The text of an error answer: its message and those of its details. */
function errorMessage(response: ImportResponse): string {
  try {
    const error = (JSON.parse(response.body) as { error?: { message?: string; details?: Array<{ message?: string }> } }).error;
    const messages = [error?.message, ...(error?.details ?? []).map((d) => d.message)].filter((m): m is string => typeof m === "string" && m !== "");
    return [...new Set(messages)].join("; ") || `HTTP ${response.status}`;
  } catch {
    return response.body.trim() || `HTTP ${response.status}`;
  }
}

/** A key predicate: `(value)`, or `(A='x',B=1)`, with `IsActiveEntity` for a draft. */
function keyPredicate(type: ODataEntityType, values: Record<string, unknown>, active?: boolean): string {
  const literal = (property: string): string => {
    const edm = type.properties.find((p) => p.name === property)?.edm.type;
    const value = values[property];
    return edm === "Edm.String" ? `'${String(value).replace(/'/g, "''")}'` : String(value);
  };
  const keys = type.keys.filter((k) => k !== "IsActiveEntity" && k !== "DraftUUID");
  if (active === undefined && keys.length === 1) return `(${encodeURIComponent(literal(keys[0] as string))})`;
  return `(${[
    ...keys.map((k) => `${k}=${encodeURIComponent(literal(k))}`),
    // D240: the initial DraftUUID, of an active instance or of the draft that Edit made of it
    ...(type.keys.includes("DraftUUID") ? ["DraftUUID=00000000-0000-0000-0000-000000000000"] : []),
    ...(active === undefined ? [] : [`IsActiveEntity=${active}`]),
  ].join(",")})`;
}

/**
 * Imports records into an entity set through the service. Throws an ImportError when the file
 * cannot be imported at all (an unknown entity set or column): then nothing is written.
 */
export async function importRecords(model: Model, service: ODataService, setName: string, input: ImportRecord[], send: ImportSend, options: ImportOptions = {}): Promise<ImportResult> {
  const set = service.entitySets.find((s) => s.name.toLowerCase() === setName.toLowerCase());
  if (set === undefined || set.valueHelp === true || set.parameters !== undefined) {
    throw new ImportError(`no entity set ${setName} to import into; the entity sets of the service: ${service.entitySets.filter((s) => s.valueHelp !== true && s.insertable).map((s) => s.name).join(", ")}`);
  }
  const type = service.entityTypes.find((t) => t.name === set.entityType) as ODataEntityType;
  const toParent = type.navigations.find((n) => n.kind === "toParent");
  const parentType = toParent === undefined ? undefined : service.entityTypes.find((t) => t.name === toParent.targetType);
  const parentSet = toParent === undefined ? undefined : service.entitySets.find((s) => s.name === toParent.targetSet);
  const composition = parentType?.navigations.find((n) => n.kind === "composition" && n.targetType === type.name);
  if (!set.insertable && (toParent === undefined || composition?.insertable !== true) && options.update !== true) {
    throw new ImportError(`the entity set ${set.name} is not insertable (create in the behavior definition)`);
  }
  const draft = set.draft !== undefined;
  const namespace = service.namespace;
  const entity = findEntity(model, set.entity);
  const labels = new Map<string, Column>();
  for (const property of type.properties) {
    const label = getAnnotation(entity?.fields.find((f) => f.name === property.field || f.name === property.name)?.annotations, "EndUserText.label");
    if (typeof label === "string") labels.set(label.toLowerCase(), { header: label, property });
  }
  for (const field of layoutFields(options.layout, set.name)) {
    const property = type.properties.find((p) => p.name === field.property);
    if (property !== undefined) labels.set(field.label.toLowerCase(), { header: field.label, property, ...(field.text === undefined ? {} : { arrangement: field.text.arrangement }) });
  }
  // the columns of the file: a property by its name, else by its label
  const headers = [...new Set(input.flatMap((r) => Object.keys(r.values)))];
  const columns = new Map<string, Column>();
  const unknown: string[] = [];
  const ignored: string[] = [];
  for (const header of headers) {
    const property = type.properties.find((p) => p.name === header) ?? type.properties.find((p) => p.name.toLowerCase() === header.toLowerCase());
    const labelled = labels.get(header.toLowerCase());
    const column: Column | undefined = property !== undefined ? { header, property, ...(labelled?.property === property && labelled.arrangement !== undefined ? { arrangement: labelled.arrangement } : {}) } : labelled;
    if (column === undefined) {
      if (type.navigations.some((n) => n.name === header && n.kind === "composition")) continue; // a deep create (JSON)
      if (header === "IsActiveEntity" || header === "HasActiveEntity" || header === "HasDraftEntity" || header.startsWith("@") || header.includes("@odata.") || type.navigations.some((n) => n.name === header)) {
        ignored.push(header);
        continue;
      }
      unknown.push(header);
      continue;
    }
    // the keys of the parent of a child are read-only, but they name the parent
    const parentKey = toParent?.on.some((pair) => pair.source === column.property.field || pair.source === column.property.name) === true;
    if (column.property.calculated === true || column.property.media !== undefined || (column.property.computed && !column.property.key && !parentKey)) {
      ignored.push(header);
      continue;
    }
    columns.set(header, { ...column, header });
  }
  if (unknown.length > 0) {
    throw new ImportError(`unknown columns for ${set.name}: ${unknown.join(", ")}; the properties: ${type.properties.filter((p) => !p.computed || p.key).map((p) => p.name).join(", ")}`);
  }
  const result: ImportResult = { created: 0, updated: 0, failed: [], ignored };
  const draftAction = (path: string, action: string, body: unknown = {}): Promise<ImportResponse> => send("POST", `${path}/${namespace}.${action}`, body);

  for (const record of input) {
    const fail = (message: string): void => {
      result.failed.push({ line: record.line, message });
    };
    // the values of the row, as the properties take them
    const body: Record<string, unknown> = {};
    const errors: string[] = [];
    for (const [header, raw] of Object.entries(record.values)) {
      const column = columns.get(header);
      if (column === undefined) {
        if (type.navigations.some((n) => n.name === header && n.kind === "composition") && raw !== undefined && raw !== null) body[header] = raw;
        continue;
      }
      if (raw === undefined || raw === null || raw === "") continue;
      let value = raw;
      // "Text (ID)", "ID (Text)": the text arrangement of an export (D143)
      if (typeof value === "string" && column.arrangement === "TextFirst") value = /\(([^()]*)\)\s*$/.exec(value)?.[1] ?? value;
      if (typeof value === "string" && column.arrangement === "TextLast") value = /^(.*?)\s*\([^()]*\)\s*$/.exec(value)?.[1] ?? value;
      const converted = importValue(column.property, value, options.timeZone);
      if ("error" in converted) errors.push(`${header}: ${converted.error.slice(converted.error.indexOf(":") + 2)}`);
      else body[column.property.name] = converted.value;
    }
    if (errors.length > 0) {
      fail(errors.join("; "));
      continue;
    }
    const keys = type.keys.filter((k) => k !== "IsActiveEntity" && k !== "DraftUUID");
    const keyed = keys.every((k) => body[k] !== undefined);
    try {
      // an existing instance: changed (update)
      if (options.update === true && keyed) {
        const active = `${set.name}${keyPredicate(type, body, draft ? true : undefined)}`;
        const existing = await send("GET", `${active}?$select=${keys.join(",")}`);
        // the version read: an instance changed meanwhile by another user is not overwritten
        const etag = existing.status === 200 ? (JSON.parse(existing.body) as Record<string, unknown>)["@odata.etag"] : undefined;
        if (existing.status === 200) {
          const changes = Object.fromEntries(Object.entries(body).filter(([k]) => !keys.includes(k) && !(type.properties.find((p) => p.name === k)?.immutable ?? false)));
          if (!draft) {
            const patched = await send("PATCH", active, changes, typeof etag === "string" ? { "if-match": etag } : ANY);
            if (patched.status >= 300) fail(errorMessage(patched));
            else result.updated++;
            continue;
          }
          const root = set.draft?.root === true;
          const rootPath = root ? active : await parentPath(active);
          if (rootPath === undefined) {
            fail("the root of the instance is not found");
            continue;
          }
          const edited = await draftAction(rootPath, "Edit", { PreserveChanges: true });
          if (edited.status >= 300) {
            fail(errorMessage(edited));
            continue;
          }
          const patched = await send("PATCH", `${set.name}${keyPredicate(type, body, false)}`, changes, ANY);
          const rootDraft = rootPath.replace("IsActiveEntity=true", "IsActiveEntity=false");
          if (patched.status >= 300) {
            fail(errorMessage(patched));
            await send("DELETE", rootDraft, undefined, ANY);
            continue;
          }
          await activate(rootDraft, () => result.updated++, fail);
          continue;
        }
        if (existing.status !== 404) {
          fail(errorMessage(existing));
          continue;
        }
      }
      // a new instance: the keys the BO numbers are left out
      const create = Object.fromEntries(Object.entries(body).filter(([k]) => !(type.properties.find((p) => p.name === k)?.computed ?? false)));
      if (toParent !== undefined && parentType !== undefined && parentSet !== undefined && composition !== undefined) {
        // a child: created by its parent (the ON condition gives the keys of the parent)
        const parentKeys: Record<string, unknown> = {};
        for (const pair of toParent.on) {
          const own = type.properties.find((p) => p.field === pair.source || p.name === pair.source);
          const theirs = parentType.properties.find((p) => p.field === pair.target || p.name === pair.target);
          if (own !== undefined && theirs !== undefined && body[own.name] !== undefined) parentKeys[theirs.name] = body[own.name];
        }
        const parentKeyNames = parentType.keys.filter((k) => k !== "IsActiveEntity" && k !== "DraftUUID");
        if (!parentKeyNames.every((k) => parentKeys[k] !== undefined)) {
          fail(`the keys of the parent ${parentSet.name} (${toParent.on.map((p) => type.properties.find((x) => x.field === p.source || x.name === p.source)?.name ?? p.source).join(", ")}) are required`);
          continue;
        }
        for (const pair of toParent.on) {
          const own = type.properties.find((p) => p.field === pair.source || p.name === pair.source);
          if (own !== undefined) delete create[own.name];
        }
        if (!draft) {
          const created = await send("POST", `${parentSet.name}${keyPredicate(parentType, parentKeys)}/${composition.name}`, create);
          if (created.status >= 300) fail(errorMessage(created));
          else result.created++;
          continue;
        }
        const parentActive = `${parentSet.name}${keyPredicate(parentType, parentKeys, true)}`;
        const rootPath = parentSet.draft?.root === true ? parentActive : await parentPath(parentActive);
        if (rootPath === undefined) {
          fail(`the parent ${parentActive} is not found`);
          continue;
        }
        const edited = await draftAction(rootPath, "Edit", { PreserveChanges: true });
        if (edited.status >= 300) {
          fail(errorMessage(edited));
          continue;
        }
        const rootDraft = rootPath.replace("IsActiveEntity=true", "IsActiveEntity=false");
        const created = await send("POST", `${parentSet.name}${keyPredicate(parentType, parentKeys, false)}/${composition.name}`, create);
        if (created.status >= 300) {
          fail(errorMessage(created));
          await send("DELETE", rootDraft, undefined, ANY);
          continue;
        }
        await activate(rootDraft, () => result.created++, fail);
        continue;
      }
      const created = await send("POST", set.name, create);
      if (created.status >= 300) {
        fail(errorMessage(created));
        continue;
      }
      if (!draft) {
        result.created++;
        continue;
      }
      // a draft: activated (the validations run), else discarded
      const instance = JSON.parse(created.body) as Record<string, unknown>;
      await activate(`${set.name}${keyPredicate(type, instance, false)}`, () => result.created++, fail);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }
  return result;

  /** Activates a draft; discards it when the activation fails. */
  async function activate(path: string, done: () => void, fail: (message: string) => void): Promise<void> {
    const activated = await draftAction(path, "Activate");
    if (activated.status >= 300) {
      fail(errorMessage(activated));
      await send("DELETE", path, undefined, ANY);
      return;
    }
    done();
  }

  /** The path of the active root of a draft-enabled instance, through its parents. */
  async function parentPath(path: string): Promise<string | undefined> {
    let current = path;
    let currentSet = service.entitySets.find((s) => current.startsWith(`${s.name}(`));
    for (let depth = 0; depth < 10 && currentSet !== undefined && currentSet.draft?.root !== true; depth++) {
      const currentType = service.entityTypes.find((t) => t.name === (currentSet as ODataEntitySet).entityType);
      const up = currentType?.navigations.find((n) => n.kind === "toParent");
      const upType = service.entityTypes.find((t) => t.name === up?.targetType);
      if (up === undefined || upType === undefined) return undefined;
      const parent = await send("GET", `${current}/${up.name}?$select=${upType.keys.join(",")}`);
      if (parent.status !== 200) return undefined;
      current = `${up.targetSet}${keyPredicate(upType, JSON.parse(parent.body) as Record<string, unknown>, true)}`;
      currentSet = service.entitySets.find((s) => s.name === up.targetSet);
    }
    return currentSet?.draft?.root === true ? current : undefined;
  }
}
