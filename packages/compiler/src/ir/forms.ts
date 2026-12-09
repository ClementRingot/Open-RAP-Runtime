/**
 * Print forms (decision D145).
 *
 * - The RAP data services for print forms (cl_fp_fdp_services) read the data of a service
 *   definition that needs no binding: the service definitions of the sources other than the one
 *   the application serves are form data providers, their exposed entities join the model (their
 *   SQL views are read by the kernel).
 * - A form is the folder `forms/<NAME>/` of the project, as a form object of ABAP Cloud (its data
 *   provider and its layout): `form.json` (`dataProvider`, `fontEmbed`, `dataOptimized`) and
 *   its layout, `layout.xdp` (Adobe LiveCycle Designer, rendered by the Adobe Document Services)
 *   or, in the enhanced mode, `layout.html` (a template of the application, rendered by it).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { checkFormTemplate, getString, same, type EntityModel, type FormDataProviderModel, type FormModel, type ProjectMode } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import { filesOfType, type Project } from "../input/project.js";
import { parseSrvd } from "../srvd/parser.js";

/** The folder of the print forms in a project. */
export const FORMS_FOLDER = "forms";

const FORM_NAME = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;

/**
 * The service definitions other than the served one, as form data providers, with the entities
 * they need (`resolve` gives the entity of a name). A service definition one of whose entities is
 * not in the sources (that of a service consumption model, for example) is left out.
 */
export function loadFormDataProviders(project: Project, served: string, resolve: (name: string) => EntityModel | undefined): FormDataProviderModel[] {
  const providers: FormDataProviderModel[] = [];
  for (const file of filesOfType(project, "SRVD").filter((f) => f.extension === "srvdsrv")) {
    const ast = parseSrvd(file.content).ast;
    if (ast === undefined || same(ast.name, served) || ast.exposes.length === 0) {
      continue;
    }
    const entitySets: FormDataProviderModel["entitySets"] = [];
    for (const expose of ast.exposes) {
      const entity = resolve(expose.entity);
      if (entity === undefined || entity.kind === "abstract" || entity.kind === "custom") {
        entitySets.length = 0;
        break;
      }
      entitySets.push({ name: expose.alias ?? entity.name, entity: entity.name });
    }
    if (entitySets.length === 0) {
      continue;
    }
    const leading = getString(ast.annotations, "ObjectModel.leadingEntity.name");
    const leadingEntity = leading === undefined ? undefined : resolve(leading)?.name;
    providers.push({ name: ast.name.toUpperCase(), ...(leadingEntity === undefined ? {} : { leadingEntity }), entitySets });
  }
  return providers.sort((a, b) => a.name.localeCompare(b.name));
}

/** The line and column of an offset of a text. */
function position(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length, column: (before[before.length - 1]?.length ?? 0) + 1 };
}

/**
 * The forms of the project (FORM001 to FORM004): `dataProviders` are the names of the service
 * definitions a form can read (the served one and the form data providers).
 */
export function loadForms(project: Project, mode: ProjectMode | undefined, dataProviders: readonly string[], diagnostics: Diagnostics): FormModel[] {
  const folder = path.join(project.root, FORMS_FOLDER);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    return [];
  }
  const forms: FormModel[] = [];
  for (const name of readdirSync(folder).sort()) {
    const dir = path.join(folder, name);
    if (name.startsWith(".") || !statSync(dir).isDirectory()) {
      continue;
    }
    const relative = `${FORMS_FOLDER}/${name}`;
    if (!FORM_NAME.test(name)) {
      diagnostics.error("FORM001", `${relative}: the folder of a form is named as the form: a letter, then letters, digits and _ (30 at most)`, { file: relative, line: 1 });
      continue;
    }
    const form: FormModel = { name: name.toUpperCase(), layoutKind: "xdp", layout: "" };
    const settingsFile = path.join(dir, "form.json");
    if (existsSync(settingsFile)) {
      const at = { file: `${relative}/form.json`, line: 1 };
      let settings: Record<string, unknown>;
      try {
        settings = JSON.parse(readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
      } catch (error) {
        diagnostics.error("FORM001", `form.json is not valid JSON: ${(error as Error).message}`, at);
        continue;
      }
      const unknown = Object.keys(settings).filter((k) => !["dataProvider", "fontEmbed", "dataOptimized", "$schema"].includes(k));
      if (unknown.length > 0) {
        diagnostics.warning("FORM001", `form.json: ${unknown.join(", ")} unknown (dataProvider, fontEmbed, dataOptimized)`, at);
      }
      const provider = settings["dataProvider"];
      if (provider !== undefined) {
        if (typeof provider !== "string" || !dataProviders.some((p) => same(p, provider))) {
          diagnostics.error("FORM002", `form.json: the data provider ${JSON.stringify(provider)} is not a service definition of the sources (${dataProviders.join(", ")})`, at);
          continue;
        }
        form.dataProvider = provider.toUpperCase();
      }
      if (settings["fontEmbed"] === true) form.fontEmbed = true;
      if (settings["dataOptimized"] === true) form.dataOptimized = true;
    }
    const xdp = path.join(dir, "layout.xdp");
    const html = path.join(dir, "layout.html");
    if (existsSync(xdp) && existsSync(html)) {
      diagnostics.error("FORM001", `${relative}: a form has one layout, layout.xdp or layout.html`, { file: relative, line: 1 });
      continue;
    }
    if (existsSync(xdp)) {
      form.layout = readFileSync(xdp, "utf8");
      if (!/<xdp:xdp\b/.test(form.layout)) {
        diagnostics.error("FORM001", `${relative}/layout.xdp is not an XDP template (no <xdp:xdp> element): save it in Adobe LiveCycle Designer as an XDP form`, { file: `${relative}/layout.xdp`, line: 1 });
        continue;
      }
    } else if (existsSync(html)) {
      const at = { file: `${relative}/layout.html`, line: 1 };
      if (mode !== "enhanced") {
        diagnostics.error("FORM003", `${relative}/layout.html: a form template of the application is of the enhanced mode ("mode": "enhanced" in rapt/config.json); in the standard mode, a form has an XDP layout rendered by the Adobe Document Services, as on SAP`, at);
        continue;
      }
      form.layoutKind = "html";
      form.layout = readFileSync(html, "utf8");
      const errors = checkFormTemplate(form.layout);
      if (errors.length > 0) {
        for (const error of errors) {
          diagnostics.error("FORM004", `layout.html: ${error.message}`, { file: at.file, ...position(form.layout, error.offset) });
        }
        continue;
      }
    } else {
      diagnostics.error("FORM001", `${relative}: no layout, layout.xdp (Adobe LiveCycle Designer)${mode === "enhanced" ? " or layout.html (a template of the application)" : ""}`, { file: relative, line: 1 });
      continue;
    }
    forms.push(form);
  }
  return forms;
}
