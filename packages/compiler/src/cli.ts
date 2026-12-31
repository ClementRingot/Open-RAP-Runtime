#!/usr/bin/env node
/** rapt: command line of the RAP → Node.js compiler. */

import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateAbapGitFiles, type AbapGitResult } from "./authoring/abapgit.js";
import { renameProject } from "./authoring/rename.js";
import { draftTableFiles } from "./authoring/draft-tables.js";
import { generateObject, OBJECT_KINDS } from "./authoring/generate.js";
import { FLOORPLAN_CATALOG, OBJECT_CATALOG } from "./authoring/catalog.js";
import { floorplans } from "./authoring/floorplan.js";
import { newFreestyleApp } from "./authoring/freestyle.js";
import { serveAgent } from "./agent/server.js";
import { writeMcpFile } from "./authoring/mcp.js";
import { newBusinessObject, newFromTemplate } from "./authoring/new.js";
import { generateApplication, writeFiles, type GenerateOptions } from "./build.js";
import { parseArgs } from "node:util";
import { DevSession, type DevOptions } from "./dev.js";
import { countDiagnostics, formatDiagnostic, type Diagnostics } from "./diagnostics.js";
import { buildLaunchpad } from "./gen/launchpad/index.js";
import { loadProject } from "./input/project.js";
import { buildModel, type BuildOptions } from "./ir/builder.js";
import { LaunchpadDevSession, type LaunchpadDevOptions } from "./launchpad/dev.js";
import { registerApp, type RegisterResult } from "./launchpad/workspace.js";
import { formatCoverage } from "./coverage.js";
import { countTests, formatTestList, formatTests, listTests, runTests, type TestOptions } from "./test.js";
import { ui5Lint } from "./ui5lint.js";
import { COMPILER_VERSION } from "./version.js";
import { compareMetadata, comparisonReport } from "./conformance/metadata.js";

/** The commands of rapt: part of the public contract (docs/PUBLIC_API.md, D184), checked by public-api.test.ts. */
export const COMMANDS: readonly string[] = ["check", "ir", "build", "launchpad", "dev", "test", "new", "abapgit", "mcp", "generate", "floorplan", "freestyle", "ui5lint", "conformance", "agent"];

/** The options of the commands, part of the public contract as well. */
export const OPTIONS: Readonly<Record<string, { type: "string" | "boolean"; short?: string; multiple?: boolean }>> = {
  service: { type: "string" },
  mode: { type: "string" },
  binding: { type: "string" },
  "binding-type": { type: "string" },
  path: { type: "string" },
  out: { type: "string" },
  runtime: { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  json: { type: "boolean" },
  "fe-check": { type: "boolean" },
  inspect: { type: "boolean" },
  "inspect-port": { type: "string" },
  coverage: { type: "boolean" },
  prefix: { type: "string" },
  description: { type: "string" },
  check: { type: "boolean" },
  fix: { type: "boolean" },
  from: { type: "string" },
  for: { type: "string" },
  expose: { type: "string" },
  root: { type: "boolean" },
  type: { type: "string" },
  launchpad: { type: "string" },
  "no-launchpad": { type: "boolean" },
  filter: { type: "string", multiple: true },
  list: { type: "boolean" },
  "warnings-as-errors": { type: "boolean" },
  suffix: { type: "string" },
  sap: { type: "string" },
  title: { type: "string" },
  template: { type: "string" },
  namespace: { type: "string" },
  help: { type: "boolean", short: "h" },
};

const USAGE = `rapt ${COMPILER_VERSION}: compiles RAP sources (abapGit format) into a Node.js OData V4 application

Usage:
  rapt check <src> [--service <SRVD>]           report the diagnostics of the sources
  rapt ir    <src> [--service <SRVD>] [--out f] print (or write) the intermediate representation; printed,
                                                 the diagnostics go to stderr
  rapt build <src> --out <dir> [--service <SRVD>] generate the application into <dir>
  rapt launchpad <launchpad.json> --out <dir>    generate the launchpad into <dir>, with its applications built
                                                 from their sources into <dir>/apps/<id>
  rapt launchpad add <src> [--launchpad <file>]  add the application of <src> to the launchpad of the workspace
                                                 (created, titled "Launchpad", when there is none)
  rapt launchpad dev <launchpad.json> [--port n] the launchpad of the workspace in development: each application
                                                 with sources as in rapt dev, on the port of its url, behind the
                                                 launchpad (default port 8090), all rebuilt on change;
                                                 --inspect: a debugger for each application, from port 9229
  rapt dev   <src> [--port <n>] [--out <dir>]    build, run with an embedded database, rebuild on change;
                                                 --fe-check: where to point an SAP Fiori elements application,
                                                 run locally under your own SAP license (D79);
                                                 --inspect [--inspect-port <n>]: a debugger stops in the ABAP
                                                 of the behavior pools (default port 9229)
  rapt test  <src> [--filter <text>]…            run the ABAP Unit tests (test classes FOR TESTING) on a fresh
                                                 database in memory; exit code 1 when a test does not pass;
                                                 --list: their names and places, nothing runs;
                                                 --inspect: the tests wait for a debugger (default port 9229);
                                                 --coverage: the ABAP statements they run, also as LCOV
  rapt new   <src> <Entity> [--prefix Z…]        write the sources of a new business object (and their XML),
                                                 and add the application to the launchpad of the workspace;
                                                 --binding-type webapi: an API for other systems, without UI,
                                                 not in the launchpad
  rapt new   <src> --template management         a sales management application: customers, products, sales
                                                 orders with items (draft), numbering, status, print, export
                                                 (--prefix ZMG by default, at most 4 characters)
  rapt abapgit <src> [--check]                   write the abapGit XML files the sources lack, the draft
                                                 tables SAP needs included;
                                                 --suffix XYZ --out <dir>: a copy whose objects all end with
                                                 XYZ, for a shared SAP system such as the SAP BAIP trial (D83)
  rapt mcp   <src>                               write rapt/mcp.json: the MCP tools of the service, to describe;
                                                 the application then serves them at /mcp
  rapt generate <src> <kind> <name> [--from X]   write one new object (table, view, projection, behavior,
                                                 pool, metadata, access, service, binding…; no kind: the list)
  rapt floorplan <src> [<EntitySet> <fp>]       the floorplan of the UI of each root entity set: listReport,
                                                 worklist, analyticalListPage or formEntry (rapt/config.json);
                                                 choosing one adds the application to the launchpad
  rapt freestyle <src> <name>                    a new freestyle SAPUI5 application in <src>/webapps/<name>/ (D125), as
                                                 the Basic template of the SAP Fiori tools, on the service of the
                                                 project; adds its tile to the launchpad of the workspace
  rapt ui5lint <src> [--fix]                     the UI5 linter (@ui5/linter, installed in the project or globally) on
                                                 the freestyle applications (webapps/) and the extensions (ext/) (D130)
  rapt conformance compare <src> --sap <file>    compare the $metadata of the service with the one SAP BAIP generated
                                                 for the same sources (D90); --suffix XYZ: the suffix of the objects
                                                 on SAP (rapt abapgit --suffix), --out <file>: the report (Markdown)
  rapt agent [<workspace>]                       MCP server (stdio) of rapt for AI coding agents: check,
                                                 create objects, floorplans, abapGit, documentation

Options:
  --service <name>   service definition to build (required when the sources have several)
  --mode <mode>      standard (as on SAP, the default) or enhanced (Open RAP Runtime extensions);
                     overrides "mode" of rapt/config.json
  --binding <name>   service binding (default: the SRVB of the service, the UI one when it also has a
                     Web API binding, else <SRVD>_O4)
  --binding-type <t> ui or webapi (OData V4 - Web API: no UI information, no draft; default: the SRVB;
                     rapt new: the binding to create, default ui)
  --path <path>      service root path (default: /sap/opu/odata4/sap/<binding>/srvd/sap/<srvd>/0001/)
  --runtime <dir>    @open-rap/runtime package to embed in the application (default: next to rapt)
  --out <path>       output file (rapt ir) or folder (rapt build, rapt launchpad, rapt dev: <src>/.rapt/dev)
  --port <n>         port of the application (rapt dev, default: PORT, else 8080), of the launchpad
                     (rapt launchpad dev, default 8090)
  --host <address>   interface of rapt dev, rapt launchpad dev (default 127.0.0.1; 0.0.0.0: the network)
  --json             machine-readable output (rapt check, rapt build, rapt test, rapt new…: one JSON
                     object; rapt dev, rapt launchpad dev: one JSON event per line)
  --filter <text>    rapt test: only the tests whose CLASS_POOL=>TEST_CLASS->METHOD contains the text; several
                     times: one of the texts
  --list             rapt test: the test classes and their methods, without running them
  --prefix <Z…>      prefix of the object names (rapt new, default Z): ZRT → zrt_travel, ZRT_R_Travel…
  --description <t>  description of the business object (rapt new)
  --from <name>      rapt generate: the object the new one derives from (view ← table, projection ← view,
                     behavior/metadata/access ← entity)
  --for <name>       rapt generate: the BDEF of a pool, the service definition of a binding
  --expose <A,B>     rapt generate service: the exposed entities
  --root             rapt generate view: a root view entity
  --type <t>         rapt generate dataelement, domain: the built-in type (abap.char(10))
  --title <t>        rapt freestyle: the title of the application
  --namespace <ns>   rapt freestyle: the namespace of the application id (z.cafe → z.cafe.<name>)
  --check            report the missing XML files without writing them, exit code 1 if any (rapt abapgit)
  --fix              rapt ui5lint: let the UI5 linter fix what it can in the files
  --launchpad <file> the launchpad.json of rapt new, rapt floorplan, rapt launchpad add (default: the nearest
                     in the folder of the project or above, else <parent of the project>/launchpad.json)
  --no-launchpad     rapt new, rapt floorplan: do not add the application to a launchpad
  --warnings-as-errors
  -h, --help

Documentation: https://open-rap-runtime.abaper.app/docs/
Report a bug or request a feature: https://open-rap-runtime.abaper.app/feedback/
`;

/**
 * Writes the diagnostics: errors to stderr, the others to stdout, unless `toStderr` (rapt ir
 * without --out, whose stdout is the model: one JSON document a tool can parse).
 */
function report(diagnostics: Diagnostics, toStderr = false): void {
  for (const d of diagnostics.sorted()) {
    const line = formatDiagnostic(d);
    if (toStderr || d.severity === "error") {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }
}

export async function main(argv: string[]): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: OPTIONS,
    });
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const [command, source] = parsed.positionals;
  if (parsed.values["help"] === true || command === undefined) {
    process.stdout.write(USAGE);
    return command === undefined && parsed.values["help"] !== true ? 2 : 0;
  }
  if (!COMMANDS.includes(command)) {
    process.stderr.write(`unknown command ${command}\n\n${USAGE}`);
    return 2;
  }
  if (command === "agent") {
    return serveAgent(source ?? ".");
  }
  if (source === undefined) {
    process.stderr.write(`missing <src>\n\n${USAGE}`);
    return 2;
  }
  if (command === "new") {
    return newCommand(source, parsed.positionals[2], parsed.values, parsed.values["json"] === true);
  }
  if (command === "mcp") {
    const result = writeMcpFile(source, {
      ...(typeof parsed.values["service"] === "string" ? { service: parsed.values["service"] } : {}),
      ...(typeof parsed.values["mode"] === "string" ? { mode: parsed.values["mode"] } : {}),
    });
    if (parsed.values["json"] === true) {
      process.stdout.write(`${JSON.stringify({ command: "mcp", ok: result.error === undefined, root: path.resolve(source), ...result })}\n`);
      return result.error === undefined ? 0 : 1;
    }
    if (result.error !== undefined) {
      process.stderr.write(`${result.error}\n`);
      return 1;
    }
    process.stdout.write(`${result.file}: ${result.tools} tools (${result.added.length} new${result.removed.length === 0 ? "" : `, removed: ${result.removed.join(", ")}`})\n`);
    process.stdout.write("describe each tool in that file; the application serves them at /mcp (rapt dev, rapt build)\n");
    return 0;
  }
  if (command === "floorplan") {
    return floorplanCommand(source, parsed.positionals[2], parsed.positionals[3], parsed.values, parsed.values["json"] === true);
  }
  if (command === "freestyle") {
    return freestyleCommand(source, parsed.positionals[2], parsed.values, parsed.values["json"] === true);
  }
  if (command === "ui5lint") {
    return ui5LintCommand(source, parsed.values, parsed.values["json"] === true);
  }
  if (command === "generate") {
    return generateCommand(source, parsed.positionals[2], parsed.positionals[3], parsed.values, parsed.values["json"] === true);
  }
  if (command === "abapgit") {
    if (typeof parsed.values["suffix"] === "string") {
      return renamedCopyCommand(source, parsed.values["suffix"], parsed.values["out"], parsed.values["json"] === true);
    }
    return abapGitCommand(source, parsed.values["check"] === true, parsed.values["json"] === true);
  }
  if (command === "conformance") {
    if (source !== "compare") {
      process.stderr.write(`unknown command conformance ${source}\n\n${USAGE}`);
      return 2;
    }
    return conformanceCompareCommand(parsed.positionals[2], parsed.values, parsed.values["json"] === true);
  }
  if (command === "launchpad") {
    if (source === "add") {
      return launchpadAddCommand(parsed.positionals[2], parsed.values, parsed.values["json"] === true);
    }
    if (source === "dev") {
      return launchpadDev(parsed.positionals[2], parsed.values, parsed.values["json"] === true);
    }
    return launchpadCommand(source, parsed.values, parsed.values["json"] === true);
  }
  const options: GenerateOptions = {};
  if (typeof parsed.values["service"] === "string") options.service = parsed.values["service"];
  if (typeof parsed.values["binding"] === "string") options.binding = parsed.values["binding"];
  if (typeof parsed.values["binding-type"] === "string") options.bindingType = parsed.values["binding-type"];
  if (typeof parsed.values["mode"] === "string") options.mode = parsed.values["mode"];
  if (typeof parsed.values["path"] === "string") options.path = parsed.values["path"];
  if (typeof parsed.values["runtime"] === "string") options.runtimeDir = parsed.values["runtime"];

  const inspect = inspectPort(parsed.values);
  if (inspect === null) {
    process.stderr.write(`invalid --inspect-port ${String(parsed.values["inspect-port"])}\n`);
    return 2;
  }
  if (command === "dev") {
    return dev(source, options, parsed.values["out"], parsed.values["port"], parsed.values["json"] === true, parsed.values["host"], parsed.values["fe-check"] === true, inspect);
  }
  const json = parsed.values["json"] === true;
  if (command === "test") {
    const filter = (parsed.values["filter"] ?? []) as string[];
    return parsed.values["list"] === true ? testListCommand(source, filter, json) : testCommand(source, { ...options, filter, ...(inspect === undefined ? {} : { inspect }), ...(parsed.values["coverage"] === true ? { coverage: true } : {}) }, json);
  }
  const project = loadProject(source);
  if (command === "build") {
    const out = parsed.values["out"];
    if (typeof out !== "string") {
      process.stderr.write(`rapt build needs --out <dir>\n\n${USAGE}`);
      return 2;
    }
    const result = await generateApplication(project, options);
    const buildFailed = result.files.length === 0 || (parsed.values["warnings-as-errors"] === true && result.diagnostics.items.some((d) => d.severity === "warning"));
    if (!buildFailed) {
      writeFiles(out, result.files);
    }
    if (json) {
      writeJson("build", project.root, result.diagnostics, !buildFailed, buildFailed ? {} : { out: path.resolve(out), files: result.files.length });
      return buildFailed ? 1 : 0;
    }
    report(result.diagnostics);
    if (buildFailed) {
      return 1;
    }
    process.stdout.write(`${result.files.length} files written to ${path.resolve(out)}\n`);
    return 0;
  }
  // check: the whole generation (ABAP rewrite, check and transpilation), without writing
  const { model, diagnostics } = command === "check" ? await generateApplication(project, { ...options, scaffold: false }) : buildModel(project, options);
  const failed = diagnostics.hasErrors() || (parsed.values["warnings-as-errors"] === true && diagnostics.items.some((d) => d.severity === "warning"));

  switch (command) {
    case "check": {
      if (json) {
        writeJson("check", project.root, diagnostics, !failed);
        return failed ? 1 : 0;
      }
      report(diagnostics);
      const counts = { error: 0, warning: 0, info: 0 };
      for (const d of diagnostics.items) {
        counts[d.severity]++;
      }
      process.stdout.write(`${counts.error} error(s), ${counts.warning} warning(s), ${counts.info} info\n`);
      return failed ? 1 : 0;
    }
    case "ir": {
      // without --out, stdout is the model only: the diagnostics go to stderr (rapt ir | jq)
      report(diagnostics, typeof parsed.values["out"] !== "string");
      if (model === undefined || failed) {
        return 1;
      }
      const json = `${JSON.stringify(model, null, 2)}\n`;
      if (typeof parsed.values["out"] === "string") {
        mkdirSync(path.dirname(path.resolve(parsed.values["out"])), { recursive: true });
        writeFileSync(parsed.values["out"], json);
      } else {
        process.stdout.write(json);
      }
      return 0;
    }
    default:
      process.stderr.write(`unknown command ${command}\n\n${USAGE}`);
      return 2;
  }
}

/** `rapt test <src> --list` (D195): 1 when a test include has syntax errors, its tests are missing. */
function testListCommand(source: string, filter: string[], json: boolean): number {
  const { root, classes, diagnostics } = listTests(source, filter);
  const ok = !diagnostics.hasErrors();
  if (json) {
    const at = (p: { file: string; line: number }): { file: string; path: string; line: number } => ({ file: p.file, path: path.join(root, ...p.file.split("/")), line: p.line });
    writeJson("test", root, diagnostics, ok, {
      classes: classes.map((c) => ({ object: c.object, class: c.class, ...at(c), methods: c.methods.map((m) => ({ name: m.name, ...at(m) })) })),
    });
    return ok ? 0 : 1;
  }
  for (const d of diagnostics.errors()) {
    process.stderr.write(`${formatDiagnostic(d)}\n`);
  }
  process.stdout.write(formatTestList(classes));
  return ok ? 0 : 1;
}

/** `rapt test <src> [--filter <text>]` (D185): 1 when a test does not pass, or when no test matches the filter. */
async function testCommand(source: string, options: TestOptions, json: boolean): Promise<number> {
  const result = await runTests(source, options);
  const tests = result.tests ?? [];
  const counts = countTests(tests);
  const filter = typeof options.filter === "string" ? [options.filter] : (options.filter ?? []);
  const unmatched = result.tests !== undefined && tests.length === 0 && filter.some((f) => f !== "");
  const error = result.error ?? (unmatched ? `no test matches --filter ${filter.join(", ")}` : undefined);
  const ok = result.tests !== undefined && error === undefined && counts.failed === 0 && counts.error === 0;
  if (json) {
    const located = tests.map((t) => ({ ...t, path: path.join(result.root, ...t.file.split("/")) }));
    writeJson("test", result.root, result.diagnostics, ok, { ...(error === undefined ? {} : { error }), totals: counts, tests: located, ...(result.coverage === undefined ? {} : { coverage: result.coverage.map((f) => ({ ...f, path: path.join(result.root, ...f.file.split("/")) })), lcov: result.lcov }) });
    return ok ? 0 : 1;
  }
  // the diagnostics that keep the tests from running; rapt check shows the others
  for (const d of result.diagnostics.errors()) {
    process.stderr.write(`${formatDiagnostic(d)}\n`);
  }
  if (error !== undefined) {
    process.stderr.write(`${error}\n`);
  } else if (result.tests !== undefined) {
    process.stdout.write(tests.length === 0 ? "no ABAP Unit test: write a class FOR TESTING in <class>.clas.testclasses.abap\n" : formatTests(tests));
    if (result.coverage !== undefined && tests.length > 0) {
      process.stdout.write(`${formatCoverage(result.coverage)}${result.lcov}\n`);
    }
  }
  return ok ? 0 : 1;
}

/** `rapt conformance compare <src> --sap <file>` (D90): the $metadata of the service against the one of SAP BTP. */
async function conformanceCompareCommand(source: string | undefined, values: Record<string, unknown>, json: boolean): Promise<number> {
  const sap = values["sap"];
  if (source === undefined || typeof sap !== "string") {
    process.stderr.write(`rapt conformance compare needs <src> and --sap <metadata.xml>\n\n${USAGE}`);
    return 2;
  }
  if (!existsSync(sap)) {
    process.stderr.write(`${sap} does not exist\n`);
    return 1;
  }
  const options: GenerateOptions = { scaffold: false };
  if (typeof values["service"] === "string") options.service = values["service"];
  if (typeof values["mode"] === "string") options.mode = values["mode"];
  const project = loadProject(source);
  const result = await generateApplication(project, options);
  const metadata = result.files.find((f) => f.path === "odata/metadata.xml")?.content;
  if (metadata === undefined) {
    report(result.diagnostics);
    return 1;
  }
  const comparison = compareMetadata(readFileSync(sap, "utf8"), metadata, typeof values["suffix"] === "string" ? { suffix: values["suffix"] } : {});
  const out = values["out"];
  const text = comparisonReport(comparison, `$metadata of ${path.basename(path.resolve(source))} and SAP BAIP`);
  if (typeof out === "string") {
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, text);
  }
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "conformance compare", ok: true, root: project.root, same: comparison.same, differences: comparison.differences, ...(typeof out === "string" ? { out: path.resolve(out) } : {}) })}\n`);
    return 0;
  }
  if (typeof out === "string") {
    process.stdout.write(`${comparison.same} facts the same, ${comparison.differences.length} different: ${path.resolve(out)}\n`);
  } else {
    process.stdout.write(text);
  }
  return 0;
}

/** `rapt abapgit <src> --suffix XYZ --out <dir>` (D83): the abapGit copy of the project, every object renamed with the suffix. */
function renamedCopyCommand(source: string, suffix: string, out: unknown, json: boolean): number {
  if (typeof out !== "string") {
    process.stderr.write("rapt abapgit --suffix needs --out <dir>: the renamed copy is written there, the project is not changed\n");
    return 2;
  }
  let project: ReturnType<typeof loadProject>;
  let missing: string[];
  try {
    project = loadProject(source);
    missing = generateAbapGitFiles(source, { check: true }).written;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 2;
  }
  // the draft tables SAP needs and Open RAP Runtime creates itself (D84)
  const built = buildModel(project);
  const drafts = built.model === undefined ? [] : draftTableFiles(built.model, new Set(project.files.filter((f) => f.type === "TABL").map((f) => f.name)));
  // D164: rapt abapgit writes them in the project too; the copy adds those still missing
  missing = missing.filter((file) => !drafts.some((t) => file === `${path.relative(project.root, path.join(project.sourceRoot, t.fileName)).split(path.sep).join("/")}`));
  for (const table of drafts) {
    project.files.push({ path: `src/${table.fileName}`, absolute: path.join(project.sourceRoot, table.fileName), name: table.name, type: "TABL", extension: "xml", fileName: table.fileName, content: table.content });
  }
  const result = renameProject(project, suffix);
  result.errors.push(...drafts.flatMap((t) => t.errors));
  if (built.model === undefined) {
    result.errors.push(`the project does not build: run rapt check ${source}`);
  }
  if (missing.length > 0) {
    result.errors.push(`the abapGit files are not complete (${missing.join(", ")}): run rapt abapgit ${source} first`);
  }
  if (result.errors.length === 0) {
    const root = path.resolve(out);
    for (const file of result.files) {
      mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true });
      writeFileSync(path.join(root, file.path), file.content);
    }
    for (const extra of [".abapgit.xml", "src/package.devc.xml"]) {
      const from = path.join(project.root, extra);
      if (existsSync(from) && !result.files.some((f) => f.path === extra)) {
        mkdirSync(path.dirname(path.join(root, extra)), { recursive: true });
        copyFileSync(from, path.join(root, extra));
      }
    }
  }
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "abapgit", ok: result.errors.length === 0, root: path.resolve(source), suffix, out: path.resolve(out), renamed: result.renamed, files: result.files.length, errors: result.errors })}\n`);
    return result.errors.length === 0 ? 0 : 1;
  }
  for (const error of result.errors) {
    process.stderr.write(`error: ${error}\n`);
  }
  if (result.errors.length > 0) {
    return 1;
  }
  for (const r of result.renamed) {
    process.stdout.write(`${r.from} → ${r.to}\n`);
  }
  process.stdout.write(`${result.files.length} files written to ${path.resolve(out)}\n`);
  return 0;
}

function abapGitCommand(source: string, check: boolean, json: boolean): number {
  let result: AbapGitResult;
  try {
    result = generateAbapGitFiles(source, { check });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 2;
  }
  const errors = result.issues.filter((i) => i.severity === "error");
  const failed = errors.length > 0 || (check && result.written.length > 0);
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "abapgit", ok: !failed, root: path.resolve(source), check, ...result })}\n`);
    return failed ? 1 : 0;
  }
  for (const issue of result.issues) {
    const line = `${issue.file}:${issue.line}:${issue.column}: ${issue.severity} ${issue.code} ${issue.message}`;
    (issue.severity === "error" ? process.stderr : process.stdout).write(`${line}\n`);
  }
  for (const skipped of result.skipped) {
    process.stdout.write(`${skipped.file}: skipped, ${skipped.reason}\n`);
  }
  for (const file of result.written) {
    process.stdout.write(`${check ? "missing or outdated" : "written"}: ${file}\n`);
  }
  process.stdout.write(result.written.length === 0 ? "abapGit files up to date\n" : `${result.written.length} file(s) ${check ? "to write (run rapt abapgit)" : "written"}\n`);
  return failed ? 1 : 0;
}

/**
 * `rapt floorplan <src>`: the root entity sets and their floorplan; `rapt floorplan <src> <Set>
 * <floorplan>` sets it in rapt/config.json (D61).
 */
function floorplanCommand(source: string, set: string | undefined, floorplan: string | undefined, values: Record<string, unknown>, json: boolean): number {
  const result = floorplans(source, set, floorplan);
  // the application is created once its floorplan is chosen: it joins the launchpad (D69)
  const launchpad = result.ok && "file" in result ? register(result.root, values) : undefined;
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "floorplan", ...result, ...(launchpad === undefined ? {} : { launchpad }) })}\n`);
    return result.ok ? 0 : 1;
  }
  if (!result.ok) {
    process.stderr.write(`${result.error}\n`);
    return 1;
  }
  if ("file" in result) {
    process.stdout.write(`${result.set}: ${result.label} (${result.file})\n${launchpadLine(launchpad)}`);
    return 0;
  }
  if (result.webApi === true) {
    process.stdout.write(`${result.root}: an OData V4 - Web API (D76), without UI: no floorplan\n`);
    return 0;
  }
  for (const s of result.sets) process.stdout.write(`${s.set.padEnd(24)}${s.floorplan}${s.chosen ? "" : " (default, not chosen)"}\n`);
  process.stdout.write(`\nFloorplans:\n${FLOORPLAN_CATALOG.map((f) => `  ${f.floorplan.padEnd(20)}${f.label}: ${f.description}`).join("\n")}\n`);
  return 0;
}

/** `rapt ui5lint <src>` (D130): the UI5 linter on the freestyle applications and the extensions. */
function ui5LintCommand(source: string, values: Record<string, unknown>, json: boolean): number {
  const result = ui5Lint(source, { fix: values["fix"] === true });
  const failed = result.diagnostics.hasErrors() || (values["warnings-as-errors"] === true && result.diagnostics.items.some((d) => d.severity === "warning"));
  if (json) {
    writeJson("ui5lint", result.root, result.diagnostics, !failed, { ...(result.linter === undefined ? {} : { linter: result.linter }), targets: result.targets });
    return failed ? 1 : 0;
  }
  report(result.diagnostics);
  for (const target of result.targets) {
    process.stdout.write(`${target.folder}: ${target.findings === 0 ? "no finding" : `${target.findings} finding(s)`}\n`);
  }
  return failed ? 1 : 0;
}

/** `rapt freestyle <src> <name>` (D125): the start of a freestyle application, and its tile in the launchpad. */
function freestyleCommand(source: string, name: string | undefined, values: Record<string, unknown>, json: boolean): number {
  const option = (key: string): Record<string, string> => (typeof values[key] === "string" ? { [key]: values[key] as string } : {});
  const result = newFreestyleApp(source, name, { ...option("title"), ...option("namespace"), ...option("service") });
  const launchpad =
    result.ok && values["no-launchpad"] !== true
      ? registerApp(result.root, {
          ...(typeof values["launchpad"] === "string" ? { launchpad: values["launchpad"] } : {}),
          ...(typeof values["service"] === "string" ? { service: values["service"] } : {}),
          webapp: { name: result.name, title: result.title, icon: "sap-icon://add-document" },
        })
      : undefined;
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "freestyle", ...result, ...(launchpad === undefined ? {} : { launchpad }) })}\n`);
    return result.ok ? 0 : 1;
  }
  if (!result.ok) {
    process.stderr.write(`${result.error}\n`);
    return 1;
  }
  process.stdout.write(`${result.files.join("\n")}\n${result.title} (${result.id}): at /ui/webapps/${result.name}/index.html (rapt dev)\n${launchpadLine(launchpad)}`);
  return 0;
}

function generateCommand(source: string, kind: string | undefined, name: string | undefined, values: Record<string, unknown>, json: boolean): number {
  if (kind === undefined && json) {
    // the catalog of the objects, for the creation wizard of the VS Code extension (D61)
    process.stdout.write(`${JSON.stringify({ command: "generate", ok: true, root: path.resolve(source), kinds: OBJECT_CATALOG })}\n`);
    return 0;
  }
  if (kind === undefined || name === undefined) {
    process.stderr.write(`rapt generate needs a kind and a name, e.g. rapt generate . behavior ZR_Travel\n\nKinds:\n${Object.entries(OBJECT_KINDS)
      .map(([k, d]) => `  ${k.padEnd(11)}${d}`)
      .join("\n")}\n`);
    return 2;
  }
  const str = (key: string): string | undefined => (typeof values[key] === "string" ? (values[key] as string) : undefined);
  const expose = str("expose");
  const result = generateObject(source, kind, name, {
    ...(str("from") === undefined ? {} : { from: str("from") as string }),
    ...(str("for") === undefined ? {} : { for: str("for") as string }),
    ...(expose === undefined ? {} : { expose: expose.split(",").map((e) => e.trim()).filter((e) => e !== "") }),
    ...(values["root"] === true ? { root: true } : {}),
    ...(str("binding-type") === undefined ? {} : { bindingType: str("binding-type") as string }),
    ...(str("type") === undefined ? {} : { type: str("type") as string }),
    ...(str("description") === undefined ? {} : { description: str("description") as string }),
  });
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "generate", ok: result.error === undefined, root: path.resolve(source), kind, name, ...result })}\n`);
    return result.error === undefined ? 0 : 1;
  }
  if (result.error !== undefined) {
    process.stderr.write(`${result.error}\n`);
    return 1;
  }
  for (const file of result.written) {
    process.stdout.write(`written: ${file}\n`);
  }
  return 0;
}

function newCommand(source: string, entity: string | undefined, values: Record<string, unknown>, json: boolean): number {
  if (typeof values["template"] === "string") {
    return newTemplateCommand(source, values["template"], values, json);
  }
  if (entity === undefined) {
    process.stderr.write(`rapt new needs the name of the entity, e.g. rapt new . Travel --prefix ZRT\n`);
    return 2;
  }
  const bindingType = typeof values["binding-type"] === "string" ? values["binding-type"] : undefined;
  const result = newBusinessObject(source, entity, {
    ...(typeof values["prefix"] === "string" ? { prefix: values["prefix"] } : {}),
    ...(typeof values["description"] === "string" ? { description: values["description"] } : {}),
    ...(bindingType === undefined ? {} : { bindingType }),
  });
  // a Web API has no UI: it does not join the launchpad (D76)
  const webApi = bindingType?.toLowerCase() === "webapi";
  if (json) {
    const launchpad = result.error === undefined && !webApi ? register(source, values) : undefined;
    process.stdout.write(`${JSON.stringify({ command: "new", ok: result.error === undefined, root: path.resolve(source), ...result, ...(launchpad === undefined ? {} : { launchpad }) })}\n`);
    return result.error === undefined ? 0 : 1;
  }
  if (result.error !== undefined) {
    process.stderr.write(`${result.error}\n`);
    return 1;
  }
  for (const file of result.written) {
    process.stdout.write(`written: ${file}\n`);
  }
  process.stdout.write(webApi ? "launchpad: a Web API has no UI, it is not added to the launchpad\n" : launchpadLine(register(source, values)));
  process.stdout.write(`next: rapt dev ${source}\n`);
  return 0;
}

/** `rapt new <src> --template <name>` (D148): the sources of a template application. */
function newTemplateCommand(source: string, template: string, values: Record<string, unknown>, json: boolean): number {
  const result = newFromTemplate(source, template, {
    ...(typeof values["prefix"] === "string" ? { prefix: values["prefix"] } : {}),
    ...(typeof values["mode"] === "string" ? { mode: values["mode"] } : {}),
  });
  if (json) {
    const launchpad = result.error === undefined ? register(source, values) : undefined;
    process.stdout.write(`${JSON.stringify({ command: "new", ok: result.error === undefined, root: path.resolve(source), template, ...result, ...(launchpad === undefined ? {} : { launchpad }) })}\n`);
    return result.error === undefined ? 0 : 1;
  }
  if (result.error !== undefined) {
    process.stderr.write(`${result.error}\n`);
    return 1;
  }
  for (const file of result.written) {
    process.stdout.write(`written: ${file}\n`);
  }
  process.stdout.write(launchpadLine(register(source, values)));
  process.stdout.write(`next: rapt dev ${source}\n`);
  return 0;
}

/** Adds the application of a project to the launchpad of the workspace, unless --no-launchpad (D69). */
function register(root: string, values: Record<string, unknown>): RegisterResult | undefined {
  if (values["no-launchpad"] === true) {
    return undefined;
  }
  return registerApp(root, {
    ...(typeof values["launchpad"] === "string" ? { launchpad: values["launchpad"] } : {}),
    ...(typeof values["service"] === "string" ? { service: values["service"] } : {}),
  });
}

function launchpadLine(result: RegisterResult | undefined): string {
  if (result === undefined) return "";
  if (result.error !== undefined) return `launchpad: not added (${result.error})\n`;
  if (result.webApi === true) return `launchpad: not added, the project is an OData V4 - Web API (no UI)\n`;
  if (!result.added) return `launchpad: ${result.app?.id ?? "the application"} already in ${result.file}\n`;
  if (typeof result.tile?.["webapp"] === "string") return `launchpad: tile ${String(result.tile["title"])} (${result.app?.id ?? ""}) added to ${result.file}${result.created ? " (created)" : ""}\n`;
  return `launchpad: ${result.app?.id ?? ""} added to ${result.file}${result.created ? " (created)" : ""}\n`;
}

/** `rapt launchpad add <src>`: the application of <src> in the launchpad of the workspace (D69). */
function launchpadAddCommand(source: string | undefined, values: Record<string, unknown>, json: boolean): number {
  if (source === undefined) {
    process.stderr.write(`rapt launchpad add needs the folder of the project, e.g. rapt launchpad add .\n`);
    return 2;
  }
  const result = registerApp(source, {
    ...(typeof values["launchpad"] === "string" ? { launchpad: values["launchpad"] } : {}),
    ...(typeof values["service"] === "string" ? { service: values["service"] } : {}),
  });
  if (json) {
    process.stdout.write(`${JSON.stringify({ command: "launchpad add", ok: result.error === undefined, root: path.resolve(source), ...result })}\n`);
  } else if (result.error !== undefined) {
    process.stderr.write(`${result.error}\n`);
  } else {
    process.stdout.write(launchpadLine(result));
  }
  return result.error === undefined ? 0 : 1;
}

/** `rapt launchpad <launchpad.json> --out <dir>`: the launchpad and the applications of its sources (D37, D69). */
async function launchpadCommand(file: string, values: Record<string, unknown>, json: boolean): Promise<number> {
  const out = values["out"];
  if (typeof out !== "string") {
    process.stderr.write(`rapt launchpad needs --out <dir>\n\n${USAGE}`);
    return 2;
  }
  const runtimeDir = values["runtime"];
  const result = await buildLaunchpad(file, { outDir: out, ...(typeof runtimeDir === "string" ? { runtimeDir } : {}) });
  const failed = result.files.length === 0 || (values["warnings-as-errors"] === true && result.diagnostics.items.some((d) => d.severity === "warning"));
  if (!failed) {
    writeFiles(out, result.files);
  }
  if (json) {
    const diagnostics = result.diagnostics.sorted().map((d) => (d.file === undefined ? d : { ...d, path: path.resolve(path.dirname(path.resolve(file)), d.file) }));
    const apps = result.apps.map((a) => ({ id: a.id, source: a.source, out: a.out }));
    process.stdout.write(`${JSON.stringify({ command: "launchpad", ok: !failed, root: path.dirname(path.resolve(file)), file: path.resolve(file), ...(failed ? {} : { out: path.resolve(out), files: result.files.length }), apps, counts: countDiagnostics(diagnostics), diagnostics })}\n`);
    return failed ? 1 : 0;
  }
  report(result.diagnostics);
  if (failed) {
    return 1;
  }
  for (const app of result.apps) {
    process.stdout.write(`${app.id}: built from ${app.source} into ${app.out}\n`);
  }
  process.stdout.write(`${result.files.length} files written to ${path.resolve(out)}\n`);
  return 0;
}

/** `rapt check --json`, `rapt build --json`: diagnostics with absolute paths, for tools. */
function writeJson(command: string, root: string, diagnostics: Diagnostics, ok: boolean, extra: Record<string, unknown> = {}): void {
  const sorted = diagnostics.sorted().map((d) => (d.file === undefined ? d : { ...d, path: path.join(root, ...d.file.split("/")) }));
  process.stdout.write(`${JSON.stringify({ command, ok, root, ...extra, counts: countDiagnostics(sorted), diagnostics: sorted })}\n`);
}

/** The port of --inspect and --inspect-port (D219): undefined without them, null for an invalid one. */
function inspectPort(values: Record<string, unknown>): number | undefined | null {
  if (values["inspect"] !== true && values["inspect-port"] === undefined) return undefined;
  const port = Number(values["inspect-port"] ?? "9229");
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

/** rapt dev: runs until SIGINT or SIGTERM. */
async function dev(source: string, generate: GenerateOptions, out: unknown, port: unknown, json: boolean, host: unknown, feCheck: boolean, inspect: number | undefined): Promise<number> {
  const options: DevOptions = { ...generate };
  if (feCheck) options.feCheck = true;
  if (typeof host === "string") options.host = host;
  if (json) options.events = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
  if (typeof out === "string") options.outDir = out;
  if (typeof port === "string") {
    const value = Number(port);
    if (!Number.isInteger(value) || value <= 0 || value > 65535) {
      process.stderr.write(`invalid --port ${port}\n`);
      return 2;
    }
    options.port = value;
  }
  if (inspect !== undefined) options.inspect = inspect;
  const session = new DevSession(source, options);
  const stopped = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => void session.close().then(resolve));
    }
  });
  await session.watch();
  await stopped;
  return 0;
}

/** `rapt launchpad dev <launchpad.json>`: the launchpad and its applications in development (D75); runs until SIGINT or SIGTERM. */
async function launchpadDev(file: string | undefined, values: Record<string, unknown>, json: boolean): Promise<number> {
  if (file === undefined) {
    process.stderr.write(`rapt launchpad dev needs the launchpad.json, e.g. rapt launchpad dev launchpad.json\n`);
    return 2;
  }
  const options: LaunchpadDevOptions = {};
  if (typeof values["host"] === "string") options.host = values["host"];
  if (typeof values["out"] === "string") options.outDir = values["out"];
  if (typeof values["runtime"] === "string") options.runtimeDir = values["runtime"];
  if (json) options.events = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
  if (typeof values["port"] === "string") {
    const value = Number(values["port"]);
    if (!Number.isInteger(value) || value <= 0 || value > 65535) {
      process.stderr.write(`invalid --port ${values["port"]}\n`);
      return 2;
    }
    options.port = value;
  }
  const inspect = inspectPort(values);
  if (inspect === null) {
    process.stderr.write(`invalid --inspect-port ${String(values["inspect-port"])}\n`);
    return 2;
  }
  if (inspect !== undefined) options.inspect = inspect;
  const session = new LaunchpadDevSession(file, options);
  const stopped = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => void session.close().then(resolve));
    }
  });
  if (!(await session.start())) {
    await session.close();
    return 1;
  }
  await stopped;
  return 0;
}

/**
 * Whether `script` (process.argv[1]) is the module at `moduleUrl`: compares the real paths, so
 * that relative paths, symbolic links (npm bin) and Windows paths (backslashes, drive letter case,
 * 8.3 short names) are recognized.
 */
export function isEntryPoint(moduleUrl: string, script: string | undefined, realpath: (p: string) => string = realpathSync.native): boolean {
  if (script === undefined) {
    return false;
  }
  try {
    const self = realpath(fileURLToPath(moduleUrl));
    const invoked = realpath(path.resolve(script));
    return process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked;
  } catch {
    return false;
  }
}

// not when imported (the rapt of the npm package @open-rap/cli imports main, D65)
if (isEntryPoint(import.meta.url, process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
