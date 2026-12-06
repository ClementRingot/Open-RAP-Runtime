/**
 * E-mail templates (decision D136): `<name>.smtg.xml`, the abapGit serialization of an SMTG. A
 * template names a CDS view; its subject, HTML and plain text, by language, have placeholders
 * `{{Element}}`: elements of that view, whose values cl_smtg_email_templ_renderer reads with the
 * keys it is given.
 */

import { same, type EntityModel, type MailTemplateContentModel, type MailTemplateModel } from "@open-rap/model";
import { readSmtgXml } from "../ddic/xml.js";
import type { Diagnostics } from "../diagnostics.js";
import type { Project, SourceFile } from "../input/project.js";

/** `{{ Element }}`: the placeholders of a template. */
export const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

const ISO_LANGUAGES: Record<string, string> = { EN: "E", DE: "D", FR: "F", ES: "S", IT: "I", PT: "P", NL: "N", JA: "J", ZH: "1", RU: "R", PL: "L", CS: "C", DA: "K", FI: "U", SV: "V", TR: "T", KO: "3" };

/** The one-character ABAP language of a key of the XML (`E`, or the ISO code `EN`). */
function abapLanguage(language: string): string {
  const upper = language.trim().toUpperCase();
  return upper.length === 2 ? (ISO_LANGUAGES[upper] ?? upper) : upper || "E";
}

/** The line of the first occurrence of a text in a file, for the diagnostics. */
function lineOf(file: SourceFile, text: string): number {
  const index = file.content.indexOf(text);
  return index < 0 ? 1 : file.content.slice(0, index).split("\n").length;
}

/**
 * The e-mail templates of the project, checked against their CDS views: `resolve` gives the entity
 * of a name (the views of the templates join the model).
 */
export function loadMailTemplates(project: Project, resolve: (name: string) => EntityModel | undefined, diagnostics: Diagnostics): MailTemplateModel[] {
  const templates: MailTemplateModel[] = [];
  for (const file of project.files.filter((f) => f.type === "SMTG" && f.extension === "xml")) {
    let read: ReturnType<typeof readSmtgXml>;
    try {
      read = readSmtgXml(file.content);
    } catch (error) {
      diagnostics.error("SMTG001", `${file.name}: unreadable e-mail template (${(error as Error).message})`, { file: file.path, line: 1 });
      continue;
    }
    if (read === undefined || read.cdsView === "") {
      diagnostics.error("SMTG001", `${file.name}: ${read === undefined ? "unreadable e-mail template (no SMTG)" : "the e-mail template has no CDS view (HEADER-CDS_VIEW)"}`, { file: file.path, line: 1 });
      continue;
    }
    const at = { file: file.path, line: lineOf(file, read.cdsView), column: 1 };
    const contents: MailTemplateContentModel[] = read.contents
      .filter((c) => c.subject !== "" || c.html.trim() !== "" || c.text.trim() !== "")
      .map((c) => ({ language: abapLanguage(c.language), subject: c.subject, html: c.html.trim(), text: c.text.trim() }));
    if (contents.length === 0) {
      diagnostics.error("SMTG001", `${file.name}: the e-mail template has no content (CONTENT: subject, BODY_HTML, BODY_TEXT)`, at);
      continue;
    }
    const view = resolve(read.cdsView);
    if (view === undefined) {
      diagnostics.error("SMTG002", `${file.name}: unknown CDS view ${read.cdsView}`, at);
      continue;
    }
    let ok = true;
    for (const content of contents) {
      for (const text of [content.subject, content.html, content.text]) {
        for (const match of text.matchAll(PLACEHOLDER)) {
          const element = match[1] ?? "";
          const field = view.fields.find((f) => same(f.name, element));
          if (field === undefined) {
            diagnostics.error("SMTG003", `${file.name}: the placeholder {{${element}}} is not an element of ${view.name}`, { file: file.path, line: lineOf(file, match[0]), column: 1 });
            ok = false;
          }
        }
      }
    }
    if (!ok) {
      continue;
    }
    // the placeholders by their names in the view
    const canonical = (text: string): string => text.replace(PLACEHOLDER, (_, element: string) => `{{${view.fields.find((f) => same(f.name, element))?.name ?? element}}}`);
    templates.push({
      name: (read.name || file.name).toUpperCase(),
      cdsView: view.name,
      ...(read.description === undefined ? {} : { description: read.description }),
      ...(read.plainTextFromHtml ? { plainTextFromHtml: true } : {}),
      contents: contents.map((c) => ({ language: c.language, subject: canonical(c.subject), html: canonical(c.html), text: canonical(c.text) })),
      src: at,
    });
  }
  return templates;
}
