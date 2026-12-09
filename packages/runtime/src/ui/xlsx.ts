/**
 * A small writer of Office Open XML workbooks (`.xlsx`, decision D143), for the export of the
 * tables of the generated UI: sheets of rows of strings, numbers, dates and booleans, a bold
 * header row, column widths, a number format per cell. No dependency: the parts are XML strings,
 * the package a ZIP archive deflated with `node:zlib`.
 */

import { deflateRawSync } from "node:zlib";

/** A cell: a string, a number with its format, a date (an Excel serial number) or a boolean. */
export type XlsxCell = string | number | boolean | null | undefined | { value: number; format: string };

export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
  /** The first row is the header (bold, frozen, with an auto filter): true by default. */
  header?: boolean;
  /** The widths of the columns, in characters; computed from the cells when absent. */
  widths?: number[];
}

/** The built-in number formats of SpreadsheetML that the export uses (ECMA-376, 18.8.30). */
const BUILT_IN: Record<string, number> = { General: 0, "0": 1, "#,##0": 3, "#,##0.00": 4, "m/d/yyyy": 14, "h:mm:ss": 21, "m/d/yyyy h:mm": 22 };

/** The Excel serial number of a date and time given by its fields (days since 1899-12-30). */
export function excelSerial(year: number, month: number, day: number, hours = 0, minutes = 0, seconds = 0): number {
  return (Date.UTC(year, month - 1, day, hours, minutes, seconds) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

/** A text for XML: escaped, without the characters XML 1.0 refuses. */
function xmlText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The name of a column: A, B, … Z, AA… */
function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** A sheet name as Excel accepts it: 31 characters, none of []:*?/\. */
function sheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Sheet";
  let result = base;
  for (let i = 2; used.has(result.toLowerCase()); i++) {
    result = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  }
  used.add(result.toLowerCase());
  return result;
}

/** The styles of a workbook: one per number format, a bold one for the header. */
class Styles {
  private readonly formats = new Map<string, number>();
  private readonly styles = new Map<number, number>();
  private readonly order: number[] = [];

  /** The index of the style (cellXfs) of a number format; 0 is the default, 1 the header. */
  of(format: string): number {
    let id = BUILT_IN[format];
    if (id === undefined) {
      id = this.formats.get(format);
      if (id === undefined) {
        id = 164 + this.formats.size;
        this.formats.set(format, id);
      }
    }
    let style = this.styles.get(id);
    if (style === undefined) {
      style = 2 + this.order.length;
      this.styles.set(id, style);
      this.order.push(id);
    }
    return style;
  }

  xml(): string {
    const formats = [...this.formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xmlText(code)}"/>`).join("");
    const xfs = [`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`, `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`, ...this.order.map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`)];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${this.formats.size > 0 ? `<numFmts count="${this.formats.size}">${formats}</numFmts>` : ""}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

/** The width of a cell, in characters, for the width of its column. */
function cellWidth(cell: XlsxCell): number {
  if (cell === null || cell === undefined) return 0;
  if (typeof cell === "string") return Math.max(...cell.split("\n").map((l) => l.length));
  if (typeof cell === "object") return cell.format.includes("yy") ? (cell.format.includes("h") ? 18 : 11) : String(cell.value).length + 6;
  return String(cell).length;
}

function sheetXml(sheet: XlsxSheet, styles: Styles): string {
  const count = Math.max(1, ...sheet.rows.map((r) => r.length));
  const widths = sheet.widths ?? Array.from({ length: count }, (_v, c) => Math.min(60, Math.max(8, ...sheet.rows.slice(0, 1000).map((r) => cellWidth(r[c]) + 2))));
  const header = sheet.header !== false;
  const table = header && sheet.rows.length > 1;
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const ref = `${columnName(c)}${r + 1}`;
          const bold = header && r === 0 ? ' s="1"' : "";
          if (cell === null || cell === undefined || cell === "") return "";
          if (typeof cell === "string") return `<c r="${ref}"${bold} t="inlineStr"><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`;
          if (typeof cell === "boolean") return `<c r="${ref}"${bold} t="b"><v>${cell ? 1 : 0}</v></c>`;
          if (typeof cell === "number") return Number.isFinite(cell) ? `<c r="${ref}"${bold}><v>${cell}</v></c>` : "";
          return Number.isFinite(cell.value) ? `<c r="${ref}" s="${header && r === 0 ? 1 : styles.of(cell.format)}"><v>${cell.value}</v></c>` : "";
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const last = `${columnName(count - 1)}${Math.max(1, sheet.rows.length)}`;
  const frozen = table ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${frozen}<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows}</sheetData>${table ? `<autoFilter ref="A1:${last}"/>` : ""}</worksheet>`;
}

/** The workbook of the sheets, as the bytes of an `.xlsx` file. */
export function xlsx(sheets: XlsxSheet[]): Buffer {
  const styles = new Styles();
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const parts: Array<[string, string]> = sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, styles)]);
  const filters = names.map((name, i) => (sheets[i]?.header !== false && (sheets[i]?.rows.length ?? 0) > 1 ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlText(name.replace(/'/g, "''"))}'!$A$1:$${columnName(Math.max(1, ...(sheets[i]?.rows ?? []).map((r) => r.length)) - 1)}$${sheets[i]?.rows.length ?? 1}</definedName>` : "")).join("");
  return zip([
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, i) => `<sheet name="${xmlText(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${filters === "" ? "" : `<definedNames>${filters}</definedNames>`}</workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    ...parts,
    ["xl/styles.xml", styles.xml()],
  ]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A ZIP archive of text files, deflated (the date of the entries: 1980-01-01). */
export function zip(files: Array<[string, string]>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content, "utf8");
    const packed = deflateRawSync(data);
    const fileName = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    local.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(fileName.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, fileName, packed);
    central.push(entry, fileName);
    offset += local.length + fileName.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
