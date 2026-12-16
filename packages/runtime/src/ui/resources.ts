/**
 * The OpenUI5 resources of the generated UI, served from the npm packages of OpenUI5
 * (`@openui5/*`, Apache-2.0) without a UI5 build: the sources of the libraries, the theme CSS
 * compiled on first request with less-openui5 (Apache-2.0), then cached, and the preload bundles
 * of a UI5 build (`sap-ui-core.js`, `library-preload.js`, D129), computed on first request.
 * OpenUI5 comes from its CDN by default (`UI5_CDN`, D166): the pages load OpenUI5 from the CDN
 * and the `Component-preload.js` of an application holds its own files only. With
 * `UI5_CDN=off`, the bundles and the themes prepared at build time (`ui5-build/`, `prepareUi5`)
 * are served as they are; what is not prepared is computed on its first request.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { bootstrapBundle, componentBundle, libraryBundle, libraryDependencies, manifestLibraries } from "./bundle.js";

export const OPENUI5_LIBRARIES = [
  "@openui5/sap.ui.core",
  "@openui5/sap.m",
  "@openui5/sap.f",
  "@openui5/sap.uxap",
  "@openui5/sap.ui.layout",
  "@openui5/sap.ui.unified",
  // for the freestyle applications (D125): sap.ui.table, and sap.ui.fl of flexEnabled
  "@openui5/sap.ui.table",
  "@openui5/sap.ui.fl",
  "@openui5/themelib_sap_horizon",
];

const TYPES: Record<string, string> = {
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".properties": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
  ".jpg": "image/jpeg",
};

/** The folder, next to node_modules, of the OpenUI5 resources prepared at build time (D166). */
export const PREPARED_DIR = "ui5-build";

/** The themes prepared at build time: those of the theme library of the packages. */
export const PREPARED_THEMES = ["sap_horizon", "sap_horizon_dark", "sap_horizon_hcb", "sap_horizon_hcw"];

/** `ui5-build/modules.json`: the version prepared, and the modules each bundle holds. */
interface PreparedModules {
  version: string;
  bootstrap: string[];
  libraries: Record<string, string[]>;
}

export interface Resource {
  body: Buffer | string;
  type: string;
}

interface ThemeBuild {
  css: string;
  rtl: string;
  parameters: string;
}

interface LessBuilder {
  build(options: { lessInputPath: string; rootPaths: string[]; library?: { name: string } }): Promise<{ css: string; cssRtl: string; variables: Record<string, string> }>;
}

export interface Ui5ResourcesOptions {
  /** Serve the preload bundles of a UI5 build (default true, D129); false serves the sources one by one. */
  bundle?: boolean;
}

export class Ui5Resources {
  private readonly roots: string[];
  private readonly bundle: boolean;
  private readonly sources = new Map<string, string>();
  private bootstrap: { content: string; modules: Set<string> } | undefined | null = null;
  private readonly libraryPreloads = new Map<string, { content: string; modules: Set<string> }>();
  private readonly packages: { name: string; version: string }[];
  private readonly themes = new Map<string, Promise<ThemeBuild>>();
  private builder: LessBuilder | undefined;
  private readonly require: NodeJS.Require;
  private readonly from: string;
  private readonly preparedDir: string;
  private readonly prepared: PreparedModules | undefined;

  /** `from`: a directory whose node_modules hold the OpenUI5 packages (the application). */
  public constructor(from: string, libraries = OPENUI5_LIBRARIES, options: Ui5ResourcesOptions = {}) {
    this.bundle = options.bundle ?? true;
    this.require = createRequire(path.join(path.resolve(from), "package.json"));
    const manifests = libraries.map((name) => this.require.resolve(`${name}/package.json`));
    this.roots = manifests.map((manifest) => path.join(path.dirname(manifest), "src"));
    this.packages = manifests.map((manifest) => {
      const json = this.require(manifest) as { name: string; version: string };
      return { name: json.name.replace(/^@openui5\//, ""), version: json.version };
    });
    this.from = path.resolve(from);
    this.preparedDir = path.join(this.from, PREPARED_DIR);
    this.prepared = this.readPrepared();
  }

  /** The resources prepared at build time, if they are those of the version of the packages. */
  private readPrepared(): PreparedModules | undefined {
    try {
      const prepared = JSON.parse(readFileSync(path.join(this.preparedDir, "modules.json"), "utf8")) as PreparedModules;
      return prepared.version === this.version ? prepared : undefined;
    } catch {
      return undefined;
    }
  }

  /** A file prepared at build time (below `resources/`), or undefined. */
  private preparedFile(name: string): string | undefined {
    if (this.prepared === undefined) return undefined;
    try {
      return readFileSync(path.join(this.preparedDir, "resources", name), "utf8");
    } catch {
      return undefined;
    }
  }

  /** A resource by its path below `resources/` (`sap/m/Button.js`). */
  public async get(resource: string): Promise<Resource | undefined> {
    const clean = path.posix.normalize(resource).replace(/^(\.\.(\/|$))+/, "");
    if (clean.startsWith("/") || clean.includes("\0")) {
      return undefined;
    }
    if (clean === "sap-ui-version.json") {
      return { body: this.versionInfo(), type: TYPES[".json"] as string };
    }
    if (this.bundle) {
      const bundled = this.bundled(clean);
      if (bundled !== undefined) {
        return { body: bundled, type: TYPES[".js"] as string };
      }
    }
    const theme = /^(.+\/themes\/[^/]+)\/(library\.css|library-RTL\.css|library-parameters\.json)$/.exec(clean);
    if (theme !== null) {
      const build = await this.theme(theme[1] as string);
      if (build !== undefined) {
        const file = theme[2];
        return file === "library.css" ? { body: build.css, type: TYPES[".css"] as string } : file === "library-RTL.css" ? { body: build.rtl, type: TYPES[".css"] as string } : { body: build.parameters, type: TYPES[".json"] as string };
      }
    }
    for (const root of this.roots) {
      try {
        const body = await readFile(path.join(root, clean));
        return { body, type: TYPES[path.extname(clean)] ?? "application/octet-stream" };
      } catch {
        // next package
      }
    }
    // the debug sources of a UI5 build (sap-ui-debug=true): the sources themselves
    const debug = /^(.+)-dbg((?:\.controller|\.view|\.fragment)?\.js)$/.exec(clean);
    if (debug !== null) {
      return this.get(`${debug[1]}${debug[2]}`);
    }
    return undefined;
  }

  /**
   * A source of the packages, read once (the bundles are made of them). Only the files that exist
   * are kept: the names come from requests, a cache of the missing ones would grow without end.
   */
  private readSource = (name: string): string | undefined => {
    const cached = this.sources.get(name);
    if (cached !== undefined) {
      return cached;
    }
    let source: string | undefined;
    for (const root of this.roots) {
      try {
        source = readFileSync(path.join(root, name), "utf8");
        break;
      } catch {
        // next package
      }
    }
    if (source !== undefined) {
      this.sources.set(name, source);
    }
    return source;
  };

  /** The bootstrap of a UI5 build and the modules it preloads. */
  private bootstrapModules(): { content: string; modules: Set<string> } | undefined {
    if (this.bootstrap === null) {
      const content = this.preparedFile("sap-ui-core.js");
      this.bootstrap = content !== undefined && this.prepared !== undefined ? { content, modules: new Set(this.prepared.bootstrap) } : bootstrapBundle(this.readSource);
    }
    return this.bootstrap;
  }

  /** `sap-ui-core.js`, `<lib>/library-preload.js` (D129), or undefined. */
  private bundled(name: string): string | undefined {
    if (name === "sap-ui-core.js") {
      return this.bootstrapModules()?.content;
    }
    if (name === "sap-ui-core-dbg.js") {
      return this.readSource("sap-ui-core.js");
    }
    const library = /^(.+)\/library-preload\.js$/.exec(name);
    if (library !== null) {
      return this.libraryPreload(library[1] as string)?.content;
    }
    return undefined;
  }

  private libraryPreload(namespace: string): { content: string; modules: Set<string> } | undefined {
    let preload = this.libraryPreloads.get(namespace);
    if (preload === undefined) {
      // the preload of a library that exists (the namespace comes from the request)
      const modules = this.prepared !== undefined && Object.hasOwn(this.prepared.libraries, namespace) ? this.prepared.libraries[namespace] : undefined;
      const content = modules === undefined ? undefined : this.preparedFile(`${namespace}/library-preload.js`);
      preload = content !== undefined && modules !== undefined ? { content, modules: new Set(modules) } : libraryBundle(namespace, this.readSource, this.bootstrapModules()?.modules ?? new Set());
      if (preload !== undefined) this.libraryPreloads.set(namespace, preload);
    }
    return preload;
  }

  /** `Component-preload.js` of the application in `dir`, prepared at build time (D166), or undefined. */
  public preparedPreload(dir: string): string | undefined {
    const relative = path.relative(this.from, path.resolve(dir));
    if (!this.bundle || this.prepared === undefined || relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      return undefined;
    }
    return this.preparedFile(`../preloads/${relative.split(path.sep).join("/")}/Component-preload.js`);
  }

  /** The version of OpenUI5 of the packages (of `sap.ui.core`). */
  public get version(): string {
    return this.packages.find((p) => p.name === "sap.ui.core")?.version ?? "";
  }

  /**
   * `Component-preload.js` of the application in `dir` (D129): its files and the OpenUI5 modules
   * they need, but those that the bootstrap and the preloads of its libraries bring. Read from
   * the folder on each request, as the application changes while `rapt dev` runs. `own`: its
   * files only, the OpenUI5 modules coming from a CDN (D166).
   */
  public componentPreload(dir: string, own = false): string | undefined {
    if (!this.bundle) {
      return undefined;
    }
    if (own) {
      return componentBundle(dir, () => undefined, new Set());
    }
    const prepared = this.preparedPreload(dir);
    if (prepared !== undefined) return prepared;
    const exclude = new Set(this.bootstrapModules()?.modules ?? []);
    const libraries = new Set<string>();
    const addLibrary = (namespace: string): void => {
      if (libraries.has(namespace)) return;
      libraries.add(namespace);
      for (const dependency of libraryDependencies(namespace, this.readSource)) addLibrary(dependency);
    };
    for (const namespace of manifestLibraries(dir)) addLibrary(namespace);
    for (const namespace of libraries) {
      for (const module of this.libraryPreload(namespace)?.modules ?? []) exclude.add(module);
    }
    return componentBundle(dir, this.readSource, exclude);
  }

  /**
   * The version info that a UI5 build writes (`sap/ui/VersionInfo`), from the npm packages: since
   * OpenUI5 1.154 the theming of the core requests it on every start (D121).
   */
  private versionInfo(): string {
    return JSON.stringify({ name: "OpenUI5", version: this.version, libraries: this.packages });
  }

  /** `<lib>/themes/<theme>`: prepared at build time, else compiled once, then kept. */
  private theme(folder: string): Promise<ThemeBuild | undefined> {
    const source = `${folder}/library.source.less`;
    let build = this.themes.get(source);
    if (build === undefined) {
      const css = this.preparedFile(`${folder}/library.css`);
      const rtl = this.preparedFile(`${folder}/library-RTL.css`);
      const parameters = this.preparedFile(`${folder}/library-parameters.json`);
      build = css !== undefined && rtl !== undefined && parameters !== undefined ? Promise.resolve({ css, rtl, parameters }) : this.compileTheme(folder);
      build.catch(() => this.themes.delete(source));
      this.themes.set(source, build);
    }
    return build.catch(() => undefined);
  }

  /** Compiles `<lib>/themes/<theme>/library.source.less` with all the packages as roots. */
  private compileTheme(folder: string): Promise<ThemeBuild> {
    // (a variable rather than `new (x as T).Builder()`: TypeScript 7.0 drops those parentheses)
    const less = this.require("less-openui5") as { Builder: new () => LessBuilder };
    const builder = (this.builder ??= new less.Builder());
    return (async () => {
      // the library name gives its private parameters (_sap_m_…) and the inline parameters
      const library = folder.slice(0, folder.indexOf("/themes/")).replace(/\//g, ".");
      const result = await builder.build({ lessInputPath: `${folder}/library.source.less`, rootPaths: this.roots, library: { name: library } });
      return { css: result.css, rtl: result.cssRtl, parameters: JSON.stringify(result.variables) };
    })();
  }

  /**
   * Writes to `ui5-build/` what a UI5 build would (D166): `sap-ui-core.js`, the
   * `library-preload.js` of each library and its themes (`PREPARED_THEMES`), with the modules of
   * each bundle (`modules.json`, written last), and the `Component-preload.js` of the applications
   * of `ui/` (`preloads/`). The files the server then reads instead of computing them; returns
   * their names (below `resources/`).
   */
  public async prepare(): Promise<string[]> {
    rmSync(this.preparedDir, { recursive: true, force: true });
    const out = path.join(this.preparedDir, "resources");
    const files: string[] = [];
    const write = (name: string, content: string): void => {
      mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
      writeFileSync(path.join(out, name), content);
      files.push(name);
    };
    const bootstrap = bootstrapBundle(this.readSource);
    if (bootstrap === undefined) {
      throw new Error("OpenUI5: sap-ui-core.js is not in the packages");
    }
    write("sap-ui-core.js", bootstrap.content);
    const libraries: Record<string, string[]> = {};
    for (const { name } of this.packages.filter((p) => !p.name.startsWith("themelib_"))) {
      const namespace = name.replace(/\./g, "/");
      const preload = libraryBundle(namespace, this.readSource, bootstrap.modules);
      if (preload !== undefined) {
        write(`${namespace}/library-preload.js`, preload.content);
        libraries[namespace] = [...preload.modules];
      }
      for (const theme of PREPARED_THEMES) {
        const folder = `${namespace}/themes/${theme}`;
        if (this.readSource(`${folder}/library.source.less`) === undefined) continue;
        const build = await this.compileTheme(folder);
        write(`${folder}/library.css`, build.css);
        write(`${folder}/library-RTL.css`, build.rtl);
        write(`${folder}/library-parameters.json`, build.parameters);
      }
    }
    // the preloads of the applications of the folder: ui/, its spaces, its freestyle applications
    for (const dir of applicationFolders(path.join(this.from, "ui"))) {
      const preload = this.componentPreload(dir);
      if (preload === undefined) continue;
      write(`../preloads/${path.relative(this.from, dir).split(path.sep).join("/")}/Component-preload.js`, preload);
    }
    const modules: PreparedModules = { version: this.version, bootstrap: [...bootstrap.modules], libraries };
    writeFileSync(path.join(this.preparedDir, "modules.json"), JSON.stringify(modules));
    return files;
  }
}

/** The folders below `ui/` holding an application (`manifest.json`) without its own preload. */
function applicationFolders(dir: string, depth = 3): string[] {
  if (depth < 0 || !existsSync(dir)) return [];
  const folders = existsSync(path.join(dir, "manifest.json")) && !existsSync(path.join(dir, "Component-preload.js")) ? [dir] : [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && !["node_modules", "resources", "test", "localService"].includes(entry.name)) {
      folders.push(...applicationFolders(path.join(dir, entry.name), depth - 1));
    }
  }
  return folders;
}

/**
 * Prepares the OpenUI5 resources of the application or launchpad in `dir` (whose node_modules
 * hold the packages) at build time, in `dir/ui5-build/` (D166): the generated Dockerfiles run it
 * after `npm install`, for `UI5_CDN=off`.
 */
export function prepareUi5(dir: string): Promise<string[]> {
  return new Ui5Resources(dir).prepare();
}
