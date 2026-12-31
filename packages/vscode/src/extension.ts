/**
 * Open RAP Runtime for VS Code: a thin layer over the rapt command line (`--json`). The commands,
 * the Problems panel, the status bar and the UI preview all come from `rapt check`, `rapt build`
 * and `rapt dev`; the extension compiles nothing itself.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import {
  appLabel,
  appRoots,
  diagnosticPath,
  DevProcess,
  debugConfiguration,
  devArgs,
  devContext,
  findProjectRoot,
  launchpadDevArgs,
  position,
  resolveCli,
  runJson,
  summary,
  newArgs,
  templateArgs,
  SERVICE_KINDS,
  BINDING_TYPES,
  bindingName,
  validEntityName,
  GENERATE_KINDS,
  LAUNCHPAD_FILE,
  launchpadNotice,
  launchpadSources,
  menuContext,
  projectObjects,
  unchosenFloorplans,
  wizardArgs,
  agentServers,
  feedbackUrl,
  terminalShims,
  workspaceLaunchpad,
  type CatalogEntry,
  type AbapGitResult,
  type GenerateResult,
  type Cli,
  type DevEvent,
  type LaunchpadAddResult,
  type LaunchpadResult,
  type NewResult,
  type RaptDiagnostic,
} from "./rapt.js";
import { RapObjectsProvider } from "./tree.js";
import { UnitTests } from "./tests.js";
import { openWizard } from "./wizard.js";

const SEVERITY: Record<RaptDiagnostic["severity"], vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
};

let extensionPath = "";
let output: vscode.OutputChannel;
let diagnostics: vscode.DiagnosticCollection;
/** The findings of the UI5 linter (D130), apart from those of rapt check. */
let ui5LintDiagnostics: vscode.DiagnosticCollection;
/** The errors of the ABAP Unit test classes (D195), which rapt check leaves out. */
let testDiagnostics: vscode.DiagnosticCollection;
let unitTests: UnitTests;
let status: vscode.StatusBarItem;
let dev:
  | {
      process: DevProcess;
      mode: "app" | "launchpad";
      /** The project (app), the folder of launchpad.json (launchpad). */
      root: string;
      /** The projects it builds, by application id (launchpad: from the `apps` event). */
      roots: Map<string, string>;
      url?: string;
      opened?: boolean;
      /** The port of the debugger (rapt dev --inspect, D219; the first one of a launchpad, D231). */
      inspect?: number;
      /** The launchpad.json of a launchpad session. */
      file?: string;
      /** The port of the debugger of each application of a launchpad, by id. */
      inspects?: Map<string, number>;
      /** The last build has no running server. */
      failed?: boolean;
    }
  | undefined;
/** Files with diagnostics, by project root (to clear them on the next run). */
const reported = new Map<string, vscode.Uri[]>();
const reportedLint = new Map<string, vscode.Uri[]>();
const reportedTests = new Map<string, vscode.Uri[]>();
const checkTimers = new Map<string, NodeJS.Timeout>();

function config(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("rapt");
}

/** Not searched for projects: dependencies, the work folder of rapt dev, the generated applications. */
const EXCLUDE = "{**/node_modules/**,**/.rapt/**,**/out/**}";

/** The launchpad.json of the workspace, one for all its applications (D69). */
function launchpadFile(): string | undefined {
  const workspaceFile = vscode.workspace.workspaceFile;
  return workspaceLaunchpad(
    (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
    workspaceFile?.scheme === "file" ? workspaceFile.fsPath : undefined,
  );
}

/** `--launchpad <file>`: rapt new and rapt floorplan add the application to the launchpad of the workspace. */
function launchpadArgs(): string[] {
  const file = launchpadFile();
  return file === undefined ? [] : ["--launchpad", file];
}

function notifyLaunchpad(result: LaunchpadAddResult | undefined): void {
  const notice = launchpadNotice(result);
  if (notice === undefined) return;
  output.appendLine(`launchpad : ${notice}`);
  if (result?.error !== undefined) {
    void vscode.window.showWarningMessage(`RAP: application ${notice}`);
  }
  scheduleMenuContext();
}

function cli(): Cli {
  const cliPath = config().get<string>("cliPath");
  const nodePath = config().get<string>("nodePath");
  return resolveCli({
    ...(cliPath === undefined ? {} : { cliPath }),
    ...(nodePath === undefined ? {} : { nodePath }),
    bundledCli: path.join(extensionPath, "rapt", "node_modules", "@open-rap", "compiler", "dist", "cli.js"),
    workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
    execPath: process.execPath,
  });
}

/** The project of the active editor, else one of the workspace (asked when there are several). */
async function project(uri?: vscode.Uri): Promise<string | undefined> {
  const file = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (file?.scheme === "file") {
    const stop = vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath;
    // a folder of the explorer, or a file: findProjectRoot starts from the folder of its argument
    const isFolder = uri !== undefined && (await vscode.workspace.fs.stat(file).then((s) => s.type === vscode.FileType.Directory, () => false));
    const root = findProjectRoot(isFolder ? path.join(file.fsPath, ".abapgit.xml") : file.fsPath, stop);
    if (root !== undefined) {
      return root;
    }
  }
  const found = await vscode.workspace.findFiles("**/.abapgit.xml", EXCLUDE, 50);
  const roots = [...new Set(found.map((f) => path.dirname(f.fsPath)))].sort();
  if (roots.length <= 1) {
    if (roots.length === 0) {
      void vscode.window.showWarningMessage("RAP: no abapGit project (.abapgit.xml) in the workspace.");
    }
    return roots[0];
  }
  const picked = await vscode.window.showQuickPick(
    roots.map((root) => ({ label: path.basename(root), description: vscode.workspace.asRelativePath(root), root })),
    { placeHolder: "RAP project" },
  );
  return picked?.root;
}

function rangeOf(uri: vscode.Uri, d: RaptDiagnostic): vscode.Range {
  const { line, character } = position(d);
  const document = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
  if (document === undefined || line >= document.lineCount) {
    return new vscode.Range(line, character, line, character + 1);
  }
  const text = document.lineAt(line);
  if (d.column === undefined) {
    return new vscode.Range(line, text.firstNonWhitespaceCharacterIndex, line, text.range.end.character);
  }
  return document.getWordRangeAtPosition(new vscode.Position(line, character), /[\w\\/~%-]+/) ?? new vscode.Range(line, character, line, text.range.end.character);
}

/** Shows the diagnostics of a project; those without a file go to the project's descriptor. */
function publish(root: string, list: RaptDiagnostic[], collection = diagnostics, published = reported, source = "rapt"): void {
  for (const uri of published.get(root) ?? []) {
    collection.delete(uri);
  }
  const byFile = new Map<string, vscode.Diagnostic[]>();
  for (const d of list) {
    const file = diagnosticPath(root, d) ?? path.join(root, ".abapgit.xml");
    const uri = vscode.Uri.file(file);
    const diagnostic = new vscode.Diagnostic(rangeOf(uri, d), d.message, SEVERITY[d.severity]);
    diagnostic.source = source;
    diagnostic.code = d.code;
    byFile.set(file, [...(byFile.get(file) ?? []), diagnostic]);
  }
  const uris: vscode.Uri[] = [];
  for (const [file, items] of byFile) {
    const uri = vscode.Uri.file(file);
    collection.set(uri, items);
    uris.push(uri);
  }
  published.set(root, uris);
}

async function check(root: string, quiet = false): Promise<void> {
  try {
    const result = await runJson(cli(), ["check", root], root);
    publish(root, result.diagnostics);
    if (!dev) {
      showStatus(result.ok ? "$(pass)" : "$(error)", `RAP: ${summary(result.counts)}`, result.ok ? undefined : "workbench.actions.view.problems");
    }
    if (!quiet) {
      const message = `RAP ${path.basename(root)}: ${summary(result.counts)}`;
      void (result.ok ? vscode.window.showInformationMessage(message) : vscode.window.showErrorMessage(message, "Problems").then((a) => a && vscode.commands.executeCommand("workbench.actions.view.problems")));
    }
  } catch (e) {
    cliFailed(e as Error);
  }
}

/** The applications of the workspace (projects with a service definition), the current one included. */
async function workspaceApps(current?: string): Promise<string[]> {
  const files = await vscode.workspace.findFiles(SOURCE_FILES, EXCLUDE);
  const roots = appRoots(files.map((f) => f.fsPath));
  return current === undefined || roots.some((r) => path.resolve(r) === path.resolve(current)) ? roots : [current, ...roots];
}

function appName(root: string): string {
  return appLabel(root, (vscode.workspace.workspaceFolders ?? []).map((f) => ({ name: f.name, path: f.uri.fsPath })));
}

function cliFailed(error: Error): void {
  output.appendLine(error.message);
  void vscode.window.showErrorMessage(`RAP: ${error.message.split("\n")[0]}`, "Settings", "Log").then((action) => {
    if (action === "Settings") {
      void vscode.commands.executeCommand("workbench.action.openSettings", "rapt.cliPath");
    } else if (action === "Log") {
      output.show();
    }
  });
}

/** "Build the application…": the launchpad with every application, or this application alone (D69). */
async function build(root: string): Promise<void> {
  const file = launchpadFile();
  if (file !== undefined) {
    // the launchpad gathers every application of the workspace; only a standalone build leaves it out (D72)
    const apps = await workspaceApps(root);
    const names = apps.map(appName);
    const mode = await vscode.window.showQuickPick(
      [
        {
          label: `Launchpad of the workspace (${apps.length} application${apps.length === 1 ? "" : "s"})`,
          description: names.join(", "),
          detail: `rapt launchpad ${file}: the launchpad and each application of the workspace, a single origin (SSO)`,
          launchpad: true,
        },
        { label: `${appName(root)} alone (standalone)`, description: "without a launchpad", detail: `rapt build ${root}`, launchpad: false },
      ],
      { title: "RAP: build for deployment", placeHolder: "What to deploy?", ignoreFocusOut: true },
    );
    if (mode === undefined) {
      return;
    }
    if (mode.launchpad) {
      if (await prepareLaunchpad(file, true, apps)) {
        await buildLaunchpad(file);
      }
      return;
    }
  }
  if (!(await ensureFloorplans(root))) {
    return;
  }
  await ensureAbapGit(root);
  const defaultOut = path.join(root, "out", path.basename(root));
  const chosen = await vscode.window.showInputBox({ prompt: "Folder of the generated application", value: defaultOut, ignoreFocusOut: true });
  if (chosen === undefined) {
    return;
  }
  // the progress ends with the command: the message of the result is shown after it, not awaited inside it
  // (an unanswered message would keep the progress spinning)
  const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `RAP: generating ${appName(root)}` }, async () => {
    try {
      return await runJson(cli(), ["build", root, "--out", chosen], root);
    } catch (e) {
      cliFailed(e as Error);
      return undefined;
    }
  });
  if (result === undefined) return;
  publish(root, result.diagnostics);
  if (result.ok) {
    void vscode.window.showInformationMessage(`RAP: ${result.files ?? 0} files written to ${result.out ?? chosen}`, "Open folder").then((action) => {
      if (action !== undefined) {
        void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path.join(result.out ?? chosen, "package.json")));
      }
    });
  } else {
    void vscode.window.showErrorMessage(`RAP: generation failed, ${summary(result.counts)}`);
  }
}

/** The folder of a new business object: the folder clicked, else the project, else the workspace. */
async function newBoFolder(uri?: vscode.Uri): Promise<string | undefined> {
  if (uri?.scheme === "file") {
    const isFolder = await vscode.workspace.fs.stat(uri).then((s) => s.type === vscode.FileType.Directory, () => false);
    const start = isFolder ? path.join(uri.fsPath, ".abapgit.xml") : uri.fsPath;
    return findProjectRoot(start, vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath) ?? (isFolder ? uri.fsPath : path.dirname(uri.fsPath));
  }
  const found = await vscode.workspace.findFiles("**/.abapgit.xml", EXCLUDE, 2);
  if (found.length > 0) {
    return project();
  }
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 1) {
    return folders[0]?.uri.fsPath;
  }
  const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: "Create the BO here" });
  return picked?.[0]?.fsPath;
}

/** `rapt new --template management` (D148): a sales management application to start from. */
async function newTemplate(uri?: vscode.Uri): Promise<void> {
  const root = await newBoFolder(uri);
  if (root === undefined) {
    return;
  }
  const title = "RAP: new sales management application";
  const prefix = await vscode.window.showInputBox({
    title,
    prompt: "Prefix of the objects: Z or Y and at most 3 more letters or digits (ZMG gives zmg_sorder, ZMG_R_SalesOrder…)",
    value: "ZMG",
    ignoreFocusOut: true,
    validateInput: (value) => (/^[ZYzy][A-Za-z0-9]{0,3}$/.test(value) ? undefined : "Z or Y and at most 3 more letters or digits"),
  });
  if (prefix === undefined) {
    return;
  }
  const mode = await vscode.window.showQuickPick(
    [
      { label: "standard", detail: "As on SAP: the print form is rendered by the Adobe Document Services", mode: "standard" as const },
      { label: "enhanced", detail: "Open RAP Runtime extensions: the print form is an HTML template rendered by the application", mode: "enhanced" as const },
    ],
    { title, placeHolder: "Mode of the project", ignoreFocusOut: true },
  );
  if (mode === undefined) {
    return;
  }
  try {
    const result = await runJson<NewResult>(cli(), [...templateArgs(root, "management", prefix.toUpperCase(), mode.mode), ...launchpadArgs()], root);
    if (!result.ok) {
      void vscode.window.showErrorMessage(`RAP: ${result.error ?? "creation failed"}`);
      return;
    }
    output.appendLine(`rapt new --template management: ${result.written.join(", ")}`);
    notifyLaunchpad(result.launchpad);
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "README.md")));
    const action = await vscode.window.showInformationMessage(`RAP: sales management application created (${result.written.length} files).`, "Start rapt dev");
    if (action !== undefined) {
      await devStart(root);
    }
  } catch (e) {
    cliFailed(e as Error);
  }
}

async function newBo(uri?: vscode.Uri): Promise<void> {
  const root = await newBoFolder(uri);
  if (root === undefined) {
    return;
  }
  // a Fiori application, or a Web API for other systems: the type of the service binding (D76)
  const kind = await vscode.window.showQuickPick(
    SERVICE_KINDS.map((k) => ({ label: k.label, detail: k.detail, service: k })),
    { title: "RAP: new business object", placeHolder: "What is the service for?", ignoreFocusOut: true },
  );
  if (kind === undefined) {
    return;
  }
  const webApi = kind.service.bindingType === "webapi";
  const entity = await vscode.window.showInputBox({
    title: "RAP: new business object",
    prompt: "Entity name (e.g. Travel, SalesOrder)",
    ignoreFocusOut: true,
    validateInput: (value) => (validEntityName(value) ? undefined : "Letters and digits, starting with a letter"),
  });
  if (entity === undefined) {
    return;
  }
  const prefix = await vscode.window.showInputBox({
    title: "RAP: new business object",
    prompt: "Prefix of the objects (Z or Y…): ZRT gives zrt_travel, ZRT_R_Travel, ZBP_RT_R_TRAVEL…",
    value: config().get<string>("new.prefix") || "Z",
    ignoreFocusOut: true,
    validateInput: (value) => (/^[ZYzy][A-Za-z0-9_]*$/.test(value) ? undefined : "Starts with Z or Y"),
  });
  if (prefix === undefined) {
    return;
  }
  const description = await vscode.window.showInputBox({ title: "RAP: new business object", prompt: "Description", value: entity, ignoreFocusOut: true });
  if (description === undefined) {
    return;
  }
  try {
    const result = await runJson<NewResult>(cli(), [...newArgs(root, entity, prefix, description, kind.service.bindingType), ...launchpadArgs()], root);
    if (!result.ok) {
      void vscode.window.showErrorMessage(`RAP: ${result.error ?? "creation failed"}`);
      return;
    }
    output.appendLine(`rapt new ${entity}: ${result.written.join(", ")}`);
    notifyLaunchpad(result.launchpad);
    const behavior = result.written.find((f) => f.endsWith(".bdef.asbdef") && f.includes("_r_"));
    if (behavior !== undefined) {
      await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, behavior)));
    }
    const created = webApi ? `RAP: ${entity} created as a Web API (${result.written.length} files): no UI, not in the launchpad; rapt dev serves it with a development OAuth server.` : `RAP: ${entity} created (${result.written.length} files).`;
    const action = await vscode.window.showInformationMessage(created, "Start rapt dev");
    if (action !== undefined) {
      await devStart(root);
    }
  } catch (e) {
    cliFailed(e as Error);
  }
}

/** "New RAP object…": rapt generate, with the object to derive from picked in a list (D46). */
async function generate(root: string): Promise<void> {
  const title = "RAP: new object";
  const picked = await vscode.window.showQuickPick(
    GENERATE_KINDS.map((k) => ({ label: k.label, description: k.kind, option: k })),
    { title, placeHolder: "Object type", ignoreFocusOut: true },
  );
  if (picked === undefined) {
    return;
  }
  const kind = picked.option;
  const args = ["generate", root, kind.kind];
  let source: string | undefined;
  if (kind.source !== undefined) {
    const files = await vscode.workspace.findFiles(new vscode.RelativePattern(root, "**/*.{astabl,xml,asddls,asbdef,srvdsrv}"), EXCLUDE);
    const candidates = projectObjects(files.map((f) => f.fsPath))[kind.source.of];
    source = await vscode.window.showQuickPick(candidates, { title, placeHolder: kind.source.prompt, ignoreFocusOut: true });
    if (source === undefined) {
      return;
    }
  }
  // a binding: UI (a Fiori application) or Web API (for other systems), D76
  let bindingType: "ui" | "webapi" | undefined;
  if (kind.kind === "binding") {
    const type = await vscode.window.showQuickPick(
      BINDING_TYPES.map((t) => ({ label: t.label, detail: t.detail, type: t.bindingType })),
      { title, placeHolder: "Binding type", ignoreFocusOut: true },
    );
    if (type === undefined) {
      return;
    }
    bindingType = type.type;
  }
  const name = await vscode.window.showInputBox({
    title,
    prompt: `Object name (${kind.label})`,
    value: source !== undefined && bindingType !== undefined ? bindingName(source, bindingType) : source !== undefined && kind.name !== undefined ? kind.name(source) : "",
    ignoreFocusOut: true,
    validateInput: (value) => (/^[A-Za-z][A-Za-z0-9_]*$/.test(value) ? undefined : "Letters, digits and _, starting with a letter"),
  });
  if (name === undefined) {
    return;
  }
  args.push(name);
  if (source !== undefined && kind.source !== undefined) {
    args.push(kind.source.option, source);
  }
  if (bindingType === "webapi") {
    args.push("--binding-type", "webapi");
  }
  if (kind.kind === "view") {
    const root = await vscode.window.showQuickPick(["Root view entity", "Child view entity"], { title, ignoreFocusOut: true });
    if (root === undefined) {
      return;
    }
    if (root.startsWith("Root")) {
      args.push("--root");
    }
  }
  try {
    const result = await runJson<GenerateResult>(cli(), args, root);
    if (!result.ok) {
      void vscode.window.showErrorMessage(`RAP: ${result.error ?? "creation failed"}`);
      return;
    }
    output.appendLine(`rapt generate ${kind.kind} ${name}: ${result.written.join(", ")}`);
    const main = result.written.find((f) => !f.endsWith(".xml") && f !== ".abapgit.xml") ?? result.written[0];
    if (main !== undefined) {
      await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, main)));
    }
  } catch (e) {
    cliFailed(e as Error);
  }
}

/** The objects of a project, by kind, to derive the new objects from. */
async function objectsOf(root: string): Promise<Record<string, string[]>> {
  const files = await vscode.workspace.findFiles(new vscode.RelativePattern(root, "**/*.{astabl,xml,asddls,asbdef,srvdsrv}"), EXCLUDE);
  return projectObjects(files.map((f) => f.fsPath));
}

let objectsView: RapObjectsProvider | undefined;
let contextTimer: NodeJS.Timeout | undefined;

/** The context keys that grey out the commands not yet possible: no project, no service (D66). */
async function updateMenuContext(): Promise<void> {
  const files = await vscode.workspace.findFiles(SOURCE_FILES, EXCLUDE);
  const { projects, apps } = menuContext(files.map((f) => f.fsPath));
  await vscode.commands.executeCommand("setContext", "rapt.projects", projects);
  await vscode.commands.executeCommand("setContext", "rapt.apps", apps);
  await vscode.commands.executeCommand("setContext", "rapt.hasProject", Object.keys(projects).length > 0);
  await vscode.commands.executeCommand("setContext", "rapt.hasApp", Object.keys(apps).length > 0);
  const own = launchpadFile();
  const hasLaunchpad = (own !== undefined && existsSync(own)) || (await vscode.workspace.findFiles(`**/${LAUNCHPAD_FILE}`, EXCLUDE, 1)).length > 0;
  await vscode.commands.executeCommand("setContext", "rapt.hasLaunchpad", hasLaunchpad);
}

function scheduleMenuContext(): void {
  clearTimeout(contextTimer);
  contextTimer = setTimeout(() => void updateMenuContext(), 300);
}

const SOURCE_FILES = "**/{.abapgit.xml,*.astabl,*.asddls,*.asddlxs,*.asdcls,*.asbdef,*.srvdsrv,*.acds,*.abap}";

/** "New RAP object (wizard)": the wizard of the catalog of rapt generate, like ADT (D61). */
async function newObject(root: string, kind?: string): Promise<void> {
  let catalog: CatalogEntry[];
  try {
    catalog = (await runJson<{ kinds: CatalogEntry[] }>(cli(), ["generate", root], root)).kinds;
  } catch (e) {
    cliFailed(e as Error);
    return;
  }
  openWizard({
    title: `New RAP object — ${path.basename(root)}`,
    catalog,
    objects: await objectsOf(root),
    ...(kind === undefined ? {} : { kind }),
    finish: async (answer) => {
      const entry = catalog.find((e) => e.kind === answer.kind);
      if (entry === undefined) return "Unknown object type";
      const args = wizardArgs(root, entry, answer.name, answer.description, answer.values);
      if (typeof args === "string") return args;
      if (args[0] === "new") args.push(...launchpadArgs());
      try {
        const result = await runJson<GenerateResult & { launchpad?: LaunchpadAddResult }>(cli(), args, root);
        if (!result.ok) return result.error ?? "creation failed";
        output.appendLine(`rapt ${args[0]} ${answer.kind} ${answer.name}: ${result.written.join(", ")}`);
        notifyLaunchpad(result.launchpad);
        objectsView?.refresh();
        const main = result.written.find((f) => !f.endsWith(".xml") && !f.endsWith(".json") && f !== ".abapgit.xml") ?? result.written[0];
        if (main !== undefined) {
          await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, main)));
        }
        // a complete business object created as a Web API (D76); a binding alone keeps the project as it is
        const webApi = args[0] === "new" && args.includes("webapi");
        void vscode.window.showInformationMessage(`RAP: ${answer.name} created (${result.written.length} files)${webApi ? ": a Web API, without UI, not in the launchpad" : ""}.`);
        return undefined;
      } catch (e) {
        return (e as Error).message.split("\n")[0];
      }
    },
  });
}

/** "Choose the floorplan of the application": per root entity set, with what each floorplan is for (D61). */
async function floorplan(root: string): Promise<void> {
  const answer = await floorplans(root);
  if (answer === undefined) return;
  if (answer.webApi === true) {
    void vscode.window.showInformationMessage("RAP: this service is an OData V4 - Web API (service binding): it has no UI, so no floorplan. For a Fiori application, add a UI binding (New RAP object… > Service binding, type ui).");
    return;
  }
  if (answer.sets.length === 0) {
    void vscode.window.showWarningMessage("RAP: the service exposes no root entity.");
    return;
  }
  const set = answer.sets.length === 1 ? answer.sets[0] : (await vscode.window.showQuickPick(answer.sets.map((s) => ({ label: s.set, description: s.chosen ? s.floorplan : "to choose", s })), { title: "RAP: floorplan of the application", placeHolder: "Root entity set" }))?.s;
  if (set === undefined) return;
  if (await pickFloorplan(root, answer, set, false)) {
    void vscode.window.showInformationMessage(`RAP: floorplan of ${set.set} saved (rapt/config.json).${devCovers(root) ? "" : " Start rapt dev to see it."}`);
  }
}

/** "Check with the UI5 linter" (D130): the freestyle applications and the extensions, in the Problems panel. */
async function ui5Lint(root: string): Promise<void> {
  try {
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "RAP: UI5 linter…" }, () =>
      runJson<{ ok: boolean; counts: Record<string, number>; diagnostics: RaptDiagnostic[]; linter?: string; targets: Array<{ folder: string; findings: number }> }>(cli(), ["ui5lint", root], root),
    );
    publish(root, result.diagnostics, ui5LintDiagnostics, reportedLint, "ui5lint");
    if (result.linter === undefined) {
      const missing = result.diagnostics.find((d) => d.code === "UI5L002");
      void vscode.window.showWarningMessage(`RAP: ${missing?.message ?? "the UI5 linter is not installed"}`);
      return;
    }
    const findings = result.targets.reduce((n, t) => n + t.findings, 0);
    const message = `RAP ${path.basename(root)}: UI5 linter, ${findings === 0 ? "no finding" : `${findings} finding(s)`} (${result.targets.map((t) => t.folder).join(", ")})`;
    void (findings === 0 ? vscode.window.showInformationMessage(message) : vscode.window.showWarningMessage(message, "Problems").then((a) => a && vscode.commands.executeCommand("workbench.actions.view.problems")));
  } catch (e) {
    cliFailed(e as Error);
  }
}

/** "New freestyle application…" (D125): a name, a template, an entity set; the folder is opened. */
async function freestyle(root: string): Promise<void> {
  // a new freestyle SAPUI5 application, as the Basic template of the SAP Fiori tools (D125)
  const name = await vscode.window.showInputBox({
    title: `RAP: new freestyle application of ${appName(root)}`,
    prompt: "Folder name, in webapps/ (lower-case letters, digits and -)",
    validateInput: (v) => (/^[a-z][a-z0-9-]*$/.test(v) ? undefined : "lower-case letters, digits and -, starting with a letter"),
  });
  if (name === undefined) return;
  try {
    const result = await runJson<{ ok: boolean; error?: string; files?: string[]; launchpad?: LaunchpadAddResult }>(cli(), ["freestyle", root, name, ...launchpadArgs()], root);
    if (!result.ok) {
      void vscode.window.showErrorMessage(`RAP: ${result.error ?? "failed"}`);
      return;
    }
    output.appendLine(`rapt freestyle ${name}: ${(result.files ?? []).join(", ")}`);
    notifyLaunchpad(result.launchpad);
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "webapps", name, "view", "Main.view.xml")));
    void vscode.window.showInformationMessage(`RAP: freestyle application ${name} written in webapps/${name}.${devCovers(root) ? "" : " Start rapt dev to open it."}`);
  } catch (e) {
    cliFailed(e as Error);
  }
}

type FloorplanAnswer = { sets: Array<{ set: string; floorplan: string; chosen?: boolean }>; floorplans: Array<{ floorplan: string; label: string; description: string; needs: string }>; webApi?: boolean };

async function floorplans(root: string): Promise<FloorplanAnswer | undefined> {
  try {
    return await runJson<FloorplanAnswer>(cli(), ["floorplan", root], root);
  } catch (e) {
    cliFailed(e as Error);
    return undefined;
  }
}

/** Asks the floorplan of an entity set and writes it; false when cancelled or refused. */
async function pickFloorplan(root: string, answer: FloorplanAnswer, set: FloorplanAnswer["sets"][number], required: boolean): Promise<boolean> {
  const picked = await vscode.window.showQuickPick(
    answer.floorplans.map((f) => ({ label: `${set.chosen === true && f.floorplan === set.floorplan ? "$(check) " : ""}${f.label}`, description: f.floorplan, detail: `${f.description} Annotations: ${f.needs}`, f })),
    {
      title: `RAP: floorplan of ${appName(root)} — ${set.set}${required ? " (required before generating the application)" : ""}`,
      placeHolder: `${appName(root)}: how do users work on ${set.set}?`,
      matchOnDetail: true,
      ignoreFocusOut: required,
    },
  );
  if (picked === undefined) return false;
  try {
    const result = await runJson<{ ok: boolean; error?: string; file: string; launchpad?: LaunchpadAddResult }>(cli(), ["floorplan", root, set.set, picked.f.floorplan, ...launchpadArgs()], root);
    if (!result.ok) {
      void vscode.window.showErrorMessage(`RAP: ${result.error ?? "failed"}`);
      return false;
    }
    output.appendLine(`rapt floorplan ${set.set}: ${picked.f.floorplan} (${result.file})`);
    notifyLaunchpad(result.launchpad);
    return true;
  } catch (e) {
    cliFailed(e as Error);
    return false;
  }
}

/** The floorplan of each root entity set is chosen before the application is generated (D66). */
async function ensureFloorplans(root: string): Promise<boolean> {
  const answer = await floorplans(root);
  if (answer === undefined) return false;
  for (const name of unchosenFloorplans(answer.sets)) {
    const set = answer.sets.find((s) => s.set === name);
    if (set !== undefined && !(await pickFloorplan(root, answer, set, true))) {
      void vscode.window.showWarningMessage(`RAP: choose the floorplan of ${name} to generate the application.`);
      return false;
    }
  }
  return true;
}

/** "Show the intermediate representation": rapt ir, in an editor (model.json). */
async function showIr(root: string): Promise<void> {
  const target = path.join(root, ".rapt", "model.json");
  try {
    await runJson(cli(), ["ir", root, "--out", target], root).catch(() => undefined);
    if (!existsSync(target)) {
      void vscode.window.showErrorMessage("RAP: the intermediate representation could not be built (see \"Check the BO\").");
      return;
    }
    await vscode.window.showTextDocument(vscode.Uri.file(target), { preview: true });
  } catch (e) {
    cliFailed(e as Error);
  }
}

/**
 * The launchpad.json of the launchpad commands: the one clicked in the explorer, else the launchpad
 * of the workspace (D69), else one of the workspace. Without any, the launchpad of the workspace
 * when the workspace has applications: rapt launchpad add creates it with them (D72).
 */
async function pickLaunchpad(uri?: unknown): Promise<string | undefined> {
  if (uri instanceof vscode.Uri && uri.scheme === "file" && path.basename(uri.fsPath) === LAUNCHPAD_FILE) {
    return uri.fsPath;
  }
  const own = launchpadFile();
  if (own !== undefined && existsSync(own)) {
    return own;
  }
  const files = await vscode.workspace.findFiles(`**/${LAUNCHPAD_FILE}`, EXCLUDE, 20);
  if (files.length > 0) {
    return files.length === 1 ? files[0]?.fsPath : (await vscode.window.showQuickPick(files.map((f) => ({ label: vscode.workspace.asRelativePath(f), f })), { placeHolder: LAUNCHPAD_FILE }))?.f.fsPath;
  }
  if (own !== undefined && (await workspaceApps()).length > 0) {
    return own;
  }
  void vscode.window.showWarningMessage("RAP: no application in the workspace yet. The launchpad gathers the applications: create one first (\"New complete business object\").");
  return undefined;
}

/**
 * Before generating or running a launchpad: when it is the launchpad of the workspace, each
 * application of the workspace in it (D72); then the floorplan of each application of its sources,
 * asked when missing (D66), and their abapGit files for a deployment (D73). False when cancelled.
 */
async function prepareLaunchpad(file: string, deploy: boolean, apps?: string[]): Promise<boolean> {
  const own = launchpadFile();
  let checked: string[] = [];
  if (own !== undefined && samePath(file, own)) {
    checked = apps ?? (await workspaceApps());
    if (!(await gatherApps(file, checked, deploy))) return false;
  }
  const done = new Set(checked.map((c) => path.resolve(c)));
  for (const source of launchpadSources(file, existsSync(file) ? readFileSync(file, "utf8") : "")) {
    if (done.has(path.resolve(source)) || !existsSync(source)) continue;
    if (!(await ensureFloorplans(source))) {
      return false;
    }
    if (deploy) await ensureAbapGit(source);
  }
  return true;
}

/** "Build the launchpad": rapt launchpad of the launchpad of the workspace (D69, D72). */
async function launchpad(uri?: unknown): Promise<void> {
  const file = await pickLaunchpad(uri);
  if (file === undefined) return;
  if (await prepareLaunchpad(file, true)) {
    await buildLaunchpad(file);
  }
}

/**
 * The applications of the workspace in its launchpad (D72): the floorplan of each one is asked when
 * missing, application by application, then the application is added (what is there is kept).
 */
async function gatherApps(file: string, apps: string[], abapGit = true): Promise<boolean> {
  for (const app of apps) {
    if (!(await ensureFloorplans(app))) {
      return false;
    }
    if (abapGit) await ensureAbapGit(app);
    try {
      notifyLaunchpad(await runJson<LaunchpadAddResult>(cli(), ["launchpad", "add", app, "--launchpad", file], app));
    } catch (e) {
      cliFailed(e as Error);
      return false;
    }
  }
  return true;
}

/** rapt launchpad <launchpad.json> --out <folder>: the launchpad and the applications of its sources (prepared by prepareLaunchpad). */
async function buildLaunchpad(file: string): Promise<void> {
  const base = path.dirname(file);
  const target = await vscode.window.showInputBox({ prompt: "Folder of the generated launchpad (with its applications)", value: path.join(base, "out", "launchpad"), ignoreFocusOut: true });
  if (target === undefined) return;
  const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "RAP: building the launchpad and its applications" }, async () => {
    try {
      return await runJson<LaunchpadResult>(cli(), ["launchpad", file, "--out", target], base);
    } catch (e) {
      cliFailed(e as Error);
      return undefined;
    }
  });
  if (result === undefined) return;
  publish(base, result.diagnostics.map((d) => (d.path === undefined && d.file === undefined ? { ...d, path: file } : d)));
  if (result.ok) {
    void vscode.window
      .showInformationMessage(`RAP: launchpad and ${result.apps.length} application(s) built in ${result.out ?? target} (docker compose up).`, "Open folder")
      .then((action) => {
        if (action !== undefined) {
          void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path.join(result.out ?? target, "docker-compose.yml")));
        }
      });
  } else {
    void vscode.window.showErrorMessage(`RAP: launchpad not built, ${summary(result.counts)} (Problems panel).`);
  }
}

/** "Generate the MCP server of the service": rapt/mcp.json, opened to describe each tool (D47). */
async function mcp(root: string): Promise<void> {
  try {
    const result = await runJson<GenerateResult & { tools: number; added: string[]; removed: string[]; file: string }>(cli(), ["mcp", root], root);
    if (!result.ok) {
      void vscode.window.showErrorMessage(`RAP: ${result.error ?? "generation failed"}`);
      return;
    }
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, result.file)));
    const port = config().get<number>("dev.port") ?? 8080;
    output.appendLine(`rapt mcp: ${result.tools} tools (${result.added.length} new). Connect: claude mcp add --transport http rap http://localhost:${port}/mcp`);
    void vscode.window.showInformationMessage(
      `RAP: ${result.tools} MCP tools. Describe each tool in rapt/mcp.json; the application serves them at /mcp (rapt dev: http://localhost:${port}/mcp).`,
    );
  } catch (e) {
    cliFailed(e as Error);
  }
}

/** "Choose the mode of the project": standard (as on SAP) or enhanced, in rapt/config.json (D45). */
async function setMode(root: string): Promise<void> {
  const file = path.join(root, "rapt", "config.json");
  let current: Record<string, unknown> = {};
  try {
    current = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  } catch {
    current = {};
  }
  const picked = await vscode.window.showQuickPick(
    [
      { label: "standard", description: "As on SAP: what would not activate on SAP is refused", picked: current["mode"] !== "enhanced" },
      { label: "enhanced", description: "Open RAP Runtime extensions: managed + unmanaged save on a custom entity, mandatory fields checked, enumerations in OData", picked: current["mode"] === "enhanced" },
    ],
    { title: "RAP: mode of the project", placeHolder: `Current mode: ${current["mode"] === "enhanced" ? "enhanced" : "standard"}`, ignoreFocusOut: true },
  );
  if (picked === undefined) {
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...current, mode: picked.label }, null, 2)}\n`);
  void vscode.window.showInformationMessage(`RAP: mode ${picked.label} (rapt/config.json)`);
  await check(root, true);
}

/**
 * Before a build: the abapGit files that are missing (.abapgit.xml, the XML of each object) are
 * written, so that the built sources import into an SAP system as they are (D73). Existing files
 * are kept; a failure is logged and does not stop the build.
 */
async function ensureAbapGit(root: string): Promise<void> {
  try {
    const result = await runJson<AbapGitResult>(cli(), ["abapgit", root], root);
    if (result.written.length === 0) return;
    output.appendLine(`rapt abapgit ${root}: ${result.written.length} missing abapGit file(s) written`);
    for (const file of result.written) output.appendLine(`  written: ${file}`);
    for (const skipped of result.skipped) output.appendLine(`  ${skipped.file}: ${skipped.reason}`);
    void vscode.window.showInformationMessage(`RAP: ${appName(root)}: ${result.written.length} missing abapGit file(s) written (${result.written.slice(0, 3).join(", ")}${result.written.length > 3 ? "…" : ""}).`);
  } catch (e) {
    output.appendLine(`rapt abapgit ${root}: ${(e as Error).message}`);
  }
}

async function abapGit(root: string): Promise<void> {
  try {
    const result = await runJson<AbapGitResult>(cli(), ["abapgit", root], root);
    for (const skipped of result.skipped) {
      output.appendLine(`${skipped.file}: ${skipped.reason}`);
    }
    for (const file of result.written) {
      output.appendLine(`written: ${file}`);
    }
    if (result.issues.length > 0) {
      publish(
        root,
        result.issues.map((i) => ({ severity: i.severity, code: i.code, message: i.message, file: i.file, line: i.line, column: i.column, path: path.join(root, i.file) })),
      );
    }
    const message =
      result.written.length === 0 ? "RAP: the abapGit files are up to date." : `RAP: ${result.written.length} abapGit file(s) written.`;
    const extra = result.skipped.length > 0 ? ` ${result.skipped.length} object(s) to complete (see the log).` : "";
    void (result.ok ? vscode.window.showInformationMessage(message + extra) : vscode.window.showErrorMessage(`${message}${extra} Errors in the table sources.`, "Problems").then((a) => a && vscode.commands.executeCommand("workbench.actions.view.problems")));
  } catch (e) {
    cliFailed(e as Error);
  }
}

function showStatus(icon: string, text: string, command?: string, tooltip?: string): void {
  status.text = `${icon} ${text}`;
  status.command = command;
  status.tooltip = tooltip;
  status.show();
}

function onDevEvent(root: string, event: DevEvent): void {
  switch (event.type) {
    case "building":
      showStatus("$(sync~spin)", "RAP: building…", "rapt.devStop", "Stop rapt dev");
      output.appendLine(`[dev] building ${event.root}`);
      break;
    case "changed":
      output.appendLine(`[dev] ${event.file} changed`);
      break;
    case "diagnostics":
      publish(root, event.diagnostics);
      output.appendLine(`[dev] ${summary(event.counts)}`);
      break;
    case "ready":
      if (dev !== undefined) {
        dev.url = event.url;
        dev.failed = false;
        setDevContext();
      }
      showStatus("$(radio-tower)", `RAP: ${new URL(event.url).host}`, "rapt.openUi", `${event.url}\nClick to open the application`);
      output.appendLine(`[dev] ready: ${event.url}`);
      // the browser opens on the first start of a session, not on each rebuild
      if (config().get<boolean>("dev.openUi") === true && dev !== undefined && dev.opened !== true) {
        dev.opened = true;
        void vscode.env.openExternal(vscode.Uri.parse(event.url));
      }
      break;
    case "failed":
      if (dev !== undefined) dev.failed = !event.running;
      showStatus("$(error)", event.running ? "RAP: errors (previous version running)" : "RAP: errors", "workbench.actions.view.problems");
      break;
    case "server-failed":
      if (dev !== undefined) dev.failed = true;
      showStatus("$(error)", "RAP: the server did not start", "rapt.showLog");
      break;
    case "database-reset":
      output.appendLine("[dev] the schema changed: development database reset");
      void vscode.window.showInformationMessage("RAP: the schema changed, the development database was reset.");
      break;
    case "error":
      output.appendLine(`[dev] ${event.message}`);
      void vscode.window.showErrorMessage(`RAP: ${event.message}`);
      break;
    case "server-stopped":
      output.appendLine(`[dev] the server stopped (code ${event.code})`);
      break;
    case "log":
      output.appendLine(event.line);
      break;
  }
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
}

/** Whether the running session rebuilds this project (rapt dev of it, or of the launchpad with it). */
function devCovers(root: string): boolean {
  if (dev === undefined) return false;
  return dev.mode === "app" ? samePath(dev.root, root) : [...dev.roots.values()].some((r) => samePath(r, root));
}

function setDevContext(): void {
  for (const [key, value] of Object.entries(devContext(dev))) {
    void vscode.commands.executeCommand("setContext", key, value);
  }
}

/** The events of rapt launchpad dev: those of each application (with its id), and of the launchpad (D75). */
function onLaunchpadEvent(file: string, event: DevEvent): void {
  const session = dev;
  if (session === undefined) return;
  if ("app" in event && event.app !== undefined) {
    const root = session.roots.get(event.app);
    const name = event.app;
    switch (event.type) {
      case "building":
        showStatus("$(sync~spin)", `RAP: building ${name}…`, "rapt.devStop", "Stop rapt launchpad dev");
        output.appendLine(`[${name}] building ${event.root}`);
        return;
      case "diagnostics":
        if (root !== undefined) publish(root, event.diagnostics);
        output.appendLine(`[${name}] ${summary(event.counts)}`);
        return;
      case "failed":
        showStatus("$(error)", `RAP: ${name}: errors${event.running ? " (previous version running)" : ""}`, "workbench.actions.view.problems");
        return;
      case "server-failed":
        showStatus("$(error)", `RAP: ${name}: the server did not start`, "rapt.showLog");
        return;
      case "ready":
        output.appendLine(`[${name}] ready: ${event.url}`);
        if (event.inspect !== undefined) (session.inspects ??= new Map()).set(name, event.inspect);
        if (session.url !== undefined) {
          showStatus("$(radio-tower)", `RAP: launchpad ${new URL(session.url).host}`, "rapt.openUi", `${session.url}\nClick to open the launchpad`);
        }
        return;
      case "database-reset":
        output.appendLine(`[${name}] the schema changed: development database reset`);
        void vscode.window.showInformationMessage(`RAP: ${name}: the schema changed, the development database was reset.`);
        return;
      case "error":
        output.appendLine(`[${name}] ${event.message}`);
        void vscode.window.showErrorMessage(`RAP: ${name}: ${event.message}`);
        return;
      case "changed":
        output.appendLine(`[${name}] ${event.file} changed`);
        return;
      case "server-stopped":
        output.appendLine(`[${name}] the server stopped (code ${event.code})`);
        return;
      case "log":
        output.appendLine(`[${name}] ${event.line}`);
        return;
    }
  }
  switch (event.type) {
    case "apps":
      session.roots = new Map(event.apps.map((a) => [a.id, a.root]));
      output.appendLine(`[launchpad] ${event.apps.map((a) => `${a.id} at ${a.url}`).join(", ")}`);
      return;
    case "launchpad-diagnostics":
      publish(file, event.diagnostics.map((d) => (d.path === undefined && d.file === undefined ? { ...d, path: file } : d)));
      return;
    case "launchpad-waiting":
      output.appendLine(`[launchpad] waiting for ${event.apps.join(", ")} to build`);
      return;
    case "launchpad-ready":
      session.url = event.url;
      setDevContext();
      showStatus("$(radio-tower)", `RAP: launchpad ${new URL(event.url).host}`, "rapt.openUi", `${event.url}\nClick to open the launchpad`);
      output.appendLine(`[launchpad] ready: ${event.url}`);
      if (config().get<boolean>("dev.openUi") === true && session.opened !== true) {
        session.opened = true;
        void vscode.env.openExternal(vscode.Uri.parse(event.url));
      }
      return;
    case "launchpad-failed":
      output.appendLine(`[launchpad] ${event.message}`);
      showStatus("$(error)", "RAP: launchpad errors", "workbench.actions.view.problems", event.message);
      return;
    case "changed":
      output.appendLine(`[launchpad] ${event.file} changed`);
      return;
    case "log":
      output.appendLine(event.line);
      return;
    default:
      return;
  }
}

/** Starts a session, after stopping the running one: a single one, the applications share their ports and their builds. */
async function startSession(mode: "app" | "launchpad", root: string, args: string[], onEvent: (event: DevEvent) => void): Promise<void> {
  await devStop();
  const child = new DevProcess(cli(), args, root, onEvent, (line) => output.appendLine(line));
  const session: NonNullable<typeof dev> = { process: child, mode, root, roots: mode === "app" ? new Map([["", root]]) : new Map() };
  dev = session;
  setDevContext();
  const name = mode === "app" ? "rapt dev" : "rapt launchpad dev";
  showStatus("$(sync~spin)", `RAP: starting ${name}…`, "rapt.devStop", `Stop ${name}`);
  void child.exited.then((code) => {
    if (dev === session) {
      dev = undefined;
      setDevContext();
      showStatus("$(debug-start)", "RAP: dev stopped", "rapt.devStart");
      if (code !== 0 && code !== null) {
        cliFailed(new Error(`${name} stopped (code ${code}), see the Problems panel and the Open RAP Runtime log`));
      }
    }
  });
}

async function devStart(root: string, inspect?: number): Promise<boolean> {
  if (!(await ensureFloorplans(root))) {
    return false;
  }
  const port = config().get<number>("dev.port") ?? 8080;
  await startSession("app", root, devArgs(root, port, inspect), (event) => onDevEvent(root, event));
  if (dev !== undefined && inspect !== undefined) dev.inspect = inspect;
  return true;
}

/** Resolves when the running session is ready, with false when it stops or does not start. */
function devReady(): Promise<boolean> {
  return new Promise((resolve) => {
    const check = setInterval(() => {
      if (dev === undefined || dev.url !== undefined || dev.failed === true) {
        clearInterval(check);
        resolve(dev?.url !== undefined);
      }
    }, 200);
  });
}

/** "Debug the ABAP code" (D219): rapt dev with its debugger, then the debug session of VS Code. */
async function debugAbap(root: string): Promise<void> {
  const resolved = await debugSession(root);
  if (resolved !== undefined) {
    await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root)), resolved);
  }
}

/** Starts rapt dev --inspect on the project, unless it runs already, and gives the debug configuration. */
async function debugSession(root: string, name?: string): Promise<vscode.DebugConfiguration | undefined> {
  const inspect = config().get<number>("debug.port") ?? 9229;
  const file = dev?.mode === "launchpad" && [...dev.roots.values()].some((r) => samePath(r, root)) ? dev.file : undefined;
  if (file !== undefined) {
    // D231: the launchpad that runs, with its debuggers
    if (dev?.inspects === undefined) {
      await launchpadSession(file, inspect);
    }
    const ready = await devReady();
    const id = [...(dev?.roots ?? [])].find(([, r]) => samePath(r, root))?.[0];
    const port = ready && id !== undefined ? dev?.inspects?.get(id) : undefined;
    if (port !== undefined) {
      return debugConfiguration(root, port, name);
    }
    void vscode.window.showErrorMessage("RAP: rapt launchpad dev did not start the application, see the Problems panel and the Open RAP Runtime log.");
    return undefined;
  }
  if (dev?.mode !== "app" || dev.inspect !== inspect || !samePath(dev.root, root)) {
    if (!(await devStart(root, inspect))) {
      return undefined;
    }
  }
  if (!(await devReady())) {
    void vscode.window.showErrorMessage("RAP: rapt dev did not start, see the Problems panel and the Open RAP Runtime log.");
    return undefined;
  }
  return debugConfiguration(root, inspect, name);
}

/**
 * "Start the launchpad (rapt dev, all the applications)": rapt launchpad dev on the launchpad of the
 * workspace (D75), each application of the workspace in it first, with its floorplan chosen (D66, D72).
 */
async function launchpadDevStart(uri?: unknown): Promise<void> {
  const file = await pickLaunchpad(uri);
  if (file === undefined) return;
  if (!(await prepareLaunchpad(file, false))) return;
  await launchpadSession(file);
}

async function launchpadSession(file: string, inspect?: number): Promise<void> {
  await startSession("launchpad", path.dirname(file), launchpadDevArgs(file, inspect), (event) => onLaunchpadEvent(file, event));
  if (dev !== undefined) dev.file = file;
}

async function devStop(): Promise<void> {
  const current = dev;
  dev = undefined;
  if (current !== undefined) {
    await current.process.stop();
    setDevContext();
    showStatus("$(debug-start)", "RAP: dev stopped", "rapt.devStart");
  }
}

export function activate(context: vscode.ExtensionContext): void {
  extensionPath = context.extensionPath;
  output = vscode.window.createOutputChannel("Open RAP Runtime");
  diagnostics = vscode.languages.createDiagnosticCollection("rapt");
  ui5LintDiagnostics = vscode.languages.createDiagnosticCollection("ui5lint");
  testDiagnostics = vscode.languages.createDiagnosticCollection("rapt test");
  unitTests = new UnitTests({
    cli,
    publish: (root, list) => publish(root, list, testDiagnostics, reportedTests, "rapt test"),
    log: (text) => output.appendLine(text),
    debugPort: () => config().get<number>("debug.port") ?? 9229,
  });
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  showStatus("$(debug-start)", "RAP", "rapt.devStart", "Start rapt dev");

  const withProject = (run: (root: string) => Promise<void>) => async (uri?: vscode.Uri | { root?: string }) => {
    // a project of the "Objets RAP" view, or a file / folder of the explorer
    const root = uri !== undefined && !(uri instanceof vscode.Uri) && typeof uri.root === "string" ? uri.root : await project(uri instanceof vscode.Uri ? uri : undefined);
    if (root !== undefined) {
      await run(root);
    }
  };
  const watcher = vscode.workspace.createFileSystemWatcher(SOURCE_FILES, false, true, false);
  const classWatcher = vscode.workspace.createFileSystemWatcher("**/*.clas*.abap");
  const classChanged = (uri: vscode.Uri): void => {
    const root = uri.fsPath.includes(`${path.sep}.rapt${path.sep}`) ? undefined : findProjectRoot(uri.fsPath, vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath);
    if (root !== undefined) unitTests.changed(root, uri.fsPath);
  };
  const launchpadWatcher = vscode.workspace.createFileSystemWatcher(`**/${LAUNCHPAD_FILE}`, false, true, false);
  context.subscriptions.push(
    output,
    diagnostics,
    testDiagnostics,
    unitTests,
    status,
    watcher,
    watcher.onDidCreate(scheduleMenuContext),
    watcher.onDidDelete(scheduleMenuContext),
    classWatcher,
    classWatcher.onDidCreate(classChanged),
    classWatcher.onDidChange(classChanged),
    classWatcher.onDidDelete(classChanged),
    launchpadWatcher,
    launchpadWatcher.onDidCreate(scheduleMenuContext),
    launchpadWatcher.onDidDelete(scheduleMenuContext),
    vscode.workspace.onDidChangeWorkspaceFolders(scheduleMenuContext),
    vscode.workspace.onDidRenameFiles(scheduleMenuContext),
    vscode.commands.registerCommand("rapt.check", withProject((root) => check(root))),
    vscode.commands.registerCommand("rapt.build", withProject(build)),
    vscode.commands.registerCommand("rapt.devStart", withProject(async (root) => void (await devStart(root)))),
    vscode.commands.registerCommand("rapt.debug", withProject(debugAbap)),
    // F5 with a configuration of type "rapt", or without a launch.json in an ABAP file
    vscode.debug.registerDebugConfigurationProvider("rapt", {
      provideDebugConfigurations: () => [{ type: "rapt", request: "launch", name: "RAP: debug the ABAP code" }],
      resolveDebugConfiguration: async (folder, configuration) => {
        const root = await project(typeof configuration["project"] === "string" ? vscode.Uri.file(configuration["project"]) : (vscode.window.activeTextEditor?.document.uri ?? folder?.uri));
        return root === undefined ? undefined : debugSession(root, configuration.name || undefined);
      },
    }),
    vscode.commands.registerCommand("rapt.devStop", devStop),
    vscode.commands.registerCommand("rapt.openUi", async () => {
      if (dev?.url === undefined) {
        void vscode.window.showWarningMessage("RAP: rapt dev is not running.", "Start").then((a) => a && vscode.commands.executeCommand("rapt.devStart"));
        return;
      }
      await vscode.env.openExternal(vscode.Uri.parse(dev.url));
    }),
    vscode.commands.registerCommand("rapt.showLog", () => output.show()),
    vscode.commands.registerCommand("rapt.feedback", async () => {
      // the feedback form of the website, which opens a pre-filled issue of the repository (D71, D74)
      const kind = await vscode.window.showQuickPick(
        [
          { label: "$(bug) Report a bug", feedback: "bug" as const },
          { label: "$(lightbulb) Request a feature", feedback: "feature" as const },
        ],
        { title: "Open RAP Runtime: feedback" },
      );
      if (kind === undefined) return;
      const version = String((context.extension.packageJSON as { version?: string }).version ?? "");
      const environment = `VS Code ${vscode.version} on ${process.platform} (${process.arch})`;
      await vscode.env.openExternal(vscode.Uri.parse(feedbackUrl(kind.feedback, version, environment)));
    }),
    vscode.commands.registerCommand("rapt.newBo", newBo),
    vscode.commands.registerCommand("rapt.newTemplate", newTemplate),
    vscode.commands.registerCommand("rapt.abapgit", withProject(abapGit)),
    vscode.commands.registerCommand("rapt.generate", withProject(generate)),
    vscode.commands.registerCommand("rapt.setMode", withProject(setMode)),
    vscode.commands.registerCommand("rapt.mcp", withProject(mcp)),
    vscode.commands.registerCommand("rapt.newObject", withProject((root) => newObject(root))),
    vscode.commands.registerCommand("rapt.floorplan", withProject(floorplan)),
    vscode.commands.registerCommand("rapt.freestyle", withProject(freestyle)),
    vscode.commands.registerCommand("rapt.ui5lint", withProject(ui5Lint)),
    vscode.commands.registerCommand("rapt.ir", withProject(showIr)),
    vscode.commands.registerCommand("rapt.launchpad", launchpad),
    vscode.commands.registerCommand("rapt.launchpadDev", launchpadDevStart),
    vscode.commands.registerCommand("rapt.refreshObjects", () => objectsView?.refresh()),
    vscode.window.registerTreeDataProvider("raptObjects", (objectsView = new RapObjectsProvider())),
    vscode.workspace.onDidCreateFiles(() => objectsView?.refresh()),
    vscode.workspace.onDidDeleteFiles(() => objectsView?.refresh()),
    // check on save, unless rapt dev already rebuilds this project
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.uri.scheme !== "file" || config().get<boolean>("checkOnSave") === false) {
        return;
      }
      const root = findProjectRoot(document.uri.fsPath, vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath);
      if (root === undefined || devCovers(root) || document.uri.fsPath.includes(`${path.sep}.rapt${path.sep}`)) {
        return;
      }
      clearTimeout(checkTimers.get(root));
      checkTimers.set(
        root,
        setTimeout(() => void check(root, true), 300),
      );
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("rapt.terminal") || event.affectsConfiguration("rapt.cliPath") || event.affectsConfiguration("rapt.nodePath")) {
        installTerminalCommand(context);
      }
    }),
  );
  installTerminalCommand(context);
  registerAgentServer(context);
}

/**
 * `rapt` in the integrated terminals (D64): shims in the storage of the extension, first on the
 * PATH of the terminals it opens from now on. Updated when the CLI settings change.
 */
function installTerminalCommand(context: vscode.ExtensionContext): void {
  const collection = context.environmentVariableCollection;
  collection.clear();
  if (config().get<boolean>("terminal.addToPath") === false) {
    return;
  }
  const shims = terminalShims(cli());
  if (shims.length === 0) {
    return;
  }
  const bin = path.join(context.globalStorageUri.fsPath, "bin");
  mkdirSync(bin, { recursive: true });
  for (const shim of shims) {
    const file = path.join(bin, shim.name);
    writeFileSync(file, shim.content);
    if (shim.executable) {
      chmodSync(file, 0o755);
    }
  }
  collection.description = "Adds the rapt command of the Open RAP Runtime extension";
  collection.prepend("PATH", `${bin}${path.delimiter}`);
}

/** The MCP server of rapt (`rapt agent`), offered to the agent mode of VS Code (D64). */
function registerAgentServer(context: vscode.ExtensionContext): void {
  const lm = vscode.lm as typeof vscode.lm & { registerMcpServerDefinitionProvider?: typeof vscode.lm.registerMcpServerDefinitionProvider };
  if (typeof lm.registerMcpServerDefinitionProvider !== "function" || typeof vscode.McpStdioServerDefinition !== "function") {
    return;
  }
  const changed = new vscode.EventEmitter<void>();
  const version = String((context.extension.packageJSON as { version?: string }).version ?? "");
  context.subscriptions.push(
    changed,
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
    lm.registerMcpServerDefinitionProvider("rapt.agent", {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => {
        if (config().get<boolean>("agent.enabled") === false) {
          return [];
        }
        const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => ({ name: f.name, path: f.uri.fsPath }));
        return agentServers(cli(), folders).map((server) => {
          const definition = new vscode.McpStdioServerDefinition(server.label, server.command, server.args, server.env, version);
          definition.cwd = vscode.Uri.file(server.cwd);
          return definition;
        });
      },
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("rapt.agent") || event.affectsConfiguration("rapt.cliPath") || event.affectsConfiguration("rapt.nodePath")) {
        changed.fire();
      }
    }),
  );
  void updateMenuContext();
}

export async function deactivate(): Promise<void> {
  await devStop();
}
