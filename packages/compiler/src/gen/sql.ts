/**
 * PostgreSQL DDL from the IR (decisions D4, D8, D9): the persistent tables, then one view per
 * CDS entity (view entities first, projections on top of them). Reads of the OData service go
 * through the views; the managed runtime writes the tables. Last, the schema of the ABAP SQL of
 * the behavior pools (decision D26): the same tables and entities with their values in ABAP form.
 */

import {
  ABAP_SQL_SCHEMA,
  baseEntityOf,
  componentRuntimeTable,
  DRAFT_LOCK_MINUTES,
  componentSchemaPlaceholder,
  baseFieldOf,
  findEntityBehavior,
  findField,
  isUuid,
  same,
  type AbapType,
  type CdsExpression,
  type ColumnModel,
  type EntityModel,
  type FieldModel,
  type Model,
  type TableModel,
  storedInDraft,
} from "@open-rap/model";
import { standardRows, standardSql } from "../standard/index.js";
import { abapConversionFunctions, abapSqlFunctions, cdsConversionFunctions, cdsSqlFunction, cdsSqlFunctions } from "./sql-abap-functions.js";
import { calculatedColumn, renderCondition, renderExpression, SESSION_LANGUAGE_SQL, type SqlRefs } from "./sql-expressions.js";

export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** PostgreSQL column type of an ABAP type. */
export function sqlType(t: AbapType): string {
  switch (t.kind) {
    case "char":
    case "numc":
    case "sstring":
    case "cuky":
    case "unit":
    case "lang":
    case "clnt":
      return `varchar(${t.length ?? 1})`;
    case "string":
      return "text";
    case "bool":
      return "boolean";
    case "int1":
    case "int2":
      return "smallint";
    case "int4":
      return "integer";
    case "int8":
      return "bigint";
    case "dec":
    case "curr":
    case "quan":
      return `numeric(${t.length ?? 16},${t.decimals ?? 0})`;
    case "decfloat16":
    case "decfloat34":
      return "numeric";
    case "fltp":
      return "double precision";
    case "dats":
      return "date";
    case "tims":
      return "time(0)";
    case "timestamp":
      return "timestamptz(0)";
    case "timestampl":
    case "utclong":
      return "timestamptz(6)";
    case "raw":
      return isUuid(t) ? "uuid" : "bytea";
    case "rawstring":
      return "bytea";
  }
}

/**
 * ABAP has no NULL: character-like and numeric columns are NOT NULL with their initial value as
 * default. Dates, times, time stamps, UUIDs and binaries store their initial value as NULL.
 */
export function sqlDefault(t: AbapType): string | undefined {
  switch (t.kind) {
    case "numc":
      return `'${"0".repeat(t.length ?? 1)}'`;
    case "char":
    case "string":
    case "sstring":
    case "cuky":
    case "unit":
    case "lang":
    case "clnt":
      return "''";
    case "bool":
      return "false";
    case "int1":
    case "int2":
    case "int4":
    case "int8":
    case "dec":
    case "curr":
    case "quan":
    case "decfloat16":
    case "decfloat34":
    case "fltp":
      return "0";
    default:
      return undefined;
  }
}

function columnDefinition(column: ColumnModel): string {
  const parts = [quoteIdentifier(column.name), sqlType(column.type)];
  const initial = sqlDefault(column.type);
  if (column.key || initial !== undefined) {
    parts.push("NOT NULL");
  }
  if (!column.key && initial !== undefined) {
    parts.push(`DEFAULT ${initial}`);
  }
  return parts.join(" ");
}

function createTable(table: TableModel): string {
  const columns = table.columns.filter((c) => !c.client);
  const keys = columns.filter((c) => c.key).map((c) => quoteIdentifier(c.name));
  const lines = columns.map((c) => `  ${columnDefinition(c)}`);
  if (keys.length > 0) {
    lines.push(`  PRIMARY KEY (${keys.join(", ")})`);
  }
  const comment = table.description === undefined ? "" : `COMMENT ON TABLE ${quoteIdentifier(table.name)} IS '${table.description.replace(/'/g, "''")}';\n`;
  return `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(table.name)} (\n${lines.join(",\n")}\n);\n${comment}`;
}

/** Column of the persistent table an element of a managed entity is stored in. */
export function persistedColumn(model: Model, entity: EntityModel, field: string): string | undefined {
  const lookup = findEntityBehavior(model, entity.name);
  const mapped = lookup?.entity.mapping?.fields[field];
  if (mapped !== undefined) {
    return mapped;
  }
  const f = entity.fields.find((x) => same(x.name, field));
  if (f?.column !== undefined) {
    return f.column;
  }
  return lookup?.entity.mapping?.corresponding ? field.toLowerCase() : undefined;
}

/** Foreign keys child → parent derived from the to-parent associations of managed entities. */
function foreignKeys(model: Model): string[] {
  const statements: string[] = [];
  // D160: the business objects of the components have their foreign keys in the component
  for (const behavior of model.behaviors.filter((b) => b.implementationType === "managed" && b.component === undefined)) {
    for (const child of behavior.entities) {
      const entity = model.entities.find((e) => same(e.name, child.entity));
      const toParent = entity?.associations.find((a) => a.kind === "toParent");
      const parent = toParent === undefined ? undefined : behavior.entities.find((e) => same(e.entity, toParent.target));
      const parentEntity = parent === undefined ? undefined : model.entities.find((e) => same(e.name, parent.entity));
      if (entity === undefined || toParent === undefined || parent === undefined || parentEntity === undefined) {
        continue;
      }
      if (child.persistentTable === undefined || parent.persistentTable === undefined) {
        continue;
      }
      const parentTable = model.tables.find((t) => t.name === parent.persistentTable);
      const parentKeys = parentTable?.columns.filter((c) => c.key && !c.client).map((c) => c.name) ?? [];
      const pairs = toParent.on.map((p) => ({ child: persistedColumn(model, entity, p.source), parent: persistedColumn(model, parentEntity, p.target) }));
      if (pairs.some((p) => p.child === undefined || p.parent === undefined)) {
        continue;
      }
      const referenced = pairs.map((p) => p.parent as string);
      // only a reference to the whole primary key of the parent can be a foreign key
      if (referenced.length !== parentKeys.length || !parentKeys.every((k) => referenced.includes(k))) {
        continue;
      }
      const name = `${child.persistentTable}_${toParent.name.replace(/^_/, "")}_fk`.toLowerCase().slice(0, 63);
      const childColumns = pairs.map((p) => quoteIdentifier(p.child as string)).join(", ");
      const parentColumns = pairs.map((p) => quoteIdentifier(p.parent as string)).join(", ");
      statements.push(
        `DO $$ BEGIN\n  ALTER TABLE ${quoteIdentifier(child.persistentTable)} ADD CONSTRAINT ${quoteIdentifier(name)}\n` +
          `    FOREIGN KEY (${childColumns}) REFERENCES ${quoteIdentifier(parent.persistentTable)} (${parentColumns})\n` +
          `    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;\nEXCEPTION WHEN duplicate_object THEN NULL; END $$;\n` +
          `CREATE INDEX IF NOT EXISTS ${quoteIdentifier(`${name.slice(0, 59)}_idx`)} ON ${quoteIdentifier(child.persistentTable)} (${childColumns});\n`,
      );
    }
  }
  return statements;
}

/** Views in dependency order: a view entity before the projections on top of it. */
function orderedViews(model: Model): EntityModel[] {
  const result: EntityModel[] = [];
  const visit = (entity: EntityModel, stack: Set<string>): void => {
    if (result.includes(entity) || stack.has(entity.name) || entity.sqlView === undefined || (entity.draft !== undefined && "admin" in entity.draft)) {
      return;
    }
    stack.add(entity.name);
    const source = sourceEntityOf(model, entity);
    if (source !== undefined) {
      visit(source, stack);
    }
    // D100: the views a path element reads come first
    for (const target of pathTargets(model, entity, source)) {
      visit(target, stack);
    }
    // D106: and the sources of the branches of a UNION
    for (const { branch } of entity.union ?? []) {
      const branchSource = sourceEntityOf(model, branch);
      if (branchSource !== undefined) visit(branchSource, stack);
      for (const target of pathTargets(model, branch, branchSource)) visit(target, stack);
    }
    result.push(entity);
  };
  for (const entity of model.entities) {
    visit(entity, new Set());
  }
  return result;
}

/** The entities the path elements of an entity read (D100), through their associations. */
function pathTargets(model: Model, entity: EntityModel, source: EntityModel | undefined): EntityModel[] {
  const targets: EntityModel[] = [];
  const walk = (e: CdsExpression | undefined): void => {
    if (e === undefined) return;
    if (e.kind === "path") {
      let current = e.from === "self" ? entity : source;
      for (const name of e.associations) {
        const association = current?.associations.find((a) => same(a.name, name));
        current = association === undefined ? undefined : model.entities.find((x) => same(x.name, association.target));
        if (current !== undefined) targets.push(current);
      }
      return;
    }
    for (const value of Object.values(e)) {
      if (Array.isArray(value)) value.forEach((v) => walkAny(v));
      else walkAny(value);
    }
  };
  const walkAny = (value: unknown): void => {
    if (typeof value === "object" && value !== null && "kind" in value) walk(value as CdsExpression);
    else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) walkAny(v);
  };
  for (const field of entity.fields) walk(field.expression);
  walkAny(entity.where);
  // D104: the joined entities
  for (const join of entity.joins?.sources ?? []) {
    const joinedEntity = join.entity === undefined ? undefined : model.entities.find((x) => same(x.name, join.entity ?? ""));
    if (joinedEntity !== undefined) targets.push(joinedEntity);
  }
  return targets;
}

/**
 * The entity a view reads, undefined when it reads a table: a table entity (D55) has the name of
 * its table, a view entity on it reads the table.
 */
function sourceEntityOf(model: Model, entity: EntityModel): EntityModel | undefined {
  const source = entity.source;
  if (source === undefined || (entity.kind === "view" && (model.tables.some((t) => same(t.name, source)) || componentTables(model).some((t) => same(t.source ?? "", source))))) {
    return undefined;
  }
  return model.entities.find((e) => same(e.name, source));
}

/** D104: the SQL relation of a joined data source: its table, or the view of its entity. */
function joinedRelation(model: Model, source: { table?: string; entity?: string }): string {
  return source.table ?? model.entities.find((e) => same(e.name, source.entity ?? ""))?.sqlView ?? "";
}

/** D159: the table entities of the components the application reads, whose tables it reads too. */
function componentTables(model: Model): EntityModel[] {
  return model.entities.filter((e) => e.component !== undefined && e.tableEntity === true);
}

/**
 * D159: a view of the application on a relation of a component, in the placeholder schema of the
 * component (renamed at the start by the runtime), with the columns the release gives.
 */
function componentRelation(component: string, name: string, columns: string[], source = name): string {
  const list = columns.map((c) => `  ${quoteIdentifier(c)}`).join(",\n");
  return `CREATE VIEW ${quoteIdentifier(name)} AS SELECT\n${list}\nFROM ${quoteIdentifier(componentSchemaPlaceholder(component))}.${quoteIdentifier(source)};\n`;
}

/** D160: the line before a view of the application on a relation of a component it writes (grants checked at the start). */
function writesLine(component: string, relation: string): string {
  return `-- D160 writes ${quoteIdentifier(componentSchemaPlaceholder(component))}.${quoteIdentifier(relation)}\n`;
}

/** D160: a view of the application on a relation of a component (`source`, else `name`); `release`: the fingerprint it is checked against, read only. */
interface ComponentProxy {
  name: string;
  component: string;
  columns: string[];
  source?: string;
  release?: string;
}

/** D160, step 4: the line before the view on the release of a component: the fingerprint the application is built on, checked at the start. */
function releaseLine(component: string, fingerprint: string): string {
  return `-- D160 release ${quoteIdentifier(componentSchemaPlaceholder(component))}.${quoteIdentifier("rapt_release")} ${fingerprint}\n`;
}

/**
 * D160: the tables of the business objects of the components the application runs behind their
 * released BO interfaces, and their draft tables: views of the application on the tables of the
 * component. Simple views: PostgreSQL writes and locks (FOR UPDATE) the rows of the table.
 */
function componentBoTables(model: Model): ComponentProxy[] {
  const result: ComponentProxy[] = model.tables.filter((t) => t.component !== undefined).map((t) => ({ name: t.name, component: t.component as string, columns: t.columns.filter((c) => !c.client).map((c) => c.name) }));
  for (const behavior of model.behaviors.filter((b) => b.component !== undefined && b.implementationType === "managed" && b.draft === true)) {
    for (const entityBehavior of behavior.entities) {
      const entity = model.entities.find((e) => same(e.name, entityBehavior.entity));
      if (entity === undefined || entityBehavior.draftTable === undefined || result.some((t) => t.name === entityBehavior.draftTable)) {
        continue;
      }
      result.push({ name: entityBehavior.draftTable, component: behavior.component as string, columns: [...draftColumns(entity), ...DRAFT_COLUMNS, ...(entityBehavior.lateNumbering === undefined ? [] : LATE_DRAFT_COLUMNS)] });
    }
  }
  // the draft administration of the component: its drafts are its own, for its users too
  for (const component of new Set(model.behaviors.filter((b) => b.component !== undefined && b.implementationType === "managed" && b.draft === true).map((b) => b.component as string))) {
    for (const [table, columns] of Object.entries(DRAFT_RUNTIME_COLUMNS)) {
      result.push({ name: componentRuntimeTable(table, component), component, columns, source: table });
    }
  }
  // the number ranges of the component: its intervals, its last numbers
  for (const component of new Set(Object.values(model.componentNumberRanges ?? {}))) {
    result.push({ name: componentRuntimeTable("rapt_number_range", component), component, columns: ["nr_object", "nr_subobject", "nr_interval", "nr_toyear", "from_number", "to_number", "current_number"], source: "rapt_number_range" });
  }
  // step 4: the change documents of its business objects, in its tables
  for (const component of changeDocumentComponents(model)) {
    for (const [table, columns] of Object.entries(CHANGE_DOCUMENT_COLUMNS)) {
      result.push({ name: componentRuntimeTable(table, component), component, columns, source: table });
    }
  }
  // step 4: the application jobs of its templates, scheduled in its table and run by the component
  for (const component of new Set((model.jobs?.templates ?? []).flatMap((t) => (t.component === undefined ? [] : [t.component])))) {
    result.push({ name: componentRuntimeTable("rapt_application_job", component), component, columns: JOB_COLUMNS, source: "rapt_application_job" });
  }
  // step 4: the release of the component, read at the start and at the first EML of a LUW on it
  for (const [component, fingerprint] of Object.entries(model.componentReleases ?? {})) {
    result.push({ name: componentRuntimeTable("rapt_release", component), component, columns: ["release_key", "fingerprint"], source: "rapt_release", release: fingerprint });
  }
  return result;
}

/** D160, step 4: the components whose business objects the application runs write or read change documents. */
function changeDocumentComponents(model: Model): Set<string> {
  return new Set([
    ...model.behaviors.filter((b) => b.component !== undefined && b.implementationType === "managed" && b.entities.some((e) => e.changeDocuments !== undefined)).map((b) => b.component as string),
    // and those read with cl_chdo_read_tools by its behavior
    ...Object.values(model.componentChangeDocuments ?? {}),
  ]);
}

const JOB_COLUMNS = ["job_name", "job_count", "template_name", "catalog_name", "class_name", "job_text", "parameters", "start_at", "period_unit", "period_value", "time_zone", "end_type", "end_iterations", "end_at", "iteration", "status", "status_text", "error_text", "job_user", "job_identity", "job_language", "created_at", "started_at", "finished_at"];

const CHANGE_DOCUMENT_COLUMNS: Record<string, string[]> = {
  rapt_change_document: ["objectclas", "objectid", "changenr", "username", "udate", "utime", "tcode", "change_ind", "utc"],
  rapt_change_document_item: ["objectclas", "objectid", "changenr", "item_number", "tabname", "tabkey", "fname", "ftext", "chngind", "value_old", "value_new"],
};

/**
 * D160, step 4: the next change number of a component, from its sequence: a function of the
 * application (a view cannot give a sequence), `"rapt_change_number@<component>"()`.
 */
function componentChangeNumbers(model: Model): string[] {
  return [...changeDocumentComponents(model)].map((component) => {
    const sequence = `${quoteIdentifier(componentSchemaPlaceholder(component))}.${quoteIdentifier("rapt_change_number_seq")}`;
    return `-- the change numbers of the component ${component} (D160)\n${writesLine(component, "rapt_change_number_seq")}CREATE OR REPLACE FUNCTION ${quoteIdentifier(componentRuntimeTable("rapt_change_number", component))}() RETURNS bigint LANGUAGE sql AS $$ SELECT nextval('${sequence.replace(/'/g, "''")}') $$;\n`;
  });
}

const DRAFT_RUNTIME_COLUMNS: Record<string, string[]> = {
  rapt_draft_admin: ["DraftUUID", "CreationDateTime", "CreatedByUser", "LastChangeDateTime", "LastChangedByUser", "InProcessByUser", "RootEntity"],
  rapt_draft_user: ["DraftUUID", "UserID", "UserDescription", "UserAccessRole", "UserEditingState"],
  rapt_draft_message: ["DraftUUID", "Entity", "Instance", "Validation", "StateArea", "Position", "Message"],
};

const DRAFT_COLUMNS = ["DraftUUID", "HasActiveEntity", "DraftEntityCreationDateTime", "DraftEntityLastChangeDateTime"];

/** D240: with late numbering. */
const LATE_DRAFT_COLUMNS = ["DraftInstanceUUID", "DraftParentUUID", "PreliminaryKey"];

/** The columns of the draft table of an entity of a draft BO, before the draft columns. */
function draftColumns(entity: EntityModel): string[] {
  return entity.fields.filter(storedInDraft).map((f) => f.name);
}

function createView(model: Model, entity: EntityModel): string {
  if (entity.component !== undefined) {
    const fields = entity.fields.filter((f) => f.draft !== true);
    if (entity.tableEntity !== true) {
      return `-- the released view ${entity.name} of the component ${entity.component} (D159)\n${componentRelation(entity.component, entity.sqlView ?? "", fields.map((f) => f.name))}`;
    }
    // a table entity: its table, then its view as the component writes it
    const table = componentRelation(entity.component, entity.source ?? "", fields.map((f) => f.column ?? f.name.toLowerCase()));
    return `-- the released table entity ${entity.name} of the component ${entity.component} (D159)\n${table}CREATE VIEW ${quoteIdentifier(entity.sqlView ?? "")} AS ${selectSql(model, entity)};\n`;
  }
  if (entity.hierarchy !== undefined) {
    return `CREATE VIEW ${quoteIdentifier(entity.sqlView ?? "")} AS ${hierarchySql(model, entity)};\n`;
  }
  // D106: the other branches of a UNION, their columns cast to the types of the first SELECT
  const first = entity.fields.filter((f) => f.draft !== true);
  const branches = (entity.union ?? []).map((u) => `\nUNION${u.all ? " ALL" : ""}\n${selectSql(model, u.branch, first)}`).join("");
  return `CREATE VIEW ${quoteIdentifier(entity.sqlView ?? "")} AS ${selectSql(model, entity)}${branches};\n`;
}

const JOIN_KEYWORDS = { inner: "INNER JOIN", left: "LEFT OUTER JOIN", right: "RIGHT OUTER JOIN" } as const;

/** The SELECT of a view entity; `castTo`: the fields of the first branch of a UNION (D106). */
function selectSql(model: Model, entity: EntityModel, castTo?: FieldModel[]): string {
  const source = entity.source ?? "";
  const sourceEntity = sourceEntityOf(model, entity);
  const from = sourceEntity?.sqlView ?? source.toLowerCase();
  // D104: with joins, every column is qualified by the alias of its data source
  const primary = entity.joins === undefined ? "" : `${quoteIdentifier(entity.joins.alias.toLowerCase())}.`;
  const refsOf = (prefix: string): { refs: SqlRefs; fieldSql: (field: FieldModel) => string } => {
    const qualify = (alias: string | undefined, name: string): string => (alias === undefined ? `${prefix}${quoteIdentifier(name)}` : `${quoteIdentifier(alias.toLowerCase())}.${quoteIdentifier(name)}`);
    const plainColumn = (field: FieldModel): string =>
      qualify(undefined, sourceEntity === undefined ? field.column ?? field.name.toLowerCase() : field.baseField ?? field.name);
    const fieldSql = (field: FieldModel): string =>
      field.expression === undefined ? plainColumn(field) : calculatedColumn(field.expression, field.type, sqlType, refs);
    const refs: SqlRefs = {
      column: (name, _type, alias) => qualify(alias, name),
      element: (name) => {
        const target = findField(entity, name);
        return target === undefined ? "NULL" : fieldSql(target);
      },
      // D100: the columns the correlated subquery of a path compares are qualified by the relation
      // of the view, else a column of the same name in the target would be compared with itself
      path: (e) => {
        const outer = prefix === "" ? refsOf(`${quoteIdentifier(from)}.`).refs : refs;
        return pathSql(model, e.from === "self" ? entity : sourceEntity, e, (name) => (e.from === "self" ? outer.element(name, e.type) : outer.column(name, e.type)));
      },
    };
    return { refs, fieldSql };
  };
  const { refs, fieldSql } = refsOf(primary);
  const columns = entity.fields
    .filter((field) => field.draft !== true)
    .map((field, i) => {
      const target = castTo?.[i];
      return target === undefined ? `  ${fieldSql(field)} AS ${quoteIdentifier(field.name)}` : `  CAST(${fieldSql(field)} AS ${sqlType(target.type)}) AS ${quoteIdentifier(target.name)}`;
    });
  // D101: the WHERE condition of the view entity, on the columns of its source
  const where = entity.where === undefined ? "" : `\nWHERE ${renderCondition(entity.where, sqlType, refs)}`;
  // D104: the joined data sources
  const joins =
    entity.joins === undefined
      ? ""
      : ` AS ${quoteIdentifier(entity.joins.alias.toLowerCase())}${entity.joins.sources
          .map((j) => {
            const relation = `${quoteIdentifier(joinedRelation(model, j))} AS ${quoteIdentifier(j.alias.toLowerCase())}`;
            return j.kind === "cross" ? `\nCROSS JOIN ${relation}` : `\n${JOIN_KEYWORDS[j.kind]} ${relation} ON ${j.on === undefined ? "TRUE" : renderCondition(j.on, sqlType, refs)}`;
          })
          .join("")}`;
  // D105: GROUP BY and HAVING of a view entity with aggregates
  const groupBy = entity.groupBy === undefined ? "" : `\nGROUP BY ${entity.groupBy.map((g) => renderExpression(g, sqlType, refs)).join(", ")}`;
  const having = entity.having === undefined ? "" : `\nHAVING ${renderCondition(entity.having, sqlType, refs)}`;
  return `SELECT${entity.distinct === true ? " DISTINCT" : ""}\n${columns.join(",\n")}\nFROM ${quoteIdentifier(from)}${joins}${where}${groupBy}${having}`;
}

/** D108: raises the exceptions of a CDS hierarchy (cycles, multiple parents, orphans) from its view. */
const HIERARCHY_ERROR = `CREATE OR REPLACE FUNCTION "rapt_hierarchy_error"(message text) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  RAISE EXCEPTION '%', message;
END
$f$;
`;

/**
 * D108: the view of a CDS hierarchy, a recursive query on its source view. The root nodes match
 * START WHERE (and, with ORPHANS ROOT, the nodes whose parent is missing); each node's children
 * join it through the hierarchy association, ordered by SIBLINGS ORDER BY. "$path" holds the
 * sibling ranks from the root: the preorder of the nodes, hence the hierarchy attributes. The
 * runtime reads "$path" and "$node" (the node key as text) for the OData recursive hierarchy.
 */
function hierarchySql(model: Model, entity: EntityModel): string {
  const h = entity.hierarchy as NonNullable<EntityModel["hierarchy"]>;
  const source = sourceEntityOf(model, entity);
  const q = quoteIdentifier;
  const col = (alias: string, name: string): string => `${q(alias)}.${q(name)}`;
  const refs = (alias: string): SqlRefs => ({ column: (name) => col(alias, name), element: () => "NULL" });
  const cond = (c: NonNullable<EntityModel["where"]>, alias: string): string => `coalesce((${renderCondition(c, sqlType, refs(alias))}), false)`;
  const order = (alias: string): string => [...h.siblings.map((x) => `${col(alias, x.element)} ${x.descending ? "DESC" : "ASC"} NULLS FIRST`), ...h.parent.map((p) => col(alias, p.node))].join(", ");
  const key = (alias: string, side: "node" | "child"): string =>
    h.parent.length === 1 ? `(${col(alias, (h.parent[0] as { node: string; child: string })[side])})::text` : `concat_ws(chr(1), ${h.parent.map((p) => `(${col(alias, p[side])})::text`).join(", ")})`;
  const depth = h.depth === undefined ? undefined : renderExpression(h.depth, sqlType, refs("n"));
  const start = cond(h.start, "r");
  // a true orphan: its parent is given, but no node of the source is that parent
  const orphan = (alias: string): string =>
    `(NOT ${cond(h.start, alias)} AND ${h.parent.map((p) => `${col(alias, p.child)} IS NOT NULL`).join(" AND ")} AND NOT EXISTS (SELECT 1 FROM "src" AS "o" WHERE ${h.parent.map((p) => `${col("o", p.node)} = ${col(alias, p.child)}`).join(" AND ")}))`;
  const roots = h.orphans === "root" ? `(${start} OR ${orphan("r")})` : start;
  const lines = [
    "WITH RECURSIVE",
    `"src" AS (SELECT "s".*, row_number() OVER (PARTITION BY ${h.parent.map((p) => col("s", p.child)).join(", ")} ORDER BY ${order("s")}) AS "$sibling" FROM ${q(source?.sqlView ?? "")} AS "s"${h.directory === undefined ? "" : ` WHERE ${cond(h.directory, "s")}`}),`,
    `"nodes" AS (`,
    `  SELECT "r".*, 1 AS "$level", ARRAY[row_number() OVER (ORDER BY ${order("r")})]::bigint[] AS "$path", ARRAY[${key("r", "node")}] AS "$ids", 0 AS "$cycle", CASE WHEN ${start} THEN 0 ELSE 1 END AS "$orphan"`,
    `  FROM "src" AS "r" WHERE ${roots}${depth === undefined ? "" : ` AND ${depth.replace(/"n"\./g, '"r".')} >= 0`}`,
    "  UNION ALL",
    `  SELECT "c".*, "n"."$level" + 1, "n"."$path" || "c"."$sibling", "n"."$ids" || ${key("c", "node")}, CASE WHEN ${key("c", "node")} = ANY("n"."$ids") THEN 1 ELSE 0 END, "n"."$orphan"`,
    `  FROM "src" AS "c" JOIN "nodes" AS "n" ON ${h.parent.map((p) => `${col("c", p.child)} = ${col("n", p.node)}`).join(" AND ")}`,
    `  WHERE "n"."$cycle" = 0${depth === undefined ? "" : ` AND "n"."$level" <= ${depth}`}`,
    "),",
    `"ranked" AS (SELECT "n".*, row_number() OVER (ORDER BY "n"."$path") AS "$rank", count(*) OVER (PARTITION BY ${key("n", "node")}) AS "$occurrences" FROM "nodes" AS "n")`,
  ];
  const treeSize = `(SELECT count(*) FROM "ranked" AS "d" WHERE "d"."$path"[1:array_length("h"."$path", 1)] = "h"."$path")`;
  const nodeRefs: SqlRefs = {
    column: (name) => col("h", name),
    element: () => "NULL",
    node: (e) => {
      switch (e.attribute) {
        case "hierarchy_rank":
          return `"h"."$rank"`;
        case "hierarchy_level":
          return `"h"."$level"`;
        case "hierarchy_tree_size":
          return treeSize;
        case "hierarchy_parent_rank":
          return `coalesce((SELECT "p"."$rank" FROM "ranked" AS "p" WHERE "p"."$path" = "h"."$path"[1:array_length("h"."$path", 1) - 1]), 0)`;
        case "hierarchy_is_cycle":
          return `"h"."$cycle"`;
        case "hierarchy_is_orphan":
          return `"h"."$orphan"`;
        case "node_id":
          return h.parent.length === 1 ? col("h", (h.parent[0] as { node: string }).node) : key("h", "node");
        case "parent_id":
          return `CASE WHEN "h"."$level" = 1 AND "h"."$orphan" = 0 THEN NULL ELSE ${h.parent.length === 1 ? col("h", (h.parent[0] as { child: string }).child) : key("h", "child")} END`;
      }
    },
  };
  const columns = entity.fields
    .filter((f) => f.draft !== true)
    .map((f) => `  ${f.expression === undefined ? col("h", f.baseField ?? f.name) : calculatedColumn(f.expression, f.type, sqlType, nodeRefs)} AS ${q(f.name)}`);
  columns.push(`  "h"."$path" AS "$path"`, `  ${key("h", "node")} AS "$node"`);
  // the exceptions SAP raises: a cycle (CYCLES ERROR), several parents (MULTIPLE PARENTS), an orphan (ORPHANS ERROR)
  const checks: string[] = [];
  // checked on the whole hierarchy, in this order, whatever row the database reads first
  const leaves = treeSize.replace(/"h"/g, '"e"').replace(/"d"/g, '"f"');
  if (h.cycles === "error") checks.push(`WHEN EXISTS (SELECT 1 FROM "ranked" AS "e" WHERE "e"."$cycle" = 1) THEN "rapt_hierarchy_error"('${entity.name}: node cycle')`);
  if (h.multipleParents === "notAllowed") checks.push(`WHEN EXISTS (SELECT 1 FROM "ranked" AS "e" WHERE "e"."$occurrences" > 1) THEN "rapt_hierarchy_error"('${entity.name}: node with multiple parents')`);
  if (h.multipleParents === "leavesOnly") checks.push(`WHEN EXISTS (SELECT 1 FROM "ranked" AS "e" WHERE "e"."$occurrences" > 1 AND ${leaves} > 1) THEN "rapt_hierarchy_error"('${entity.name}: inner node with multiple parents')`);
  if (h.orphans === "error") checks.push(`WHEN EXISTS (SELECT 1 FROM "src" AS "x" WHERE ${orphan("x")}) THEN "rapt_hierarchy_error"('${entity.name}: orphan node')`);
  const where = checks.length === 0 ? "" : `\nWHERE CASE ${checks.join(" ")} ELSE true END`;
  return `${lines.join("\n")}\nSELECT\n${columns.join(",\n")}\nFROM "ranked" AS "h"${where}`;
}

/**
 * A column in ABAP form, as the ABAP SQL generated by @abaplint/transpiler expects it (the
 * transpiler's own schemas store every value in its ABAP character or packed form). Fixed-length
 * character types become `bpchar`, whose comparisons ignore trailing blanks like ABAP; the
 * initial values that the tables store as NULL (dates, times, time stamps, UUIDs, binaries)
 * become the ABAP initial values.
 */
export function abapSqlColumn(expression: string, t: AbapType): string {
  switch (t.kind) {
    case "char":
    case "numc":
    case "cuky":
    case "unit":
    case "lang":
    case "clnt":
      return `${expression}::bpchar`;
    case "string":
    case "sstring":
      return expression;
    case "bool":
      return `(CASE WHEN ${expression} THEN 'X' ELSE '' END)::bpchar`;
    case "int1":
    case "int2":
    case "int4":
    case "int8":
    case "dec":
    case "curr":
    case "quan":
    case "decfloat16":
    case "decfloat34":
    case "fltp":
      return expression;
    case "dats":
      return `coalesce(to_char(${expression}, 'YYYYMMDD'), '00000000')::bpchar`;
    case "tims":
      return `coalesce(to_char(${expression}, 'HH24MISS'), '000000')::bpchar`;
    case "timestamp":
      return `coalesce(to_char(${expression} AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS')::numeric(15,0), 0)`;
    case "timestampl":
      return `coalesce(to_char(${expression} AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS.US')::numeric(21,7), 0)`;
    case "utclong":
      return `coalesce(to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '')`;
    case "raw":
      return isUuid(t)
        ? `coalesce(upper(replace(${expression}::text, '-', '')), '${"0".repeat(32)}')::bpchar`
        : `coalesce(upper(encode(${expression}, 'hex')), '${"0".repeat(2 * (t.length ?? 1))}')::bpchar`;
    case "rawstring":
      return `coalesce(upper(encode(${expression}, 'hex')), '')`;
  }
}

/** Name of the view of a table or CDS entity in the ABAP SQL schema (`abap.buildDbTableName`). */
export function abapSqlView(name: string): string {
  return `${quoteIdentifier(ABAP_SQL_SCHEMA)}.${quoteIdentifier(name.toLowerCase())}`;
}

function abapSqlViewStatement(name: string, columns: Array<{ expression: string; type: AbapType; name: string }>, from: string): string {
  const list = columns.map((c) => `  ${abapSqlColumn(c.expression, c.type)} AS ${quoteIdentifier(c.name.toLowerCase())}`);
  return `CREATE VIEW ${abapSqlView(name)} AS SELECT\n${list.join(",\n")}\nFROM ${quoteIdentifier(from)};\n`;
}

/** Functions from the ABAP form back to the column types, for the writes of the savers. */
const ABAP_SQL_FUNCTIONS = (schema: string): string => `CREATE FUNCTION ${schema}."to_date"(v text) RETURNS date LANGUAGE sql IMMUTABLE AS
  $f$ SELECT CASE WHEN coalesce(btrim(v), '') IN ('', '00000000') THEN NULL ELSE to_date(v, 'YYYYMMDD') END $f$;
CREATE FUNCTION ${schema}."to_time"(v text) RETURNS time LANGUAGE sql IMMUTABLE AS
  $f$ SELECT CASE WHEN coalesce(btrim(v), '') = '' THEN NULL ELSE to_timestamp(v, 'HH24MISS')::time END $f$;
CREATE FUNCTION ${schema}."to_timestamp"(v numeric) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS
  $f$ SELECT CASE WHEN coalesce(v, 0) = 0 THEN NULL ELSE make_timestamptz(
    substr(lpad(trunc(v)::text, 14, '0'), 1, 4)::int, substr(lpad(trunc(v)::text, 14, '0'), 5, 2)::int,
    substr(lpad(trunc(v)::text, 14, '0'), 7, 2)::int, substr(lpad(trunc(v)::text, 14, '0'), 9, 2)::int,
    substr(lpad(trunc(v)::text, 14, '0'), 11, 2)::int, (substr(lpad(trunc(v)::text, 14, '0'), 13, 2)::numeric + (v - trunc(v)))::double precision,
    'UTC') END $f$;
CREATE FUNCTION ${schema}."to_utclong"(v text) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS
  $f$ SELECT CASE WHEN coalesce(btrim(v), '') = '' THEN NULL ELSE (v || 'Z')::timestamptz END $f$;
CREATE FUNCTION ${schema}."to_uuid"(v text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $f$ SELECT CASE WHEN coalesce(btrim(v), '') = '' OR btrim(v) ~ '^0+$' THEN NULL ELSE btrim(v)::uuid END $f$;
CREATE FUNCTION ${schema}."to_bytea"(v text) RETURNS bytea LANGUAGE sql IMMUTABLE AS
  $f$ SELECT CASE WHEN coalesce(btrim(v), '') = '' OR btrim(v) ~ '^0+$' THEN NULL ELSE decode(btrim(v), 'hex') END $f$;
`;

/** A value in ABAP form (a column of the ABAP SQL views) as the value of the table column. */
export function nativeSqlValue(expression: string, t: AbapType): string {
  const schema = quoteIdentifier(ABAP_SQL_SCHEMA);
  switch (t.kind) {
    case "char":
    case "sstring":
    case "cuky":
    case "unit":
    case "lang":
    case "clnt":
      return `coalesce(${expression}::text, '')`;
    case "numc":
      return `coalesce(nullif(btrim(${expression}::text), ''), '${"0".repeat(t.length ?? 1)}')`;
    case "string":
      return `coalesce(${expression}::text, '')`;
    case "bool":
      return `(coalesce(btrim(${expression}::text), '') <> '')`;
    case "int1":
    case "int2":
    case "int4":
    case "int8":
    case "dec":
    case "curr":
    case "quan":
    case "decfloat16":
    case "decfloat34":
    case "fltp":
      return `coalesce(${expression}, 0)`;
    case "dats":
      return `${schema}."to_date"(${expression}::text)`;
    case "tims":
      return `${schema}."to_time"(${expression}::text)`;
    case "timestamp":
    case "timestampl":
      return `${schema}."to_timestamp"(${expression}::numeric)`;
    case "utclong":
      return `${schema}."to_utclong"(${expression}::text)`;
    case "raw":
      return isUuid(t) ? `${schema}."to_uuid"(${expression}::text)` : `${schema}."to_bytea"(${expression}::text)`;
    case "rawstring":
      return `${schema}."to_bytea"(${expression}::text)`;
  }
}

/**
 * The view of a table takes the writes of the savers (INSERT, UPDATE, DELETE of the ABAP SQL):
 * an INSTEAD OF trigger writes the table, the values converted back from their ABAP form.
 */
function abapSqlWriteTrigger(table: TableModel): string {
  const schema = quoteIdentifier(ABAP_SQL_SCHEMA);
  const columns = table.columns.filter((c) => !c.client);
  const keys = columns.filter((c) => c.key);
  const name = quoteIdentifier(`${table.name.toLowerCase()}$write`);
  const value = (row: "NEW" | "OLD", c: (typeof columns)[number]): string => nativeSqlValue(`${row}.${quoteIdentifier(c.name.toLowerCase())}`, c.type);
  const where = keys.map((k) => `${quoteIdentifier(k.name)} = ${value("OLD", k)}`).join(" AND ");
  const target = quoteIdentifier(table.name);
  return [
    `CREATE FUNCTION ${schema}.${name}() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$`,
    "BEGIN",
    "  IF TG_OP = 'INSERT' THEN",
    `    INSERT INTO ${target} (${columns.map((c) => quoteIdentifier(c.name)).join(", ")})`,
    `      VALUES (${columns.map((c) => value("NEW", c)).join(", ")});`,
    "    RETURN NEW;",
    "  ELSIF TG_OP = 'UPDATE' THEN",
    `    UPDATE ${target} SET ${columns.map((c) => `${quoteIdentifier(c.name)} = ${value("NEW", c)}`).join(", ")}`,
    `      WHERE ${where};`,
    "    RETURN NEW;",
    "  END IF;",
    `  DELETE FROM ${target} WHERE ${where};`,
    "  RETURN OLD;",
    "END $f$;",
    `CREATE TRIGGER ${name} INSTEAD OF INSERT OR UPDATE OR DELETE ON ${abapSqlView(table.name)} FOR EACH ROW EXECUTE FUNCTION ${schema}.${name}();`,
    "",
  ].join("\n");
}

/**
 * The schema of the ABAP SQL of the behavior pools: one view per table (without the client
 * column, decision D9), with a trigger that takes the writes of the savers, and one view per CDS
 * entity, column names in lower case. Recreated with the schema.
 */
function abapSqlSchema(model: Model, views: EntityModel[]): string[] {
  const statements = [`DROP SCHEMA IF EXISTS ${quoteIdentifier(ABAP_SQL_SCHEMA)} CASCADE;\nCREATE SCHEMA ${quoteIdentifier(ABAP_SQL_SCHEMA)};\n`, ABAP_SQL_FUNCTIONS(quoteIdentifier(ABAP_SQL_SCHEMA)), abapSqlFunctions(quoteIdentifier(ABAP_SQL_SCHEMA)), ...[abapConversionFunctions(quoteIdentifier(ABAP_SQL_SCHEMA), conversionData(model))].filter((s) => s !== "")];
  for (const table of model.tables) {
    const columns = table.columns.filter((c) => !c.client).map((c) => ({ expression: quoteIdentifier(c.name), type: c.type, name: c.name }));
    statements.push(abapSqlViewStatement(table.name, columns, table.name));
    if (table.columns.some((c) => c.key && !c.client)) {
      statements.push(abapSqlWriteTrigger(table));
    }
  }
  const tables = new Set(model.tables.map((t) => t.name.toLowerCase()));
  for (const entity of views) {
    if (tables.has(entity.name.toLowerCase())) {
      continue;
    }
    const columns = entity.fields.filter((f) => f.draft !== true).map((f) => ({ expression: quoteIdentifier(f.name), type: f.type, name: f.name }));
    statements.push(abapSqlViewStatement(entity.name, columns, entity.sqlView ?? ""));
  }
  return statements;
}

/** D232, D236: the reference data of the conversions the application has: a view or a class that converts brings them. */
function conversionData(model: Model): { currency: boolean; unit: boolean } {
  const has = (name: string): boolean => model.tables.some((t) => t.component === undefined && t.name.toLowerCase() === name);
  return { currency: has("rapt_currency") && has("rapt_exchrate"), unit: has("rapt_uomconv") };
}

export interface SqlOutput {
  /** The whole idempotent script: tables, foreign keys, views, the ABAP SQL schema. */
  schema: string;
  tables: string[];
  views: string[];
}

export function generateSql(model: Model): SqlOutput {
  const header = [
    "-- Generated by Open RAP Runtime: do not edit.",
    `-- Service ${model.service.name}. Applying this script twice is harmless.`,
    "",
  ].join("\n");
  const own = model.tables.filter((t) => t.component === undefined);
  const tables = own.map(createTable);
  const views = orderedViews(model);
  // D159: the tables of the table entities of the components are views of the application too;
  // D160: and the tables of the business objects of the components it runs
  const proxies = componentBoTables(model);
  const dropped = [...[...views].reverse().map((v) => v.sqlView ?? ""), ...componentTables(model).map((e) => e.source ?? ""), ...proxies.map((t) => t.name)];
  const drop = dropped.length === 0 ? "" : `DROP VIEW IF EXISTS ${dropped.map((v) => quoteIdentifier(v)).join(", ")} CASCADE;\n`;
  const proxyStatements = proxies.map((t) =>
    t.release === undefined
      ? `-- the table ${t.source ?? t.name} of the business object of the component ${t.component} (D160)\n${writesLine(t.component, t.source ?? t.name)}${componentRelation(t.component, t.name, t.columns, t.source)}`
      : `-- the release of the component ${t.component} the application is built on (D160)\n${releaseLine(t.component, t.release)}${componentRelation(t.component, t.name, t.columns, t.source)}`,
  );
  const viewStatements = [...(views.some((v) => v.hierarchy !== undefined) ? [HIERARCHY_ERROR] : []), ...views.map((v) => createView(model, v))];
  const draftViewStatements = draftViews(model);
  // D220: the functions of the dates and time stamps, when a view calls one
  if ([...viewStatements, ...draftViewStatements].some((s) => s.includes(cdsSqlFunction("").slice(0, -1)))) {
    viewStatements.unshift(cdsSqlFunctions());
  }
  viewStatements.unshift(...[cdsConversionFunctions(conversionData(model))].filter((s) => s !== ""));
  const abapSql = abapSqlSchema(model, views);
  const schema = [header, "-- tables", ...tables, ...standardData(model), "-- compositions", ...foreignKeys(model), ...[frameworkTables(model)].filter((t) => t !== ""), ...releaseTable(model), ...draftTables(model), "-- CDS views", drop, ...proxyStatements, ...componentChangeNumbers(model), ...viewStatements, ...draftViewStatements, "-- ABAP SQL of the behavior pools (values in ABAP form)", ...abapSql].join("\n");
  return { schema, tables: own.map((t) => t.name), views: views.map((v) => v.sqlView ?? "") };
}

/**
 * D160, step 4: the release of the BO interfaces of the application, for the applications that run
 * them: the fingerprint of its sources (releaseFingerprint), written at each start.
 */
function releaseTable(model: Model): string[] {
  if (model.release === undefined) {
    return [];
  }
  return [
    `-- the release of the BO interfaces of the application, checked by the applications that run them (D160)
CREATE TABLE IF NOT EXISTS "rapt_release" (
  "release_key" text PRIMARY KEY,
  "fingerprint" text NOT NULL,
  "released_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "rapt_release" ("release_key", "fingerprint") VALUES ('BO_INTERFACES', '${model.release}')
  ON CONFLICT ("release_key") DO UPDATE SET "fingerprint" = excluded."fingerprint", "released_at" = now() WHERE "rapt_release"."fingerprint" <> excluded."fingerprint";`,
  ];
}

/**
 * Draft (D54): one table per entity of a draft BO (its elements, named as in the base view, and the
 * draft columns), and the administrative data of the drafts.
 */
function draftTables(model: Model): string[] {
  const statements: string[] = [];
  const done = new Set<string>();
  for (const behavior of model.behaviors.filter((b) => b.implementationType === "managed" && b.draft === true)) {
    for (const entityBehavior of behavior.entities) {
      const entity = model.entities.find((e) => same(e.name, entityBehavior.entity));
      if (entity === undefined || entityBehavior.draftTable === undefined || done.has(entityBehavior.draftTable)) {
        continue;
      }
      done.add(entityBehavior.draftTable);
      if (behavior.component !== undefined) {
        continue; // D160: a draft table of the component, a view of the application on it
      }
      const lines = entity.fields
        .filter(storedInDraft)
        .map((f) => `  ${columnDefinition({ name: f.name, type: f.type, key: f.key, notNull: f.key, client: false })}`);
      lines.push('  "DraftUUID" uuid NOT NULL', '  "HasActiveEntity" boolean NOT NULL DEFAULT false', '  "DraftEntityCreationDateTime" timestamptz(6) NOT NULL DEFAULT now()', '  "DraftEntityLastChangeDateTime" timestamptz(6) NOT NULL DEFAULT now()');
      if (entityBehavior.lateNumbering !== undefined) {
        // D240: the identifier of the draft instance, the one of its parent, and its key fields
        // that have a preliminary value (`,OrderNo,`)
        lines.push('  "DraftInstanceUUID" uuid NOT NULL DEFAULT gen_random_uuid()', '  "DraftParentUUID" uuid', `  "PreliminaryKey" text NOT NULL DEFAULT ''`);
      }
      lines.push(`  PRIMARY KEY (${entity.fields.filter((f) => f.key && f.draft !== true).map((f) => quoteIdentifier(f.name)).join(", ")})`);
      statements.push(`CREATE TABLE IF NOT EXISTS ${quoteIdentifier(entityBehavior.draftTable)} (\n${lines.join(",\n")}\n);\nCREATE INDEX IF NOT EXISTS ${quoteIdentifier(`${entityBehavior.draftTable}_draft_idx`)} ON ${quoteIdentifier(entityBehavior.draftTable)} ("DraftUUID");\n`);
    }
  }
  if (statements.length > 0) {
    statements.unshift("-- drafts (D54)");
    statements.push(`CREATE TABLE IF NOT EXISTS "rapt_draft_message" (
  "DraftUUID" uuid NOT NULL,
  "Entity" varchar(40) NOT NULL,
  "Instance" text NOT NULL,
  "Validation" varchar(40) NOT NULL DEFAULT '',
  "StateArea" varchar(40) NOT NULL DEFAULT '',
  "Position" integer NOT NULL,
  "Message" jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS "rapt_draft_message_idx" ON "rapt_draft_message" ("DraftUUID", "Entity", "Instance");
`);
    statements.push(`CREATE TABLE IF NOT EXISTS "rapt_draft_admin" (
  "DraftUUID" uuid PRIMARY KEY,
  "CreationDateTime" timestamptz(6) NOT NULL DEFAULT now(),
  "CreatedByUser" varchar(12) NOT NULL DEFAULT '',
  "LastChangeDateTime" timestamptz(6) NOT NULL DEFAULT now(),
  "LastChangedByUser" varchar(12) NOT NULL DEFAULT '',
  "InProcessByUser" varchar(12) NOT NULL DEFAULT '',
  "RootEntity" text NOT NULL DEFAULT '',
  "TotalETag" text
);
CREATE TABLE IF NOT EXISTS "rapt_draft_user" (
  "DraftUUID" uuid NOT NULL,
  "UserID" varchar(12) NOT NULL,
  "UserDescription" varchar(80) NOT NULL DEFAULT '',
  "UserAccessRole" varchar(1) NOT NULL DEFAULT 'E',
  "UserEditingState" varchar(1) NOT NULL DEFAULT 'N',
  PRIMARY KEY ("DraftUUID", "UserID")
);
`);
  }
  return statements;
}

/**
 * Draft (D54): the view an exposed entity of a draft BO is read from, its active instances
 * (IsActiveEntity true, HasDraftEntity when a draft exists) and its drafts (IsActiveEntity false).
 */
function draftViews(model: Model): string[] {
  const statements: string[] = [];
  for (const entity of model.entities) {
    const draft = entity.draft;
    if (draft === undefined || "admin" in draft) {
      continue;
    }
    const fields = entity.fields.filter((f) => f.draft !== true);
    const baseName = (f: FieldModel): string => baseFieldOf(model, entity, f)?.name ?? f.name;
    const keys = fields.filter((f) => f.key);
    const late = draft.late === true;
    // D240: a preliminary key is not the one of an active instance
    const exists = [...(late ? ['d."HasActiveEntity"'] : []), ...keys.map((k) => `d.${quoteIdentifier(baseName(k))} = a.${quoteIdentifier(k.name)}`)].join(" AND ");
    const none = "'00000000-0000-0000-0000-000000000000'::uuid";
    const masked = (f: FieldModel): string => {
      const value = draftFieldSql(model, entity, f);
      return late && f.expression === undefined ? `CASE WHEN d."PreliminaryKey" LIKE '%,${baseName(f)},%' THEN ${initialSql(f.type)} ELSE ${value} END` : value;
    };
    statements.push(`CREATE VIEW ${quoteIdentifier(draft.view)} AS
SELECT ${fields.map((f) => `a.${quoteIdentifier(f.name)}`).join(", ")}, TRUE AS "IsActiveEntity", FALSE AS "HasActiveEntity",
  EXISTS (SELECT 1 FROM ${quoteIdentifier(draft.table)} d WHERE ${exists}) AS "HasDraftEntity",
  (SELECT d."DraftUUID" FROM ${quoteIdentifier(draft.table)} d WHERE ${exists} LIMIT 1) AS ${late ? `"DraftAdminUUID", ${none} AS "DraftUUID", ${none} AS "ParentDraftUUID"` : '"DraftUUID"'},
  NULL::timestamptz(6) AS "DraftEntityCreationDateTime", NULL::timestamptz(6) AS "DraftEntityLastChangeDateTime"
FROM ${quoteIdentifier(entity.sqlView ?? "")} a
UNION ALL
SELECT ${fields.map((f) => `${masked(f)} AS ${quoteIdentifier(f.name)}`).join(", ")}, FALSE, d."HasActiveEntity", FALSE, d."DraftUUID",${late ? ` d."DraftInstanceUUID", coalesce(d."DraftParentUUID", ${none}),` : ""}
  d."DraftEntityCreationDateTime", d."DraftEntityLastChangeDateTime"
FROM ${quoteIdentifier(draft.table)} d${draftWhere(model, entity).length === 0 ? "" : `\nWHERE ${draftWhere(model, entity).join(" AND ")}`};
`);
  }
  if (statements.length > 0) {
    // D87: the administrative data in the shape of I_DraftAdministrativeData of SAP BTP; the
    // DraftIs…ByMe booleans are computed per request (they depend on the user)
    const users = model.tables.some((t) => t.name === "rapt_bususer");
    const description = (column: string): string =>
      users ? `COALESCE((SELECT u.fullname FROM "rapt_bususer" u WHERE u.userid = a.${quoteIdentifier(column)}), '')::varchar(80)` : `''::varchar(80)`;
    // D188: a draft whose lock has expired is in process by nobody
    const locks = `a."LastChangeDateTime" > now() - interval '${DRAFT_LOCK_MINUTES} minutes'`;
    statements.push(`DROP VIEW IF EXISTS "rapt_draft_admin_v";
CREATE VIEW "rapt_draft_admin_v" AS
SELECT a."DraftUUID", upper(a."RootEntity")::varchar(30) AS "DraftEntityType", a."CreationDateTime", a."CreatedByUser",
  a."LastChangeDateTime", a."LastChangedByUser", ''::varchar(1) AS "DraftAccessType", a."CreationDateTime" AS "ProcessingStartDateTime",
  (CASE WHEN ${locks} THEN a."InProcessByUser" ELSE '' END)::varchar(12) AS "InProcessByUser", FALSE AS "DraftIsKeptByUser", a."LastChangeDateTime" AS "EnqueueStartDateTime",
  ${description("CreatedByUser")} AS "CreatedByUserDescription", ${description("LastChangedByUser")} AS "LastChangedByUserDescription",
  (CASE WHEN ${locks} THEN ${description("InProcessByUser")} ELSE '' END)::varchar(80) AS "InProcessByUserDescription"
FROM "rapt_draft_admin" a;
-- D96: the users of the drafts, with their names (value help of the administrative data)
DROP VIEW IF EXISTS "rapt_draft_user_vh";
CREATE VIEW "rapt_draft_user_vh" AS
SELECT d."UserID", ${description("UserID").replace('a."UserID"', 'd."UserID"')} AS "UserDescription"
FROM (SELECT "CreatedByUser"::varchar(12) AS "UserID" FROM "rapt_draft_admin" UNION SELECT "LastChangedByUser" FROM "rapt_draft_admin" UNION SELECT "InProcessByUser" FROM "rapt_draft_admin") d
WHERE d."UserID" <> '';
`);
  }
  return statements.length === 0 ? [] : ["-- active instances and drafts of the exposed entities (D54)", ...statements];
}

/**
 * A field of an entity of a draft BO read from its draft table `d`: the column of its base field,
 * or its calculated element (D67) computed from the draft values (NULL for a column of the data
 * source the base entity does not expose).
 */
/**
 * D100: an element reached through to-one associations, as a correlated subquery on the active
 * views of the targets (one row at most, NULL when the association has no target); `source` gives
 * the SQL of an element of the entity the first association starts from.
 */
function pathSql(
  model: Model,
  start: EntityModel | undefined,
  e: Extract<CdsExpression, { kind: "path" }>,
  source: (element: string) => string,
  depth = 0,
  draftUuid?: string,
): string {
  let entity = start;
  const hops: Array<{ view: string; on: Array<{ source: string; target: string }>; draft: boolean }> = [];
  for (const [index, name] of e.associations.entries()) {
    const association = entity?.associations.find((a) => same(a.name, name));
    const target = association === undefined ? undefined : model.entities.find((x) => same(x.name, association.target));
    if (association === undefined || target === undefined || target.sqlView === undefined) {
      return `NULL::${sqlType(e.type)}`;
    }
    // the pair of the draft (IsActiveEntity) is not a column of the active views
    const on = association.on.filter((p) => p.source !== "IsActiveEntity");
    // D168: from a draft, an entity of the same business object is read in its draft (the draft of
    // the instance holds the whole composition), when the columns the path reads are stored there
    const last = index === e.associations.length - 1;
    const read = [...on.map((p) => p.target), ...(last ? [e.element, ...(e.textLanguage === undefined ? [] : [e.textLanguage])] : [])];
    const draftTable = draftUuid === undefined ? undefined : draftTableOf(model, target);
    const stored = draftTable !== undefined && read.every((column) => target.fields.some((f) => same(f.name, column) && storedInDraft(f)));
    hops.push(stored ? { view: draftTable as string, on, draft: true } : { view: target.sqlView, on, draft: false });
    entity = target;
  }
  const alias = (i: number): string => `p${depth}_${i}`;
  const build = (i: number, ref: (element: string) => string): string => {
    const hop = hops[i] as (typeof hops)[number];
    const pairs = hop.on.map((p) => `${alias(i)}.${quoteIdentifier(p.target)} = ${ref(p.source)}`);
    // D168: a localized path, the text of the logon language (as `$session.system_language`)
    if (i === hops.length - 1 && e.textLanguage !== undefined && pairs.length > 0) pairs.push(`${alias(i)}.${quoteIdentifier(e.textLanguage)} = ${SESSION_LANGUAGE_SQL}`);
    if (hop.draft && draftUuid !== undefined && pairs.length > 0) pairs.push(`${alias(i)}."DraftUUID" = ${draftUuid}`);
    const condition = pairs.join(" AND ") || "FALSE";
    const value = i === hops.length - 1 ? `${alias(i)}.${quoteIdentifier(e.element)}` : build(i + 1, (element) => `${alias(i)}.${quoteIdentifier(element)}`);
    return `(SELECT ${value} FROM ${quoteIdentifier(hop.view)} ${alias(i)} WHERE ${condition} LIMIT 1)`;
  };
  return build(0, source);
}

/** D168: the draft table of an entity of a managed draft business object of the application. */
function draftTableOf(model: Model, entity: EntityModel): string | undefined {
  for (const behavior of model.behaviors.filter((b) => b.implementationType === "managed" && b.draft === true && b.component === undefined)) {
    const table = behavior.entities.find((b) => same(b.entity, entity.name))?.draftTable;
    if (table !== undefined) return table;
  }
  return undefined;
}

/**
 * D101: the WHERE conditions of an entity and of the views below it, on the values of a draft row
 * (`d`): a draft instance is read through the same views as an active one.
 */
/** The initial value of a type as SQL (D240: the key fields a draft does not have yet). */
function initialSql(type: FieldModel["type"]): string {
  const target = sqlType(type);
  if (/^uuid/i.test(target)) return `'00000000-0000-0000-0000-000000000000'::uuid`;
  if (type.kind === "numc") return `'${"0".repeat(type.length ?? 1)}'::${target}`;
  if (/^(int|smallint|bigint|numeric|double|real)/i.test(target)) return `0::${target}`;
  if (/^(char|varchar|text)/i.test(target)) return `''::${target}`;
  return `NULL::${target}`;
}

function draftWhere(model: Model, entity: EntityModel): string[] {
  const conditions: string[] = [];
  let current: EntityModel | undefined = entity;
  for (let depth = 0; current !== undefined && depth < 20; depth++) {
    // D168: a condition on columns of the data source the entity does not expose (the
    // `I_Language.Language = $session.system_language` of a singleton root entity) concerns the
    // source, not the values of the instance: a draft does not have them, it is not filtered by it
    if (current.where !== undefined && !readsUnexposedColumn(current, current.where)) conditions.push(renderCondition(current.where, sqlType, draftRefs(model, current, 0)));
    current = current.kind === "projection" || current.kind === "view" ? sourceEntityOf(model, current) : undefined;
  }
  return conditions;
}

/** D168: whether a condition reads a column of the primary data source the entity does not expose. */
function readsUnexposedColumn(entity: EntityModel, condition: unknown): boolean {
  if (entity.kind === "projection" || typeof condition !== "object" || condition === null) return false;
  const node = condition as { kind?: string; name?: string; source?: string };
  if (node.kind === "column" && node.source === undefined) {
    return !entity.fields.some((f) => f.expression === undefined && f.draft !== true && same(f.column ?? f.baseField ?? "", node.name ?? ""));
  }
  return Object.values(condition).some((v) => (Array.isArray(v) ? v.some((x) => readsUnexposedColumn(entity, x)) : readsUnexposedColumn(entity, v)));
}

function draftRefs(model: Model, entity: EntityModel, depth: number): SqlRefs {
  const source = entity.kind === "projection" ? sourceEntityOf(model, entity) : undefined;
  const refs: SqlRefs = {
    column: (name, type, alias) => {
      if (alias !== undefined) {
        // D104: a column of a joined source, read from the values of the draft (first match)
        const join = entity.joins?.sources.find((j) => same(j.alias, alias));
        if (join === undefined) return `NULL::${sqlType(type)}`;
        const j = `j${depth}`;
        const onRefs: SqlRefs = { ...refs, column: (n, t, a) => (a !== undefined && same(a, alias) ? `${j}.${quoteIdentifier(n)}` : refs.column(n, t, a)) };
        return `(SELECT ${j}.${quoteIdentifier(name)} FROM ${quoteIdentifier(joinedRelation(model, join))} ${j} WHERE ${join.on === undefined ? "TRUE" : renderCondition(join.on, sqlType, onRefs)} LIMIT 1)`;
      }
      if (source !== undefined) {
        const sourceField = findField(source, name);
        return sourceField === undefined ? `NULL::${sqlType(type)}` : draftFieldSql(model, source, sourceField, depth + 1);
      }
      const exposed = entity.fields.find((f) => f.expression === undefined && f.draft !== true && same(f.column ?? f.baseField ?? "", name));
      return exposed === undefined ? `NULL::${sqlType(type)}` : `d.${quoteIdentifier(exposed.name)}`;
    },
    element: (name, type) => {
      const target = findField(entity, name);
      return target === undefined ? `NULL::${sqlType(type)}` : draftFieldSql(model, entity, target, depth + 1);
    },
    path: (e) => pathSql(model, e.from === "self" ? entity : source, e, (name) => (e.from === "self" ? refs.element(name, e.type) : refs.column(name, e.type)), depth + 1, 'd."DraftUUID"'),
  };
  return refs;
}

function draftFieldSql(model: Model, entity: EntityModel, field: FieldModel, depth = 0): string {
  const source = entity.kind === "projection" ? sourceEntityOf(model, entity) : undefined;
  // D168: a key that is a literal or an aggregate expression is kept by the draft
  if (field.expression !== undefined && depth < 20 && !(entity.kind !== "projection" && storedInDraft(field))) {
    return calculatedColumn(field.expression, field.type, sqlType, draftRefs(model, entity, depth));
  }
  if (source !== undefined) {
    const sourceField = findField(source, field.baseField ?? field.name);
    if (sourceField !== undefined) {
      return draftFieldSql(model, source, sourceField, depth + 1);
    }
  }
  return `d.${quoteIdentifier(field.name)}`;
}

/**
 * The reference data of the standard views (I_Currency…, D44), as SAP delivers it: inserted when
 * missing, never changed (rows added or changed by the application stay).
 */
function standardData(model: Model): string[] {
  const statements: string[] = [];
  for (const table of model.tables.filter((t) => t.standard === true)) {
    const computed = standardSql(table.name);
    if (computed !== undefined) {
      statements.push(`-- reference data of ${table.name} (standard views, D44)\n${computed}`);
      continue;
    }
    const data = standardRows(table.name);
    if (data.length === 0) {
      continue;
    }
    const columns = Object.keys(data[0] ?? {});
    const keys = table.columns.filter((c) => c.key && !c.client).map((c) => quoteIdentifier(c.name));
    const value = (v: string | number): string => (typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`);
    statements.push(
      `-- reference data of ${table.name} (standard views, D44)\nINSERT INTO ${quoteIdentifier(table.name)} (${columns.map(quoteIdentifier).join(", ")}) VALUES\n${data
        .map((row) => `  (${columns.map((c) => value(row[c] ?? "")).join(", ")})`)
        .join(",\n")}\nON CONFLICT (${keys.join(", ")}) DO NOTHING;`,
    );
  }
  return statements;
}

/**
 * The tables of the services of the clean-room framework (D40): the number ranges of
 * cl_numberrange_runtime (and the intervals of rapt/number-ranges.json) and the application log
 * of cl_bali_*. A configured interval keeps its current number when its bounds change.
 */
function frameworkTables(model: Model): string {
  const numberRanges = model.services?.numberRanges === true || (model.numberRanges ?? []).length > 0;
  const applicationLog = model.services?.applicationLog === true;
  const background = model.services?.background === true;
  const mail = model.services?.mail === true;
  const changeDocuments = model.services?.changeDocuments === true;
  const events = model.services?.events === true;
  const jobs = model.services?.jobs === true;
  const notifications = model.services?.notifications === true;
  if (!numberRanges && !applicationLog && !background && !mail && !changeDocuments && !events && !jobs && !notifications) {
    return "";
  }
  const literal = (value: string): string => `'${value.replace(/'/g, "''")}'`;
  const intervals = (model.numberRanges ?? []).map(
    (i) =>
      `INSERT INTO rapt_number_range (nr_object, nr_subobject, nr_interval, nr_toyear, from_number, to_number) VALUES (${literal(i.object)}, ${literal(i.subobject ?? "")}, ${literal(i.interval)}, ${literal(i.toyear ?? "")}, ${i.from}, ${i.to})\n  ON CONFLICT (nr_object, nr_subobject, nr_interval, nr_toyear) DO UPDATE SET from_number = excluded.from_number, to_number = excluded.to_number;`,
  );
  const parts = ["-- number ranges, application log, background processes and mails of the behavior pools (D40, D41), change documents (D119)"];
  if (numberRanges) {
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_number_range" (
  "nr_object" text NOT NULL,
  "nr_subobject" text NOT NULL DEFAULT '',
  "nr_interval" text NOT NULL,
  "nr_toyear" text NOT NULL DEFAULT '',
  "from_number" numeric(20) NOT NULL,
  "to_number" numeric(20) NOT NULL,
  "current_number" numeric(20),
  PRIMARY KEY ("nr_object", "nr_subobject", "nr_interval", "nr_toyear")
);`, ...intervals);
  }
  if (applicationLog) {
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_application_log" (
  "log_handle" text PRIMARY KEY,
  "log_object" text NOT NULL,
  "log_subobject" text NOT NULL DEFAULT '',
  "external_id" text NOT NULL DEFAULT '',
  "log_user" text NOT NULL DEFAULT '',
  "log_timestamp" timestamptz NOT NULL DEFAULT now(),
  "expiry_date" date
);
CREATE INDEX IF NOT EXISTS "rapt_application_log_object_idx" ON "rapt_application_log" ("log_object", "log_subobject", "external_id");
CREATE TABLE IF NOT EXISTS "rapt_application_log_item" (
  "log_handle" text NOT NULL REFERENCES "rapt_application_log" ON DELETE CASCADE,
  "item_number" integer NOT NULL,
  "severity" text NOT NULL DEFAULT '',
  "category" text NOT NULL DEFAULT '',
  "message_text" text NOT NULL DEFAULT '',
  "msgid" text NOT NULL DEFAULT '',
  "msgno" text NOT NULL DEFAULT '',
  "msgv1" text NOT NULL DEFAULT '',
  "msgv2" text NOT NULL DEFAULT '',
  "msgv3" text NOT NULL DEFAULT '',
  "msgv4" text NOT NULL DEFAULT '',
  "item_timestamp" numeric(21,7),
  PRIMARY KEY ("log_handle", "item_number")
);`);
  }
  if (background) {
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_background_process" (
  "process_id" text PRIMARY KEY,
  "process_name" text NOT NULL DEFAULT '',
  "state" text NOT NULL,
  "error_text" text NOT NULL DEFAULT '',
  "process_user" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz,
  "controlled" boolean NOT NULL DEFAULT false,
  "operation" text,
  "operation_error" text NOT NULL DEFAULT '',
  "process_identity" jsonb,
  "process_language" text NOT NULL DEFAULT '',
  "attempts" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now()
);`);
  }
  if (mail) {
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_mail" (
  "mail_id" text PRIMARY KEY,
  "sender" text NOT NULL,
  "recipients" text NOT NULL,
  "subject" text NOT NULL DEFAULT '',
  "raw_message" text NOT NULL,
  "state" text NOT NULL,
  "error_text" text NOT NULL DEFAULT '',
  "mail_user" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "sent_at" timestamptz,
  "attempts" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now()
);`);
  }
  if (events) {
    // D134: the RAP business events raised, one row per instance
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_event" (
  "event_id" text PRIMARY KEY,
  "bdef" text NOT NULL,
  "entity" text NOT NULL,
  "event" text NOT NULL,
  "event_key" jsonb NOT NULL,
  "payload" jsonb NOT NULL,
  "state" text NOT NULL,
  "delivery" text NOT NULL DEFAULT '',
  "error_text" text NOT NULL DEFAULT '',
  "event_user" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "processed_at" timestamptz,
  "batch" text NOT NULL DEFAULT '',
  "batch_position" integer NOT NULL DEFAULT 0,
  "event_identity" jsonb,
  "event_language" text NOT NULL DEFAULT '',
  "consumed" jsonb NOT NULL DEFAULT '[]',
  "attempts" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now()
);`);
  }
  if (jobs) {
    // D135: the application jobs, one row per run (a periodic job is a chain of the same job name)
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_application_job" (
  "job_name" text NOT NULL,
  "job_count" text NOT NULL,
  "template_name" text NOT NULL,
  "catalog_name" text NOT NULL,
  "class_name" text NOT NULL,
  "job_text" text NOT NULL DEFAULT '',
  "parameters" jsonb NOT NULL,
  "start_at" timestamptz NOT NULL,
  "period_unit" text NOT NULL DEFAULT '',
  "period_value" integer NOT NULL DEFAULT 0,
  "time_zone" text NOT NULL DEFAULT '',
  "end_type" text NOT NULL DEFAULT '',
  "end_iterations" integer NOT NULL DEFAULT 0,
  "end_at" timestamptz,
  "iteration" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL,
  "status_text" text NOT NULL DEFAULT '',
  "error_text" text NOT NULL DEFAULT '',
  "job_user" text NOT NULL DEFAULT '',
  "job_identity" jsonb NOT NULL,
  "job_language" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "started_at" timestamptz,
  "finished_at" timestamptz,
  PRIMARY KEY ("job_name", "job_count")
);`);
  }
  if (notifications) {
    // D137: the notification service of SAP Build Work Zone, served by the application: the
    // notification types, and the notifications, one row per recipient
    parts.push(`CREATE TABLE IF NOT EXISTS "rapt_notification_type" (
  "id" uuid PRIMARY KEY,
  "type_key" text NOT NULL,
  "type_version" text NOT NULL,
  "templates" jsonb NOT NULL DEFAULT '[]',
  "actions" jsonb NOT NULL DEFAULT '[]',
  "delivery_channels" jsonb NOT NULL DEFAULT '[]',
  UNIQUE ("type_key", "type_version")
);
CREATE TABLE IF NOT EXISTS "rapt_notification" (
  "id" uuid PRIMARY KEY,
  "notification_id" uuid NOT NULL,
  "origin_id" text NOT NULL DEFAULT '',
  "type_key" text NOT NULL,
  "type_version" text NOT NULL,
  "priority" text NOT NULL DEFAULT 'Neutral',
  "recipient" text NOT NULL,
  "actor_id" text NOT NULL DEFAULT '',
  "actor_type" text NOT NULL DEFAULT '',
  "actor_display_text" text NOT NULL DEFAULT '',
  "actor_image_url" text NOT NULL DEFAULT '',
  "properties" jsonb NOT NULL DEFAULT '[]',
  "navigation_target_object" text NOT NULL DEFAULT '',
  "navigation_target_action" text NOT NULL DEFAULT '',
  "target_parameters" jsonb NOT NULL DEFAULT '[]',
  "is_read" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "rapt_notification_recipient" ON "rapt_notification" ("recipient", "created_at");
CREATE INDEX IF NOT EXISTS "rapt_notification_notification" ON "rapt_notification" ("notification_id");`);
  }
  if (changeDocuments) {
    // D119: the change documents of the managed runtime, as CDHDR (header) and CDPOS (items)
    parts.push(`CREATE SEQUENCE IF NOT EXISTS "rapt_change_number_seq";
CREATE TABLE IF NOT EXISTS "rapt_change_document" (
  "objectclas" text NOT NULL,
  "objectid" text NOT NULL,
  "changenr" text NOT NULL,
  "username" text NOT NULL DEFAULT '',
  "udate" date NOT NULL,
  "utime" time(0) NOT NULL,
  "tcode" text NOT NULL DEFAULT '',
  "change_ind" text NOT NULL DEFAULT '',
  "utc" boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("objectclas", "objectid", "changenr")
);
CREATE INDEX IF NOT EXISTS "rapt_change_document_date_idx" ON "rapt_change_document" ("objectclas", "udate", "utime");
CREATE TABLE IF NOT EXISTS "rapt_change_document_item" (
  "objectclas" text NOT NULL,
  "objectid" text NOT NULL,
  "changenr" text NOT NULL,
  "item_number" integer NOT NULL,
  "tabname" text NOT NULL,
  "tabkey" text NOT NULL,
  "fname" text NOT NULL,
  "ftext" text NOT NULL DEFAULT '',
  "chngind" text NOT NULL,
  "value_old" text NOT NULL DEFAULT '',
  "value_new" text NOT NULL DEFAULT '',
  PRIMARY KEY ("objectclas", "objectid", "changenr", "item_number"),
  FOREIGN KEY ("objectclas", "objectid", "changenr") REFERENCES "rapt_change_document" ON DELETE CASCADE
);`);
  }
  return `${parts.join("\n")}\n`;
}

/** The view of the base (view) entity behind a projection: the one the RAP runtime reads. */
export function baseViewOf(model: Model, entity: EntityModel): string | undefined {
  return baseEntityOf(model, entity).sqlView;
}
