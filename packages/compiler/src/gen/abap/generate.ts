/**
 * Generation of the JavaScript of the behavior pools: rewrite pass (D2), check with the
 * transpiler's own abaplint configuration, then @abaplint/transpiler.
 *
 * The registry given to the transpiler holds only standard ABAP: the clean-room framework, the
 * derived types interfaces, the shadow tables (D19) and the rewritten classes.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import * as abaplint from "@abaplint/core";
import { config as transpilerConfig, Transpiler, UnknownTypesEnum } from "@abaplint/transpiler";
import { derivedTypesInterfaceName, type Model, type UnitTestPlan } from "@open-rap/model";
import { Diagnostics } from "../../diagnostics.js";
import { Dictionary } from "../../ir/dictionary.js";
import type { Project, SourceFile } from "../../input/project.js";
import { abaplintRegistry, statementBridges } from "../../ir/handlers.js";
import { generateDerivedTypes } from "./derived-types.js";
import { FRAMEWORK_SOURCES, KERNEL_CLASS } from "./framework.js";
import { EnumCatalog, enumTextOperands } from "./enum-text.js";
import { QUERY_FRAMEWORK_SOURCES } from "./framework-query.js";
import { frameworkClosure, frameworkObjectName } from "./framework-utils.js";
import { classHierarchy } from "../../ir/http-services.js";
import { BdefCatalog, findModelProviders, findSaverClasses, poolBdefOf, rewriteAbapFile } from "./rewrite.js";
import { frameworkDictionary, shadowDataElement, shadowEntity, shadowTable } from "./shadow.js";
import { SourceEdits } from "./tokens.js";
import { replaceEnumConstants } from "./enums.js";
import { hasTests, isTestCode, TEST_INCLUDE, testIncludeClasses, longStatements, unitTestClasses } from "./unit-tests.js";

export interface AbapSource {
  fileName: string;
  content: string;
  /** Path of the original source in the project, for rewritten files. */
  original?: string;
  /** D180: the targets of the Boolean value expressions bridged, checked once typed (c LENGTH 1). */
  booleanTargets?: Array<{ row: number; col: number }>;
}

export interface AbapOutput {
  /** The ABAP given to the transpiler (written to `abap/src/` for reference). */
  sources: AbapSource[];
  /** The JavaScript modules, by path relative to the `abap/` folder. */
  modules: Array<{ path: string; content: string }>;
  /** Module to import at start-up (relative to `abap/`). */
  entry: string;
  /** D185: the ABAP Unit test classes, with the option `tests`. */
  tests?: Omit<UnitTestPlan, "sources">;
}

export interface AbapOptions {
  /** Run the transpiler (default true). */
  transpile?: boolean;
  /**
   * D185: also compile the test includes and the global test classes (`rapt test`), with source
   * maps to the ABAP lines. As on SAP, the production code is generated without them.
   */
  tests?: boolean;
  /** D219: source maps to the ABAP files of the project in this folder (`rapt dev --inspect`). */
  sourceMaps?: string;
}

/** Objects copied as they are into the transpiler's registry. */
const DDIC_TYPES = new Set(["DTEL", "DOMA", "TTYP", "MSAG"]);

/** D214: whether an object is the one of a component, whose tests are its own (`rapt test` on the component). */
function ofComponent(files: readonly SourceFile[] | undefined): boolean {
  return files?.some((f) => f.component !== undefined) === true;
}

/** Behavior pools of the model and the classes and interfaces of the project they use. */
function objectsToRewrite(project: Project, model: Model, registry: abaplint.Registry, tests: boolean): Set<string> {
  const candidates = new Map<string, SourceFile[]>();
  for (const file of project.files.filter((f) => f.type === "CLAS" || f.type === "INTF")) {
    const key = `${file.type}:${file.name}`;
    candidates.set(key, [...(candidates.get(key) ?? []), file]);
  }
  const names = new Map<string, string>();
  for (const key of candidates.keys()) {
    names.set(key.slice(5).toLowerCase(), key);
  }
  const pools = [
    ...model.behaviors.flatMap((b) => [b.implementationClass, ...b.entities.map((e) => e.implementationClass)]),
    // the query classes of the custom entities (D43)
    ...model.entities.map((e) => e.queryClass),
    // the RAP event handler classes (D134)
    ...(model.events?.handlers ?? []).map((h) => h.globalClass),
    // the classes of the application jobs (D135)
    ...(model.jobs?.catalogs ?? []).filter((c) => c.component === undefined).map((c) => c.className),
    // the handler classes of the HTTP services (D212)
    ...(model.httpServices ?? []).map((h) => h.className),
    // D185: the classes with tests, used by a business object or not; not those of a component (D214)
    ...(tests ? [...registry.getObjects()].filter((o) => o instanceof abaplint.ABAPObject && hasTests(o) && !ofComponent(candidates.get(`CLAS:${o.getName()}`))).map((o) => o.getName()) : []),
  ].filter((c): c is string => c !== undefined);
  const wanted = new Set<string>(pools.map((p) => `CLAS:${p.toUpperCase()}`).filter((k) => candidates.has(k)));
  const queue = [...wanted];
  while (queue.length > 0) {
    const key = queue.shift() as string;
    const object = registry.getObject(key.slice(0, 4), key.slice(5));
    if (!(object instanceof abaplint.ABAPObject)) {
      continue;
    }
    for (const file of object.getABAPFiles()) {
      if ((!tests || ofComponent(candidates.get(key))) && TEST_INCLUDE.test(file.getFilename())) {
        continue;
      }
      for (const token of file.getTokens()) {
        const used = names.get(token.getStr().toLowerCase());
        if (used !== undefined && !wanted.has(used)) {
          wanted.add(used);
          queue.push(used);
        }
      }
    }
  }
  return wanted;
}

function transpilerRegistry(sources: AbapSource[]): abaplint.Registry {
  const registry = new abaplint.Registry(new abaplint.Config(JSON.stringify(transpilerConfig)));
  for (const source of sources) {
    registry.addFile(new abaplint.MemoryFile(source.fileName, source.content));
  }
  registry.parse();
  return registry;
}

/** Rewrites the behavior pools and lists the ABAP given to the transpiler. */
export function abapSources(project: Project, model: Model, diagnostics: Diagnostics, options: AbapOptions = {}): AbapSource[] {
  const tests = options.tests === true;
  // D227: the projection BDEFs the sources name
  const words = new Set(project.files.filter((f) => f.type === "CLAS" && f.extension !== "xml").flatMap((f) => f.content.toUpperCase().match(/[A-Z0-9_/]+/g) ?? []));
  const catalog = new BdefCatalog(model, words);
  const registry = abaplintRegistry(project);
  const sources: AbapSource[] = FRAMEWORK_SOURCES.map((f) => ({ fileName: f.fileName, content: f.source }));
  for (const bdef of catalog.bdefs) {
    const { interfaceName, source } = generateDerivedTypes(model, bdef.behavior);
    sources.push({ fileName: `${interfaceName.toLowerCase()}.intf.abap`, content: source });
  }
  for (const table of model.tables) {
    const shadow = shadowTable(table);
    sources.push({ fileName: shadow.fileName, content: shadow.content });
  }
  const projectObjects = new Set(project.files.map((f) => `${f.type}:${f.name}`));
  for (const table of model.tables) {
    projectObjects.add(`TABL:${table.name.toUpperCase()}`);
  }
  if (model.entities.some((e) => e.kind === "custom")) {
    for (const source of QUERY_FRAMEWORK_SOURCES) {
      sources.push({ fileName: source.fileName, content: source.source });
    }
  }
  for (const entity of model.entities.filter((e) => (e.sqlView !== undefined || e.kind === "abstract" || e.kind === "custom") && !projectObjects.has(`TABL:${e.name.toUpperCase()}`))) {
    const shadow = shadowEntity(entity);
    sources.push({ fileName: shadow.fileName, content: shadow.content });
    projectObjects.add(`TABL:${entity.name.toUpperCase()}`);
  }
  // CDS simple and enumerated types (D55): data elements of their base types for the transpiler
  for (const { name, info } of new Dictionary(project, new Diagnostics()).cdsTypeEntries()) {
    if (!projectObjects.has(`DTEL:${name.toUpperCase()}`)) {
      const shadow = shadowDataElement(name, { ...info.type, dataElement: name.toUpperCase() }, info.label ?? name);
      sources.push({ fileName: shadow.fileName, content: shadow.content });
      projectObjects.add(`DTEL:${name.toUpperCase()}`);
    }
  }
  for (const file of frameworkDictionary(projectObjects)) {
    sources.push({ fileName: file.fileName, content: file.content });
  }
  for (const file of project.files.filter((f) => DDIC_TYPES.has(f.type) && f.extension === "xml")) {
    sources.push({ fileName: file.fileName, content: file.content, original: file.path });
  }
  const httpHandlers = new Set((model.httpServices ?? []).flatMap((h) => classHierarchy(registry, h.className)));
  for (const key of objectsToRewrite(project, model, registry, tests)) {
    const [type = "", name = ""] = [key.slice(0, 4), key.slice(5)];
    const object = registry.getObject(type, name);
    if (!(object instanceof abaplint.ABAPObject)) {
      continue;
    }
    const files = object.getABAPFiles();
    const main = files.find((f) => /\.(clas|intf)\.abap$/.test(f.getFilename()));
    const pool = poolBdefOf(catalog, name, main);
    const saverClasses = findSaverClasses(files);
    const modelProviders = findModelProviders(files);
    const ownTests = tests && !ofComponent(project.files.filter((f) => f.type === type && f.name === name));
    const testClasses = ownTests ? new Set<string>() : testIncludeClasses(files);
    for (const file of files) {
      if (!ownTests && TEST_INCLUDE.test(file.getFilename())) {
        continue;
      }
      const original = project.files.find((f) => f.fileName === file.getFilename());
      const rewritten = rewriteAbapFile(file, { catalog, diagnostics, file: original?.path ?? file.getFilename(), saverClasses, modelProviders, testClasses, testCode: ownTests && isTestCode(file), ...(type === "CLAS" && httpHandlers.has(name) ? { tableWrites: true } : {}), ...(pool === undefined ? {} : { pool }) });
      const booleanTargets = statementBridges(registry).booleanTargets.get(file.getFilename());
      const content = replaceEnumConstants(rewritten, model.enumTypes ?? []);
      sources.push({
        fileName: file.getFilename(),
        content,
        ...(original === undefined ? {} : { original: original.path }),
        ...(booleanTargets === undefined ? {} : { booleanTargets }),
      });
    }
    for (const xml of project.files.filter((f) => f.type === type && f.name === name && f.extension === "xml")) {
      sources.push({ fileName: xml.fileName, content: xml.content, original: xml.path });
    }
  }
  // the utilities of ABAP Cloud the project uses (D40), unless it has objects of the same name
  // D135: the runner of the application jobs and cl_apj_rt_api, called by the kernel; D212: the one of the HTTP services
  const roots = [...sources.filter((s) => s.original !== undefined), ...((model.jobs?.catalogs ?? []).some((c) => c.component === undefined) ? [{ content: "cl_apj_rt_api zrap_cl_apj_runner" }] : []), ...(model.httpServices === undefined ? [] : [{ content: "zrap_cl_http_service" }])];
  for (const util of frameworkClosure(roots)) {
    const type = (util.fileName.split(".")[1] ?? "").toUpperCase();
    if (!projectObjects.has(`${type}:${frameworkObjectName(util.fileName).toUpperCase()}`)) {
      sources.push({ fileName: util.fileName, content: util.source });
    }
  }
  return convertEnumTexts(sources);
}

/**
 * Enumerated objects converted to text in the rewritten sources of the project (D102): found with
 * the syntax of the transpiler's registry (the clean-room base is there, so the check runs through
 * the behavior pools), replaced by a call of the kernel. The rewrite keeps the line numbers.
 */
function convertEnumTexts(sources: AbapSource[]): AbapSource[] {
  if (!sources.some((s) => s.original !== undefined && /\bENUM\b/i.test(s.content))) {
    return sources;
  }
  const registry = transpilerRegistry(sources);
  const catalog = new EnumCatalog(registry);
  const edits = new Map<string, SourceEdits>();
  const objects = new Set(sources.filter((s) => s.original !== undefined && s.fileName.endsWith(".abap")).map((s) => s.fileName.split(".").slice(0, 2).join(".")));
  for (const id of objects) {
    const [name = "", extension = ""] = id.split(".");
    const object = registry.getObject(extension.toUpperCase(), name.replace(/#/g, "/").toUpperCase());
    if (!(object instanceof abaplint.ABAPObject)) {
      continue;
    }
    for (const [file, operands] of enumTextOperands(registry, object, catalog, KERNEL_CLASS.toLowerCase())) {
      const source = sources.find((s) => s.fileName.toLowerCase() === file);
      if (source === undefined) continue;
      const fileEdits = edits.get(source.fileName) ?? new SourceEdits(source.content);
      for (const operand of operands) {
        fileEdits.replaceRange(operand.start, operand.end, operand.replacement);
      }
      edits.set(source.fileName, fileEdits);
    }
  }
  return sources.map((s) => {
    const fileEdits = edits.get(s.fileName);
    return fileEdits === undefined || fileEdits.size === 0 ? s : { ...s, content: fileEdits.apply() };
  });
}

/**
 * Checks the rewritten ABAP with the configuration of the transpiler and reports the issues on
 * the original files (the rewrite pass keeps the line numbers). Issues in generated sources are
 * internal errors.
 */
export function checkAbap(sources: AbapSource[], diagnostics: Diagnostics): abaplint.Registry {
  const registry = transpilerRegistry(sources);
  const byFile = new Map(sources.map((s) => [s.fileName, s]));
  const seen = new Set<string>();
  for (const issue of registry.findIssues()) {
    const source = byFile.get(issue.getFilename());
    const line = issue.getStart().getRow();
    const message = issue.getMessage();
    const key = `${issue.getFilename()}:${line}:${message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (source?.original !== undefined) {
      diagnostics.error("ABP004", `ABAP check error (${issue.getKey()}): ${message}`, { file: source.original, line, column: issue.getStart().getCol() });
    } else {
      diagnostics.error("ABP008", `internal error in the generated ABAP ${issue.getFilename()}:${line}: ${message} (${issue.getKey()})`);
    }
  }
  if (!diagnostics.hasErrors()) {
    untypedSelectTargets(registry, byFile, diagnostics);
    booleanTargetTypes(registry, sources, diagnostics);
  }
  return registry;
}

/**
 * D180: a Boolean value expression (9.21) is bridged as xsdbool( ), whose result is `X` or blank.
 * ABAP gives the target its own representation of true; the bridge keeps the targets typed
 * c LENGTH 1 (abap_boolean, abap_bool), where both agree, and reports the others (ABP014). A
 * target abaplint cannot type (an attribute of another object) is left as it is.
 */
function booleanTargetTypes(registry: abaplint.Registry, sources: AbapSource[], diagnostics: Diagnostics): void {
  for (const source of sources.filter((s) => s.booleanTargets !== undefined && s.original !== undefined)) {
    const [name = "", extension = ""] = source.fileName.split(".");
    const object = registry.getObject(extension.toUpperCase(), name.replace(/#/g, "/").toUpperCase());
    if (!(object instanceof abaplint.ABAPObject)) {
      continue;
    }
    const file = object.getABAPFiles().find((f) => f.getFilename() === source.fileName);
    const { spaghetti } = new abaplint.SyntaxLogic(registry, object).run();
    for (const target of source.booleanTargets ?? []) {
      const statement = file?.getStatements().find((s) => s.getStart().getRow() === target.row && s.getStart().getCol() === target.col);
      const expression = statement?.findDirectExpression(abaplint.Expressions.Target);
      const scope = spaghetti.lookupPosition(new abaplint.Position(target.row, target.col), source.fileName);
      if (expression === undefined || scope === undefined) {
        continue;
      }
      const type = targetType(expression, scope);
      if (type === undefined || type instanceof abaplint.BasicTypes.VoidType || type instanceof abaplint.BasicTypes.UnknownType) {
        continue;
      }
      if (!(type instanceof abaplint.BasicTypes.CharacterType && type.getLength() === 1)) {
        diagnostics.error(
          "ABP014",
          `the target of a Boolean value expression is typed ${type.toABAP()}: the bridge of Open RAP Runtime (D180) writes it as xsdbool( ), for a target typed c LENGTH 1 (abap_boolean); write the conversion explicitly`,
          { file: source.original as string, line: target.row, column: target.col },
        );
      }
    }
  }
}

/** The type of a target written `name`, `me->name`, `<fs>` with components (`-comp`); undefined otherwise. */
function targetType(expression: abaplint.Nodes.ExpressionNode, scope: abaplint.ISpaghettiScopeNode): AbapTypeOf | undefined {
  const parts = expression.concatTokens().replace(/\s+/g, "").replace(/^me->/i, "").split("-");
  if (parts.some((p) => p === "" || /[^\w<>%/]/.test(p))) {
    return undefined;
  }
  let type: AbapTypeOf | undefined = scope.findVariable(parts[0] as string)?.getType();
  for (const component of parts.slice(1)) {
    type = type instanceof abaplint.BasicTypes.StructureType ? type.getComponentByName(component) : undefined;
  }
  return type;
}

type AbapTypeOf = ReturnType<abaplint.TypedIdentifier["getType"]>;

/** abaplint types the result of some SELECTs as void ("SELECT_todo…"), alone or as table rows. */
function isUntypedSelectResult(type: AbapTypeOf): boolean {
  const t = type instanceof abaplint.BasicTypes.TableType ? type.getRowType() : type;
  return t instanceof abaplint.BasicTypes.VoidType && (t.getVoided() ?? "").startsWith("SELECT_todo");
}

/**
 * Inline declarations of SELECT results that abaplint cannot type (a literal, an aggregate other
 * than COUNT(*), an expression in the field list): the transpiled method would throw when it
 * starts. Reported on the original line, the target has to be declared.
 */
function untypedSelectTargets(registry: abaplint.Registry, byFile: Map<string, AbapSource>, diagnostics: Diagnostics): void {
  const seen = new Set<string>();
  for (const object of registry.getObjects()) {
    if (!(object instanceof abaplint.ABAPObject) || !object.getABAPFiles().some((f) => byFile.get(f.getFilename())?.original !== undefined)) {
      continue;
    }
    const { spaghetti } = new abaplint.SyntaxLogic(registry, object).run();
    const visit = (node: abaplint.ISpaghettiScopeNode): void => {
      for (const id of Object.values(node.getData().vars)) {
        const source = byFile.get(id.getFilename());
        const key = `${id.getFilename()}:${id.getStart().getRow()}:${id.getName()}`;
        if (source?.original === undefined || seen.has(key) || !isUntypedSelectResult(id.getType())) {
          continue;
        }
        seen.add(key);
        diagnostics.error(
          "ABP009",
          `abaplint cannot type the inline declaration ${id.getName()} of this SELECT (literal, aggregate or expression in the field list): declare the target with DATA … TYPE …`,
          { file: source.original, line: id.getStart().getRow(), column: id.getStart().getCol() },
        );
      }
      node.getChildren().forEach(visit);
    };
    visit(spaghetti.getTop());
  }
}

/** Namespaced objects (/DMO/…) give module names with `#`, imported as `%23`: plain names are safer. */
function safeModulePath(file: string): string {
  return file.replace(/#/g, "_");
}

function safeImports(code: string): string {
  return code.replace(/(["'])(\.\/[^"'\n]*%23[^"'\n]*)\1/g, (_m, quote: string, specifier: string) => `${quote}${specifier.replace(/%23/g, "_")}${quote}`);
}

/** Rewrite, check and transpile. Returns undefined when there are errors (in `diagnostics`). */
export async function generateAbap(project: Project, model: Model, diagnostics: Diagnostics, options: AbapOptions = {}): Promise<AbapOutput | undefined> {
  const sources = abapSources(project, model, diagnostics, options);
  if (diagnostics.hasErrors()) {
    return undefined;
  }
  const registry = checkAbap(sources, diagnostics);
  if (diagnostics.hasErrors()) {
    return undefined;
  }
  model.abap = {
    modules: ["init.mjs"],
    derivedTypes: Object.fromEntries(model.behaviors.filter((b) => b.implementationType === "managed").map((b) => [b.name, derivedTypesInterfaceName(b.name)])),
  };
  if (options.transpile === false) {
    return { sources, modules: [], entry: "init.mjs" };
  }
  try {
    const tests = options.tests === true;
    const maps = tests || options.sourceMaps !== undefined;
    // before the transpiler, which changes the objects of the registry
    const plan = tests ? { statements: longStatements(registry, sources), classes: unitTestClasses(registry, sources).map((t) => ({ ...t, module: safeModulePath(t.module) })) } : undefined;
    const output = await new Transpiler({ unknownTypes: UnknownTypesEnum.compileError, ignoreSourceMap: !maps, addCommonJS: true }).run(registry);
    const modules = output.objects.flatMap((o) => {
      const module = { path: safeModulePath(o.filename), content: safeImports(o.chunk.getCode()) };
      if (!maps) {
        return [module];
      }
      // the source maps name the rewritten sources (`abap/src/`), which keep the lines of the
      // original ones; for a debugger, the files of the project themselves (D219)
      const sourcePath = (s: AbapSource): string =>
        options.sourceMaps !== undefined && s.original !== undefined ? pathToFileURL(path.resolve(options.sourceMaps, s.original)).href : `src/${s.fileName.replace(/#/g, "%23")}`;
      const map = o.chunk.getMap(module.path, { sourcePaths: Object.fromEntries(sources.map((s) => [s.fileName, sourcePath(s)])) });
      return [{ ...module, content: `${module.content}\n//# sourceMappingURL=${module.path}.map\n` }, { path: `${module.path}.map`, content: map }];
    });
    modules.push({ path: "init.mjs", content: safeImports(output.initializationScript) });
    return { sources, modules, entry: "init.mjs", ...(plan === undefined ? {} : { tests: plan }) };
  } catch (error) {
    // the transpiler also throws plain strings
    diagnostics.error("ABP008", `transpiler: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}
