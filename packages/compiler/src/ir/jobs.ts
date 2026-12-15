/**
 * Application jobs (decision D135): the job catalog entries (`<name>.sajc.json`) and the job
 * templates (`<name>.sajt.json`) of abap-file-formats. A catalog entry names the class that runs
 * the job: IF_APJ_RT_RUN (its public attributes are the parameters), or the older pair
 * IF_APJ_DT_EXEC_OBJECT and IF_APJ_RT_EXEC_OBJECT (selnames). A template gives the values of the
 * parameters of a catalog entry.
 */

import * as abaplint from "@abaplint/core";
import type { JobCatalogModel, JobParameterModel, JobTemplateModel, JobValueRangeModel } from "@open-rap/model";
import type { Diagnostics } from "../diagnostics.js";
import type { Project, SourceFile } from "../input/project.js";

type Json = Record<string, unknown>;

const OPTIONS: Record<string, string> = {
  equals: "EQ",
  notequals: "NE",
  between: "BT",
  notbetween: "NB",
  containspattern: "CP",
  notcontainspattern: "NP",
  greaterthan: "GT",
  greaterequal: "GE",
  greaterthanorequal: "GE",
  lessthan: "LT",
  lessequal: "LE",
  lessthanorequal: "LE",
};

const CODES = new Set(["EQ", "NE", "BT", "NB", "CP", "NP", "GT", "GE", "LT", "LE"]);

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
const object = (value: unknown): Json => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const array = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);

function readJson(file: SourceFile, code: string, what: string, diagnostics: Diagnostics): Json | undefined {
  try {
    return object(JSON.parse(file.content));
  } catch (error) {
    diagnostics.error(code, `${file.name}: unreadable ${what} (${(error as Error).message})`, { file: file.path, line: 1 });
    return undefined;
  }
}

/** The line of the first occurrence of `"name": "value"` in a JSON file, for the diagnostics. */
function lineOf(file: SourceFile, value: string): number {
  const index = file.content.search(new RegExp(`"${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "i"));
  return index < 0 ? 1 : file.content.slice(0, index).split("\n").length;
}

/** `run` or `legacy`, from the interfaces of the class; a text when the class cannot run a job. */
function classKind(registry: abaplint.Registry, className: string): { kind: "run" | "legacy"; attributes: Set<string> } | string {
  const clas = registry.getObject("CLAS", className.toUpperCase());
  if (!(clas instanceof abaplint.Objects.Class)) {
    return `the class ${className} is not in the sources`;
  }
  const definition = clas.getClassDefinition();
  const interfaces = new Set((definition?.interfaces ?? []).map((i) => i.name.toUpperCase()));
  if (interfaces.has("IF_APJ_RT_RUN")) {
    const attributes = new Set((definition?.attributes ?? []).filter((a) => a.visibility === abaplint.Visibility.Public && String(a.level) !== "constant").map((a) => a.name.toUpperCase()));
    return { kind: "run", attributes };
  }
  if (interfaces.has("IF_APJ_RT_EXEC_OBJECT")) {
    return { kind: "legacy", attributes: new Set() };
  }
  return `the class ${className} implements neither IF_APJ_RT_RUN nor IF_APJ_RT_EXEC_OBJECT`;
}

/** The job catalog entries of the project. */
export function loadJobCatalogs(project: Project, registry: abaplint.Registry, diagnostics: Diagnostics): JobCatalogModel[] {
  const catalogs: JobCatalogModel[] = [];
  for (const file of project.files.filter((f) => f.type === "SAJC" && f.extension === "json")) {
    const json = readJson(file, "SAJC001", "job catalog entry", diagnostics);
    if (json === undefined) {
      continue;
    }
    const className = text(object(json["generalInformation"])["className"]);
    if (className === "") {
      diagnostics.error("SAJC001", `${file.name}: the job catalog entry has no class (generalInformation.className)`, { file: file.path, line: 1 });
      continue;
    }
    const at = { file: file.path, line: lineOf(file, className), column: 1 };
    const kind = classKind(registry, className);
    if (typeof kind === "string") {
      diagnostics.error("SAJC002", `${file.name}: ${kind}`, at);
      continue;
    }
    const parameters: JobParameterModel[] = [];
    for (const parameter of array(json["parameters"])) {
      const name = text(parameter["name"]).toUpperCase();
      if (name === "") {
        continue;
      }
      if (kind.kind === "run" && !kind.attributes.has(name)) {
        diagnostics.error("SAJC003", `${file.name}: the parameter ${name} is not a public attribute of the class ${className.toUpperCase()}`, { file: file.path, line: lineOf(file, name), column: 1 });
        continue;
      }
      if (kind.kind === "legacy" && name.length > 8) {
        diagnostics.error("SAJC003", `${file.name}: the parameter ${name} is longer than 8 characters (a selname of IF_APJ_DT_EXEC_OBJECT)`, { file: file.path, line: lineOf(file, name), column: 1 });
        continue;
      }
      const title = text(parameter["title"]);
      parameters.push({
        name,
        ...(title === "" ? {} : { title }),
        ...(parameter["mandatory"] === true ? { mandatory: true } : {}),
        ...(parameter["hidden"] === true ? { hidden: true } : {}),
        ...(parameter["readOnly"] === true ? { readOnly: true } : {}),
      });
    }
    const description = text(object(json["header"])["description"]);
    catalogs.push({ name: file.name.toUpperCase(), className: className.toUpperCase(), kind: kind.kind, ...(description === "" ? {} : { text: description }), parameters, src: at, ...(file.component === undefined ? {} : { component: file.component }) });
  }
  return catalogs;
}

/** The value range of a template (`sign`: include or exclude; `option`: equals, between…). */
function valueRange(range: Json): JobValueRangeModel | string {
  const sign = text(range["sign"]).toLowerCase();
  const option = text(range["option"]);
  const code = OPTIONS[option.toLowerCase()] ?? (CODES.has(option.toUpperCase()) ? option.toUpperCase() : undefined);
  if (code === undefined) {
    return `unknown option ${option || "(none)"}`;
  }
  if (!["", "include", "exclude", "i", "e"].includes(sign)) {
    return `unknown sign ${sign}`;
  }
  return { sign: sign.startsWith("e") ? "E" : "I", option: code, low: text(range["low"]), high: text(range["high"]) };
}

/** The job templates of the project, checked against the catalog entries. */
export function loadJobTemplates(project: Project, catalogs: readonly JobCatalogModel[], diagnostics: Diagnostics): JobTemplateModel[] {
  const templates: JobTemplateModel[] = [];
  for (const file of project.files.filter((f) => f.type === "SAJT" && f.extension === "json")) {
    const json = readJson(file, "SAJT001", "job template", diagnostics);
    if (json === undefined) {
      continue;
    }
    const catalogName = text(object(json["generalInformation"])["catalogName"]).toUpperCase();
    const at = { file: file.path, line: catalogName === "" ? 1 : lineOf(file, catalogName), column: 1 };
    const catalog = catalogs.find((c) => c.name === catalogName);
    if (catalog === undefined) {
      diagnostics.error("SAJT002", `${file.name}: ${catalogName === "" ? "the job template has no catalog entry (generalInformation.catalogName)" : `unknown job catalog entry ${catalogName}`}`, at);
      continue;
    }
    const parameters: JobTemplateModel["parameters"] = [];
    const values = object(json["parameters"]);
    const add = (name: string, ranges: JobValueRangeModel[]): void => {
      if (!catalog.parameters.some((p) => p.name === name)) {
        diagnostics.error("SAJT003", `${file.name}: the job catalog entry ${catalog.name} has no parameter ${name}`, { file: file.path, line: lineOf(file, name), column: 1 });
        return;
      }
      const existing = parameters.find((p) => p.name === name);
      if (existing === undefined) {
        parameters.push({ name, ranges });
      } else {
        existing.ranges.push(...ranges);
      }
    };
    for (const single of array(values["singleValueParameters"])) {
      add(text(single["name"]).toUpperCase(), [{ sign: "I", option: "EQ", low: text(single["value"]), high: "" }]);
    }
    for (const ranged of array(values["valueRangesParameters"])) {
      const name = text(ranged["name"]).toUpperCase();
      const ranges: JobValueRangeModel[] = [];
      for (const range of array(ranged["valueRanges"])) {
        const read = valueRange(range);
        if (typeof read === "string") {
          diagnostics.error("SAJT003", `${file.name}: ${name}: ${read}`, { file: file.path, line: lineOf(file, name), column: 1 });
          continue;
        }
        ranges.push(read);
      }
      add(name, ranges);
    }
    const description = text(object(json["header"])["description"]);
    templates.push({ name: file.name.toUpperCase(), catalog: catalog.name, ...(description === "" ? {} : { text: description }), parameters, src: at, ...(file.component === undefined ? {} : { component: file.component }) });
  }
  return templates;
}
