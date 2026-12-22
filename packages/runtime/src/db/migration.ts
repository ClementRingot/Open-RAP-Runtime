/**
 * Adjustment of the database to a new schema (D140), as the activation of a changed database
 * table adjusts the database on SAP: the tables of the new `db/schema.sql` are created in a scratch
 * schema, compared with the tables of the database, and the differences become `ALTER TABLE`
 * statements (new columns with their initial value, changed types converted, removed columns
 * dropped, primary keys rebuilt). The rest of the script then creates what is new and recreates
 * the views.
 */

import { sql, type Kysely } from "kysely";
import { splitStatements } from "./database.js";
import { RUNTIME_TABLES } from "./runtime-tables.js";

/** One change of a table. */
export interface SchemaChange {
  table: string;
  column?: string;
  kind: "add-column" | "drop-column" | "change-type" | "change-default" | "change-null" | "change-key" | "restore-foreign-key";
  /** The statements, in order. */
  statements: string[];
  /** Data may be lost: a column dropped, a type narrowed or converted (a table conversion on SAP). */
  destructive: boolean;
  /** What changes, for the log and the errors. */
  description: string;
}

export interface SchemaMigration {
  changes: SchemaChange[];
  /** The views of the database dropped before the changes: those of the schema are recreated. */
  views: string[];
  /**
   * D157: the views of other applications on the changed tables that the database user may not
   * drop (another schema it cannot use, another owner): they stay, as a new column leaves them
   * valid; a change they block names them.
   */
  kept?: string[];
}

interface Column {
  name: string;
  type: string;
  notNull: boolean;
  default: string | null;
}

interface Table {
  columns: Column[];
  key?: { name: string; columns: string[] };
}

const SCRATCH_SCHEMA = "rapt_schema_next";

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A statement of the script that creates a table (after its leading comments). */
function isCreateTable(statement: string): boolean {
  return /^CREATE TABLE\b/i.test(statement.replace(/^(\s*(--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/))*\s*/, ""));
}

async function tablesOf<DB>(trx: Kysely<DB>, schema: string): Promise<Map<string, Table>> {
  const columns = await sql<{ table: string; name: string; type: string; not_null: boolean; default: string | null }>`
    SELECT c.relname AS "table", a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
      a.attnotnull AS not_null, pg_get_expr(d.adbin, d.adrelid) AS "default"
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE n.nspname = ${schema} AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, a.attnum`.execute(trx);
  const keys = await sql<{ table: string; name: string; columns: string }>`
    SELECT c.relname AS "table", con.conname AS name,
      (SELECT string_agg(a.attname, chr(1) ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum) AS columns
    FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schema} AND con.contype = 'p'`.execute(trx);
  const tables = new Map<string, Table>();
  for (const row of columns.rows) {
    const table = tables.get(row.table) ?? { columns: [] };
    table.columns.push({ name: row.name, type: row.type, notNull: row.not_null, default: row.default });
    tables.set(row.table, table);
  }
  for (const row of keys.rows) {
    const table = tables.get(row.table);
    if (table !== undefined) {
      table.key = { name: row.name, columns: row.columns.split("\u0001") };
    }
  }
  return tables;
}

/** The digits of a NUMC column: its default is its initial value, zeros. */
function numcLength(column: Column): number | undefined {
  const match = /^'(0+)'::character varying$/.exec(column.default ?? "");
  return match === null ? undefined : match[1]!.length;
}

interface ParsedType {
  base: string;
  args: number[];
}

function parseType(type: string): ParsedType {
  const match = /^([a-z ]+?)(?:\((\d+)(?:,(\d+))?\))?( with time zone| without time zone)?$/.exec(type);
  if (match === null) {
    return { base: type, args: [] };
  }
  return { base: `${match[1]}${match[4] ?? ""}`, args: [match[2], match[3]].filter((a) => a !== undefined).map(Number) };
}

const INTEGER_DIGITS: Record<string, number> = { smallint: 5, integer: 10, bigint: 19 };

/** A change of type that keeps every value as it is. */
function widens(from: string, to: string): boolean {
  const a = parseType(from);
  const b = parseType(to);
  if (a.base === "character varying" && b.base === "text") {
    return true;
  }
  if (a.base === b.base && a.base === "character varying") {
    return (b.args[0] ?? Infinity) >= (a.args[0] ?? Infinity);
  }
  if (a.base === b.base && (a.base === "timestamp with time zone" || a.base === "time without time zone")) {
    return (b.args[0] ?? 6) >= (a.args[0] ?? 6);
  }
  const integerDigits = (t: ParsedType): number | undefined =>
    t.base === "numeric" ? (t.args.length === 0 ? Infinity : (t.args[0] ?? 0) - (t.args[1] ?? 0)) : INTEGER_DIGITS[t.base];
  const scale = (t: ParsedType): number => (t.base === "numeric" ? (t.args.length === 0 ? Infinity : (t.args[1] ?? 0)) : 0);
  const fromDigits = integerDigits(a);
  const toDigits = integerDigits(b);
  if (fromDigits !== undefined && toDigits !== undefined) {
    if (b.base !== "numeric" && a.base === "numeric") {
      return false;
    }
    return toDigits >= fromDigits && scale(b) >= scale(a);
  }
  return false;
}

/** The initial value of a key column added to a table with rows (ABAP has no NULL). */
function initialValue(type: string): string | undefined {
  const base = parseType(type).base;
  if (base === "character varying" || base === "text") {
    return "''";
  }
  if (base === "boolean") {
    return "false";
  }
  if (base === "numeric" || base in INTEGER_DIGITS || base === "double precision") {
    return "0";
  }
  return undefined;
}

function columnChanges(table: string, live: Table, next: Table): SchemaChange[] {
  const t = quote(table);
  const changes: SchemaChange[] = [];
  const liveColumns = new Map(live.columns.map((c) => [c.name, c]));
  const nextNames = new Set(next.columns.map((c) => c.name));
  const keyChanged = (live.key?.columns ?? []).join("\u0001") !== (next.key?.columns ?? []).join("\u0001");
  if (keyChanged && live.key !== undefined) {
    // the foreign keys on it go too: the script adds its own again, the others are restored (planMigration)
    changes.push({ table, kind: "change-key", statements: [`ALTER TABLE ${t} DROP CONSTRAINT ${quote(live.key.name)} CASCADE`], destructive: false, description: `${table}: primary key (${live.key.columns.join(", ")}) dropped` });
  }
  for (const column of next.columns) {
    const c = quote(column.name);
    const old = liveColumns.get(column.name);
    if (old === undefined) {
      const statements: string[] = [];
      const initial = column.default ?? (column.notNull ? initialValue(column.type) : undefined);
      statements.push(`ALTER TABLE ${t} ADD COLUMN ${c} ${column.type}${initial === undefined ? "" : ` DEFAULT ${initial}`}${column.notNull ? " NOT NULL" : ""}`);
      if (column.default === null && initial !== undefined) {
        statements.push(`ALTER TABLE ${t} ALTER COLUMN ${c} DROP DEFAULT`);
      }
      changes.push({ table, column: column.name, kind: "add-column", statements, destructive: false, description: `${table}.${column.name}: new column ${column.type}` });
      continue;
    }
    if (old.type !== column.type) {
      const statements: string[] = [];
      if (old.default !== null) {
        statements.push(`ALTER TABLE ${t} ALTER COLUMN ${c} DROP DEFAULT`);
      }
      const fromNumc = numcLength(old);
      const toNumc = numcLength(column);
      // NUMC: the digits stay right-aligned, with leading zeros (as the conversion of a NUMC field)
      const using = fromNumc !== undefined && toNumc !== undefined ? `lpad(right(${c}::text, ${toNumc}), ${toNumc}, '0')` : `${c}::${column.type}`;
      statements.push(`ALTER TABLE ${t} ALTER COLUMN ${c} TYPE ${column.type} USING ${using}`);
      if (column.default !== null) {
        statements.push(`ALTER TABLE ${t} ALTER COLUMN ${c} SET DEFAULT ${column.default}`);
      }
      const keeps = widens(old.type, column.type) && (fromNumc === undefined) === (toNumc === undefined);
      changes.push({ table, column: column.name, kind: "change-type", statements, destructive: !keeps, description: `${table}.${column.name}: ${old.type} → ${column.type}` });
    } else if (old.default !== column.default) {
      const statement = column.default === null ? `ALTER TABLE ${t} ALTER COLUMN ${c} DROP DEFAULT` : `ALTER TABLE ${t} ALTER COLUMN ${c} SET DEFAULT ${column.default}`;
      changes.push({ table, column: column.name, kind: "change-default", statements: [statement], destructive: false, description: `${table}.${column.name}: default ${column.default ?? "none"}` });
    }
    if (old.notNull !== column.notNull) {
      const statements = column.notNull
        ? [...(column.default === null ? [] : [`UPDATE ${t} SET ${c} = ${column.default} WHERE ${c} IS NULL`]), `ALTER TABLE ${t} ALTER COLUMN ${c} SET NOT NULL`]
        : [`ALTER TABLE ${t} ALTER COLUMN ${c} DROP NOT NULL`];
      changes.push({ table, column: column.name, kind: "change-null", statements, destructive: false, description: `${table}.${column.name}: ${column.notNull ? "NOT NULL" : "NULL allowed"}` });
    }
  }
  for (const column of live.columns.filter((c) => !nextNames.has(c.name))) {
    changes.push({ table, column: column.name, kind: "drop-column", statements: [`ALTER TABLE ${t} DROP COLUMN ${quote(column.name)} CASCADE`], destructive: true, description: `${table}.${column.name}: column dropped` });
  }
  if (keyChanged && next.key !== undefined) {
    changes.push({ table, kind: "change-key", statements: [`ALTER TABLE ${t} ADD PRIMARY KEY (${next.key.columns.map(quote).join(", ")})`], destructive: false, description: `${table}: primary key (${next.key.columns.join(", ")})` });
  }
  return changes;
}

/**
 * The changes that adjust the tables of the database to those of the script, computed in the
 * given transaction (the scratch schema is dropped before it returns).
 */
export async function planMigration<DB>(trx: Kysely<DB>, script: string): Promise<SchemaMigration> {
  const current = (await sql<{ schema: string; path: string }>`SELECT current_schema() AS schema, current_setting('search_path') AS path`.execute(trx)).rows[0]!;
  const live = await tablesOf(trx, current.schema);
  // a new database has at most the runtime tables (D190)
  if ([...live.keys()].every((name) => RUNTIME_TABLES.has(name))) {
    return { changes: [], views: [] };
  }
  // D157: a scratch schema per schema of application, for applications started together on one database
  const SCRATCH = current.schema === "public" ? SCRATCH_SCHEMA : `${current.schema}_${SCRATCH_SCHEMA}`;
  await sql.raw(`DROP SCHEMA IF EXISTS ${quote(SCRATCH)} CASCADE`).execute(trx);
  await sql.raw(`CREATE SCHEMA ${quote(SCRATCH)}`).execute(trx);
  let next: Map<string, Table>;
  try {
    await sql`SELECT set_config('search_path', ${quote(SCRATCH)}, true)`.execute(trx);
    for (const statement of splitStatements(script).filter(isCreateTable)) {
      await sql.raw(statement).execute(trx);
    }
    next = await tablesOf(trx, SCRATCH);
  } finally {
    await sql`SELECT set_config('search_path', ${current.path}, true)`.execute(trx);
    await sql.raw(`DROP SCHEMA IF EXISTS ${quote(SCRATCH)} CASCADE`).execute(trx);
  }
  const changes: SchemaChange[] = [];
  for (const [name, table] of next) {
    const existing = live.get(name);
    if (existing !== undefined) {
      changes.push(...columnChanges(name, existing, table));
    }
  }
  changes.push(...(await foreignKeysToRestore(trx, current.schema, live, next, changes, script)));
  // (a foreign key added again changes no column: the views on its table stay)
  const changed = [...new Set(changes.filter((c) => c.kind !== "restore-foreign-key").map((c) => c.table))];
  // D157: a view the user may not drop (the view of a consumer, in its schema, of its owner)
  // stays; dropping it by its name would fail with `permission denied`
  const dependents =
    changed.length === 0
      ? []
      : (
          await sql<{ name: string; droppable: boolean }>`
            SELECT DISTINCT format('%I.%I', vn.nspname, v.relname) AS name,
              has_schema_privilege(vn.oid, 'USAGE') AND pg_has_role(v.relowner, 'MEMBER') AS droppable
            FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid JOIN pg_class v ON v.oid = r.ev_class
              JOIN pg_namespace vn ON vn.oid = v.relnamespace
              JOIN pg_class t ON t.oid = d.refobjid JOIN pg_namespace tn ON tn.oid = t.relnamespace
            WHERE tn.nspname = ${current.schema} AND t.relname = ANY(${changed}) AND v.oid <> t.oid AND v.relkind = 'v'
            ORDER BY 1`.execute(trx)
        ).rows;
  const views = dependents.filter((d) => d.droppable).map((d) => d.name);
  const kept = dependents.filter((d) => !d.droppable).map((d) => d.name);
  return kept.length === 0 ? { changes, views } : { changes, views, kept };
}

/**
 * The foreign keys that the drop of a changed primary key takes with it (CASCADE) and that the
 * script does not add again (made by hand, or by an older script): added again after the new
 * primary key when they reference its columns; else they are lost, a destructive change (it
 * needs SCHEMA=convert) rather than one that goes unseen.
 */
async function foreignKeysToRestore<DB>(trx: Kysely<DB>, schema: string, live: Map<string, Table>, next: Map<string, Table>, changes: SchemaChange[], script: string): Promise<SchemaChange[]> {
  const rekeyed = [...new Set(changes.filter((c) => c.kind === "change-key" && live.get(c.table)?.key !== undefined).map((c) => c.table))];
  if (rekeyed.length === 0) {
    return [];
  }
  const { rows } = await sql<{ name: string; child_schema: string; child: string; definition: string; columns: string; referenced: string; parent: string }>`
    SELECT con.conname AS name, cn.nspname AS child_schema, c.relname AS child, pg_get_constraintdef(con.oid) AS definition, r.relname AS parent,
      (SELECT string_agg(a.attname, chr(1)) FROM unnest(con.conkey) AS k(attnum) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS columns,
      (SELECT string_agg(a.attname, chr(1)) FROM unnest(con.confkey) AS k(attnum) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS referenced
    FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace cn ON cn.oid = c.relnamespace
      JOIN pg_class r ON r.oid = con.confrelid JOIN pg_namespace rn ON rn.oid = r.relnamespace
    WHERE con.contype = 'f' AND rn.nspname = ${schema} AND r.relname = ANY(${rekeyed})
    ORDER BY 1`.execute(trx);
  const remains = (table: string, schemaName: string, columns: string[]): boolean => {
    const target = schemaName === schema ? (next.get(table) ?? live.get(table)) : undefined;
    // a table of another schema is not adjusted: its columns stay
    return target === undefined ? schemaName !== schema : columns.every((name) => target.columns.some((c) => c.name === name));
  };
  const sameColumns = (a: string[], b: string[]): boolean => a.length === b.length && a.every((c) => b.includes(c));
  return rows
    .filter((row) => !script.includes(`"${row.name}"`))
    .map((row): SchemaChange => {
      const referenced = row.referenced.split("\u0001");
      const fits = sameColumns(referenced, next.get(row.parent)?.key?.columns ?? []) && remains(row.child, row.child_schema, row.columns.split("\u0001"));
      return fits
        ? {
            table: row.child,
            kind: "restore-foreign-key",
            statements: [`ALTER TABLE ${quote(row.child_schema)}.${quote(row.child)} ADD CONSTRAINT ${quote(row.name)} ${row.definition}`],
            destructive: false,
            description: `${row.child}: foreign key ${row.name} to ${row.parent} added again`,
          }
        : { table: row.child, kind: "restore-foreign-key", statements: [], destructive: true, description: `${row.child}: foreign key ${row.name} dropped, (${referenced.join(", ")}) is no longer the key of ${row.parent}` };
    });
}

/** Thrown when the adjustment would lose data and the conversion is not allowed. */
export class SchemaConversionError extends Error {
  constructor(public readonly changes: SchemaChange[]) {
    super(
      `the new schema converts tables with data loss; set SCHEMA=convert to apply it, or adjust the database yourself (SCHEMA=skip):\n${changes
        .map((c) => `  ${c.description}`)
        .join("\n")}`,
    );
    this.name = "SchemaConversionError";
  }
}

/** Applies the changes in the transaction: the dependent views first, then each statement. */
export async function applyMigration<DB>(trx: Kysely<DB>, migration: SchemaMigration, options: { convert?: boolean } = {}): Promise<void> {
  const destructive = migration.changes.filter((c) => c.destructive);
  if (destructive.length > 0 && options.convert !== true) {
    throw new SchemaConversionError(destructive);
  }
  for (const view of migration.views) {
    await sql.raw(`DROP VIEW IF EXISTS ${view} CASCADE`).execute(trx);
  }
  for (const change of migration.changes) {
    for (const statement of change.statements) {
      try {
        await sql.raw(statement).execute(trx);
      } catch (error) {
        const kept =
          migration.kept === undefined || migration.kept.length === 0
            ? ""
            : `; the views ${migration.kept.join(", ")} of other applications read the changed tables and the database user may not drop them: their owner drops them (DROP VIEW … CASCADE), their application creates them again at its next start`;
        throw new Error(`schema adjustment failed (${change.description}): ${error instanceof Error ? error.message : String(error)}${kept}`, { cause: error });
      }
    }
  }
}
