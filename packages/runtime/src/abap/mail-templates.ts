/**
 * E-mail templates (decision D136): cl_smtg_email_templ_renderer reads the row of the CDS view of
 * the template whose elements have the values of the keys (in the ABAP SQL schema, the values as
 * the ABAP code sees them) and puts its values in the placeholders `{{Element}}` of the subject,
 * the HTML (escaped) and the plain text of the template in the language asked, else in the first
 * language of the template. Dates are written YYYY-MM-DD, times HH:MM:SS, time stamps
 * YYYY-MM-DD HH:MM:SS (UTC).
 */

import { sql } from "kysely";
import { findEntity, isUuid, same, type AbapType, type FieldModel, type MailTemplateModel } from "@open-rap/model";
import type { RapRuntime } from "../rap/runtime.js";
import { abapString, component, rowsOf, type AbapData } from "./convert.js";
import { abapSqlSchema } from "../db/abap-schema.js";

type Input = Record<string, AbapData> | undefined;

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The text of a value of the ABAP SQL schema in a mail. */
export function mailValue(value: unknown, type: AbapType): string {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value).trimEnd();
  switch (type.kind) {
    case "dats":
      return /^\d{8}$/.test(text) ? (text === "00000000" ? "" : `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`) : text;
    case "tims":
      return /^\d{6}$/.test(text) ? `${text.slice(0, 2)}:${text.slice(2, 4)}:${text.slice(4, 6)}` : text;
    case "timestamp":
    case "timestampl": {
      const digits = text.split(".")[0] ?? "";
      if (/^0*$/.test(digits)) return "";
      const s = digits.padStart(14, "0");
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}`;
    }
    case "utclong":
      return text.replace("T", " ").replace(/\.\d+$/, "");
    default:
      return text;
  }
}

/** The text of a template with the values of a row: HTML-escaped for the HTML body. */
export function fillPlaceholders(text: string, fields: readonly FieldModel[], row: Record<string, unknown>, html: boolean): string {
  return text.replace(PLACEHOLDER, (_, element: string) => {
    const field = fields.find((f) => same(f.name, element));
    const value = field === undefined ? "" : mailValue(row[field.name.toLowerCase()], field.type);
    return html ? value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c) : value;
  });
}

/** A plain text made from an HTML body: line breaks for the blocks, no tags, entities decoded. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|h[1-6]|li|tr|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function installMailTemplates(kernel: AbapData, runtime: RapRuntime): void {
  const model = runtime.model;
  const templateOf = (name: string): MailTemplateModel | undefined => (model.mailTemplates ?? []).find((t) => t.name === name.trim().toUpperCase());

  kernel.smtg_check = async (input: Input): Promise<void> => {
    const name = abapString(input?.["template"]);
    if (templateOf(name) === undefined) {
      input?.["error"]?.set(`the e-mail template ${name.trim()} does not exist`);
    }
  };

  kernel.smtg_render = async (input: Input): Promise<void> => {
    const fail = (text: string): void => {
      input?.["error"]?.set(text);
    };
    const template = templateOf(abapString(input?.["template"]));
    const entity = template === undefined ? undefined : findEntity(model, template.cdsView);
    if (template === undefined || entity === undefined) {
      fail(`the e-mail template ${abapString(input?.["template"]).trim()} does not exist`);
      return;
    }
    const language = abapString(input?.["language"]).trim().toUpperCase();
    const content = template.contents.find((c) => c.language === language) ?? template.contents[0];
    if (content === undefined) {
      fail(`the e-mail template ${template.name} has no content`);
      return;
    }
    const conditions = [];
    for (const row of rowsOf(input?.["keys"])) {
      const name = abapString(component(row, "name")).trim();
      const field = entity.fields.find((f) => same(f.name, name));
      if (field === undefined) {
        fail(`${name} is not an element of the CDS view ${entity.name} of the e-mail template ${template.name}`);
        return;
      }
      let value = abapString(component(row, "value")).trim();
      if (isUuid(field.type)) {
        value = value.replace(/-/g, "").toUpperCase();
      }
      conditions.push(sql`${sql.id(field.name.toLowerCase())}::text = ${value}`);
    }
    if (conditions.length === 0) {
      fail(`the keys of the data of the e-mail template ${template.name} are missing (it_data_key)`);
      return;
    }
    const { rows } = await sql<Record<string, unknown>>`SELECT * FROM ${sql.id(abapSqlSchema(), entity.name.toLowerCase())} WHERE ${sql.join(conditions, sql` AND `)} LIMIT 1`.execute(runtime.context().tx.db);
    const data = rows[0];
    if (data === undefined) {
      fail(`the CDS view ${entity.name} has no data for the keys of the e-mail template ${template.name}`);
      return;
    }
    const html = fillPlaceholders(content.html, entity.fields, data, true);
    let text = fillPlaceholders(content.text, entity.fields, data, false);
    if (text === "" && html !== "" && template.plainTextFromHtml === true) {
      text = htmlToText(html);
    }
    input?.["subject"]?.set(fillPlaceholders(content.subject, entity.fields, data, false));
    input?.["body_html"]?.set(html);
    input?.["body_text"]?.set(text);
  };
}
