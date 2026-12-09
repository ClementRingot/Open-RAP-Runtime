/** `rapt build`: writes the generated application into the output folder. */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Model } from "@open-rap/model";
import type { Diagnostics } from "./diagnostics.js";
import { generateAbap } from "./gen/abap/generate.js";
import { findDestinations, generateScaffold } from "./gen/app/index.js";
import { generateCsdl } from "./gen/csdl.js";
import { generateSql } from "./gen/sql.js";
import { buildMcpTools, loadMcpConfig } from "./gen/mcp.js";
import { generateUi } from "./gen/ui/index.js";
import { usersAppFiles } from "./gen/launchpad/users.js";
import { i18nFiles, textsModule } from "./gen/ui/texts.js";
import { componentUses } from "./input/components.js";
import type { Project } from "./input/project.js";
import { buildModel, type BuildOptions } from "./ir/builder.js";
import { loadSeed } from "./ir/seed.js";
import { folderFiles, webappFiles } from "./ir/webapps.js";
import { EXTENSIONS_FOLDER } from "./ir/ui-extensions.js";

export interface GeneratedFile {
  /** Path relative to the output folder, with forward slashes. */
  path: string;
  content: string;
  /** The bytes of a binary file copied as it is (an image of a freestyle application, D125): written instead of `content`. */
  data?: Buffer;
}

export interface BuildApplicationResult {
  diagnostics: Diagnostics;
  model?: Model;
  files: GeneratedFile[];
}

export interface GenerateOptions extends BuildOptions {
  /** Run the transpiler (default true); `rapt check` can skip writing but still transpiles. */
  transpile?: boolean;
  /** Write package.json, server.mjs, Docker files and the embedded runtime (default true). */
  scaffold?: boolean;
  /** Folder of the @open-rap/runtime package to embed (default: next to the compiler). */
  runtimeDir?: string;
}

/** Generates the files of the application in memory. */
export async function generateApplication(project: Project, options: GenerateOptions = {}): Promise<BuildApplicationResult> {
  const { model, diagnostics } = buildModel(project, options);
  if (model === undefined || diagnostics.hasErrors()) {
    return model === undefined ? { diagnostics, files: [] } : { diagnostics, model, files: [] };
  }
  // D157, step 1: the objects of the components are resolved and checked, their SQL is not generated yet
  const reads = componentUses(project.files).filter((use) => use.released);
  if (reads.length > 0) {
    const first = reads[0] as (typeof reads)[number];
    const message = `${first.name} of the component ${first.component}: the application cannot read a component in the database yet (D157, step 2)${reads.length > 1 ? `; ${reads.length - 1} other use(s)` : ""}`;
    if (options.scaffold === false) {
      diagnostics.warning("CMP004", message, { file: first.file, line: first.line, column: first.column });
    } else {
      diagnostics.error("CMP004", message, { file: first.file, line: first.line, column: first.column });
      return { diagnostics, model, files: [] };
    }
  }
  const seed = loadSeed(project, model, diagnostics);
  if (diagnostics.hasErrors()) {
    return { diagnostics, model, files: [] };
  }
  const abap = await generateAbap(project, model, diagnostics, options.transpile === false ? { transpile: false } : {});
  if (abap === undefined || diagnostics.hasErrors()) {
    return { diagnostics, model, files: [] };
  }
  const files: GeneratedFile[] = [
    { path: "model/model.json", content: `${JSON.stringify(model, null, 2)}\n` },
    { path: "db/schema.sql", content: generateSql(model).schema },
    { path: "odata/metadata.xml", content: generateCsdl(model) },
    ...abap.modules.map((m) => ({ path: `abap/${m.path}`, content: m.content })),
    ...abap.sources.map((s) => ({ path: `abap/src/${s.fileName}`, content: s.content })),
    // a Web API (D60) has no UI
    ...(model.service.webApi === true ? [] : generateUi(model).map((f) => ({ path: `ui/${f.path}`, content: f.content }))),
    // D142: Maintain Business Users, for an application that is its own identity provider (IDENTITY=on)
    ...(model.service.webApi === true ? [] : usersAppFiles(textsModule, i18nFiles).map((f) => ({ path: `ui/${f.path}`, content: f.content }))),
    // the extension files of the generated UI (D126): fragments and modules of ext/
    ...(model.service.webApi === true ? [] : folderFiles(path.join(project.root, EXTENSIONS_FOLDER)).map((f) => ({ ...f, path: `ui/ext/${f.path}` }))),
    // the freestyle applications of the project, as they are (D125)
    ...(model.webapps ?? []).flatMap((w) => webappFiles(project.root, w.name).map((f) => ({ ...f, path: `ui/webapps/${w.name}/${f.path}` }))),
  ];
  // D156: each Web API binding served beside the UI binding, with its own model and $metadata
  for (const api of model.service.webApis ?? []) {
    // the same sources: only the errors of the Web API are new (its other diagnostics repeat those of the UI)
    const built = buildModel(project, { ...(options.service === undefined ? {} : { service: options.service }), ...(options.mode === undefined ? {} : { mode: options.mode }), binding: api.binding });
    diagnostics.addAll(built.diagnostics.errors().map((d) => ({ ...d, message: `${api.binding}: ${d.message}` })));
    if (built.model === undefined || built.diagnostics.hasErrors()) {
      return { diagnostics, model, files: [] };
    }
    const folder = `apis/${api.binding.toLowerCase()}`;
    files.push({ path: `${folder}/model.json`, content: `${JSON.stringify(built.model, null, 2)}\n` }, { path: `${folder}/metadata.xml`, content: generateCsdl(built.model) });
  }
  // the MCP server of the service (D47), when rapt/mcp.json asks for it
  const mcp = loadMcpConfig(project, diagnostics);
  if (mcp !== undefined) {
    files.push({ path: "mcp/tools.json", content: `${JSON.stringify(buildMcpTools(model, mcp, diagnostics), null, 2)}\n` });
  }
  if (seed.json !== undefined) {
    files.push({ path: "db/seed.json", content: `${JSON.stringify(seed.json, null, 2)}\n` });
  }
  if (seed.sql !== undefined) {
    files.push({ path: "db/seed.sql", content: seed.sql });
  }
  if (options.scaffold !== false) {
    const destinations = findDestinations(abap.sources.filter((source) => source.original !== undefined));
    files.push(...generateScaffold(model, diagnostics, { destinations, ...(options.runtimeDir === undefined ? {} : { runtimeDir: options.runtimeDir }) }));
    if (diagnostics.hasErrors()) {
      return { diagnostics, model, files: [] };
    }
  }
  return { diagnostics, model, files };
}

export function writeFiles(outDir: string, files: GeneratedFile[]): void {
  for (const file of files) {
    const target = path.join(outDir, ...file.path.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.data ?? file.content);
  }
}
