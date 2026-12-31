/**
 * `rapt test` (decision D185): compiles the project with its ABAP Unit test classes into
 * `<src>/.rapt/test` and runs them, in a process of their own, with the runner of the runtime.
 */

import { spawn } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { UnitTestClass, UnitTestReport, UnitTestResult, UnitTestStatus } from "@open-rap/model";
import { generateApplication, writeFiles, type GeneratedFile, type GenerateOptions } from "./build.js";
import { lcov, readCoverage, type FileCoverage } from "./coverage.js";
import { linkFolder, runtimeDependencies } from "./dev.js";
import { formatDiagnostic, Diagnostics } from "./diagnostics.js";
import { TEST_INCLUDE, unitTestClasses } from "./gen/abap/unit-tests.js";
import { packageDir } from "./gen/vendor.js";
import { loadProject, type Project } from "./input/project.js";
import { loadSeed } from "./ir/seed.js";
import { buildModel } from "./ir/builder.js";
import { abaplintRegistry, syntaxCheck } from "./ir/handlers.js";
import { generateSql } from "./gen/sql.js";

export interface TestOptions extends GenerateOptions {
  /** Only the tests whose `CLASS_POOL=>TEST_CLASS->METHOD` contains one of the texts (upper or lower case). */
  filter?: string | readonly string[];
  /** Default: process.env. */
  env?: Record<string, string | undefined>;
  /** Where the output of the tests goes (default: stderr). */
  log?: (text: string) => void;
  /** `rapt test --inspect` (D231): the port, on this computer only, where the tests wait for a debugger. */
  inspect?: number;
  /** `rapt test --coverage` (D237): counts the ABAP statements the tests run. */
  coverage?: boolean;
}

export interface TestResult {
  root: string;
  diagnostics: Diagnostics;
  /** Undefined: the project does not compile, or the tests could not run (`error`). */
  tests?: UnitTestResult[];
  error?: string;
  /** With the option `coverage`: the classes of the project. */
  coverage?: FileCoverage[];
  /** The same as an LCOV file. */
  lcov?: string;
}

const GENERATED = ["model", "db", "abap", "components", "coverage"];

export async function runTests(source: string, options: TestOptions = {}): Promise<TestResult> {
  const { filter, env, log, inspect, coverage, ...generate } = options;
  const project = loadProject(source);
  const { root } = project;
  const { diagnostics, files } = await generateApplication(project, { ...generate, scaffold: false, tests: true, ...(inspect === undefined ? {} : { sourceMaps: true }) });
  if (files.length === 0) {
    return { root, diagnostics };
  }
  const runtimeDir = packageDir("@open-rap/runtime", "runtime", options.runtimeDir);
  const dependencies = runtimeDir === undefined ? undefined : runtimeDependencies(runtimeDir);
  if (runtimeDir === undefined || dependencies === undefined) {
    return { root, diagnostics, error: "the @open-rap/runtime package (built, with its node_modules) is needed: run pnpm install and pnpm build, or give --runtime <dir>" };
  }
  const components = componentDatabases(project);
  if ("error" in components) {
    return { root, diagnostics, error: components.error };
  }
  const outDir = path.join(root, ".rapt", "test");
  for (const folder of GENERATED) {
    rmSync(path.join(outDir, folder), { recursive: true, force: true });
  }
  writeFiles(outDir, [...files.filter((f) => GENERATED.includes(f.path.split("/")[0] as string)), ...components.files]);
  linkFolder(path.join(outDir, "node_modules"), dependencies);
  const script = path.join(outDir, "run-tests.mjs");
  writeFileSync(script, testScript(pathToFileURL(path.join(runtimeDir, "dist", "index.js")).href));
  const coverageDir = path.join(outDir, "coverage", "v8");
  const environment = env ?? process.env;
  try {
    const { tests } = await run(script, typeof filter === "string" ? [filter] : (filter ?? []), coverage === true ? { ...environment, NODE_V8_COVERAGE: coverageDir } : environment, log ?? ((text) => process.stderr.write(text)), inspect);
    if (coverage !== true) {
      return { root, diagnostics, tests };
    }
    mkdirSync(coverageDir, { recursive: true });
    const covered = readCoverage(project, coverageDir, path.join(outDir, "abap"));
    const report = path.join(outDir, "coverage", "lcov.info");
    writeFileSync(report, lcov(covered));
    return { root, diagnostics, tests, coverage: covered, lcov: report };
  } catch (error) {
    return { root, diagnostics, error: (error as Error).message };
  }
}

/** The test classes `rapt test` would run, without the methods the filter leaves out. */
export interface TestList {
  root: string;
  classes: UnitTestClass[];
  /** The syntax errors of the test includes, whose classes are missing from the list. */
  diagnostics: Diagnostics;
}

/** `rapt test --list` (D195): the test classes and their methods, read from the sources. Nothing is generated. */
export function listTests(source: string, filter: readonly string[] = []): TestList {
  const project = loadProject(source, { components: false });
  const registry = abaplintRegistry(project);
  const sources = project.files.filter((f) => f.type === "CLAS" && f.extension.endsWith("abap"));
  const diagnostics = new Diagnostics();
  const includes = sources.filter((f) => TEST_INCLUDE.test(f.fileName));
  if (includes.length > 0) {
    const found = new Diagnostics();
    syntaxCheck(project, registry, includes.map((f) => f.name), found);
    diagnostics.addAll(found.errors().filter((d) => includes.some((f) => f.path === d.file)));
    // a block that is not closed (IF without ENDIF): no statement is wrong, but the file has no classes
    for (const issue of registry.findIssues().filter((i) => i.getKey() === "structure")) {
      const file = includes.find((f) => f.fileName === issue.getFilename());
      if (file !== undefined && !diagnostics.errors().some((d) => d.file === file.path)) {
        diagnostics.error("ABP004", `ABAP syntax error: ${issue.getMessage()}`, { file: file.path, line: issue.getStart().getRow(), column: issue.getStart().getCol() });
      }
    }
  }
  const texts = filter.map((f) => f.toUpperCase());
  const classes = unitTestClasses(registry, sources.map((f) => ({ fileName: f.fileName, original: f.path })))
    .map((c) => ({ ...c, methods: c.methods.filter((m) => texts.length === 0 || texts.some((t) => `${c.object}=>${c.class}->${m.name}`.includes(t))) }))
    .filter((c) => c.methods.length > 0);
  return { root: project.root, classes, diagnostics };
}

/** The text of `rapt test --list`. */
export function formatTestList(classes: readonly UnitTestClass[]): string {
  const count = classes.reduce((n, c) => n + c.methods.length, 0);
  return `${[...classes.flatMap((c) => [`${c.object}=>${c.class}`, ...c.methods.map((m) => `  ${m.name} (${m.file}:${m.line})`)]), `${count} test(s)`].join("\n")}\n`;
}

/**
 * D159: the schema and the seed data of the components of the workspace the project reads, each
 * after its own components; the runner creates them in the database of the tests.
 */
function componentDatabases(project: Project): { files: GeneratedFile[] } | { error: string } {
  const files: GeneratedFile[] = [];
  const names: string[] = [];
  const visited = new Set<string>([realpathSync(project.root)]);
  const visit = (consumer: Project): string | undefined => {
    for (const { name, root } of consumer.components ?? []) {
      if (visited.has(realpathSync(root))) {
        continue;
      }
      visited.add(realpathSync(root));
      const component = loadProject(root);
      const error = visit(component);
      if (error !== undefined) {
        return error;
      }
      const { model, diagnostics } = buildModel(component);
      const seed = model === undefined ? {} : loadSeed(component, model, diagnostics);
      const [first] = diagnostics.errors();
      if (model === undefined || first !== undefined) {
        return `the component ${name} does not build: ${first === undefined ? "run rapt check on it" : formatDiagnostic(first)}`;
      }
      const folder = `components/${name}`;
      files.push({ path: `${folder}/model/model.json`, content: JSON.stringify(model) }, { path: `${folder}/db/schema.sql`, content: generateSql(model).schema });
      if (seed.json !== undefined) files.push({ path: `${folder}/db/seed.json`, content: JSON.stringify(seed.json) });
      if (seed.sql !== undefined) files.push({ path: `${folder}/db/seed.sql`, content: seed.sql });
      names.push(name);
    }
    return undefined;
  };
  const error = visit(project);
  return error === undefined ? { files: [...files, { path: "components/components.json", content: JSON.stringify(names) }] } : { error };
}

/** The number of tests of each status. */
export function countTests(tests: readonly UnitTestResult[]): Record<UnitTestStatus, number> {
  const counts: Record<UnitTestStatus, number> = { passed: 0, failed: 0, error: 0, skipped: 0 };
  for (const test of tests) {
    counts[test.status]++;
  }
  return counts;
}

/** The report of `rapt test` without --json. */
export function formatTests(tests: readonly UnitTestResult[]): string {
  const lines: string[] = [];
  let current = "";
  for (const test of tests) {
    const name = `${test.object}=>${test.class}`;
    if (name !== current) {
      lines.push(name);
      current = name;
    }
    lines.push(`  ${test.status.padEnd(7)} ${test.method}${test.status === "skipped" ? "" : ` (${test.duration} ms)`}`);
    for (const alert of test.alerts) {
      lines.push(`    ${alert.file === undefined ? `${test.file}:${test.line}` : `${alert.file}:${alert.line}`}: ${alert.message}`);
      if (alert.expected !== undefined) lines.push(`      expected: ${alert.expected}`);
      if (alert.actual !== undefined) lines.push(`      actual:   ${alert.actual}`);
      for (const difference of alert.differences ?? []) {
        lines.push(`      ${difference}`);
      }
    }
  }
  const counts = countTests(tests);
  lines.push(`${tests.length} test(s): ${counts.passed} passed, ${counts.failed} failed, ${counts.error} in error, ${counts.skipped} skipped`);
  return `${lines.join("\n")}\n`;
}

/** Runs the script; its report comes as a message, what the ABAP code or Node.js writes goes to `log`. */
function run(script: string, filter: readonly string[], env: Record<string, string | undefined>, log: (text: string) => void, inspect?: number): Promise<UnitTestReport> {
  // the components are in the database of the tests, not in the schemas of the environment
  const own = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith("RAPT_COMPONENT_")));
  return new Promise((resolve, reject) => {
    // the first line of a test may have a breakpoint: nothing runs before the debugger is there
    const debug = inspect === undefined ? [] : [`--inspect-wait=127.0.0.1:${inspect}`];
    const child = spawn(process.execPath, [...debug, script, ...filter], { cwd: path.dirname(script), env: own, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let answer: { report?: UnitTestReport; error?: string } | undefined;
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.on("data", (text: string) => log(text));
    }
    child.on("message", (message) => {
      answer = message as typeof answer;
    });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (answer?.report !== undefined) {
        resolve(answer.report);
      } else {
        reject(new Error(answer?.error ?? `the tests ended without a result (${signal ?? `exit code ${code}`})`));
      }
    });
  });
}

function testScript(runtimeUrl: string): string {
  return `// Generated by rapt test: runs the ABAP Unit tests with the runtime of Open RAP Runtime.
import { fileURLToPath } from "node:url";
import { runUnitTests } from ${JSON.stringify(runtimeUrl)};

// rapt test was stopped: so are the tests
process.on("disconnect", () => process.exit(1));
let answer;
try {
  answer = { report: await runUnitTests({ dir: fileURLToPath(new URL(".", import.meta.url)), filter: process.argv.slice(2) }) };
} catch (error) {
  answer = { error: error instanceof Error ? error.message : String(error) };
}
process.send(answer, () => process.exit(0));
`;
}
