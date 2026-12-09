/**
 * A PDF writer for the form templates of the application (decision D145): pages of text and lines
 * in the standard fonts of PDF (Helvetica and its bold, oblique and bold oblique faces, WinAnsi
 * encoding: no font file is embedded), each page a compressed content stream.
 */

import { deflateSync } from "node:zlib";

/** The widths of the characters 32 to 255 of the WinAnsi encoding, in thousandths of the size (Adobe font metrics). */
const REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];

/** The characters of Unicode in the WinAnsi encoding at 128 to 159. */
const WIN_ANSI: Record<number, number> = { 0x20ac: 0x80, 0x201a: 0x82, 0x192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x2c6: 0x88, 0x2030: 0x89, 0x160: 0x8a, 0x2039: 0x8b, 0x152: 0x8c, 0x17d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x2dc: 0x98, 0x2122: 0x99, 0x161: 0x9a, 0x203a: 0x9b, 0x153: 0x9c, 0x17e: 0x9e, 0x178: 0x9f };

export type FontStyle = "regular" | "bold" | "italic" | "boldItalic";

const FONTS: Record<FontStyle, { key: string; name: string }> = {
  regular: { key: "F1", name: "Helvetica" },
  bold: { key: "F2", name: "Helvetica-Bold" },
  italic: { key: "F3", name: "Helvetica-Oblique" },
  boldItalic: { key: "F4", name: "Helvetica-BoldOblique" },
};

/** The bytes of a text in the WinAnsi encoding: a character it does not have is a question mark. */
export function winAnsi(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 63;
    if ((code >= 32 && code < 127) || (code >= 160 && code <= 255)) {
      bytes.push(code);
    } else if (code === 9) {
      bytes.push(32);
    } else {
      bytes.push(WIN_ANSI[code] ?? 63);
    }
  }
  return bytes;
}

/** The width of a text, in points. */
export function textWidth(text: string, style: FontStyle, size: number): number {
  const widths = style === "bold" || style === "boldItalic" ? BOLD : REGULAR;
  let total = 0;
  for (const byte of winAnsi(text)) {
    total += widths[byte - 32] ?? 556;
  }
  return (total * size) / 1000;
}

/** A string of PDF: the bytes of the text, escaped. */
function pdfString(text: string): string {
  let out = "(";
  for (const byte of winAnsi(text)) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      out += `\\${String.fromCharCode(byte)}`;
    } else if (byte < 127) {
      out += String.fromCharCode(byte);
    } else {
      out += `\\${byte.toString(8).padStart(3, "0")}`;
    }
  }
  return `${out})`;
}

const number = (value: number): string => (Math.round(value * 100) / 100).toString();

/** A page: its size in points, its drawing operators (origin at the top left corner, y downwards). */
export class PdfPage {
  readonly ops: string[] = [];
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  /** A text whose baseline starts at (x, y). */
  text(x: number, y: number, text: string, style: FontStyle, size: number): void {
    if (text === "") return;
    this.ops.push(`BT /${FONTS[style].key} ${number(size)} Tf ${number(x)} ${number(this.height - y)} Td ${pdfString(text)} Tj ET`);
  }

  /** A line from (x1, y1) to (x2, y2), of a width and a gray (0 black, 1 white). */
  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, gray = 0): void {
    this.ops.push(`q ${number(gray)} G ${number(width)} w ${number(x1)} ${number(this.height - y1)} m ${number(x2)} ${number(this.height - y2)} l S Q`);
  }

  /** A filled rectangle whose top left corner is (x, y). */
  fill(x: number, y: number, width: number, height: number, gray: number): void {
    this.ops.push(`q ${number(gray)} g ${number(x)} ${number(this.height - y - height)} ${number(width)} ${number(height)} re f Q`);
  }
}

/** A PDF of pages. */
export class PdfDocument {
  readonly pages: PdfPage[] = [];

  constructor(private readonly info: { title?: string; producer?: string } = {}) {}

  addPage(width: number, height: number): PdfPage {
    const page = new PdfPage(width, height);
    this.pages.push(page);
    return page;
  }

  toBuffer(): Buffer {
    const objects: Buffer[] = [];
    const add = (content: string | Buffer): number => {
      objects.push(typeof content === "string" ? Buffer.from(content, "latin1") : content);
      return objects.length;
    };
    const catalog = add(""); // filled once the pages are known
    const pagesId = add("");
    const fonts = (Object.keys(FONTS) as FontStyle[]).map((style) => `/${FONTS[style].key} ${add(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[style].name} /Encoding /WinAnsiEncoding >>`)} 0 R`);
    const kids: number[] = [];
    for (const page of this.pages) {
      const stream = deflateSync(Buffer.from(page.ops.join("\n"), "latin1"));
      const content = add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), stream, Buffer.from("\nendstream", "latin1")]));
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${number(page.width)} ${number(page.height)}] /Resources << /Font << ${fonts.join(" ")} >> >> /Contents ${content} 0 R >>`));
    }
    objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, "latin1");
    objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
    const entries = [`/Producer ${pdfString(this.info.producer ?? "Open RAP Runtime")}`];
    if (this.info.title !== undefined) entries.push(`/Title ${pdfString(this.info.title)}`);
    const infoId = add(`<< ${entries.join(" ")} >>`);
    const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    let offset = parts[0]?.length ?? 0;
    const offsets: number[] = [];
    objects.forEach((object, index) => {
      offsets.push(offset);
      const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), object, Buffer.from("\nendobj\n", "latin1")]);
      parts.push(chunk);
      offset += chunk.length;
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoId} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
    return Buffer.concat(parts);
  }
}
