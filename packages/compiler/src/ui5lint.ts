/**
 * `rapt ui5lint <src>` (decision D130): the UI5 linter (`@ui5/linter`, SAP, Apache-2.0) on the
 * SAPUI5 code written by hand in a project: each freestyle application of `webapps/` (D125) and
 * the extensions of the generated UI in `ext/` (D126). Its findings become diagnostics of the
 * project (UI5L001), positioned in its files.
 *
 * The linter is the user's: installed in the project (`npm install --save-dev @ui5/linter`, found
 * in the node_modules of the project or above) or on the PATH (`npm install -g @ui5/linter`).
 * Open RAP Runtime does not ship it, as it depends on `@sapui5/types`, under the SAP Developer
 * License Agreement (not a permissive license, LICENSES.md).
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Diagnostics } from "./diagnostics.js";
import { WEBAPPS_FOLDER } from "./ir/webapps.js";

/** The folder of the extensions of the generated UI (D126). */
const EXTENSIONS_FOLDER = "ext";
/** The namespace of the generated UI, which its extensions belong to. */
const APP_NAMESPACE = "rapt.app";

export interface Ui5LintOptions {
  /** Let the linter fix what it can (`--fix`), in the files of the project. */
  fix?: boolean;
  /** The `ui5lint` command (default: the one of the project, else of the PATH). */
  linter?: string;
}

export interface Ui5LintTarget {
  /** What is checked: `webapps/<name>` or `ext`. */
  folder: string;
  findings: number;
}

export interface Ui5LintResult {
  root: string;
  /** The `ui5lint` command used, undefined when none was found. */
  linter?: string;
  targets: Ui5LintTarget[];
  diagnostics: Diagnostics;
}

/** A file of the JSON output of the UI5 linter. */
interface LintFile {
  filePath: string;
  messages: Array<{ ruleId?: string; severity: number; line?: number; column?: number; message: string; fatal?: boolean }>;
}

const executable = (name: string): string[] => (process.platform === "win32" ? [`${name}.cmd`, `${name}.exe`, name] : [name]);

/** `ui5lint` of the node_modules of the project or of a folder above, else of the PATH. */
export function findUi5Linter(root: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    for (const name of executable("ui5lint")) {
      const candidate = path.join(dir, "node_modules", ".bin", name);
      if (existsSync(candidate)) return candidate;
    }
    if (path.dirname(dir) === dir) break;
  }
  for (const dir of (env["PATH"] ?? "").split(path.delimiter).filter((d) => d !== "")) {
    for (const name of executable("ui5lint")) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  return undefined;
}

/** The files below `dir`, relative, with `/`. */
function filesOf(dir: string, prefix = ""): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && !entry.name.startsWith(".")) files.push(...filesOf(dir, relative));
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return files;
}

interface Run {
  /** Where the linter runs: a UI5 project with its `webapp/` folder. */
  cwd: string;
  /** The file patterns given to the linter (none: the whole project). */
  patterns: string[];
  /** The file of the project of a path the linter gives (relative to `cwd`). */
  source(file: string): string | undefined;
  /** After the run: the fixed files copied back to the project, the temporary folder removed. */
  done(fixed: boolean): void;
}

/**
 * A UI5 project in a temporary folder whose `webapp/` is a copy of the files of `folder` (below
 * `webapp/<under>`) with `manifest` when the folder has none: the linter needs one.
 */
function copiedProject(root: string, folder: string, under: string, manifest?: string): Run {
  const temp = mkdtempSync(path.join(tmpdir(), "rapt-ui5lint-"));
  const webapp = path.join(temp, "webapp");
  const target = under === "" ? webapp : path.join(webapp, ...under.split("/"));
  mkdirSync(target, { recursive: true });
  cpSync(path.join(root, ...folder.split("/")), target, { recursive: true, filter: (src) => !/[\\/](node_modules|\.[^\\/]+)$/.test(src) });
  if (manifest !== undefined) writeFileSync(path.join(webapp, "manifest.json"), manifest);
  const prefix = under === "" ? "webapp/" : `webapp/${under}/`;
  return {
    cwd: temp,
    patterns: under === "" ? [] : [`${prefix}**`],
    source: (file) => (file.startsWith(prefix) ? `${folder}/${file.slice(prefix.length)}` : undefined),
    done: (fixed) => {
      if (fixed) {
        // the fixes of the linter, in the files of the project
        for (const file of filesOf(target)) {
          const copy = path.join(target, ...file.split("/"));
          const original = path.join(root, ...folder.split("/"), ...file.split("/"));
          if (existsSync(original) && !readFileSync(copy).equals(readFileSync(original))) writeFileSync(original, readFileSync(copy));
        }
      }
      rmSync(temp, { recursive: true, force: true });
    },
  };
}

/** The runs of the linter on a project: its freestyle applications, its extensions. */
function runsOf(root: string): Array<{ folder: string; run: () => Run }> {
  const runs: Array<{ folder: string; run: () => Run }> = [];
  const webapps = path.join(root, WEBAPPS_FOLDER);
  if (existsSync(webapps)) {
    for (const entry of readdirSync(webapps, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const folder = `${WEBAPPS_FOLDER}/${entry.name}`;
      const dir = path.join(webapps, entry.name);
      if (existsSync(path.join(dir, "webapp", "manifest.json"))) {
        // a project of the SAP Fiori tools: the linter runs in it, with its ui5.yaml
        runs.push({ folder, run: () => ({ cwd: dir, patterns: [], source: (file) => `${folder}/${file}`, done: () => undefined }) });
      } else if (existsSync(path.join(dir, "manifest.json"))) {
        runs.push({ folder, run: () => copiedProject(root, folder, "") });
      }
    }
  }
  if (existsSync(path.join(root, EXTENSIONS_FOLDER))) {
    // the extensions, in the generated UI whose namespace they belong to
    const manifest = JSON.stringify({ _version: "2.0.0", "sap.app": { id: APP_NAMESPACE, type: "application" }, "sap.ui5": { dependencies: { minUI5Version: "1.136.0", libs: { "sap.m": {} } } } });
    runs.push({ folder: EXTENSIONS_FOLDER, run: () => copiedProject(root, EXTENSIONS_FOLDER, EXTENSIONS_FOLDER, manifest) });
  }
  return runs;
}

/** Runs the UI5 linter on the freestyle applications and the extensions of the project `source`. */
export function ui5Lint(source: string, options: Ui5LintOptions = {}): Ui5LintResult {
  const root = path.resolve(source);
  const diagnostics = new Diagnostics();
  const runs = runsOf(root);
  const linter = options.linter ?? findUi5Linter(root);
  if (runs.length === 0) {
    diagnostics.info("UI5L002", `nothing for the UI5 linter: no freestyle application in ${WEBAPPS_FOLDER}/, no extension in ${EXTENSIONS_FOLDER}/`);
    return { root, ...(linter === undefined ? {} : { linter }), targets: [], diagnostics };
  }
  if (linter === undefined) {
    diagnostics.warning("UI5L002", "the UI5 linter is not installed: npm install --save-dev @ui5/linter in the project (or -g), then rapt ui5lint again. It depends on @sapui5/types, under the SAP Developer License Agreement: Open RAP Runtime does not ship it");
    return { root, targets: [], diagnostics };
  }
  const targets: Ui5LintTarget[] = [];
  for (const { folder, run: prepare } of runs) {
    const run = prepare();
    let findings = 0;
    try {
      const args = ["--format", "json", ...(options.fix === true ? ["--fix"] : []), ...run.patterns];
      const result = spawnSync(linter, args, { cwd: run.cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" });
      const output = result.stdout ?? "";
      let files: LintFile[] | undefined;
      try {
        const start = output.indexOf("[");
        files = start < 0 ? undefined : (JSON.parse(output.slice(start)) as LintFile[]);
      } catch {
        files = undefined;
      }
      if (files === undefined) {
        const reason = `${result.error?.message ?? ""}${result.stderr ?? ""}`.replace(/\s+/g, " ").trim() || `exit code ${String(result.status)}`;
        diagnostics.error("UI5L003", `the UI5 linter failed on ${folder}: ${reason.slice(0, 500)}`, { file: folder });
      } else {
        for (const file of files) {
          const name = run.source(file.filePath.replace(/\\/g, "/")) ?? `${folder}/${file.filePath}`;
          for (const message of file.messages) {
            findings++;
            const text = `${message.message}${message.ruleId === undefined ? "" : ` (${message.ruleId})`}`;
            const location = { file: name, ...(message.line === undefined ? {} : { line: message.line }), ...(message.column === undefined ? {} : { column: message.column }) };
            if (message.severity >= 2 || message.fatal === true) diagnostics.error("UI5L001", text, location);
            else diagnostics.warning("UI5L001", text, location);
          }
        }
      }
    } finally {
      run.done(options.fix === true);
    }
    targets.push({ folder, findings });
  }
  return { root, linter, targets, diagnostics };
}
