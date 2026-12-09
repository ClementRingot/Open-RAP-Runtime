/**
 * The change history of the object page (decision D146, enhanced mode): the change documents
 * (D119) of an instance of a change documents master, read for the UI from
 * `$changes/<EntitySet>(<key>)`, newest first, with their items and readable values.
 *
 * The values of the items are stored in their ABAP character form (CDPOS); they are given back in
 * the form of the OData values of their type (dates `YYYY-MM-DD`, times `HH:MM:SS`, time stamps in
 * ISO 8601 UTC, UUIDs with their dashes, booleans `true` or `false`), with the kind of the value.
 */

import { getString, same, type AbapType } from "@open-rap/model";
import { sql, type Kysely } from "kysely";
import type { SetInfo } from "../odata/write.js";
import type { Key } from "../odata/service.js";
import type { BoEntity } from "./bo.js";
import { keyText } from "./change-documents.js";

/** The kind of the value of an item, for its display. */
export type ChangeValueType = "date" | "time" | "dateTime" | "boolean" | "text";

export interface ChangeHistoryItem {
  /** The entity set exposing the changed entity (its type name), else the CDS entity. */
  object: string;
  /** The key of the changed instance, in character form (TABKEY). */
  instance: string;
  /** The property of the entity set, when it exposes the element. */
  property?: string;
  /** The element, upper case; `KEY` for an item of a created or deleted instance. */
  field: string;
  /** The label of the element (the property, else FTEXT). */
  label: string;
  /** U changed; I, D the instance created or deleted; J, E a field of it. */
  change: string;
  type: ChangeValueType;
  oldValue: string;
  newValue: string;
}

export interface ChangeHistoryDocument {
  changeNumber: string;
  user: string;
  /** The date and time of the change, ISO 8601 UTC. */
  changedAt: string;
  /** I the master instance was created, D deleted, U changed. */
  indicator: string;
  items: ChangeHistoryItem[];
}

/** The change documents a page reads at most (the newest). */
export const CHANGE_HISTORY_LIMIT = 500;

/** The kind of the value of an element of the ABAP type. */
export function changeValueType(type: AbapType | undefined): ChangeValueType {
  switch (type?.kind) {
    case "dats":
      return "date";
    case "tims":
      return "time";
    case "timestamp":
    case "timestampl":
      return "dateTime";
    case "bool":
      return "boolean";
    default:
      return "text";
  }
}

/** A value of CDPOS (ABAP character form) as the OData value of its type; blank for an initial date. */
export function changeValue(type: AbapType | undefined, text: string): string {
  const value = text.replace(/\s+$/, "");
  switch (type?.kind) {
    case "dats":
      return /^\d{8}$/.test(value) && value !== "00000000" ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : "";
    case "tims":
      return /^\d{6}$/.test(value) ? `${value.slice(0, 2)}:${value.slice(2, 4)}:${value.slice(4, 6)}` : value;
    case "timestamp":
    case "timestampl": {
      const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?$/.exec(value);
      if (m === null) return "";
      const fraction = m[7] === undefined || /^0*$/.test(m[7]) ? "" : `.${m[7].replace(/0+$/, "")}`;
      return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${fraction}Z`;
    }
    case "bool":
      return value === "X" ? "true" : "false";
    case "raw":
      return type.length === 16 && /^[0-9A-F]{32}$/i.test(value)
        ? `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`.toLowerCase()
        : value;
    default:
      return value;
  }
}

interface HeaderRow {
  changenr: string;
  username: string;
  udate: string;
  utime: string;
  change_ind: string;
}

interface ItemRow {
  changenr: string;
  tabname: string;
  tabkey: string;
  fname: string;
  ftext: string;
  chngind: string;
  value_old: string;
  value_new: string;
}

/**
 * The change documents of an instance of a change documents master (the base key of the instance),
 * newest first; undefined when the entity of the set is no change documents master.
 */
export async function readChangeHistory(
  db: Kysely<unknown>,
  set: SetInfo,
  baseKey: Record<string, unknown>,
  setOfBase: (entity: string) => SetInfo | undefined,
  boOf: (entity: string) => BoEntity | undefined,
): Promise<ChangeHistoryDocument[] | undefined> {
  const cd = set.bo.behavior.changeDocuments;
  if (cd?.kind !== "master" || cd.object === undefined) {
    return undefined;
  }
  const objectId = keyText(set.bo, baseKey as Parameters<typeof keyText>[1]);
  const headers = (
    await sql<HeaderRow>`SELECT changenr, username, to_char(udate, 'YYYY-MM-DD') AS udate, to_char(utime, 'HH24:MI:SS') AS utime, change_ind
      FROM rapt_change_document WHERE objectclas = ${cd.object} AND objectid = ${objectId}
      ORDER BY changenr DESC LIMIT ${CHANGE_HISTORY_LIMIT}`.execute(db)
  ).rows;
  if (headers.length === 0) {
    return [];
  }
  const numbers = headers.map((h) => h.changenr);
  const items = (
    await sql<ItemRow>`SELECT changenr, tabname, tabkey, fname, ftext, chngind, value_old, value_new
      FROM rapt_change_document_item WHERE objectclas = ${cd.object} AND objectid = ${objectId}
      AND changenr IN (${sql.join(numbers)}) ORDER BY changenr DESC, item_number`.execute(db)
  ).rows;
  const byNumber = new Map<string, ChangeHistoryItem[]>();
  for (const row of items) {
    const list = byNumber.get(row.changenr) ?? [];
    byNumber.set(row.changenr, list);
    list.push(historyItem(row, setOfBase, boOf));
  }
  return headers.map((h) => ({
    changeNumber: h.changenr,
    user: h.username,
    changedAt: `${h.udate}T${h.utime}Z`,
    indicator: h.change_ind,
    items: byNumber.get(h.changenr) ?? [],
  }));
}

function historyItem(row: ItemRow, setOfBase: (entity: string) => SetInfo | undefined, boOf: (entity: string) => BoEntity | undefined): ChangeHistoryItem {
  const bo = boOf(row.tabname);
  const set = setOfBase(row.tabname);
  const typeName = set === undefined ? undefined : getString(set.info.entity.annotations, "UI.headerInfo.typeName");
  const object = typeName ?? set?.info.set.name ?? row.tabname;
  const item: ChangeHistoryItem = { object, instance: row.tabkey, field: row.fname, label: "", change: row.chngind, type: "text", oldValue: "", newValue: "" };
  if (row.fname === "KEY") {
    return item;
  }
  const field = bo?.fields.find((f) => same(f.name, row.fname));
  const property = field === undefined ? undefined : set?.toProperty.get(field.name);
  const projected = property === undefined ? undefined : set?.info.properties.get(property)?.field;
  item.label = getString(projected?.annotations, "EndUserText.label") ?? (row.ftext !== "" ? row.ftext : (property ?? row.fname));
  if (property !== undefined) item.property = property;
  item.type = changeValueType(field?.type);
  // the side of the change that holds a value: both for U, the new one for J, the old one for E
  if (row.chngind !== "J") item.oldValue = changeValue(field?.type, row.value_old);
  if (row.chngind !== "E") item.newValue = changeValue(field?.type, row.value_new);
  return item;
}

/** The key of a read instance (the OData JSON of its key properties), for the base key. */
export function keyOfJson(set: SetInfo, json: Record<string, unknown>): Key {
  const key: Key = {};
  for (const name of set.info.type.keys) {
    key[name] = json[name] as Key[string];
  }
  return key;
}
