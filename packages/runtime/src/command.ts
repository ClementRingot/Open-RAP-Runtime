/**
 * The commands of a generated application besides its start (`node server.mjs <command>`, D141):
 *
 * - `backup [file]`: a backup of its database (default `backup-<service>-<time>.jsonl.gz`; `-`:
 *   the standard output);
 * - `restore <file>`: the schema applied (as at start-up, `SCHEMA`), then the backup restored
 *   (`-`: the standard input);
 * - `import <EntitySet> <file>` (D144): the rows of a CSV, Excel or JSON file created in the entity
 *   set through the service, the behavior of the BO for each (`--update`: the rows whose keys name
 *   an instance change it; `--time-zone`: of the dates and times without one; `--user`: the user
 *   of the import, with every authorization, default RAPT_IMPORT).
 *
 * The database is the one of the start: `DATABASE_URL`, the bound PostgreSQL service on Cloud
 * Foundry, or `PGLITE_DIR`.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildODataService, type Model } from "@open-rap/model";
import { createApp } from "./app.js";
import { Authorizations, authorizationsFromJson } from "./auth/authorizations.js";
import { backupDatabase, restoreDatabase } from "./db/backup.js";
import { ImportError, importRecords, readImportFile, type ImportLayout } from "./db/import.js";
import type { Database } from "./db/database.js";
import { RapRuntime } from "./rap/runtime.js";
import { applySchema } from "./db/database.js";
import { platformEnvironment } from "./platform.js";
import { databaseFromEnvironment } from "./server.js";

export interface CommandOptions {
  /** The generated application folder. */
  dir: string;
  env?: Record<string, string | undefined>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** The streams of `-` (default: process.stdout, process.stdin). */
  stdout?: NodeJS.WritableStream;
  stdin?: NodeJS.ReadableStream;
}

export const COMMAND_USAGE = `usage: node server.mjs                 start the application
       node server.mjs backup [file]   write a backup of the database (gzipped JSON lines; -: stdout)
       node server.mjs restore <file>  replace the data of the database by a backup (-: stdin)
       node server.mjs import <EntitySet> <file.csv|.xlsx|.json|.jsonl> [--update] [--time-zone <zone>] [--user <name>]
                                       create (--update: or change) instances from a file, through the BO`;

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/** Runs a command; the exit code. */
export async function runCommand(args: string[], options: CommandOptions): Promise<number> {
  const out = options.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  const err = options.err ?? ((line: string) => process.stderr.write(`${line}\n`));
  if (args[0] === "import") {
    return importCommand(args.slice(1), options, out, err);
  }
  const [command, file, ...rest] = args;
  if ((command !== "backup" && command !== "restore") || rest.length > 0 || (command === "restore" && file === undefined)) {
    err(COMMAND_USAGE);
    return 2;
  }
  const env = platformEnvironment(options.env ?? process.env);
  const dir = path.resolve(options.dir);
  const model = JSON.parse(readFileSync(path.join(dir, "model", "model.json"), "utf8")) as Model;
  const db = await databaseFromEnvironment(env);
  try {
    if (command === "backup") {
      const target = file === "-" ? undefined : path.resolve(file ?? `backup-${model.service.name.toLowerCase()}-${stamp(new Date())}.jsonl.gz`);
      const result = await backupDatabase(db, target ?? options.stdout ?? process.stdout, { service: model.service.name });
      // with "-", the standard output is the backup: the summary goes to the errors
      (target === undefined ? err : out)(`backup written to ${target ?? "the standard output"}: ${result.tables.length} tables, ${result.tables.reduce((n, t) => n + t.rows, 0)} rows`);
      return 0;
    }
    const schemaMode = env["SCHEMA"] ?? "apply";
    if (schemaMode !== "skip") {
      await applySchema(db, readFileSync(path.join(dir, "db", "schema.sql"), "utf8"), { convert: schemaMode === "convert", log: err });
    }
    const result = await restoreDatabase(db, file === "-" ? (options.stdin ?? process.stdin) : path.resolve(file!));
    for (const table of result.skipped) {
      err(`restore: table ${table} of the backup is not in the database, not restored`);
    }
    for (const table of result.emptied) {
      err(`restore: table ${table} is not in the backup and refers to a restored table: emptied`);
    }
    if (result.lostColumns.length > 0) {
      err(`restore: columns of the backup that are not in the database, not restored: ${result.lostColumns.join(", ")}`);
    }
    out(`backup restored: ${result.tables.length} tables, ${result.tables.reduce((n, t) => n + t.rows, 0)} rows`);
    return 0;
  } catch (error) {
    err(`${command} failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await db.destroy();
  }
}

/** Applies the schema of the application, as at its start (`SCHEMA`). */
async function prepareSchema(db: Database, dir: string, env: Record<string, string | undefined>, err: (line: string) => void): Promise<void> {
  const schemaMode = env["SCHEMA"] ?? "apply";
  if (schemaMode !== "skip") {
    await applySchema(db, readFileSync(path.join(dir, "db", "schema.sql"), "utf8"), { convert: schemaMode === "convert", log: err });
  }
}

/** `import <EntitySet> <file> [--update] [--time-zone <zone>] [--user <name>]` (D144). */
async function importCommand(args: string[], options: CommandOptions, out: (line: string) => void, err: (line: string) => void): Promise<number> {
  const positional: string[] = [];
  let update = false;
  let timeZone: string | undefined;
  let user = "RAPT_IMPORT";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--update") update = true;
    else if (arg === "--time-zone" && args[i + 1] !== undefined) timeZone = args[++i];
    else if (arg === "--user" && args[i + 1] !== undefined) user = args[++i] as string;
    else if (arg.startsWith("--")) {
      err(`import: unknown option ${arg}\n${COMMAND_USAGE}`);
      return 2;
    } else positional.push(arg);
  }
  const [setName, file] = positional;
  if (positional.length !== 2 || setName === undefined || file === undefined) {
    err(COMMAND_USAGE);
    return 2;
  }
  if (timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
    } catch {
      err(`import: unknown time zone ${timeZone}`);
      return 2;
    }
  }
  const env = platformEnvironment(options.env ?? process.env);
  const dir = path.resolve(options.dir);
  const model = JSON.parse(readFileSync(path.join(dir, "model", "model.json"), "utf8")) as Model;
  let records;
  try {
    records = readImportFile(file, readFileSync(path.resolve(file)));
  } catch (error) {
    err(`import failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  const layoutFile = path.join(dir, "ui", "model", "layout.json");
  const layout = existsSync(layoutFile) ? (JSON.parse(readFileSync(layoutFile, "utf8")) as ImportLayout) : undefined;
  const db = await databaseFromEnvironment(env);
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  try {
    await prepareSchema(db, dir, env, err);
    // the application without its HTTP server: the requests of the import, as one user with every authorization
    const authorizationsFile = env["AUTHORIZATIONS_FILE"];
    const authorizations =
      authorizationsFile === undefined || authorizationsFile === ""
        ? new Authorizations(model.authorizations)
        : new Authorizations(authorizationsFromJson(JSON.parse(readFileSync(path.resolve(authorizationsFile), "utf8")), model.authorizations?.objects ?? []));
    const rap = model.abap === undefined ? undefined : await RapRuntime.load(model, path.join(dir, "abap"));
    if (rap !== undefined) rap.authorizations = authorizations;
    app = await createApp({ model, metadata: readFileSync(path.join(dir, "odata", "metadata.xml"), "utf8"), db, auth: { mode: "none", user }, authorizations, jobs: false, outbox: false, logger: false, ...(rap === undefined ? {} : { rap }) });
    await app.ready();
    const instance = app;
    const headers = { accept: "application/json;IEEE754Compatible=true", "content-type": "application/json;IEEE754Compatible=true", "accept-language": "en" };
    const result = await importRecords(
      model,
      buildODataService(model),
      setName,
      records,
      async (method, target, body, extra) => {
        const response = await instance.inject({ method, url: `${model.service.path}${target}`, headers: { ...headers, ...extra }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
        return { status: response.statusCode, body: response.body };
      },
      { update, ...(timeZone === undefined ? {} : { timeZone }), ...(layout === undefined ? {} : { layout }) },
    );
    if (result.ignored.length > 0) err(`import: columns not written (computed by the BO): ${result.ignored.join(", ")}`);
    for (const failure of result.failed) err(`${file}:${failure.line}: ${failure.message}`);
    out(`import into ${setName}: ${result.created} created${update ? `, ${result.updated} updated` : ""}, ${result.failed.length} failed (${records.length} rows)`);
    return result.failed.length > 0 ? 1 : 0;
  } catch (error) {
    err(`import failed: ${error instanceof ImportError || error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await app?.close();
    await db.destroy();
  }
}
