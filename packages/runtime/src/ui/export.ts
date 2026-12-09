/**
 * Export to spreadsheet (decision D143): the rows of a table of the generated UI, read with the
 * query of the table (its filters, search and sort order, `getDownloadUrl` of the list binding)
 * and the rights of the user, written to an `.xlsx` workbook with the visible columns, their
 * labels and their types, as the *Export* button of a SAP Fiori elements table does.
 */

import { excelSerial, xlsx, type XlsxCell, type XlsxSheet } from "./xlsx.js";

/** The most rows an export reads. */
export const EXPORT_MAX_ROWS = 100_000;

/** The rows read at once. */
const PAGE_SIZE = 5_000;

export type ExportType = "string" | "number" | "date" | "datetime" | "time" | "boolean";

export interface ExportColumn {
  label: string;
  /** The path of the value in a row (`_Agency/Name` through a navigation). */
  property: string;
  type: ExportType;
  /** Decimals of a number (`$Scale`). */
  scale?: number;
  /** The property of the currency or unit of a number, shown in the cell. */
  unit?: string;
  /** The text of the value (`@ObjectModel.text.element`) and its arrangement. */
  text?: string;
  arrangement?: "TextFirst" | "TextLast" | "TextOnly" | "TextSeparate";
  /** The texts of the values (enumerations). */
  options?: Record<string, string>;
}

export interface ExportRequest {
  /** The URL of the rows, under the service: its path and query (`$filter`, `$search`, `$orderby`…). */
  url: string;
  /** The name of the sheet and of the file. */
  title: string;
  fileName: string;
  columns: ExportColumn[];
  /** The time zone of the dates and times (IANA), the one of the user (D131). */
  timeZone?: string;
  /** The texts of true and false. */
  yes: string;
  no: string;
  /** "Include filter settings": the filters of the table, a sheet of their own. */
  filters?: { title: string; rows: Array<{ label: string; value: string }> };
}

const TYPES: ExportType[] = ["string", "number", "date", "datetime", "time", "boolean"];
const ARRANGEMENTS = ["TextFirst", "TextLast", "TextOnly", "TextSeparate"];

const isText = (value: unknown, max = 1000): value is string => typeof value === "string" && value.length <= max;

/** The export request of a body, or the reason it is refused. */
export function parseExportRequest(body: string | undefined): ExportRequest | string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(body ?? "") as Record<string, unknown>;
  } catch {
    return "the body is a JSON object";
  }
  if (typeof json !== "object" || json === null) return "the body is a JSON object";
  if (!isText(json["url"], 8000) || json["url"] === "") return "url is required";
  if (!Array.isArray(json["columns"]) || json["columns"].length === 0 || json["columns"].length > 500) return "columns is a list of 1 to 500 columns";
  const columns: ExportColumn[] = [];
  for (const c of json["columns"] as unknown[]) {
    const column = c as Record<string, unknown>;
    if (typeof column !== "object" || column === null || !isText(column["label"]) || !isText(column["property"]) || column["property"] === "" || !TYPES.includes(column["type"] as ExportType)) {
      return "a column has a label, a property and a type (string, number, date, datetime, time, boolean)";
    }
    const result: ExportColumn = { label: column["label"], property: column["property"], type: column["type"] as ExportType };
    if (typeof column["scale"] === "number" && Number.isInteger(column["scale"]) && column["scale"] >= 0 && column["scale"] <= 30) result.scale = column["scale"];
    if (isText(column["unit"]) && column["unit"] !== "") result.unit = column["unit"];
    if (isText(column["text"]) && column["text"] !== "") result.text = column["text"];
    if (ARRANGEMENTS.includes(column["arrangement"] as string)) result.arrangement = column["arrangement"] as NonNullable<ExportColumn["arrangement"]>;
    if (typeof column["options"] === "object" && column["options"] !== null) {
      result.options = Object.fromEntries(Object.entries(column["options"] as Record<string, unknown>).filter((e): e is [string, string] => isText(e[1])));
    }
    columns.push(result);
  }
  const timeZone = isText(json["timeZone"], 100) && json["timeZone"] !== "" ? json["timeZone"] : undefined;
  if (timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
    } catch {
      return `unknown time zone ${timeZone}`;
    }
  }
  const title = isText(json["title"], 200) && json["title"].trim() !== "" ? json["title"].trim() : "Export";
  const fileName = (isText(json["fileName"], 200) && json["fileName"].trim() !== "" ? json["fileName"].trim() : title).replace(/\.xlsx$/i, "");
  const request: ExportRequest = { url: json["url"], title, fileName, columns, yes: isText(json["yes"], 50) ? json["yes"] : "Yes", no: isText(json["no"], 50) ? json["no"] : "No", ...(timeZone === undefined ? {} : { timeZone }) };
  const filters = json["filters"] as { title?: unknown; rows?: unknown } | undefined;
  if (typeof filters === "object" && filters !== null && Array.isArray(filters.rows)) {
    request.filters = {
      title: isText(filters.title, 100) && filters.title !== "" ? filters.title : "Filters",
      rows: (filters.rows as Array<Record<string, unknown>>).filter((r) => typeof r === "object" && r !== null && isText(r["label"]) && isText(r["value"], 10_000)).map((r) => ({ label: r["label"] as string, value: r["value"] as string })),
    };
  }
  return request;
}

/**
 * The path and the query of the URL of an export, under the service path, without the paging
 * options ($top, $skip, $count) the export sets; undefined for a URL outside the service.
 */
export function exportTarget(url: string, servicePath: string): { path: string; query: string } | undefined {
  let pathAndQuery: string;
  try {
    const parsed = new URL(url, "http://localhost");
    pathAndQuery = parsed.pathname + parsed.search;
  } catch {
    return undefined;
  }
  const root = servicePath.endsWith("/") ? servicePath : `${servicePath}/`;
  if (!pathAndQuery.startsWith(root)) return undefined;
  const relative = pathAndQuery.slice(root.length);
  const question = relative.indexOf("?");
  const path = question < 0 ? relative : relative.slice(0, question);
  if (path === "" || path.startsWith("$")) return undefined;
  const query = (question < 0 ? "" : relative.slice(question + 1))
    .split("&")
    .filter((p) => p !== "" && !/^(\$|%24)(top|skip|count)=/i.test(p))
    .join("&");
  return { path, query };
}

/** The rows of an export, page by page; an error when one is refused, or past the limit. */
export async function readExportRows(read: (query: string) => Promise<{ status: number; body?: string | Buffer }>, query: string, max = EXPORT_MAX_ROWS): Promise<{ rows: Array<Record<string, unknown>> } | { error: { status: number; body?: string | Buffer } }> {
  const rows: Array<Record<string, unknown>> = [];
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const answer = await read([query, `$top=${PAGE_SIZE}`, `$skip=${skip}`].filter(Boolean).join("&"));
    if (answer.status !== 200) return { error: answer };
    const value = (JSON.parse(String(answer.body ?? "{}")) as { value?: Array<Record<string, unknown>> }).value ?? [];
    rows.push(...value);
    if (rows.length > max) {
      return { error: { status: 413, body: JSON.stringify({ error: { code: "EXPORT_TOO_LARGE", message: `more than ${max} rows: narrow the filters of the table` } }) } };
    }
    if (value.length < PAGE_SIZE) return { rows };
  }
}

/** The value of a path in a row. */
function valueAt(row: Record<string, unknown>, path: string): unknown {
  let value: unknown = row;
  for (const part of path.split("/")) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

/** The number format of a number column: its decimals, its currency or unit. */
function numberFormat(scale: number | undefined, unit: string | undefined): string {
  const base = scale === undefined ? "#,##0.##########" : scale === 0 ? "#,##0" : `#,##0.${"0".repeat(scale)}`;
  return unit === undefined || unit === "" ? base : `${base} "${unit.replace(/"/g, "")}"`;
}

/** The date and time fields of an instant in a time zone. */
function zonedSerial(value: string, timeZone: string | undefined): number | undefined {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  if (timeZone === undefined) {
    return excelSerial(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds());
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(date)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  return excelSerial(parts["year"] ?? 1970, parts["month"] ?? 1, parts["day"] ?? 1, parts["hour"] ?? 0, parts["minute"] ?? 0, parts["second"] ?? 0);
}

/** The cell of a value of a column. */
export function exportCell(column: ExportColumn, row: Record<string, unknown>, request: Pick<ExportRequest, "timeZone" | "yes" | "no">): XlsxCell {
  const value = valueAt(row, column.property);
  if (value === null || value === undefined || value === "") return undefined;
  const optionText = column.options?.[String(value)];
  const text = column.text === undefined ? undefined : valueAt(row, column.text);
  if (column.arrangement !== undefined && column.arrangement !== "TextSeparate" && text !== null && text !== undefined && text !== "") {
    const own = optionText ?? String(value);
    return column.arrangement === "TextOnly" ? String(text) : column.arrangement === "TextLast" ? `${own} (${String(text)})` : `${String(text)} (${own})`;
  }
  if (optionText !== undefined) return optionText;
  switch (column.type) {
    case "number": {
      const number = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(number)) return String(value);
      const unit = column.unit === undefined ? undefined : valueAt(row, column.unit);
      return { value: number, format: numberFormat(column.scale, typeof unit === "string" ? unit : undefined) };
    }
    case "boolean":
      return value === true ? request.yes : value === false ? request.no : String(value);
    case "date": {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
      return match === null ? String(value) : { value: excelSerial(Number(match[1]), Number(match[2]), Number(match[3])), format: "m/d/yyyy" };
    }
    case "time": {
      const match = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value));
      return match === null ? String(value) : { value: (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) / 86_400, format: "h:mm:ss" };
    }
    case "datetime": {
      const serial = zonedSerial(String(value), request.timeZone);
      return serial === undefined ? String(value) : { value: serial, format: "m/d/yyyy h:mm" };
    }
    default:
      return typeof value === "object" ? JSON.stringify(value) : String(value);
  }
}

/** The workbook of an export: the rows, and the filters when they are asked for. */
export function exportWorkbook(request: ExportRequest, rows: Array<Record<string, unknown>>): Buffer {
  const sheets: XlsxSheet[] = [{ name: request.title, rows: [request.columns.map((c) => c.label), ...rows.map((row) => request.columns.map((c) => exportCell(c, row, request)))] }];
  if (request.filters !== undefined) {
    sheets.push({ name: request.filters.title, header: false, rows: request.filters.rows.map((r) => [r.label, r.value]) });
  }
  return xlsx(sheets);
}

/** The Content-Disposition of the file of an export (RFC 6266, its name in UTF-8). */
export function exportDisposition(fileName: string): string {
  const name = `${fileName.replace(/[\\/:*?"<>|\r\n]/g, "_")}.xlsx`;
  return `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
