/**
 * The preload bundles of the UI (decision D129), as a UI5 build writes them, computed on request
 * from the sources of the npm packages of OpenUI5 rather than by a build step:
 *
 * - `sap-ui-core.js`: the loader, its configuration and the modules the core needs to start,
 *   preloaded, then the start of the core (the bootstrap of a UI5 build, `sap-ui-optimized`);
 * - `<lib>/library-preload.js`: the modules `library.js` of a library needs, that the core loads
 *   when it loads the library (UI5 asks for it as the bootstrap is optimized);
 * - `Component-preload.js` of an application: its own files (JavaScript, views, fragments,
 *   manifest, texts) and the OpenUI5 modules they need (controls of the views, dependencies of the
 *   controllers, models and router of the manifest).
 *
 * The modules are found by reading the dependencies of `sap.ui.define` and the modules required
 * synchronously; a module a bundle misses is loaded on its own, as without a bundle. A module is
 * preloaded as its source text (evaluated by the loader as when it loads it on its own), so the
 * debugger shows each module under its own name. `sap-ui-debug=true` loads the sources one by one
 * (`sap-ui-core-dbg.js`, `*-dbg.js`), as with a UI5 build.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** The source of a resource below `resources/`, or undefined. */
export type SourceReader = (name: string) => string | undefined;

/** What the core needs to start and show a component: the entries of `sap-ui-core.js`. */
export const BOOTSTRAP_ENTRIES = [
  "sap/ui/core/Core",
  "sap/ui/core/ComponentSupport",
  "sap/ui/core/UIComponent",
  "sap/ui/core/mvc/XMLView",
  "sap/ui/core/ComponentContainer",
  // required by the core as it starts, not as a dependency (jquery-compat: a shim of jquery)
  "sap/ui/thirdparty/jquery-compat",
  "sap/ui/core/date/Gregorian",
  "sap/ui/core/boot/FieldHelpEndpoint",
  "sap/ui/core/boot/KeyboardInteractionEndpoint",
  "sap/ui/core/boot/ExtendedKeyboardNavigationSupport",
];

const IGNORED = new Set(["require", "module", "exports"]);
/** `sap.ui.define(` at the start of a line (not in a comment), its optional name, its dependencies. */
const DEFINE = /^[ \t]*sap\.ui\.define\(\s*(?:(?:"[^"]*"|'[^']*')\s*,\s*)?\[([^\]]*)\]/m;
/** A synchronous require: the module is loaded at once, so the bundle has it. */
const REQUIRE_SYNC = /^[^*\n/]*?sap\.ui\.requireSync\(\s*["']([^"']+)["']/gm;
const STRING = /"([^"\\]+)"|'([^'\\]+)'/g;

function resolveDependency(from: string, dependency: string): string {
  if (dependency.startsWith("./") || dependency.startsWith("../")) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(from), dependency));
  }
  return dependency;
}

/** The modules a module source names: its `sap.ui.define` dependencies and its synchronous requires. */
export function moduleDependencies(name: string, source: string): string[] {
  const found: string[] = [];
  const define = DEFINE.exec(source);
  if (define !== null) {
    for (const match of (define[1] as string).matchAll(STRING)) found.push((match[1] ?? match[2]) as string);
  }
  for (const match of source.matchAll(REQUIRE_SYNC)) found.push(match[1] as string);
  return found
    .map((d) => d.replace(/\.js$/, ""))
    .filter((d) => !IGNORED.has(d) && !d.includes("!"))
    .map((d) => resolveDependency(name, d));
}

/**
 * The closure of the modules from `entries` (names without `.js`) whose sources `read` gives, in
 * dependency order (a module after those it needs), without the modules of `exclude`.
 */
export function moduleClosure(entries: Iterable<string>, read: SourceReader, exclude: ReadonlySet<string> = new Set()): Map<string, string> {
  const result = new Map<string, string>();
  const seen = new Set<string>();
  const visit = (name: string): void => {
    if (seen.has(name) || exclude.has(name)) return;
    seen.add(name);
    const source = read(`${name}.js`);
    if (source === undefined) return;
    for (const dependency of moduleDependencies(name, source)) visit(dependency);
    result.set(name, source);
  };
  for (const entry of entries) visit(entry);
  return result;
}

/** `sap.ui.require.preload({...}, group)` of resources (name with extension → content). */
export function preloadCall(resources: Iterable<[string, string]>, group: string): string {
  const entries = [...resources].map(([name, content]) => `${JSON.stringify(name)}:${JSON.stringify(content)}`);
  return `sap.ui.require.preload({\n${entries.join(",\n")}\n}, ${JSON.stringify(group)});\n`;
}

const withJs = (modules: Map<string, string>): Array<[string, string]> => [...modules].map(([name, source]) => [`${name}.js`, source]);

/** `sap-ui-core.js` of a UI5 build: the loader, the preloaded core, the start of the core. */
export function bootstrapBundle(read: SourceReader): { content: string; modules: Set<string> } | undefined {
  const loader = read("ui5loader.js");
  const autoconfig = read("ui5loader-autoconfig.js");
  if (loader === undefined || autoconfig === undefined) return undefined;
  const modules = moduleClosure(BOOTSTRAP_ENTRIES, read);
  const content = [
    "//@ui5-bundle sap-ui-core.js",
    // the flag of a UI5 build: the libraries and the components are loaded with their preload
    `window["sap-ui-optimized"] = true;`,
    loader,
    autoconfig,
    preloadCall(withJs(modules), "sap-ui-core"),
    `sap.ui.requireSync("sap/ui/core/Core");`,
    `sap.ui.getCore().boot && sap.ui.getCore().boot();`,
    "",
  ].join("\n");
  return { content, modules: new Set(modules.keys()) };
}

/** `<lib>/library-preload.js`: the modules `library.js` needs, but those of the bootstrap. */
export function libraryBundle(namespace: string, read: SourceReader, bootstrap: ReadonlySet<string>): { content: string; modules: Set<string> } | undefined {
  if (read(`${namespace}/library.js`) === undefined) return undefined;
  const modules = moduleClosure([`${namespace}/library`], read, bootstrap);
  const content = `//@ui5-bundle ${namespace}/library-preload.js\n${preloadCall(withJs(modules), `${namespace.replace(/\//g, ".")}.library-preload`)}`;
  return { content, modules: new Set(modules.keys()) };
}

/** Folders of an application left out of its preload. */
const SKIPPED_FOLDERS = new Set(["resources", "node_modules", "test", "localService", "webapps", "dist"]);
const PRELOADED = /\.(js|xml|json|properties)$/;
const MAX_FILE = 2 * 1024 * 1024;

interface AppFile {
  /** Path below the application folder, with `/`. */
  file: string;
  content: string;
}

function appFiles(dir: string, prefix = ""): AppFile[] {
  const files: AppFile[] = [];
  for (const entry of readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      if (!SKIPPED_FOLDERS.has(entry.name)) files.push(...appFiles(dir, relative));
    } else if (entry.isFile() && PRELOADED.test(entry.name) && !/(^|\/)Component-preload\.js$|-dbg\.js$|(^|\/)(package|ui5|tsconfig)\.json$/.test(relative)) {
      if (statSync(path.join(dir, relative)).size <= MAX_FILE) files.push({ file: relative, content: readFileSync(path.join(dir, relative), "utf8") });
    }
  }
  return files;
}

/** The controls of an XML view or fragment (`sap/m/Button`) and the modules of its `core:require`. */
export function viewModules(xml: string): string[] {
  const namespaces = new Map<string, string>();
  for (const match of xml.matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*["']([^"']+)["']/g)) namespaces.set(match[1] ?? "", match[2] as string);
  const modules = new Set<string>();
  for (const match of xml.matchAll(/<(?:([\w.-]+):)?([A-Z][\w]*)[\s/>]/g)) {
    const namespace = namespaces.get(match[1] ?? "");
    if (namespace !== undefined && /^[a-z][\w]*(\.[\w]+)*$/.test(namespace)) modules.add(`${namespace.replace(/\./g, "/")}/${match[2]}`);
  }
  for (const match of xml.matchAll(/\b[\w]+:require\s*=\s*"([^"]*)"|\b[\w]+:require\s*=\s*'([^']*)'/g)) {
    for (const module of ((match[1] ?? match[2]) as string).matchAll(/["']([\w.-]+(?:\/[\w.-]+)+)["']/g)) modules.add(module[1] as string);
  }
  return [...modules];
}

/** The modules a manifest names: models, the router, the root view. */
export function manifestModules(manifest: Record<string, unknown>): string[] {
  const modules: string[] = [];
  const ui5 = (manifest["sap.ui5"] ?? {}) as Record<string, any>;
  const sources = (((manifest["sap.app"] ?? {}) as Record<string, any>)["dataSources"] ?? {}) as Record<string, any>;
  const className = (name: unknown): void => {
    if (typeof name === "string" && /^[a-z][\w]*(\.[\w]+)+$/.test(name)) modules.push(name.replace(/\./g, "/"));
  };
  for (const model of Object.values((ui5["models"] ?? {}) as Record<string, any>)) {
    if (model === null || typeof model !== "object") continue;
    const source = typeof model.dataSource === "string" ? sources[model.dataSource] : undefined;
    if (typeof model.type === "string") className(model.type);
    else if (source?.type === "JSON") modules.push("sap/ui/model/json/JSONModel");
    else if (source !== undefined && (source.type ?? "OData") === "OData") modules.push(source.settings?.odataVersion === "4.0" ? "sap/ui/model/odata/v4/ODataModel" : "sap/ui/model/odata/v2/ODataModel");
  }
  if (ui5["routing"] !== undefined) {
    className(ui5["routing"].config?.routerClass);
    // the router of UI5 (crossroads) needs signals, out of the sap.ui.define dependencies
    modules.push("sap/ui/thirdparty/signals");
  }
  const rootView = ui5["rootView"];
  if (rootView !== undefined) modules.push((typeof rootView === "string" || rootView.type === undefined || rootView.type === "XML") ? "sap/ui/core/mvc/XMLView" : `sap/ui/core/mvc/${rootView.type}View`);
  return modules;
}

/**
 * `Component-preload.js` of the application in `dir` (with its manifest.json): its files and the
 * OpenUI5 modules they need, but those of the bootstrap and of the preloads of its libraries.
 */
export function componentBundle(dir: string, read: SourceReader, exclude: ReadonlySet<string>): string | undefined {
  let manifest: Record<string, any>;
  try {
    manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as Record<string, any>;
  } catch {
    return undefined;
  }
  const id = manifest["sap.app"]?.id;
  if (typeof id !== "string" || !/^[\w]+(\.[\w]+)*$/.test(id)) return undefined;
  const base = id.replace(/\./g, "/");
  const files = appFiles(dir);
  const own = new Set(files.filter((f) => f.file.endsWith(".js")).map((f) => `${base}/${f.file.replace(/\.js$/, "")}`));
  const entries = new Set<string>(manifestModules(manifest));
  for (const { file, content } of files) {
    if (file.endsWith(".js")) {
      for (const dependency of moduleDependencies(`${base}/${file.replace(/\.js$/, "")}`, content)) if (!own.has(dependency)) entries.add(dependency);
      // the asynchronous requires of the controllers: the dialogs and helpers they open
      for (const match of content.matchAll(/sap\.ui\.require\(\s*\[([^\]]*)\]/g)) {
        for (const module of (match[1] as string).matchAll(STRING)) {
          const name = (module[1] ?? module[2]) as string;
          if (!name.startsWith(".")) entries.add(name);
        }
      }
    } else if (file.endsWith(".xml")) {
      for (const module of viewModules(content)) entries.add(module);
    }
  }
  const modules = moduleClosure([...entries].filter((e) => !e.startsWith(`${base}/`)), read, exclude);
  const resources: Array<[string, string]> = [...files.map((f): [string, string] => [`${base}/${f.file}`, f.content]), ...withJs(modules)];
  return `//@ui5-bundle ${base}/Component-preload.js\n${preloadCall(resources, `${base}/Component-preload`)}`;
}

/**
 * The libraries a library loads with it, from its `.library` file (`sap/m` → `sap/ui/core`,
 * `sap/ui/layout`…): not the lazy ones, whose modules are loaded one by one when needed.
 */
export function libraryDependencies(namespace: string, read: SourceReader): string[] {
  const library = read(`${namespace}/.library`) ?? "";
  const dependencies = /<dependencies>([\s\S]*?)<\/dependencies>/.exec(library)?.[1] ?? "";
  return [...dependencies.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)]
    .filter((m) => !/<lazy>\s*true\s*<\/lazy>/.test(m[1] as string))
    .flatMap((m) => /<libraryName>\s*([\w.]+)\s*<\/libraryName>/.exec(m[1] as string)?.[1] ?? [])
    .map((name) => name.replace(/\./g, "/"));
}

/** The libraries of a manifest (`sap.ui5/dependencies/libs`), as namespaces (`sap/m`). */
export function manifestLibraries(dir: string): string[] {
  try {
    const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as Record<string, any>;
    return Object.keys(manifest["sap.ui5"]?.dependencies?.libs ?? {}).map((lib) => lib.replace(/\./g, "/"));
  } catch {
    return [];
  }
}
