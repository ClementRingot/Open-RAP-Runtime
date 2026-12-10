/**
 * Software components of a workspace (decision D159, step 1): the sources of other projects of
 * the workspace a project reads, declared in its `rapt/config.json`
 * (`"components": [{ "name": "core", "source": "../core" }]`).
 *
 * Their views, tables and types are loaded read-only, so that the CDS views of the project can be
 * resolved against them; they are never generated into the application, never written by
 * `rapt abapgit`. Only the objects a component releases may be used by the project (CMP001): the
 * API state C1 of ADT, in the abapGit files of the component (`.apis.xml`, step 4, api-state.ts),
 * or, for an object without one, the list `"released": ["ZBOB_I_RESERVATION"]` of its own
 * `rapt/config.json`.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { apiStates } from "./api-state.js";
import type { ProjectIssue, SourceFile } from "./project.js";

export const COMPONENT_CONFIG = "rapt/config.json";

/** The folder of the objects of a component in the paths of the diagnostics. */
export function componentFolder(name: string): string {
  return `<component:${name}>`;
}

/** Whether a path of the diagnostics is the one of an object of a component. */
export function isComponentPath(file: string | undefined): boolean {
  return file?.startsWith("<component:") === true;
}

/** A component the project declares. */
export interface ComponentInfo {
  name: string;
  /** Absolute folder of its sources. */
  root: string;
  /** The objects it releases (C1), upper case. */
  released: Set<string>;
  /** The released objects that are deprecated (C1, DEPRECATED), upper case. */
  deprecated?: Set<string>;
  /** D160: the fingerprint of the release of its sources the project is built on (releaseFingerprint). */
  fingerprint?: string;
}

/**
 * The object types of a component the project may use: views, tables and types; and, for its
 * business objects behind a released BO interface (D160), their behavior definitions, classes,
 * messages and authorization objects. Never its services nor its UI.
 */
export const COMPONENT_TYPES = new Set(["DDLS", "TABL", "DTEL", "DOMA", "DRTY", "BDEF", "CLAS", "INTF", "MSAG", "SUSO"]);

/**
 * D160, step 4: the objects of a component its business objects use when they save, read for the
 * components whose business objects the project runs: change document objects, event bindings,
 * application job catalog entries and templates, e-mail templates.
 */
export const COMPONENT_SAVE_TYPES = new Set(["CHDO", "EVTB", "SAJC", "SAJT", "SMTG"]);

/** The settings of a project that are part of its release (D160): releases, authorizations, number ranges. */
const RELEASE_SETTINGS = [COMPONENT_CONFIG, "rapt/authorizations.json", "rapt/number-ranges.json"];

/**
 * D160, step 4: the fingerprint of the release of a project, the SHA-256 of what the projects that
 * run its business objects read of it: its objects of the types of the components, their API
 * states, and its settings. The project writes it in its schema (rapt_release), the projects
 * built on its sources check it: a component started from other sources than those an application
 * was built on is found at the start of the application and at its first EML on the component.
 */
export function releaseFingerprint(root: string, files: readonly SourceFile[]): string {
  const hash = createHash("sha256");
  const order = (f: SourceFile): string => `${f.path}\0${f.type}\0${f.fileName}`;
  const own = files.filter((f) => f.standard !== true && f.component === undefined && (COMPONENT_TYPES.has(f.type) || COMPONENT_SAVE_TYPES.has(f.type) || f.type === "APIS"));
  for (const file of own.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))) {
    hash.update(`${file.type}\0${file.path}\0${file.fileName}\0${file.content}\0`);
  }
  for (const setting of RELEASE_SETTINGS) {
    const file = path.join(root, setting);
    if (existsSync(file)) {
      hash.update(`${setting}\0${readFileSync(file, "utf8")}\0`);
    }
  }
  return hash.digest("hex");
}

/** The object types a release (C1) applies to: CDS entities, CDS types, BO interfaces and authorization objects (D160). */
const RELEASABLE_TYPES = new Set(["DDLS", "DRTY", "BDEF", "SUSO"]);

const NAME = /^[a-z][a-z0-9_]{0,29}$/;

function readJson(file: string): { json?: unknown; error?: string } {
  try {
    return { json: JSON.parse(readFileSync(file, "utf8")) as unknown };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The `released` list of a component (its rapt/config.json), upper case. */
export function releasedObjects(root: string, issues: ProjectIssue[], at: string): Set<string> {
  const released = new Set<string>();
  const file = path.join(root, COMPONENT_CONFIG);
  if (!existsSync(file)) {
    return released;
  }
  const { json } = readJson(file);
  const list = isObject(json) ? json["released"] : undefined;
  if (list === undefined) {
    return released;
  }
  if (!Array.isArray(list) || list.some((n) => typeof n !== "string" || n === "")) {
    issues.push({ severity: "error", code: "CMP002", message: `${at}: released must be a list of object names`, file: COMPONENT_CONFIG, line: 1, column: 1 });
    return released;
  }
  for (const name of list as string[]) {
    released.add(name.toUpperCase());
  }
  return released;
}

/**
 * The components `rapt/config.json` of the project declares (an error per declaration that cannot
 * be used, CMP002). Their own components are not loaded: a project reads the components it names.
 */
export function declaredComponents(root: string, issues: ProjectIssue[]): ComponentInfo[] {
  const file = path.join(root, COMPONENT_CONFIG);
  if (!existsSync(file)) {
    return [];
  }
  const { json } = readJson(file);
  const value = isObject(json) ? json["components"] : undefined;
  if (value === undefined) {
    return [];
  }
  const error = (message: string): void => {
    issues.push({ severity: "error", code: "CMP002", message: `${COMPONENT_CONFIG}: ${message}`, file: COMPONENT_CONFIG, line: 1, column: 1 });
  };
  if (!Array.isArray(value)) {
    error('components must be a list, for example [{ "name": "core", "source": "../core" }]');
    return [];
  }
  const result: ComponentInfo[] = [];
  for (const [index, entry] of value.entries()) {
    const name = isObject(entry) ? entry["name"] : undefined;
    const source = isObject(entry) ? entry["source"] : undefined;
    if (typeof name !== "string" || !NAME.test(name)) {
      error(`components[${index}].name must be a name in lower case (letters, digits, _), for example "core"`);
      continue;
    }
    if (result.some((c) => c.name === name)) {
      error(`the component ${name} is declared twice`);
      continue;
    }
    if (typeof source !== "string" || source === "") {
      error(`components[${index}].source must be the folder of the component, for example "../${name}"`);
      continue;
    }
    const componentRoot = path.resolve(root, source);
    if (!existsSync(componentRoot) || !statSync(componentRoot).isDirectory()) {
      error(`the folder ${source} of the component ${name} does not exist`);
      continue;
    }
    if (componentRoot === path.resolve(root)) {
      error(`the component ${name} is the project itself`);
      continue;
    }
    result.push({ name, root: componentRoot, released: releasedObjects(componentRoot, issues, `the component ${name}`) });
  }
  return result;
}

/**
 * The files of a component the project may read, renamed into the folder `<component:name>`:
 * the views, tables and types (COMPONENT_TYPES) and the objects its business objects save with
 * (COMPONENT_SAVE_TYPES, D160), not its standard objects (the project adds those it needs
 * itself). An object the project defines too is an error (CMP003), and left out.
 */
export function componentFiles(component: ComponentInfo, files: SourceFile[], own: SourceFile[], issues: ProjectIssue[]): SourceFile[] {
  // step 4: the API states of its abapGit files; the list of its rapt/config.json for the others
  const states = apiStates(files, new Set(files.filter((f) => RELEASABLE_TYPES.has(f.type)).map((f) => f.name)), issues, componentFolder(component.name));
  component.released = new Set([...[...component.released].filter((name) => !states.stated.has(name)), ...states.released]);
  component.deprecated = states.deprecated;
  const defined = new Map(own.map((f) => [`${f.type}:${f.name}`, f]));
  const reported = new Set<string>();
  const result: SourceFile[] = [];
  for (const file of files) {
    if (file.standard === true || !(COMPONENT_TYPES.has(file.type) || COMPONENT_SAVE_TYPES.has(file.type))) {
      continue;
    }
    const clash = defined.get(`${file.type}:${file.name}`);
    if (clash !== undefined) {
      if (!reported.has(file.name)) {
        reported.add(file.name);
        issues.push({ severity: "error", code: "CMP003", message: `${file.name} is defined by the project and by the component ${component.name}`, file: clash.path, line: 1, column: 1 });
      }
      continue;
    }
    result.push({
      ...file,
      path: `${componentFolder(component.name)}/${file.path}`,
      component: component.name,
      ...(RELEASABLE_TYPES.has(file.type) && component.released.has(file.name) ? { released: true as const } : {}),
      ...(RELEASABLE_TYPES.has(file.type) && component.deprecated?.has(file.name) === true ? { deprecated: true as const } : {}),
    });
  }
  return result;
}

/** A use of an object of a component in a source of the project. */
export interface ComponentUse {
  /** The object, upper case. */
  name: string;
  component: string;
  released: boolean;
  /** Released, but deprecated (C1, DEPRECATED). */
  deprecated: boolean;
  file: string;
  line: number;
  column: number;
}

/** The object types of the project whose sources may name an object of a component. */
const USING_TYPES = new Set(["DDLS", "DDLX", "DCLS", "BDEF", "SRVD", "CLAS", "INTF"]);

/** The source with its comments blanked out, positions kept: the CDS line and block comments, the ABAP star lines and double quotes. */
function withoutComments(file: SourceFile): string {
  const blank = (text: string): string => text.replace(/[^\n]/g, " ");
  if (file.type === "CLAS" || file.type === "INTF") {
    return file.content.replace(/^\*[^\n]*/gm, blank).replace(/"[^\n]*/g, blank);
  }
  return file.content.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, blank);
}

/**
 * The objects of the components the sources of the project name (an identifier equal to the name
 * of one of their objects, outside comments), with their position.
 */
export function componentUses(files: SourceFile[]): ComponentUse[] {
  const objects = new Map<string, SourceFile>();
  for (const file of files) {
    if (file.component !== undefined && (!objects.has(file.name) || (file.released === true && objects.get(file.name)?.released !== true))) {
      objects.set(file.name, file);
    }
  }
  if (objects.size === 0) {
    return [];
  }
  const uses: ComponentUse[] = [];
  for (const file of files) {
    if (file.component !== undefined || file.standard === true || !USING_TYPES.has(file.type) || file.extension === "xml") {
      continue;
    }
    const text = withoutComments(file);
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "\n") starts.push(i + 1);
    }
    for (const match of text.matchAll(/[A-Za-z_/][A-Za-z0-9_/]*/g)) {
      const object = objects.get(match[0].toUpperCase());
      if (object === undefined) {
        continue;
      }
      const offset = match.index ?? 0;
      let line = 0;
      while (line + 1 < starts.length && (starts[line + 1] as number) <= offset) line++;
      uses.push({ name: object.name, component: object.component as string, released: object.released === true, deprecated: object.deprecated === true, file: file.path, line: line + 1, column: offset - (starts[line] as number) + 1 });
    }
  }
  return uses;
}
