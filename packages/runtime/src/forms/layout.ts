/**
 * The layout of the HTML form templates of the application (decision D145): the template filled
 * with the XML data of the form (`expandFormTemplate`), then its HTML laid out on pages of a PDF.
 *
 * The HTML of a template: `h1` to `h3`, `p`, `div`, `ul`/`ol` with `li`, `table` (`tr`, `th`,
 * `td`, in `thead`/`tbody`/`tfoot` or not; `align` and `width` on the cells), `hr`, `br`, `b`/
 * `strong`, `i`/`em`; `align="left|center|right"` on the blocks; `<div class="page-break">`
 * starts a new page; `header` and `footer` are repeated on each page (`{{page}}`, `{{pages}}`).
 * `<body size="A4|letter" orientation="portrait|landscape">` sets the pages (A4 portrait).
 */

import { XMLParser } from "fast-xml-parser";
import { expandFormTemplate, type FormDataNode } from "@open-rap/model";
import { PdfDocument, textWidth, type FontStyle, type PdfPage } from "./pdf.js";

// ------------------------------------------------------------------------------------- HTML

interface Element {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
}

type Node = Element | string;

const VOID = new Set(["br", "hr", "img", "meta", "link", "input", "col"]);
const IGNORED = new Set(["head", "style", "script", "title"]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", copy: "©", reg: "®", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith("#")) return String.fromCodePoint(parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** A tolerant parser of the HTML of a template: unclosed elements end with their parent. */
export function parseHtml(html: string): Element {
  const root: Element = { tag: "#root", attrs: {}, children: [] };
  const stack: Element[] = [root];
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/gi;
  let last = 0;
  for (const match of html.matchAll(token)) {
    const offset = match.index ?? 0;
    const top = stack[stack.length - 1] as Element;
    if (offset > last) top.children.push(decode(html.slice(last, offset)));
    last = offset + match[0].length;
    const [, closing, rawTag, rawAttrs = "", selfClosing] = match;
    if (rawTag === undefined) continue; // a comment or the doctype
    const tag = rawTag.toLowerCase();
    if (closing === "/") {
      const index = stack.map((e) => e.tag).lastIndexOf(tag);
      if (index > 0) stack.length = index;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attr of rawAttrs.matchAll(/([^\s=>/]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      attrs[(attr[1] ?? "").toLowerCase()] = decode(attr[3] ?? attr[4] ?? attr[5] ?? "");
    }
    const element: Element = { tag, attrs, children: [] };
    top.children.push(element);
    if (!VOID.has(tag) && selfClosing !== "/") stack.push(element);
  }
  if (last < html.length) (stack[stack.length - 1] as Element).children.push(decode(html.slice(last)));
  return root;
}

// ------------------------------------------------------------------------------------- runs

/** A piece of text of one style; `"\n"` is a line break. */
interface Run {
  text: string;
  style: FontStyle;
}

function styleOf(bold: boolean, italic: boolean): FontStyle {
  return bold ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular";
}

/** The inline content of an element as runs (the blocks inside are flattened). */
function runsOf(element: Element, bold: boolean, italic: boolean, out: Run[] = []): Run[] {
  for (const child of element.children) {
    if (typeof child === "string") {
      out.push({ text: child, style: styleOf(bold, italic) });
    } else if (child.tag === "br") {
      out.push({ text: "\n", style: styleOf(bold, italic) });
    } else if (!IGNORED.has(child.tag)) {
      runsOf(child, bold || child.tag === "b" || child.tag === "strong" || child.tag === "th", italic || child.tag === "i" || child.tag === "em", out);
    }
  }
  return out;
}

interface Word {
  text: string;
  style: FontStyle;
  /** A space before it. */
  space: boolean;
}

/** The lines of runs in a width: words wrapped, a word longer than the width cut. */
function wrap(runs: readonly Run[], width: number, size: number): Word[][] {
  const lines: Word[][] = [[]];
  let lineWidth = 0;
  let pendingSpace = false;
  for (const run of runs) {
    if (run.text === "\n") {
      lines.push([]);
      lineWidth = 0;
      pendingSpace = false;
      continue;
    }
    const parts = run.text.replace(/[\t\r\n ]+/g, " ").split(" ");
    parts.forEach((part, index) => {
      if (index > 0) pendingSpace = true;
      if (part === "") return;
      let text = part.replace(/ /g, " ");
      const line = lines[lines.length - 1] as Word[];
      const space = pendingSpace && line.length > 0;
      const spaceWidth = space ? textWidth(" ", run.style, size) : 0;
      let w = textWidth(text, run.style, size);
      if (line.length > 0 && lineWidth + spaceWidth + w > width) {
        lines.push([]);
        lineWidth = 0;
        pendingSpace = false;
      }
      // a word wider than the line: cut it
      while (w > width && text.length > 1) {
        let cut = text.length - 1;
        while (cut > 1 && textWidth(text.slice(0, cut), run.style, size) > width) cut--;
        (lines[lines.length - 1] as Word[]).push({ text: text.slice(0, cut), style: run.style, space: false });
        lines.push([]);
        text = text.slice(cut);
        w = textWidth(text, run.style, size);
      }
      const current = lines[lines.length - 1] as Word[];
      const hasSpace = pendingSpace && current.length > 0;
      current.push({ text, style: run.style, space: hasSpace });
      lineWidth = (current.length === 1 ? 0 : lineWidth + (hasSpace ? textWidth(" ", run.style, size) : 0)) + w;
      pendingSpace = false;
    });
  }
  while (lines.length > 1 && (lines[lines.length - 1] as Word[]).length === 0) lines.pop();
  return lines;
}

function lineWidthOf(line: readonly Word[], size: number): number {
  return line.reduce((sum, word) => sum + (word.space ? textWidth(" ", word.style, size) : 0) + textWidth(word.text, word.style, size), 0);
}

type Align = "left" | "center" | "right";

function alignOf(element: Element, fallback: Align): Align {
  const value = (element.attrs["align"] ?? /text-align\s*:\s*(left|center|right)/i.exec(element.attrs["style"] ?? "")?.[1] ?? "").toLowerCase();
  return value === "left" || value === "center" || value === "right" ? value : fallback;
}

// ----------------------------------------------------------------------------------- layout

const MARGIN = 50;
const BODY_SIZE = 10;
const LEADING = 1.3;
const PADDING = 3;
const HEADINGS: Record<string, { size: number; after: number }> = { h1: { size: 18, after: 8 }, h2: { size: 14, after: 6 }, h3: { size: 12, after: 4 } };

/** The page placeholders of the header and the footer. */
type PageText = (text: string) => string;

class Layout {
  readonly pdf: PdfDocument;
  page!: PdfPage;
  y = 0;
  private top = MARGIN;
  private bottom = 0;
  private readonly pages: PdfPage[] = [];

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly header: Element | undefined,
    private readonly footer: Element | undefined,
    title: string | undefined,
  ) {
    this.pdf = new PdfDocument(title === undefined ? {} : { title });
    const contentWidth = width - 2 * MARGIN;
    this.top = MARGIN + (header === undefined ? 0 : this.measure(header, contentWidth) + 8);
    this.bottom = height - MARGIN - (footer === undefined ? 0 : this.measure(footer, contentWidth) + 8);
    this.newPage();
  }

  get left(): number {
    return MARGIN;
  }

  get contentWidth(): number {
    return this.width - 2 * MARGIN;
  }

  newPage(): void {
    this.page = this.pdf.addPage(this.width, this.height);
    this.pages.push(this.page);
    this.y = this.top;
  }

  /** Room for a height on the page, else a new page (a page already empty keeps what does not fit). */
  room(height: number): void {
    if (this.y + height > this.bottom && this.y > this.top) this.newPage();
  }

  /** The height of the blocks of an element. */
  measure(element: Element, width: number): number {
    const probe = new PdfDocument().addPage(this.width, this.height);
    return this.paragraph(probe, runsOf(element, false, false), 0, 0, width, BODY_SIZE, alignOf(element, "left"));
  }

  /** Draws lines of runs from (x, y) on a page; returns their height. */
  paragraph(page: PdfPage, runs: readonly Run[], x: number, y: number, width: number, size: number, align: Align, pageText?: PageText): number {
    const line = size * LEADING;
    let height = 0;
    for (const words of wrap(runs.map((r) => ({ ...r, text: pageText === undefined ? r.text : pageText(r.text) })), width, size)) {
      const w = lineWidthOf(words, size);
      let cx = align === "right" ? x + width - w : align === "center" ? x + (width - w) / 2 : x;
      // the words of a style together: one text each
      let start = cx;
      let text = "";
      let style: FontStyle | undefined;
      for (const word of words) {
        const piece = `${word.space ? " " : ""}${word.text}`;
        if (style !== undefined && style !== word.style) {
          page.text(start, y + height + size, text, style, size);
          start = cx;
          text = "";
        }
        style = word.style;
        text += piece;
        cx += textWidth(piece, word.style, size);
      }
      if (style !== undefined) page.text(start, y + height + size, text, style, size);
      height += line;
    }
    return height;
  }

  /** A paragraph in the flow, split over pages line by line. */
  flow(runs: readonly Run[], size: number, align: Align, after: number): void {
    const lines = wrap(runs, this.contentWidth, size);
    if (lines.length === 1 && (lines[0] as Word[]).length === 0) return;
    for (const words of lines) {
      this.room(size * LEADING);
      this.paragraph(this.page, words.map((w) => ({ text: `${w.space ? " " : ""}${w.text}`, style: w.style })), this.left, this.y, this.contentWidth, size, align);
      this.y += size * LEADING;
    }
    this.y += after;
  }

  /** The blocks of an element. */
  blocks(element: Element, align: Align): void {
    let inline: Run[] = [];
    const flush = (): void => {
      if (inline.some((r) => r.text.trim() !== "" || r.text === "\n")) this.flow(inline, BODY_SIZE, align, 4);
      inline = [];
    };
    for (const child of element.children) {
      if (typeof child === "string") {
        inline.push({ text: child, style: "regular" });
        continue;
      }
      const tag = child.tag;
      if (IGNORED.has(tag) || tag === "header" || tag === "footer") continue;
      if (tag === "br" || tag === "b" || tag === "strong" || tag === "i" || tag === "em" || tag === "span" || tag === "a") {
        runsOf({ tag: "#inline", attrs: {}, children: [child] }, false, false, inline);
        continue;
      }
      flush();
      const heading = HEADINGS[tag];
      if (heading !== undefined) {
        this.room(heading.size * LEADING * 2);
        this.flow(runsOf(child, true, false), heading.size, alignOf(child, align), heading.after);
      } else if (tag === "p") {
        this.flow(runsOf(child, false, false), BODY_SIZE, alignOf(child, align), 6);
      } else if (tag === "hr") {
        this.room(8);
        this.page.line(this.left, this.y + 3, this.left + this.contentWidth, this.y + 3, 0.5, 0.5);
        this.y += 8;
      } else if (tag === "table") {
        this.table(child);
      } else if (tag === "ul" || tag === "ol") {
        let index = 0;
        for (const item of child.children) {
          if (typeof item === "string" || item.tag !== "li") continue;
          index++;
          const bullet = tag === "ol" ? `${index}. ` : "• ";
          this.flow([{ text: bullet, style: "regular" }, ...runsOf(item, false, false)], BODY_SIZE, "left", 2);
        }
        this.y += 4;
      } else if (tag === "div" && /\bpage-break\b/.test(child.attrs["class"] ?? "")) {
        this.newPage();
      } else {
        this.blocks(child, alignOf(child, align));
      }
    }
    flush();
  }

  /** A table: rows split over pages, the header rows repeated on each page. */
  table(table: Element): void {
    const rows: Element[] = [];
    const collect = (element: Element): void => {
      for (const child of element.children) {
        if (typeof child === "string") continue;
        if (child.tag === "tr") rows.push(child);
        else if (child.tag === "thead" || child.tag === "tbody" || child.tag === "tfoot") collect(child);
      }
    };
    collect(table);
    const cellsOf = (row: Element): Element[] => row.children.filter((c): c is Element => typeof c !== "string" && (c.tag === "td" || c.tag === "th"));
    const columns = Math.max(0, ...rows.map((r) => cellsOf(r).length));
    if (columns === 0) return;
    // the widths: the width attributes of the cells of the first rows (a percentage, else points)
    const widths: Array<number | undefined> = new Array<number | undefined>(columns).fill(undefined);
    for (const row of rows) {
      cellsOf(row).forEach((cell, index) => {
        const value = cell.attrs["width"];
        if (value === undefined || widths[index] !== undefined) return;
        const amount = parseFloat(value);
        if (!Number.isFinite(amount) || amount <= 0) return;
        widths[index] = value.trim().endsWith("%") ? (this.contentWidth * amount) / 100 : amount;
      });
    }
    const given = widths.reduce<number>((sum, w) => sum + (w ?? 0), 0);
    const free = widths.filter((w) => w === undefined).length;
    const rest = free === 0 ? 0 : Math.max(20, (this.contentWidth - given) / free);
    const columnWidths = widths.map((w) => w ?? rest);
    const scale = Math.min(1, this.contentWidth / columnWidths.reduce((a, b) => a + b, 0));
    const finalWidths = columnWidths.map((w) => w * scale);
    const headerRows: Element[] = [];
    for (const row of rows) {
      const cells = cellsOf(row);
      if (cells.length > 0 && cells.every((c) => c.tag === "th")) headerRows.push(row);
      else break;
    }
    const rowHeight = (row: Element): number => {
      let height = 0;
      cellsOf(row).forEach((cell, index) => {
        const lines = wrap(runsOf(cell, cell.tag === "th", false), (finalWidths[index] ?? 0) - 2 * PADDING, BODY_SIZE);
        height = Math.max(height, lines.length * BODY_SIZE * LEADING);
      });
      return height + 2 * PADDING;
    };
    const drawRow = (row: Element, header: boolean): void => {
      const height = rowHeight(row);
      let x = this.left;
      const tableWidth = finalWidths.reduce((a, b) => a + b, 0);
      if (header) this.page.fill(this.left, this.y, tableWidth, height, 0.92);
      cellsOf(row).forEach((cell, index) => {
        const width = finalWidths[index] ?? 0;
        this.paragraph(this.page, runsOf(cell, cell.tag === "th", false), x + PADDING, this.y + PADDING, width - 2 * PADDING, BODY_SIZE, alignOf(cell, "left"));
        x += width;
      });
      this.y += height;
      this.page.line(this.left, this.y, this.left + tableWidth, this.y, header ? 0.8 : 0.4, header ? 0.2 : 0.6);
    };
    const drawHeaders = (): void => {
      for (const row of headerRows) drawRow(row, true);
    };
    const headerHeight = headerRows.reduce((sum, row) => sum + rowHeight(row), 0);
    this.room(headerHeight + (rows[headerRows.length] === undefined ? 0 : rowHeight(rows[headerRows.length] as Element)));
    drawHeaders();
    for (const row of rows.slice(headerRows.length)) {
      const height = rowHeight(row);
      if (this.y + height > this.bottom && this.y > this.top + headerHeight) {
        this.newPage();
        drawHeaders();
      }
      drawRow(row, false);
    }
    this.y += 8;
  }

  /** The header and the footer of each page, with its number and the count of pages. */
  finish(): void {
    const count = this.pages.length;
    this.pages.forEach((page, index) => {
      const pageText: PageText = (text) => text.replace(/\{\{\s*page\s*\}\}/g, String(index + 1)).replace(/\{\{\s*pages\s*\}\}/g, String(count));
      if (this.header !== undefined) {
        this.paragraph(page, runsOf(this.header, false, false), MARGIN, MARGIN, this.contentWidth, BODY_SIZE, alignOf(this.header, "left"), pageText);
      }
      if (this.footer !== undefined) {
        this.paragraph(page, runsOf(this.footer, false, false), MARGIN, this.bottom + 8, this.contentWidth, BODY_SIZE, alignOf(this.footer, "left"), pageText);
      }
    });
  }
}

/** The first element of a tag in a tree. */
function find(element: Element, tag: string): Element | undefined {
  for (const child of element.children) {
    if (typeof child === "string") continue;
    if (child.tag === tag) return child;
    const found = find(child, tag);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** A PDF of filled HTML. */
export function layoutHtml(html: string): { pdf: Buffer; pages: number } {
  const root = parseHtml(html);
  const body = find(root, "body") ?? root;
  const landscape = (body.attrs["orientation"] ?? "").toLowerCase() === "landscape";
  const [w, h] = (body.attrs["size"] ?? "").toLowerCase() === "letter" ? [612, 792] : [595.28, 841.89];
  const title = find(root, "title");
  const titleText = title === undefined ? undefined : runsOf(title, false, false).map((r) => r.text).join("").trim() || undefined;
  const layout = new Layout(landscape ? h : w, landscape ? w : h, find(body, "header"), find(body, "footer"), titleText);
  layout.blocks(body, "left");
  layout.finish();
  return { pdf: layout.pdf.toBuffer(), pages: layout.pdf.pages.length };
}

// ----------------------------------------------------------------------------------- data

/** The XML data of a form as nodes: the root node is the element under `<Form>` (or the document element). */
export function formData(xml: string): FormDataNode {
  const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: true, parseTagValue: false, trimValues: false, processEntities: true });
  const toNodes = (items: unknown[]): FormDataNode[] => {
    const nodes: FormDataNode[] = [];
    for (const item of items as Array<Record<string, unknown>>) {
      for (const [name, value] of Object.entries(item)) {
        if (name === "#text" || name.startsWith("?") || name === ":@") continue;
        const content = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
        const text = content.map((c) => (typeof c["#text"] === "string" || typeof c["#text"] === "number" ? String(c["#text"]) : "")).join("");
        nodes.push({ name, text, children: toNodes(content) });
      }
    }
    return nodes;
  };
  const top = toNodes(parser.parse(xml) as unknown[]);
  const document = top[0] ?? { name: "Form", text: "", children: [] };
  const only = document.children[0];
  return document.name === "Form" && document.children.length === 1 && only !== undefined ? only : document;
}

/** A PDF of an HTML template of the application and the XML data of the form. */
export function renderHtmlForm(template: string, xml: string): { pdf: Buffer; pages: number } {
  return layoutHtml(expandFormTemplate(template, formData(xml)));
}
