/**
 * D164: the draft tables of a draft BO, checked as SAP checks them. Open RAP Runtime keeps its own
 * draft tables (D54), but SAP needs the ones the BDEF names (`draft table zrt_d_travel`), as a
 * dictionary table or a CDS table entity: a field for each element of the CDS entity, named as the
 * element and of the same type, the draft admin include `SYCH_BDL_DRAFT_ADMIN_INC`, a client field
 * first in a dictionary table, the key DRAFTUUID with late numbering; a table entity has no
 * annotations and no associations. In standard mode a draft table SAP would refuse is an error,
 * in enhanced mode a warning.
 */

import { same, type AbapType, type BehaviorModel, type EntityModel, type Model, type ProjectMode } from "@open-rap/model";
import { parseBuiltInType } from "../ddic/catalog.js";
import type { Diagnostics, Location as SourceLocation } from "../diagnostics.js";
import type { Dictionary } from "./dictionary.js";
import type { EntityResolver } from "./entities.js";

/** The structure of the draft admin data of a draft table, on SAP. */
export const DRAFT_ADMIN_INCLUDE = "SYCH_BDL_DRAFT_ADMIN_INC";
/** The additional key of a draft table with late numbering. */
const DRAFT_UUID = "DRAFTUUID";

interface DraftField {
  name: string;
  key: boolean;
  type?: AbapType;
  at: SourceLocation;
}

interface DraftTable {
  kind: "table" | "table entity";
  fields: DraftField[];
  client?: DraftField;
  admin: boolean;
  at: SourceLocation;
}

/** The names of the draft tables of the BDEFs of the project, upper case. */
export function draftTableNames(model: Pick<Model, "behaviors">): Set<string> {
  const names = new Set<string>();
  for (const behavior of model.behaviors.filter((b) => b.draft === true && b.component === undefined)) {
    for (const entity of behavior.entities) {
      if (entity.draftTable !== undefined) names.add(entity.draftTable.toUpperCase());
    }
  }
  return names;
}

export function checkDraftTables(model: Model, dictionary: Dictionary, entities: EntityResolver, mode: ProjectMode, diagnostics: Diagnostics): void {
  const report = (message: string, at: SourceLocation | undefined): void => {
    if (mode === "enhanced") {
      diagnostics.warning("BDEF039", `${message} (SAP refuses it; Open RAP Runtime keeps its own draft tables)`, at);
    } else {
      diagnostics.error("BDEF039", message, at);
    }
  };
  // D160: the draft tables of a business object of a component are checked by the component
  for (const behavior of model.behaviors.filter((b) => b.implementationType === "managed" && b.draft === true && b.component === undefined)) {
    for (const bo of behavior.entities) {
      if (bo.draftTable === undefined || bo.persistentTable === undefined) {
        continue; // BDEF028
      }
      const cds = model.entities.find((e) => e.name.toUpperCase() === bo.entity.toUpperCase());
      if (cds === undefined) {
        continue;
      }
      const name = bo.draftTable.toUpperCase();
      const table = dictionaryTable(name, dictionary) ?? tableEntity(name, dictionary, entities, report);
      if (table === undefined) {
        report(
          `${bo.entity}: the draft table ${bo.draftTable} is not defined: SAP needs it, as a database table or a table entity (rapt abapgit writes it from the entity)`,
          bo.src,
        );
        continue;
      }
      compare(cds, bo.draftTable, table, bo.lateNumbering !== undefined, parentIsLate(behavior, cds), report);
    }
  }
}

/** A dictionary table (TABL), its client field apart. */
function dictionaryTable(name: string, dictionary: Dictionary): DraftTable | undefined {
  const definition = dictionary.tableDefinition(name);
  if (definition === undefined) {
    return undefined;
  }
  const at = (line: number): SourceLocation => ({ file: definition.file, line, column: 1 });
  const fields: DraftField[] = [];
  let admin = false;
  let client: DraftField | undefined;
  definition.fields.forEach((field, index) => {
    if (field.include !== undefined) {
      admin ||= field.include === DRAFT_ADMIN_INCLUDE;
      return;
    }
    const draftField: DraftField = { name: field.name, key: field.key, ...(field.type === undefined ? {} : { type: field.type }), at: at(field.line) };
    if (index === 0 && field.type?.kind === "clnt") {
      client = draftField;
    } else {
      fields.push(draftField);
    }
  });
  return { kind: "table", fields, ...(client === undefined ? {} : { client }), admin, at: at(1) };
}

/** A CDS table entity (D55): its elements, without annotations nor associations. */
function tableEntity(name: string, dictionary: Dictionary, entities: EntityResolver, report: (message: string, at: SourceLocation | undefined) => void): DraftTable | undefined {
  const source = entities.tableEntitySource(name);
  if (source === undefined) {
    return undefined;
  }
  const { ast, file } = source;
  const at = (loc: { line: number; column: number }): SourceLocation => ({ file: file.path, line: loc.line, column: loc.column });
  const annotated = Object.keys(ast.annotations).length > 0 || ast.elements.some((e) => Object.keys(e.annotations).length > 0);
  if (annotated || ast.associations.length > 0) {
    report(`${ast.name}: a draft table entity has no annotations and no associations`, at(ast.loc));
  }
  const fields = ast.elements.map((element) => {
    const declared = element.declaredType ?? "";
    const type = parseBuiltInType(declared) ?? dictionary.dataElement(declared)?.type;
    return { name: element.name, key: element.key, ...(type === undefined ? {} : { type }), at: at(element.loc) };
  });
  const admin = (ast.includes ?? []).some((i) => i.name.toUpperCase() === DRAFT_ADMIN_INCLUDE && i.all && i.signatureOnly);
  return { kind: "table entity", fields, admin, at: at(ast.loc) };
}

/** D240: the parent of an entity has late numbering: the draft instances of the child name it by its DraftUUID. */
export function parentIsLate(behavior: BehaviorModel, entity: EntityModel): boolean {
  const parent = entity.associations.find((a) => a.kind === "toParent")?.target;
  return parent !== undefined && behavior.entities.some((e) => same(e.entity, parent) && e.lateNumbering !== undefined);
}

/** The fields of the draft table against the elements of the entity. */
function compare(entity: EntityModel, tableName: string, table: DraftTable, lateNumbering: boolean, lateParent: boolean, report: (message: string, at: SourceLocation | undefined) => void): void {
  const of = `the draft table ${tableName} of ${entity.name}`;
  if (table.kind === "table" && table.client === undefined) {
    report(`${of}: its first field is the client (key client : abap.clnt not null)`, table.at);
  }
  if (!table.admin) {
    report(
      table.kind === "table"
        ? `${of}: the draft admin data is missing (include ${DRAFT_ADMIN_INCLUDE.toLowerCase()})`
        : `${of}: the draft admin data is missing (include ${DRAFT_ADMIN_INCLUDE}.* signature only)`,
      table.at,
    );
  }
  const byName = new Map(table.fields.map((f) => [f.name.toUpperCase(), f]));
  const missing: string[] = [];
  for (const element of entity.fields.filter((f) => f.draft !== true)) {
    const field = byName.get(element.name.toUpperCase());
    byName.delete(element.name.toUpperCase());
    if (field === undefined) {
      missing.push(element.name);
      continue;
    }
    if (field.key !== element.key) {
      report(`${of}: ${field.name} is ${field.key ? "" : "not "}a key field, the element ${element.name} is ${element.key ? "" : "not "}a key element`, field.at);
    }
    if (field.type !== undefined && !sameType(field.type, element.type)) {
      report(`${of}: ${field.name} is of type ${typeText(field.type)}, the element ${element.name} of type ${typeText(element.type)}: the same type is needed`, field.at);
    }
  }
  if (missing.length > 0) {
    report(`${of}: no field for the element${missing.length > 1 ? "s" : ""} ${missing.join(", ")} (a field for each element, named as the element)`, table.at);
  }
  const draftUuid = byName.get(DRAFT_UUID);
  byName.delete(DRAFT_UUID);
  if (lateNumbering && (draftUuid === undefined || !draftUuid.key || (draftUuid.type !== undefined && !sameType(draftUuid.type, { kind: "raw", length: 16 })))) {
    report(`${of}: with late numbering, the key field DRAFTUUID of type raw(16) is needed (key draftuuid : sysuuid_x16 not null)`, draftUuid?.at ?? table.at);
  }
  // D240: and the draft of its parent
  const parentUuid = byName.get("PARENTDRAFTUUID");
  if (lateParent) {
    byName.delete("PARENTDRAFTUUID");
    if (parentUuid === undefined || parentUuid.key || (parentUuid.type !== undefined && !sameType(parentUuid.type, { kind: "raw", length: 16 }))) {
      report(`${of}: with late numbering of its parent, the field PARENTDRAFTUUID of type raw(16) is needed (parentdraftuuid : sysuuid_x16)`, parentUuid?.at ?? table.at);
    }
  }
  if (!lateNumbering && draftUuid !== undefined) {
    byName.set(DRAFT_UUID, draftUuid);
  }
  for (const field of byName.values()) {
    report(`${of}: ${field.name} is not an element of the entity (a field for each element, and no other)`, field.at);
  }
}

/** The types whose length (and decimals) are declared. */
const VARIABLE = new Set<string>(["char", "numc", "raw", "dec", "curr", "quan", "sstring", "unit"]);

/** The dictionary type the database sees: a boolean is a CHAR 1, a time stamp a packed number. */
function normalized(t: AbapType): { kind: string; length: number; decimals: number } {
  switch (t.kind) {
    case "bool":
      return { kind: "char", length: 1, decimals: 0 };
    case "timestamp":
      return { kind: "dec", length: 15, decimals: 0 };
    case "timestampl":
      return { kind: "dec", length: 21, decimals: 7 };
    default:
      // the length of the other types is implied (INT4, DATS…), whatever the XML says
      return VARIABLE.has(t.kind) ? { kind: t.kind, length: t.length ?? 0, decimals: t.decimals ?? 0 } : { kind: t.kind, length: 0, decimals: 0 };
  }
}

function sameType(a: AbapType, b: AbapType): boolean {
  const x = normalized(a);
  const y = normalized(b);
  return x.kind === y.kind && x.length === y.length && x.decimals === y.decimals;
}

function typeText(t: AbapType): string {
  const n = normalized(t);
  const base = t.dataElement === undefined ? "" : `${t.dataElement.toLowerCase()}, `;
  return `${base}${n.kind}${n.length > 0 ? `(${n.length}${n.decimals > 0 ? `,${n.decimals}` : ""})` : ""}`;
}
