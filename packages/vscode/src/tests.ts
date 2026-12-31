/**
 * The ABAP Unit tests of the projects in the Testing view of VS Code (D195): `rapt test --list`
 * gives the classes, the test classes and the methods with their places; `rapt test --filter` runs
 * what the user selects, and its report gives each result with the line of the assertion.
 */

import path from "node:path";
import * as vscode from "vscode";
import { debugConfiguration, diagnosticPath, runJson, summary, type Cli, type RaptDiagnostic, type TestListResult, type TestRunResult } from "./rapt.js";

const EXCLUDE = "{**/node_modules/**,**/.rapt/**}";
/** The sources that hold test classes: a test include, a global test class. */
export const CLASS_SOURCE = /\.clas(\.testclasses)?\.abap$/i;

export interface UnitTestsOptions {
  cli: () => Cli;
  /** The errors of the test classes, for the Problems panel: `rapt check` leaves the test classes out. */
  publish: (root: string, list: RaptDiagnostic[]) => void;
  log: (text: string) => void;
  /** The port of the debugger; one more than the one of `rapt dev`, which may run at the same time. */
  debugPort: () => number;
}

/** What an item of the view stands for. */
interface Node {
  root: string;
  /** The text for `rapt test --filter`; undefined for a project. */
  filter?: string;
}

export class UnitTests implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController("rapt.abapUnit", "ABAP Unit (rapt)");
  private readonly nodes = new WeakMap<vscode.TestItem, Node>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** The last run of each project: rapt test generates into one folder. */
  private readonly running = new Map<string, Promise<void>>();
  /** VS Code asked for the tests: the view is open, or a test file. */
  private discovered = false;
  private readonly details = new WeakMap<vscode.FileCoverage, vscode.FileCoverageDetail[]>();

  public constructor(private readonly options: UnitTestsOptions) {
    this.controller.resolveHandler = async (item) => {
      if (item === undefined) await this.discover();
    };
    this.controller.refreshHandler = () => this.discover();
    this.controller.createRunProfile("Run", vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token), true);
    // D231: the tests wait for the debugger of VS Code, whose breakpoints are in the ABAP files
    this.controller.createRunProfile("Debug", vscode.TestRunProfileKind.Debug, (request, token) => this.run(request, token, "debug"), true);
    // D237: the ABAP statements the tests run, in the Test Coverage view and in the margin
    const coverage = this.controller.createRunProfile("Coverage", vscode.TestRunProfileKind.Coverage, (request, token) => this.run(request, token, "coverage"), true);
    coverage.loadDetailedCoverage = (_run, file) => Promise.resolve(this.details.get(file) ?? []);
  }

  public dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.controller.dispose();
  }

  /** Reads the test classes of every project of the workspace. */
  public async discover(): Promise<void> {
    this.discovered = true;
    const found = await vscode.workspace.findFiles("**/.abapgit.xml", EXCLUDE, 50);
    const roots = [...new Set(found.map((f) => path.dirname(f.fsPath)))].sort();
    for (const [id] of [...this.controller.items]) {
      if (!roots.includes(id)) this.controller.items.delete(id);
    }
    await Promise.all(roots.map((root) => this.list(root)));
  }

  /** A class of the project was saved, created or deleted: its tests are read again, once the changes stop. */
  public changed(root: string, file: string): void {
    if (!this.discovered || !CLASS_SOURCE.test(file)) {
      return;
    }
    clearTimeout(this.timers.get(root));
    this.timers.set(root, setTimeout(() => void this.list(root), 500));
  }

  private async list(root: string): Promise<void> {
    let result: TestListResult;
    try {
      result = await runJson<TestListResult>(this.options.cli(), ["test", root, "--list"], root);
    } catch (e) {
      this.options.log(`rapt test --list ${root}: ${(e as Error).message}`);
      return;
    }
    this.options.publish(root, result.diagnostics);
    const project = this.controller.items.get(root) ?? this.item(root, path.basename(root), vscode.Uri.file(root), { root });
    // a test include being written has no class to read: its tests stay as they were
    const unread = new Set(result.diagnostics.map((d) => diagnosticPath(root, d)));
    const objects = new Map<string, vscode.TestItem[]>();
    for (const [, object] of project.children) {
      objects.set(object.label, [...object.children].map(([, c]) => c).filter((c) => unread.has(c.uri?.fsPath)));
    }
    for (const c of result.classes) {
      const id = `${c.object}=>${c.class}`;
      const item = this.item(id, c.class, vscode.Uri.file(c.path), { root, filter: `${id}->` }, c.line);
      item.children.replace(c.methods.map((m) => this.item(`${id}->${m.name}`, m.name, vscode.Uri.file(m.path), { root, filter: `${id}->${m.name}` }, m.line)));
      objects.set(c.object, [...(objects.get(c.object) ?? []), item]);
    }
    project.children.replace(
      [...objects].filter(([, classes]) => classes.length > 0).map(([name, classes]) => {
        const object = this.item(name, name, classes[0]?.uri, { root, filter: `${name}=>` });
        object.children.replace(classes);
        return object;
      }),
    );
    if (project.children.size === 0) {
      this.controller.items.delete(root);
    } else {
      this.controller.items.add(project);
    }
  }

  private item(id: string, label: string, uri: vscode.Uri | undefined, node: Node, line?: number): vscode.TestItem {
    const item = this.controller.createTestItem(id, label, uri);
    if (line !== undefined) item.range = new vscode.Range(line - 1, 0, line - 1, 0);
    this.nodes.set(item, node);
    return item;
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, mode?: "debug" | "coverage"): Promise<void> {
    const run = this.controller.createTestRun(request);
    const selected = request.include ?? [...this.controller.items].map(([, item]) => item);
    const byProject = new Map<string, vscode.TestItem[]>();
    for (const item of selected) {
      const root = this.nodes.get(item)?.root;
      if (root !== undefined) byProject.set(root, [...(byProject.get(root) ?? []), item]);
    }
    const stop = new AbortController();
    const cancelled = token.onCancellationRequested(() => stop.abort());
    try {
      await Promise.all(
        [...byProject].map(([root, items]) => {
          const next = (this.running.get(root) ?? Promise.resolve()).then(() => this.runProject(root, items, request.exclude ?? [], run, stop.signal, mode));
          this.running.set(root, next);
          return next;
        }),
      );
    } finally {
      cancelled.dispose();
      run.end();
    }
  }

  private async runProject(root: string, items: vscode.TestItem[], exclude: readonly vscode.TestItem[], run: vscode.TestRun, signal: AbortSignal, mode: "debug" | "coverage" | undefined): Promise<void> {
    const tests = new Map<string, vscode.TestItem>();
    const collect = (item: vscode.TestItem): void => {
      if (exclude.includes(item)) return;
      if (item.children.size === 0) tests.set(item.id, item);
      for (const [, child] of item.children) collect(child);
    };
    items.forEach(collect);
    if (tests.size === 0 || signal.aborted) {
      return;
    }
    for (const test of tests.values()) run.started(test);
    const filters = items.map((item) => this.nodes.get(item)?.filter);
    // a project: all its tests
    const args = filters.includes(undefined) ? [] : filters.flatMap((f) => ["--filter", f as string]);
    const port = this.options.debugPort() + 1;
    if (mode === "coverage") args.push("--coverage");
    if (mode === "debug") {
      args.push("--inspect", "--inspect-port", String(port));
      // VS Code tries to attach until the project is compiled and its tests wait
      void vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root)), debugConfiguration(root, port, "RAP: debug the ABAP Unit tests", "test") as vscode.DebugConfiguration, { testRun: run });
    }
    let result: TestRunResult;
    try {
      result = await runJson<TestRunResult>(this.options.cli(), ["test", root, ...args], root, { signal, onStderr: (text) => run.appendOutput(text.replace(/\r?\n/g, "\r\n")) });
    } catch (e) {
      if (!signal.aborted) this.failAll(tests, run, new vscode.TestMessage((e as Error).message));
      return;
    }
    const errors = result.diagnostics.filter((d) => d.severity === "error");
    this.options.publish(root, errors.filter((d) => /\.testclasses\.abap$/i.test(d.file ?? "")));
    if (result.error !== undefined || errors.length > 0) {
      const [first] = errors;
      const message = new vscode.TestMessage(result.error ?? `The project does not compile (${summary(result.counts)}): ${first?.code} ${first?.message}`);
      const file = first === undefined ? undefined : diagnosticPath(root, first);
      if (file !== undefined) message.location = location(file, first?.line);
      this.failAll(tests, run, message);
      return;
    }
    for (const file of result.coverage ?? []) run.addCoverage(this.fileCoverage(file));
    for (const t of result.tests) {
      const item = tests.get(`${t.object}=>${t.class}->${t.method}`);
      if (item === undefined) {
        continue; // excluded, or another test whose name contains the filter
      }
      tests.delete(item.id);
      const messages = t.alerts.map((alert) => {
        const text = [alert.message, ...(alert.differences ?? [])].join("\n");
        const message = alert.expected !== undefined && alert.actual !== undefined ? vscode.TestMessage.diff(text, alert.expected, alert.actual) : new vscode.TestMessage(text);
        if (alert.file !== undefined) message.location = location(path.join(root, ...alert.file.split("/")), alert.line);
        return message;
      });
      if (t.status === "passed") run.passed(item, t.duration);
      else if (t.status === "failed") run.failed(item, messages, t.duration);
      else if (t.status === "error") run.errored(item, messages, t.duration);
      else run.skipped(item);
    }
    // removed from the sources since the list
    for (const item of tests.values()) run.skipped(item);
  }

  private fileCoverage(file: NonNullable<TestRunResult["coverage"]>[number]): vscode.FileCoverage {
    const methods = file.methods.filter((m) => m.statements > 0);
    const coverage = new vscode.FileCoverage(vscode.Uri.file(file.path), new vscode.TestCoverageCount(file.covered, file.statements), undefined, new vscode.TestCoverageCount(methods.filter((m) => m.covered > 0).length, methods.length));
    this.details.set(coverage, [
      ...methods.map((m) => new vscode.DeclarationCoverage(m.name, m.covered > 0, new vscode.Position(m.line - 1, 0))),
      ...file.lines.map((l) => new vscode.StatementCoverage(l.hits, new vscode.Position(l.line - 1, 0))),
    ]);
    return coverage;
  }

  private failAll(tests: ReadonlyMap<string, vscode.TestItem>, run: vscode.TestRun, message: vscode.TestMessage): void {
    for (const test of tests.values()) run.errored(test, message);
  }
}

function location(file: string, line = 1): vscode.Location {
  return new vscode.Location(vscode.Uri.file(file), new vscode.Position(line - 1, 0));
}
