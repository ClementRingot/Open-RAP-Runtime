/**
 * Backup and restore of the database of an application (D141): a logical copy of every table of
 * its schema, written as gzipped JSON lines. PostgreSQL writes each row (`row_to_json`) and reads
 * it back (`json_populate_recordset`), so the values keep their exact form (decimals, binaries,
 * time stamps) on PostgreSQL and PGlite alike; a backup taken by an earlier version is restored
 * into the tables of the current schema (D140): the columns both have, the others with their
 * default.
 *
 * The file: a header line `{"format":"rapt-backup","version":1,"runtimeTables":…,…}`, then for each
 * table a line `{"$table":"<name>","columns":[…]}` followed by one line per row.
 *
 * D191: this format is public. A later 1.x reads the backups of every earlier one; a backup of a
 * later version that this one could restore only in part is refused.
 */

import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { sql, type Kysely } from "kysely";
import { migrateRuntimeTables, RUNTIME_MIGRATIONS, runtimeTablesVersion, VERSION_TABLE } from "./runtime-tables.js";

export const BACKUP_FORMAT = "rapt-backup";
export const BACKUP_VERSION = 1;

const PAGE = 1000;
const BATCH = 500;
const TABLE_MARK = '{"$table":';

export interface BackupHeader {
  format: typeof BACKUP_FORMAT;
  version: number;
  created: string;
  /** The version of the runtime tables of the database (D190); absent before 1.0: 0 or 1. */
  runtimeTables?: number;
  service?: string;
  tables: string[];
}

export interface BackupResult {
  tables: Array<{ name: string; rows: number }>;
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** The tables of the schema of the application, the referenced ones first (foreign keys); the version of the runtime tables belongs to the database, not to the data. */
async function orderedTables<DB>(db: Kysely<DB>): Promise<string[]> {
  const tables = (
    await sql<{ name: string }>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p')
        AND c.relname <> ${VERSION_TABLE} ORDER BY 1`.execute(db)
  ).rows.map((r) => r.name);
  const references = (
    await sql<{ child: string; parent: string }>`
      SELECT ch.relname AS child, pa.relname AS parent FROM pg_constraint con
        JOIN pg_class ch ON ch.oid = con.conrelid JOIN pg_class pa ON pa.oid = con.confrelid
        JOIN pg_namespace n ON n.oid = ch.relnamespace
      WHERE con.contype = 'f' AND n.nspname = current_schema() AND ch.oid <> pa.oid`.execute(db)
  ).rows;
  const ordered: string[] = [];
  const done = new Set<string>();
  const visit = (table: string, path: Set<string>): void => {
    if (done.has(table) || path.has(table)) {
      return;
    }
    path.add(table);
    for (const ref of references.filter((r) => r.child === table)) {
      visit(ref.parent, path);
    }
    path.delete(table);
    done.add(table);
    ordered.push(table);
  };
  for (const table of tables) {
    visit(table, new Set());
  }
  return ordered;
}

async function columnsOf<DB>(db: Kysely<DB>, table: string): Promise<string[]> {
  return (
    await sql<{ name: string }>`
      SELECT a.attname AS name FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relname = ${table} AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`.execute(db)
  ).rows.map((r) => r.name);
}

/**
 * Writes the lines of a backup, read in one snapshot (a read-only repeatable read transaction):
 * the rows of each table by pages, in the order of their storage. `write` may wait (back pressure).
 */
export async function writeBackup<DB>(db: Kysely<DB>, write: (line: string) => Promise<void> | void, options: { service?: string } = {}): Promise<BackupResult> {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      await sql.raw("SET TRANSACTION READ ONLY").execute(trx);
      const tables = await orderedTables(trx);
      const header: BackupHeader = { format: BACKUP_FORMAT, version: BACKUP_VERSION, created: new Date().toISOString(), runtimeTables: await runtimeTablesVersion(trx), ...(options.service === undefined ? {} : { service: options.service }), tables };
      await write(JSON.stringify(header));
      const result: BackupResult = { tables: [] };
      for (const table of tables) {
        await write(JSON.stringify({ $table: table, columns: await columnsOf(trx, table) }));
        let rows = 0;
        let last: string | undefined;
        for (;;) {
          const page = await sql<{ row: string; ctid: string }>`
            SELECT row_to_json(t)::text AS row, t.ctid::text AS ctid FROM ${sql.table(table)} AS t
            ${last === undefined ? sql`` : sql`WHERE t.ctid > ${last}::tid`}
            ORDER BY t.ctid LIMIT ${PAGE}`.execute(trx);
          for (const r of page.rows) {
            await write(r.row);
          }
          rows += page.rows.length;
          if (page.rows.length < PAGE) {
            break;
          }
          last = page.rows.at(-1)!.ctid;
        }
        result.tables.push({ name: table, rows });
      }
      return result;
    });
}

/** Writes a backup of the database to a file or a stream (gzipped JSON lines). */
export async function backupDatabase<DB>(db: Kysely<DB>, file: string | NodeJS.WritableStream, options: { service?: string } = {}): Promise<BackupResult> {
  const gzip = createGzip();
  const done = pipeline(gzip, typeof file === "string" ? createWriteStream(file) : file);
  try {
    const result = await writeBackup(
      db,
      (line) =>
        gzip.write(`${line}\n`) ? undefined : new Promise<void>((resolve) => gzip.once("drain", resolve)),
      options,
    );
    gzip.end();
    await done;
    return result;
  } catch (error) {
    gzip.destroy(error instanceof Error ? error : new Error(String(error)));
    await done.catch(() => undefined);
    throw error;
  }
}

export interface RestoreResult {
  tables: Array<{ name: string; rows: number }>;
  /** Tables of the backup the database does not have: not restored. */
  skipped: string[];
  /** Tables of the database the backup does not have: left as they are. */
  untouched: string[];
  /**
   * Tables of the database the backup does not have, emptied because they refer (by a foreign
   * key) to a restored table: their rows would refer to the replaced rows.
   */
  emptied: string[];
  /** Columns of the backup the database does not have (`table.column`): their values are lost. */
  lostColumns: string[];
}

/** Why this version cannot restore a file with this header, if so. */
function refusal(header: Partial<BackupHeader> | undefined): string | undefined {
  if (header?.format !== BACKUP_FORMAT) {
    return "not a backup of Open RAP Runtime (rapt-backup)";
  }
  if (!Number.isInteger(header.version) || !Array.isArray(header.tables)) {
    return "the header of the backup is damaged (version, tables)";
  }
  const later = "restore it with the version of Open RAP Runtime that wrote it, or a later one";
  if (header.version! > BACKUP_VERSION) {
    return `the backup has the format ${header.version}, this version of Open RAP Runtime reads the formats up to ${BACKUP_VERSION}: ${later}`;
  }
  const known = RUNTIME_MIGRATIONS.at(-1)!.version;
  if ((header.runtimeTables ?? 0) > known) {
    return `the backup has the version ${header.runtimeTables} of the runtime tables, this version of Open RAP Runtime knows ${known}: ${later}`;
  }
  return undefined;
}

/** The header of a backup, or undefined when the line is not one. */
function parseHeader(line: string): Partial<BackupHeader> | undefined {
  try {
    const header = JSON.parse(line) as Partial<BackupHeader> | null;
    return header ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The sequences of the runtime, set after a restore past the highest number of their table, so
 * that the next number is not one the backup already has (change numbers D119, ABAP user names).
 */
const SEQUENCES: Array<{ sequence: string; table: string; max: string }> = [
  { sequence: "rapt_change_number_seq", table: "rapt_change_document", max: `max(changenr::bigint) FILTER (WHERE changenr ~ '^[0-9]+$')` },
  { sequence: "rapt_abap_user_seq", table: "rapt_abap_user", max: `max(substring(abap_name from 3)::bigint) FILTER (WHERE abap_name ~ '^CB[0-9]{10}$')` },
];

/** The tables that refer to these ones by a foreign key, directly or through other tables. */
async function referencingTables<DB>(db: Kysely<DB>, tables: string[]): Promise<Set<string>> {
  const references = (
    await sql<{ child: string; parent: string }>`
      SELECT ch.relname AS child, pa.relname AS parent FROM pg_constraint con
        JOIN pg_class ch ON ch.oid = con.conrelid JOIN pg_class pa ON pa.oid = con.confrelid
        JOIN pg_namespace n ON n.oid = ch.relnamespace
      WHERE con.contype = 'f' AND n.nspname = current_schema() AND ch.oid <> pa.oid`.execute(db)
  ).rows;
  const found = new Set<string>();
  const queue = [...tables];
  for (let table = queue.shift(); table !== undefined; table = queue.shift()) {
    for (const ref of references.filter((r) => r.parent === table && !found.has(r.child))) {
      found.add(ref.child);
      queue.push(ref.child);
    }
  }
  return found;
}

/**
 * Restores the lines of a backup in one transaction: the tables of the backup that the database
 * has are emptied, then filled with the rows of the backup (the columns both have; the others get
 * their default). The schema is the one of the application, applied before.
 */
export async function restoreLines<DB>(db: Kysely<DB>, lines: AsyncIterable<string>): Promise<RestoreResult> {
  return db.transaction().execute(async (trx) => {
    const iterator = lines[Symbol.asyncIterator]();
    const first = await iterator.next();
    const header = first.done === true ? undefined : parseHeader(first.value);
    const refused = refusal(header);
    if (header === undefined || refused !== undefined) {
      throw new Error(refused);
    }
    // the runtime tables (D190): a new database has them too
    await migrateRuntimeTables(trx);
    const live = new Set(await orderedTables(trx));
    const restored = (header.tables ?? []).filter((t) => live.has(t));
    // the tables outside the backup that refer to a restored one are emptied with it, and said so
    const referencing = await referencingTables(trx, restored);
    const emptied = [...live].filter((t) => !restored.includes(t) && referencing.has(t));
    const result: RestoreResult = {
      tables: [],
      skipped: (header.tables ?? []).filter((t) => !live.has(t)),
      untouched: [...live].filter((t) => !(header.tables ?? []).includes(t) && !emptied.includes(t)),
      emptied,
      lostColumns: [],
    };
    if (restored.length > 0) {
      await sql.raw(`TRUNCATE ${[...restored, ...emptied].map(quote).join(", ")}`).execute(trx);
    }
    let table: string | undefined;
    let columns: string[] = [];
    let batch: string[] = [];
    let count = 0;
    const flush = async (): Promise<void> => {
      if (table !== undefined && batch.length > 0) {
        const list = columns.map(quote).join(", ");
        await sql`INSERT INTO ${sql.table(table)} (${sql.raw(list)}) SELECT ${sql.raw(list)} FROM json_populate_recordset(NULL::${sql.table(table)}, ${`[${batch.join(",")}]`}::json)`.execute(trx);
        count += batch.length;
      }
      batch = [];
    };
    const close = async (): Promise<void> => {
      await flush();
      if (table !== undefined) {
        result.tables.push({ name: table, rows: count });
      }
    };
    for (let next = await iterator.next(); next.done !== true; next = await iterator.next()) {
      const line = next.value;
      if (line === "") {
        continue;
      }
      if (line.startsWith(TABLE_MARK)) {
        await close();
        const mark = JSON.parse(line) as { $table: string; columns: string[] };
        table = live.has(mark.$table) ? mark.$table : undefined;
        count = 0;
        if (table !== undefined) {
          const existing = new Set(await columnsOf(trx, table));
          columns = mark.columns.filter((c) => existing.has(c));
          result.lostColumns.push(...mark.columns.filter((c) => !existing.has(c)).map((c) => `${mark.$table}.${c}`));
        }
        continue;
      }
      if (table === undefined) {
        continue;
      }
      batch.push(line);
      if (batch.length >= BATCH) {
        await flush();
      }
    }
    await close();
    for (const { sequence, table, max } of SEQUENCES) {
      const exists = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = current_schema() AND c.relkind = 'S' AND c.relname = ${sequence}`.execute(trx)).rows[0]?.n;
      if (exists === 1 && restored.includes(table)) {
        await sql.raw(`SELECT setval('${sequence}', m) FROM (SELECT ${max} AS m FROM ${quote(table)}) AS t WHERE m IS NOT NULL AND m >= (SELECT last_value FROM ${quote(sequence)})`).execute(trx);
      }
    }
    return result;
  });
}

/** Restores a backup file or stream (gzipped JSON lines). */
export async function restoreDatabase<DB>(db: Kysely<DB>, file: string | NodeJS.ReadableStream): Promise<RestoreResult> {
  const reader = createInterface({ input: (typeof file === "string" ? createReadStream(file) : file).pipe(createGunzip()), crlfDelay: Infinity });
  try {
    return await restoreLines(db, reader);
  } finally {
    reader.close();
  }
}
