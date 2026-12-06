/**
 * `rapt ui5lint` (D130): the UI5 linter of the user on the freestyle applications and the
 * extensions, its findings as diagnostics of the project (UI5L001 to UI5L003), its fixes in the
 * files of the project. With a stand-in for the linter; then, when the UI5 linter is installed
 * (`UI5LINT`: its `ui5lint`, or one found from the repository), the code that rapt generates
 * checked by it: no finding.
 */

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { newFreestyleApp } from "../src/authoring/freestyle.js";
import { generateDocsApp } from "../src/gen/docs/index.js";
import { generateLaunchpadUi } from "../src/gen/launchpad/index.js";
import { generateUi } from "../src/gen/ui/index.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { findUi5Linter, ui5Lint } from "../src/ui5lint.js";
import { fixtureVariant } from "./helpers.js";

const REPOSITORY = fileURLToPath(new URL("../../..", import.meta.url));
const folders: string[] = [];
const cleanups: Array<() => void> = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  for (const cleanup of cleanups) cleanup();
});

function temp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-ui5lint-test-"));
  folders.push(dir);
  return dir;
}

function write(root: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
}

/**
 * A stand-in for `ui5lint`: it writes its arguments and the files it sees to calls.log, reports
 * one error per manifest.json and one warning per controller, fails on a folder named "broken",
 * and with --fix appends a comment to the controllers.
 */
const STAND_IN = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
const files = [];
(function walk(dir, prefix) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const r = prefix + e.name; if (e.isDirectory()) walk(path.join(dir, e.name), r + "/"); else files.push(r); } })(process.cwd(), "");
fs.appendFileSync(process.env.UI5LINT_LOG, JSON.stringify({ args, files: files.filter((f) => f.startsWith("webapp/")).sort() }) + "\\n");
if (fs.readFileSync(path.join(process.cwd(), "webapp", "manifest.json"), "utf8").includes("broken")) { process.stderr.write("Unable to find a UI5 project"); process.exit(1); }
const out = [];
for (const f of files.filter((f) => f.startsWith("webapp/"))) {
  if (f.endsWith("manifest.json") && !args.some((a) => a.includes("ext"))) out.push({ filePath: f, messages: [{ ruleId: "no-outdated-manifest-version", severity: 2, line: 2, column: 3, message: "manifest.json must be migrated to Version 2" }] });
  if (f.endsWith(".controller.js") || f.includes("/controller/")) {
    out.push({ filePath: f, messages: [{ ruleId: "no-globals", severity: 1, line: 4, column: 7, message: "Access of global variable 'sap'" }] });
    if (args.includes("--fix")) fs.appendFileSync(path.join(process.cwd(), f), "// fixed\\n");
  }
}
process.stdout.write(JSON.stringify(out));
process.exit(out.length > 0 ? 1 : 0);
`;

/** A project with a freestyle application, a project of the SAP Fiori tools and extensions. */
function project(): { root: string; log: string } {
  const root = temp();
  const manifest = (id: string): string => JSON.stringify({ _version: "1.65.0", "sap.app": { id } });
  write(root, {
    "webapps/plain/manifest.json": manifest("z.plain"),
    "webapps/plain/controller/Main.controller.js": "sap.ui.define([], function () {});\n",
    "webapps/plain/.hidden/skip.js": "",
    "webapps/tools/ui5.yaml": "specVersion: '4.0'\n",
    "webapps/tools/webapp/manifest.json": manifest("z.tools"),
    "webapps/empty/readme.md": "not an application",
    "ext/controller/Travel.js": "sap.ui.define([], function () { return {}; });\n",
    "ext/fragment/Days.fragment.xml": "<core:FragmentDefinition xmlns:core=\"sap.ui.core\"/>",
    "node_modules/.bin/ui5lint": STAND_IN,
  });
  chmodSync(path.join(root, "node_modules", ".bin", "ui5lint"), 0o755);
  const log = path.join(root, "calls.log");
  process.env["UI5LINT_LOG"] = log;
  return { root, log };
}

const calls = (log: string): Array<{ args: string[]; files: string[] }> => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));

describe.skipIf(process.platform === "win32")("rapt ui5lint (D130)", () => {
  it("runs the linter of the project on each application and on the extensions, findings positioned in the project", () => {
    const { root, log } = project();
    const result = ui5Lint(root);
    expect(result.linter).toBe(path.join(root, "node_modules", ".bin", "ui5lint"));
    expect(result.targets).toEqual([
      { folder: "webapps/plain", findings: 2 },
      { folder: "webapps/tools", findings: 1 },
      { folder: "ext", findings: 1 },
    ]);
    expect(result.diagnostics.items.map((d) => `${d.file}:${d.line}:${d.column} ${d.severity} ${d.code} ${d.message}`)).toEqual([
      "webapps/plain/controller/Main.controller.js:4:7 warning UI5L001 Access of global variable 'sap' (no-globals)",
      "webapps/plain/manifest.json:2:3 error UI5L001 manifest.json must be migrated to Version 2 (no-outdated-manifest-version)",
      "webapps/tools/webapp/manifest.json:2:3 error UI5L001 manifest.json must be migrated to Version 2 (no-outdated-manifest-version)",
      "ext/controller/Travel.js:4:7 warning UI5L001 Access of global variable 'sap' (no-globals)",
    ]);
    const [plain, tools, ext] = calls(log);
    // a webapp folder: a copy as the webapp/ of a UI5 project (no hidden folder)
    expect(plain?.args).toEqual(["--format", "json"]);
    expect(plain?.files).toEqual(["webapp/controller/Main.controller.js", "webapp/manifest.json"]);
    // a project of the SAP Fiori tools: in place
    expect(tools?.files).toEqual(["webapp/manifest.json"]);
    // the extensions in the namespace of the generated UI, only them checked
    expect(ext?.args).toEqual(["--format", "json", "webapp/ext/**"]);
    expect(ext?.files).toEqual(["webapp/ext/controller/Travel.js", "webapp/ext/fragment/Days.fragment.xml", "webapp/manifest.json"]);
    // the files of the project unchanged without --fix
    expect(readFileSync(path.join(root, "ext", "controller", "Travel.js"), "utf8")).not.toContain("// fixed");
  });

  it("writes the fixes of the linter in the files of the project (--fix)", () => {
    const { root, log } = project();
    ui5Lint(root, { fix: true });
    expect(calls(log).every((call) => call.args.includes("--fix"))).toBe(true);
    expect(readFileSync(path.join(root, "ext", "controller", "Travel.js"), "utf8")).toContain("// fixed");
    expect(readFileSync(path.join(root, "webapps", "plain", "controller", "Main.controller.js"), "utf8")).toContain("// fixed");
    // nothing more than the fixed files
    expect(readFileSync(path.join(root, "webapps", "plain", "manifest.json"), "utf8")).not.toContain("fixed");
  });

  it("reports a failure of the linter, a missing linter, and a project without SAPUI5 code", () => {
    const { root } = project();
    write(root, { "webapps/plain/manifest.json": JSON.stringify({ _version: "1.65.0", "sap.app": { id: "broken" } }) });
    const failed = ui5Lint(root);
    expect(failed.diagnostics.items.find((d) => d.code === "UI5L003")).toMatchObject({ severity: "error", file: "webapps/plain", message: expect.stringContaining("Unable to find a UI5 project") });
    // the other folders checked all the same
    expect(failed.targets.map((t) => t.folder)).toEqual(["webapps/plain", "webapps/tools", "ext"]);

    rmSync(path.join(root, "node_modules"), { recursive: true });
    const missing = ui5Lint(root, {});
    if (findUi5Linter(root) === undefined) {
      expect(missing.diagnostics.items).toEqual([expect.objectContaining({ severity: "warning", code: "UI5L002", message: expect.stringContaining("npm install --save-dev @ui5/linter") })]);
      expect(missing.targets).toEqual([]);
    }
    const nothing = ui5Lint(temp());
    expect(nothing.diagnostics.items).toEqual([expect.objectContaining({ severity: "info", code: "UI5L002" })]);
  });
});

/** The UI5 linter of the machine: UI5LINT, else one installed in the repository or on the PATH. */
const LINTER = process.env["UI5LINT"] ?? findUi5Linter(REPOSITORY);

describe.skipIf(LINTER === undefined)("the code rapt generates, checked by the UI5 linter (D130)", () => {
  it("gives no finding on a new freestyle application, the generated UI, the launchpad and the documentation", () => {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    const root = variant.dir;
    expect(newFreestyleApp(root, "planning", { namespace: "z.cafe" }).ok).toBe(true);
    const { model } = buildModel(loadProject(root));
    // the generated applications, checked as freestyle ones would be
    const generated: Record<string, Array<{ path: string; content: string }>> = {
      generated: generateUi(model!),
      launchpad: generateLaunchpadUi({ title: "Launchpad", groups: [], tiles: [], spaces: [] } as never),
      docs: generateDocsApp([]),
    };
    for (const [name, files] of Object.entries(generated)) {
      write(root, Object.fromEntries(files.map((f) => [`webapps/${name}/${f.path}`, f.content])));
    }
    const result = ui5Lint(root, { linter: LINTER! });
    expect(result.diagnostics.items.map((d) => `${d.file}:${d.line}:${d.column} ${d.message}`)).toEqual([]);
    expect(result.targets.map((t) => t.folder)).toEqual(["webapps/docs", "webapps/generated", "webapps/launchpad", "webapps/planning"]);
  }, 300_000);
});
