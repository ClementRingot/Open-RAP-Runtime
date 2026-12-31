/**
 * The rapt command line seen from the extension, without the VS Code API (unit-tested): where
 * a project is, where the CLI is, how to run it and how to read its JSON output (`--json`).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export type Severity = "error" | "warning" | "info";

export interface RaptDiagnostic {
  severity: Severity;
  code: string;
  message: string;
  /** Relative to the project root, with forward slashes. */
  file?: string;
  /** Absolute path (`--json`). */
  path?: string;
  /** 1-based. */
  line?: number;
  /** 1-based. */
  column?: number;
}

export type Counts = Record<Severity, number>;

/** Result of `rapt check --json` and `rapt build --json`. */
export interface RaptResult {
  command: string;
  ok: boolean;
  root: string;
  out?: string;
  files?: number;
  counts: Counts;
  diagnostics: RaptDiagnostic[];
}

/** Result of `rapt new --json`. */
export interface NewResult {
  command: "new";
  ok: boolean;
  root: string;
  written: string[];
  error?: string;
  /** The application added to the launchpad of the workspace (D69). */
  launchpad?: LaunchpadAddResult;
}

/** Result of `rapt launchpad add --json`, and the `launchpad` of `rapt new` and `rapt floorplan` (D69). */
export interface LaunchpadAddResult {
  file: string;
  created: boolean;
  added: boolean;
  app?: { id: string; source: string; url: string };
  /** The project is an OData V4 - Web API, never in the launchpad (D76). */
  webApi?: boolean;
  error?: string;
}

/** Result of `rapt launchpad --json`: the launchpad and the applications built with it. */
export interface LaunchpadResult extends RaptResult {
  file: string;
  apps: Array<{ id: string; source: string; out: string }>;
}

export const LAUNCHPAD_FILE = "launchpad.json";

/**
 * The launchpad of the VS Code workspace, a single one for all its applications (D69): next to
 * the saved .code-workspace file, else in the first workspace folder.
 */
export function workspaceLaunchpad(folders: string[], workspaceFile?: string): string | undefined {
  if (workspaceFile !== undefined) return path.join(path.dirname(workspaceFile), LAUNCHPAD_FILE);
  return folders[0] === undefined ? undefined : path.join(folders[0], LAUNCHPAD_FILE);
}

/** The project folders of the applications of a launchpad.json built from their sources (`source`). */
/** The name of a project in the messages: the name of its workspace folder, with the folder when they differ. */
export function appLabel(root: string, folders: Array<{ name: string; path: string }>): string {
  const base = path.basename(root);
  const same = (a: string, b: string): boolean => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
  const name = folders.find((f) => same(f.path, root))?.name;
  return name === undefined || name === base ? base : `${name} (${base})`;
}
export function launchpadSources(file: string, text: string): string[] {
  try {
    const parsed = JSON.parse(text) as { apps?: unknown };
    if (!Array.isArray(parsed.apps)) return [];
    return parsed.apps.flatMap((a: unknown) =>
      typeof a === "object" && a !== null && typeof (a as { source?: unknown }).source === "string" && (a as { build?: unknown }).build === undefined
        ? [path.resolve(path.dirname(file), (a as { source: string }).source)]
        : [],
    );
  } catch {
    return [];
  }
}

/** The message of an application added to the launchpad; undefined when nothing changed. */
export function launchpadNotice(result: LaunchpadAddResult | undefined): string | undefined {
  if (result?.webApi === true) return "a Web API (no UI): not in the launchpad";
  if (result === undefined || (result.error === undefined && !result.added)) return undefined;
  if (result.error !== undefined) return `not added to the launchpad (${result.error})`;
  return `${result.app?.id ?? "application"} added to the launchpad${result.created ? " (created)" : ""}: ${result.file}`;
}

/** Result of `rapt abapgit --json`. */
export interface AbapGitResult {
  command: "abapgit";
  ok: boolean;
  root: string;
  written: string[];
  skipped: { file: string; reason: string }[];
  issues: { severity: Severity; code: string; message: string; file: string; line: number; column: number }[];
}

/** Result of `rapt generate --json`. */
export interface GenerateResult {
  command: "generate";
  ok: boolean;
  root: string;
  written: string[];
  error?: string;
}

/** What each kind of `rapt generate` starts from, and how the new object is named by default. */
export interface GenerateKind {
  kind: string;
  label: string;
  /** The object the new one derives from (asked in a list), and the option that passes it. */
  source?: { of: "table" | "entity" | "bdef" | "srvd"; option: "--from" | "--for"; prompt: string };
  /** Default name from the source object. */
  name?: (source: string) => string;
}

const swapLayer = (entity: string, layer: string): string => (/^[ZY][A-Z0-9]*_[A-Z]_/i.test(entity) ? entity.replace(/^([ZY][A-Z0-9]*_)[A-Z]_/i, `$1${layer}_`) : entity);

export const GENERATE_KINDS: GenerateKind[] = [
  { kind: "table", label: "Database table" },
  { kind: "tableentity", label: "CDS table entity (table and entity, persistence of a BO)" },
  { kind: "type", label: "CDS simple type" },
  { kind: "enum", label: "CDS enumerated type" },
  {
    kind: "view",
    label: "CDS view entity from a table",
    source: { of: "table", option: "--from", prompt: "Source table" },
    name: (table) => `ZR_${table.replace(/^[zy][a-z0-9]*?_/i, "").replace(/(^|_)([a-z])/g, (_m, _s: string, c: string) => c.toUpperCase())}`,
  },
  { kind: "projection", label: "CDS projection from a view", source: { of: "entity", option: "--from", prompt: "Projected view" }, name: (entity) => swapLayer(entity, "C") },
  { kind: "metadata", label: "Metadata extension (UI annotations)", source: { of: "entity", option: "--from", prompt: "Annotated entity" }, name: (entity) => entity },
  { kind: "behavior", label: "Behavior definition (BDEF)", source: { of: "entity", option: "--from", prompt: "Root entity (view or projection)" }, name: (entity) => entity },
  {
    kind: "pool",
    label: "Behavior pool (implementation class)",
    source: { of: "bdef", option: "--for", prompt: "Behavior definition" },
    name: (bdef) => `ZBP_${bdef.toUpperCase().replace(/^[ZY]_?/, "")}`.slice(0, 30),
  },
  { kind: "access", label: "Access control (DCL)", source: { of: "entity", option: "--from", prompt: "Protected entity" }, name: (entity) => entity },
  { kind: "abstract", label: "Abstract entity (action parameter)" },
  { kind: "custom", label: "Custom entity and its query class" },
  { kind: "service", label: "Service definition", source: { of: "entity", option: "--from", prompt: "Exposed entity" }, name: (entity) => `ZUI_${entity.toUpperCase().replace(/^[ZY][A-Z0-9]*?_[A-Z]_/, "")}` },
  { kind: "binding", label: "Service binding OData V4", source: { of: "srvd", option: "--for", prompt: "Service definition" }, name: (srvd) => bindingName(srvd) },
  { kind: "http", label: "HTTP service and its handler class" },
  { kind: "class", label: "ABAP class" },
  { kind: "interface", label: "ABAP interface" },
];

/** The objects of a project by kind, from the file names of its sources. */
export function projectObjects(fileNames: string[]): Record<"table" | "entity" | "bdef" | "srvd" | "domain", string[]> {
  const result = { table: new Set<string>(), entity: new Set<string>(), bdef: new Set<string>(), srvd: new Set<string>(), domain: new Set<string>() };
  for (const file of fileNames) {
    const base = file.split(/[\\/]/).pop() ?? file;
    const match = /^([^.]+)\.(tabl|ddls|bdef|srvd|doma)\.(astabl|xml|asddls|asbdef|srvdsrv)$/i.exec(base);
    if (match === null) continue;
    const name = (match[1] ?? "").replace(/#/g, "/");
    const type = (match[2] ?? "").toLowerCase();
    if (type === "tabl") result.table.add(name.toLowerCase());
    else if (type === "ddls" && match[3]?.toLowerCase() === "asddls") result.entity.add(name.toUpperCase());
    else if (type === "bdef" && match[3]?.toLowerCase() === "asbdef") result.bdef.add(name.toUpperCase());
    else if (type === "srvd" && match[3]?.toLowerCase() === "srvdsrv") result.srvd.add(name.toUpperCase());
    else if (type === "doma") result.domain.add(name.toUpperCase());
  }
  const sorted = (set: Set<string>): string[] => [...set].sort();
  return { table: sorted(result.table), entity: sorted(result.entity), bdef: sorted(result.bdef), srvd: sorted(result.srvd), domain: sorted(result.domain) };
}

// ---------------------------------------------------------------------------------------------
// the creation wizard (D61): the catalog of rapt generate, and the command line of a choice

export interface ObjectInput {
  option: "--from" | "--for" | "--expose" | "--root" | "--binding-type" | "--type";
  label: string;
  of?: "table" | "entity" | "bdef" | "srvd" | "domain";
  values?: string[];
  /** What each value means (--binding-type, D76). */
  labels?: Record<string, string>;
  required: boolean;
  multiple?: boolean;
  default?: string;
}

export interface CatalogEntry {
  kind: string;
  category: string;
  label: string;
  description: string;
  files: string;
  maxLength: number;
  namePattern: string;
  inputs: ObjectInput[];
}

/** The answers of the wizard → the arguments of `rapt generate` (or of `rapt new` for a BO); an error message otherwise. */
export function wizardArgs(root: string, entry: CatalogEntry, name: string, description: string, values: Record<string, string | string[]>): string[] | string {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    return "The name is made of letters, digits and _, starting with a letter";
  }
  if (name.length > entry.maxLength) {
    return `The name has at most ${entry.maxLength} characters`;
  }
  if (entry.kind === "bo") {
    const prefix = typeof values["--prefix"] === "string" && values["--prefix"] !== "" ? ["--prefix", values["--prefix"]] : [];
    // a Web API instead of a Fiori application (D76)
    const webApi = values["--binding-type"] === "webapi" ? ["--binding-type", "webapi"] : [];
    return ["new", root, name, ...prefix, ...(description === "" ? [] : ["--description", description]), ...webApi];
  }
  const args = ["generate", root, entry.kind, name];
  for (const input of entry.inputs) {
    const value = values[input.option];
    const list = Array.isArray(value) ? value.filter((v) => v !== "") : value === undefined || value === "" ? [] : [value];
    if (list.length === 0) {
      if (input.required) return `${input.label}: required`;
      continue;
    }
    if (input.option === "--root") {
      if (list[0] === "true") args.push("--root");
    } else {
      args.push(input.option, input.multiple === true ? list.join(",") : (list[0] as string));
    }
  }
  if (description !== "") args.push("--description", description);
  return args;
}

/** The object groups of the "Objets RAP" view, as in the project explorer of ADT. */
export const OBJECT_GROUPS: Array<{ id: string; label: string; pattern: RegExp }> = [
  { id: "ddic", label: "Dictionary (tables, data elements, domains)", pattern: /\.(tabl\.astabl|tabl\.xml|dtel\.xml|doma\.xml)$/i },
  { id: "cds", label: "Core Data Services (data definitions, types)", pattern: /\.(ddls\.asddls|drty\.acds|drty\.asdrty)$/i },
  { id: "ddlx", label: "Metadata extensions", pattern: /\.ddlx\.asddlxs$/i },
  { id: "dcl", label: "Access controls", pattern: /\.dcls\.asdcls$/i },
  { id: "bdef", label: "Behavior definitions", pattern: /\.bdef\.asbdef$/i },
  { id: "srvd", label: "Service definitions", pattern: /\.srvd\.srvdsrv$/i },
  { id: "srvb", label: "Service bindings", pattern: /\.srvb\.xml$/i },
  { id: "http", label: "HTTP services", pattern: /\.http\.xml$/i },
  { id: "abap", label: "Classes and interfaces", pattern: /\.(clas|intf)\.abap$/i },
];

/** The kind of a service binding (abapGit XML of a SRVB): UI (category 0 or none) or Web API (1), D76, D85. */
export function bindingKind(xml: string): "UI" | "Web API" | undefined {
  const category = /<BIND(?:ING)?_TYPE_CATEGORY>\s*(\d)\s*<\/BIND(?:ING)?_TYPE_CATEGORY>/.exec(xml)?.[1];
  if (category === "1") return "Web API";
  if (category === "0" || /<SRVB>/.test(xml)) return "UI";
  return undefined;
}

/**
 * The name of a new binding of a service definition, as SAP names them (D76): `<SRVD>_O4` for a
 * UI, with UI turned into API for a Web API (ZRT_UI_TRAVEL → ZRT_API_TRAVEL_O4, ZUI_TRAVEL →
 * ZAPI_TRAVEL_O4), and the other way round; at most 30 characters.
 */
export function bindingName(srvd: string, bindingType: "ui" | "webapi" = "ui"): string {
  const name = srvd.toUpperCase();
  const [from, to] = bindingType === "webapi" ? ["UI", "API"] : ["API", "UI"];
  let base: string;
  if (name.includes(`_${from}_`)) base = name.replace(`_${from}_`, `_${to}_`);
  else if (new RegExp(`^[ZY]${from}_`).test(name)) base = `${name.charAt(0)}${to}_${name.slice(from.length + 2)}`;
  else base = bindingType === "webapi" && !name.includes("API") ? `${name}_API` : name;
  return `${base.slice(0, 27)}_O4`;
}

/** The names of the bindings of each service definition, by type: the suggestions of the wizard. */
export function bindingNames(srvds: string[]): Record<string, { ui: string; webapi: string }> {
  return Object.fromEntries(srvds.map((s) => [s, { ui: bindingName(s, "ui"), webapi: bindingName(s, "webapi") }]));
}

/** What `rapt new` creates (D76): a Fiori application, or a Web API for other systems. */
export const SERVICE_KINDS: Array<{ bindingType: "ui" | "webapi"; label: string; detail: string }> = [
  { bindingType: "ui", label: "Fiori application (UI)", detail: "List Report and Object Page, added to the launchpad of the workspace (OData V4 - UI binding)" },
  { bindingType: "webapi", label: "Web API", detail: "An OData API for other systems, without UI, not in the launchpad (OData V4 - Web API binding)" },
];

/** The types of a service binding (D60, D76), for the quick picks of "New RAP object". */
export const BINDING_TYPES: Array<{ bindingType: "ui" | "webapi"; label: string; detail: string }> = [
  { bindingType: "ui", label: "UI", detail: "OData V4 - UI: a Fiori application, in the launchpad" },
  { bindingType: "webapi", label: "Web API", detail: "OData V4 - Web API: for other systems, without UI, not in the launchpad" },
];

/** The arguments of `rapt new` (D42, D76). */
export function newArgs(root: string, entity: string, prefix: string, description: string, bindingType: "ui" | "webapi" = "ui"): string[] {
  return ["new", root, entity, "--prefix", prefix, "--description", description, ...(bindingType === "webapi" ? ["--binding-type", "webapi"] : [])];
}

/** `rapt new <root> --template <name>` (D148): an application to start from, in standard or enhanced mode. */
export function templateArgs(root: string, template: string, prefix: string, mode: "standard" | "enhanced" = "standard"): string[] {
  return ["new", root, "--template", template, "--prefix", prefix, ...(mode === "enhanced" ? ["--mode", "enhanced"] : [])];
}

/** The main file of each object of a project, by group; a table written as source hides its XML. */
export function groupObjects(fileNames: string[]): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const sources = new Set(fileNames.filter((f) => /\.tabl\.astabl$/i.test(f)).map((f) => f.replace(/\.astabl$/i, ".xml").toLowerCase()));
  for (const file of [...fileNames].sort()) {
    if (sources.has(file.toLowerCase())) continue;
    const group = OBJECT_GROUPS.find((g) => g.pattern.test(file));
    if (group !== undefined) (result[group.id] ??= []).push(file);
  }
  return result;
}

/** The entity name of `rapt new`: letters and digits, starting with a letter. */
export function validEntityName(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9]*$/.test(name);
}

/** An event of `rapt dev --json`; in `rapt launchpad dev --json`, with the id of its application. */
export type AppDevEvent =
  | { type: "building"; root: string }
  | { type: "changed"; file: string }
  | { type: "diagnostics"; diagnostics: RaptDiagnostic[]; counts: Counts }
  | { type: "error"; message: string }
  | { type: "failed"; running: boolean }
  | { type: "database-reset" }
  | { type: "ready"; url: string; inspect?: number }
  | { type: "server-failed" }
  | { type: "server-stopped"; code: number }
  | { type: "log"; stream: "stdout" | "stderr"; line: string };

/** An event of `rapt dev --json` or `rapt launchpad dev --json` (D75). */
export type DevEvent =
  | (AppDevEvent & { app?: string })
  | { type: "apps"; file: string; apps: Array<{ id: string; root: string; url: string }> }
  | { type: "launchpad-diagnostics"; diagnostics: RaptDiagnostic[]; counts: Counts }
  | { type: "launchpad-waiting"; apps: string[] }
  | { type: "launchpad-ready"; url: string }
  | { type: "launchpad-failed"; message: string };

/** `rapt dev <root>`: one application. */
export function devArgs(root: string, port: number, inspect?: number): string[] {
  return ["dev", root, "--port", String(port), "--json", ...(inspect === undefined ? [] : ["--inspect", "--inspect-port", String(inspect)])];
}

/**
 * The debug session of a business object (D219): the JavaScript debugger of VS Code on the server
 * of `rapt dev --inspect`. Its breakpoints are in the ABAP files, by the source maps of the
 * modules; it steps over what is not ABAP of the project (the runtime, the generated classes) and
 * attaches again when a save has restarted the server.
 */
export function debugConfiguration(root: string, inspect: number, name = "RAP: debug the ABAP code", folder: "dev" | "test" = "dev"): Record<string, unknown> & { type: string; request: string; name: string } {
  const generated = `${root.replace(/\\/g, "/")}/.rapt/${folder}`;
  return {
    type: "node",
    request: "attach",
    name,
    address: "127.0.0.1",
    port: inspect,
    // rapt dev restarts its server at each save; rapt test ends, and waits for the debugger to begin (D231)
    ...(folder === "dev" ? { restart: true } : { continueOnAttach: true }),
    timeout: 60_000,
    sourceMaps: true,
    outFiles: [`${generated}/abap/**/*.mjs`],
    resolveSourceMapLocations: [`${generated}/abap/**`],
    skipFiles: ["<node_internals>/**", "**/node_modules/**", `${generated}/*.mjs`, `${generated}/abap/src/**`, "**/packages/runtime/**", "**/vendor/**"],
  };
}

/** `rapt launchpad dev <launchpad.json>`: the launchpad and each application with sources (D75). */
export function launchpadDevArgs(file: string, inspect?: number): string[] {
  return ["launchpad", "dev", file, "--json", ...(inspect === undefined ? [] : ["--inspect", "--inspect-port", String(inspect)])];
}

/** The session of rapt dev of the extension: one application, or the launchpad of the workspace. */
export interface DevState {
  mode: "app" | "launchpad";
  /** Its URL, once it serves. */
  url?: string;
}

/**
 * The context keys of a session (D75): the commands that need it are greyed out without it (stop,
 * open: once its URL is known), and the menus show the start of the other mode.
 */
export function devContext(state: DevState | undefined): Record<"rapt.devRunning" | "rapt.devReady" | "rapt.devMode", boolean | string> {
  return { "rapt.devRunning": state !== undefined, "rapt.devReady": state?.url !== undefined, "rapt.devMode": state?.mode ?? "" };
}

/** How to start the CLI: `node <cli.js>`, or a `rapt` command found on the PATH. */
export interface Cli {
  command: string;
  args: string[];
  /** Added to the environment (ELECTRON_RUN_AS_NODE when the Node.js of VS Code runs rapt). */
  env?: Record<string, string>;
}

export interface CliOptions {
  /** Setting rapt.cliPath: a cli.js, or a folder of Open RAP Runtime. */
  cliPath?: string;
  /** Setting rapt.nodePath: a Node.js 22+; empty for the Node.js of VS Code. */
  nodePath?: string;
  /** The rapt embedded in the extension (rapt/node_modules/@open-rap/compiler/dist/cli.js). */
  bundledCli?: string;
  workspaceFolders: string[];
  /** The executable of VS Code (process.execPath of the extension host). */
  execPath: string;
}

/**
 * The project (abapGit folder) of a file: the nearest folder with `.abapgit.xml`, up to `stop`.
 * Without one, the parent of a `src` folder.
 */
export function findProjectRoot(file: string, stop?: string, exists: (p: string) => boolean = existsSync): string | undefined {
  const limit = stop === undefined ? undefined : path.resolve(stop);
  let dir = path.dirname(path.resolve(file));
  let srcParent: string | undefined;
  for (;;) {
    if (exists(path.join(dir, ".abapgit.xml"))) {
      return dir;
    }
    if (srcParent === undefined && path.basename(dir) === "src") {
      srcParent = path.dirname(dir);
    }
    const parent = path.dirname(dir);
    if (dir === limit || parent === dir) {
      return srcParent;
    }
    dir = parent;
  }
}

export interface MenuContext {
  /** The roots of the RAP projects, their folders and their .abapgit.xml: the project commands apply. */
  projects: Record<string, true>;
  /** The same for the projects with a service definition: the application commands apply. */
  apps: Record<string, true>;
}

/**
 * The context keys that enable the commands of the explorer menu (`resourcePath in rapt.projects`),
 * from the .abapgit.xml and ABAP source files of the workspace: a folder gets the project commands
 * once it is in a project, the application ones (floorplan, build, dev) once a service is defined.
 */
export function menuContext(files: string[]): MenuContext {
  const descriptors = new Set(files.filter((f) => path.basename(f) === ".abapgit.xml").map((f) => path.resolve(f)));
  const projects: Record<string, true> = {};
  const apps: Record<string, true> = {};
  const folders = new Map<string, Set<string>>();
  for (const file of files) {
    const resolved = path.resolve(file);
    const root = descriptors.has(resolved) ? path.dirname(resolved) : findProjectRoot(resolved, undefined, (p) => descriptors.has(p));
    if (root === undefined) continue;
    const own = folders.get(root) ?? new Set([root, path.join(root, ".abapgit.xml")]);
    folders.set(root, own);
    for (let dir = path.dirname(resolved); dir.startsWith(root) && dir !== root; dir = path.dirname(dir)) own.add(dir);
    if (resolved.endsWith(".srvd.srvdsrv")) apps[root] = true;
  }
  for (const [root, own] of folders) {
    for (const folder of own) {
      projects[folder] = true;
      if (apps[root] === true) apps[folder] = true;
    }
  }
  return { projects, apps };
}

/**
 * The roots of the projects that define a service (the applications), from the files of the
 * workspace: building the launchpad gathers all of them (D72).
 */
export function appRoots(files: string[]): string[] {
  const descriptors = new Set(files.filter((f) => path.basename(f) === ".abapgit.xml").map((f) => path.resolve(f)));
  const roots = new Set<string>();
  for (const file of files) {
    if (!file.endsWith(".srvd.srvdsrv")) continue;
    const root = findProjectRoot(path.resolve(file), undefined, (p) => descriptors.has(p));
    if (root !== undefined) roots.add(root);
  }
  return [...roots].sort((a, b) => a.localeCompare(b));
}

/** The root entity sets whose floorplan was never chosen (`rapt floorplan --json`). */
export function unchosenFloorplans(sets: Array<{ set: string; chosen?: boolean }>): string[] {
  return sets.filter((s) => s.chosen !== true).map((s) => s.set);
}

/**
 * The CLI: the configured path (a cli.js, or a folder of Open RAP Runtime), else the rapt embedded
 * in the extension, else the compiler of an Open RAP Runtime clone or of node_modules in a
 * workspace folder, else `rapt` on the PATH. It runs on the configured Node.js, else on the
 * Node.js of VS Code (ELECTRON_RUN_AS_NODE, Node.js 22 since VS Code 1.101).
 */
export function resolveCli(options: CliOptions, exists: (p: string) => boolean = existsSync): Cli {
  const candidates: string[] = [];
  const configured = options.cliPath?.trim();
  if (configured !== undefined && configured !== "") {
    candidates.push(configured.endsWith(".js") ? configured : path.join(configured, "packages", "compiler", "dist", "cli.js"));
    if (!configured.endsWith(".js")) {
      candidates.push(path.join(configured, "dist", "cli.js"));
    }
  }
  if (options.bundledCli !== undefined) {
    candidates.push(options.bundledCli);
  }
  for (const folder of options.workspaceFolders) {
    candidates.push(path.join(folder, "packages", "compiler", "dist", "cli.js"));
    candidates.push(path.join(folder, "node_modules", "@open-rap", "compiler", "dist", "cli.js"));
  }
  const found = candidates.find((candidate) => exists(candidate));
  if (found === undefined) {
    return { command: "rapt", args: [] };
  }
  const node = options.nodePath?.trim();
  return node !== undefined && node !== "" ? { command: node, args: [found] } : { command: options.execPath, args: [found], env: { ELECTRON_RUN_AS_NODE: "1" } };
}

/** Splits a stream into lines (the last, unfinished line is kept for the next chunk). */
export class LineSplitter {
  private buffer = "";

  public push(chunk: string): string[] {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    return lines.filter((line) => line !== "");
  }

  public flush(): string[] {
    const rest = this.buffer;
    this.buffer = "";
    return rest === "" ? [] : [rest];
  }
}

/** A line of `rapt dev --json`; other lines (a crash, a warning of Node.js) become logs. */
export function parseDevEvent(line: string): DevEvent {
  try {
    const value = JSON.parse(line) as unknown;
    if (typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string") {
      return value as DevEvent;
    }
  } catch {
    // not JSON
  }
  return { type: "log", stream: "stdout", line };
}

function spawnCli(cli: Cli, args: string[], cwd: string): ChildProcess {
  // a bare `rapt` is a .cmd shim on Windows
  return spawn(cli.command, [...cli.args, ...args], {
    cwd,
    env: { ...process.env, ...cli.env },
    shell: cli.args.length === 0 && process.platform === "win32",
    windowsHide: true,
  });
}

/** A place `rapt test` gives: `path` is absolute. */
export interface TestPlace {
  path: string;
  line: number;
}

/** `rapt test --list --json` (D195). */
export interface TestListResult extends RaptResult {
  classes: Array<TestPlace & { object: string; class: string; methods: Array<TestPlace & { name: string }> }>;
}

/** `rapt test --json` (D185). */
export interface TestRunResult extends RaptResult {
  error?: string;
  tests: Array<{
    object: string;
    class: string;
    method: string;
    status: "passed" | "failed" | "error" | "skipped";
    duration: number;
    alerts: Array<{ message: string; expected?: string; actual?: string; differences?: string[]; file?: string; line?: number }>;
  }>;
  /** `rapt test --coverage` (D237). */
  coverage?: Array<{ path: string; statements: number; covered: number; methods: Array<{ name: string; line: number; statements: number; covered: number }>; lines: Array<{ line: number; hits: number }> }>;
}

/** Runs `rapt <command> … --json` and returns its result; `signal` stops it, `onStderr` gets what it writes meanwhile. */
export function runJson<T = RaptResult>(cli: Cli, args: string[], cwd: string, options: { signal?: AbortSignal; onStderr?: (text: string) => void } = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawnCli(cli, [...args, "--json"], cwd);
    const stop = (): void => void child.kill();
    options.signal?.addEventListener("abort", stop, { once: true });
    if (options.signal?.aborted === true) stop();
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
      options.onStderr?.(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", stop);
      const line = stdout.trim().split(/\r?\n/).pop() ?? "";
      try {
        resolve(JSON.parse(line) as T);
      } catch {
        reject(new Error(`rapt ${args[0] ?? ""} failed (exit code ${code ?? "?"}): ${(stderr || stdout).trim() || "no output"}`));
      }
    });
  });
}

/** `rapt dev … --json`, `rapt launchpad dev … --json` (devArgs, launchpadDevArgs): events until stop(). */
export class DevProcess {
  private readonly child: ChildProcess;
  public readonly exited: Promise<number | null>;

  public constructor(cli: Cli, args: string[], cwd: string, onEvent: (event: DevEvent) => void, onError: (line: string) => void) {
    this.child = spawnCli(cli, args, cwd);
    const out = new LineSplitter();
    const err = new LineSplitter();
    this.child.stdout?.setEncoding("utf8").on("data", (chunk: string) => out.push(chunk).forEach((line) => onEvent(parseDevEvent(line))));
    this.child.stderr?.setEncoding("utf8").on("data", (chunk: string) => err.push(chunk).forEach(onError));
    this.exited = new Promise((resolve) => {
      this.child.on("error", (e) => {
        onError(e.message);
        resolve(null);
      });
      this.child.on("close", (code) => {
        out.flush().forEach((line) => onEvent(parseDevEvent(line)));
        err.flush().forEach(onError);
        resolve(code);
      });
    });
  }

  public get running(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null;
  }

  /** SIGINT: rapt dev stops its servers and exits (on Windows, the servers stop when rapt dev exits). */
  public async stop(): Promise<void> {
    if (this.running) {
      this.child.kill("SIGINT");
      const timeout = setTimeout(() => this.child.kill("SIGKILL"), 10_000);
      await this.exited;
      clearTimeout(timeout);
    }
  }
}

/** 0-based position of a diagnostic (VS Code ranges). */
export function position(d: RaptDiagnostic): { line: number; character: number } {
  return { line: Math.max((d.line ?? 1) - 1, 0), character: Math.max((d.column ?? 1) - 1, 0) };
}

/** Absolute path of a diagnostic of a project. */
export function diagnosticPath(root: string, d: RaptDiagnostic): string | undefined {
  if (d.path !== undefined) {
    return d.path;
  }
  return d.file === undefined ? undefined : path.join(root, ...d.file.split("/"));
}

/** `2 errors, 1 warning`. */
export function summary(counts: Counts): string {
  const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;
  return `${plural(counts.error, "error", "errors")}, ${plural(counts.warning, "warning", "warnings")}`;
}

/**
 * The `rapt` command of the integrated terminals (D64): small scripts that start the CLI the
 * extension uses (the bundled one by default, with the Node.js of VS Code), in a folder the
 * extension puts first on the PATH of its terminals. Agents and humans then type `rapt check .`
 * without installing anything. Nothing when the CLI is itself `rapt` of the PATH.
 */
export function terminalShims(cli: Cli): Array<{ name: string; content: string; executable: boolean }> {
  if (cli.args.length === 0) {
    return [];
  }
  const env = Object.entries(cli.env ?? {});
  const quoteSh = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
  const sh = `#!/bin/sh\n# rapt of the Open RAP Runtime extension for VS Code\n${env.map(([k, v]) => `${k}=${quoteSh(v)} `).join("")}exec ${[cli.command, ...cli.args].map(quoteSh).join(" ")} "$@"\n`;
  const cmd = `@echo off\r\nrem rapt of the Open RAP Runtime extension for VS Code\r\n${env.map(([k, v]) => `set "${k}=${v}"\r\n`).join("")}${[cli.command, ...cli.args].map((a) => `"${a}"`).join(" ")} %*\r\n`;
  return [
    { name: "rapt", content: sh, executable: true },
    { name: "rapt.cmd", content: cmd, executable: false },
  ];
}

/** The MCP server of rapt for the agent mode of VS Code (D64): `rapt agent <workspace folder>`. */
export function agentServers(cli: Cli, folders: Array<{ name: string; path: string }>): Array<{ label: string; command: string; args: string[]; env: Record<string, string>; cwd: string }> {
  return folders.map((folder) => ({
    label: folders.length === 1 ? "rapt (Open RAP Runtime)" : `rapt (Open RAP Runtime): ${folder.name}`,
    command: cli.command,
    args: [...cli.args, "agent", folder.path],
    env: { ...(cli.env ?? {}) },
    cwd: folder.path,
  }));
}

/** The feedback form of the website (D71). */
export const FEEDBACK_URL = "https://open-rap-runtime.abaper.app/feedback/";

/** The feedback form with the version and the environment filled in (D71). */
export function feedbackUrl(kind: "bug" | "feature", version: string, environment: string): string {
  const query = new URLSearchParams({ kind, version, environment });
  return `${FEEDBACK_URL}?${query.toString()}`;
}
