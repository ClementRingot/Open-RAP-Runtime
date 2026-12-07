/**
 * The commands of a generated application besides its start (`node server.mjs <command>`, D141):
 *
 * - `backup [file]`: a backup of its database (default `backup-<service>-<time>.jsonl.gz`; `-`:
 *   the standard output);
 * - `restore <file>`: the schema applied (as at start-up, `SCHEMA`), then the backup restored
 *   (`-`: the standard input).
 *
 * The database is the one of the start: `DATABASE_URL`, the bound PostgreSQL service on Cloud
 * Foundry, or `PGLITE_DIR`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import type { Model } from "@open-rap/model";
import { backupDatabase, restoreDatabase } from "./db/backup.js";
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
       node server.mjs restore <file>  replace the data of the database by a backup (-: stdin)`;

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/** Runs a command; the exit code. */
export async function runCommand(args: string[], options: CommandOptions): Promise<number> {
  const out = options.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  const err = options.err ?? ((line: string) => process.stderr.write(`${line}\n`));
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
    out(`backup restored: ${result.tables.length} tables, ${result.tables.reduce((n, t) => n + t.rows, 0)} rows`);
    return 0;
  } catch (error) {
    err(`${command} failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await db.destroy();
  }
}
