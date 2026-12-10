/**
 * RAP change documents (decision D119): the items the managed runtime writes for the instances it
 * saves, as the change document solution of SAP records them (header CDHDR, items CDPOS), in the
 * tables `rapt_change_document` and `rapt_change_document_item`.
 *
 * Values are written in their ABAP character form (dates `YYYYMMDD`, times `HHMMSS`, UUIDs and
 * binaries in upper-case hexadecimal, booleans `X` or blank), as F_OLD and F_NEW of CDREDADD.
 */

import { componentRuntimeTable, getAnnotation, same, type AbapType, type ChangeDocumentLogging } from "@open-rap/model";
import { sql, type Kysely } from "kysely";
import { isInitial, type CanonicalValue } from "../values.js";
import type { BoEntity } from "./bo.js";
import type { Row } from "./types.js";

/** One item of a change document (CDPOS). */
export interface ChangeDocumentItem {
  /** The CDS entity, upper case (RAP logs on the level of the CDS entity, not of the table). */
  tabname: string;
  /** The key of the changed instance, in character form. */
  tabkey: string;
  /** The element, upper case; `KEY` for an item that records the key only. */
  fname: string;
  /** The label of the element (FTEXT). */
  ftext: string;
  /** U changed field; I or D the instance created or deleted (key); J or E a field of it (data). */
  chngind: "U" | "I" | "D" | "J" | "E";
  valueOld: string;
  valueNew: string;
}

/** A change document of one instance of the change documents master, for one save. */
export interface ChangeDocument {
  object: string;
  objectId: string;
  /** I the master instance was created, D deleted, U otherwise. */
  indicator: "I" | "U" | "D";
  utc: boolean;
  items: ChangeDocumentItem[];
  /** D160: the component of the business object, whose change documents are written in its tables. */
  component?: string;
}

/** The ABAP character form of a canonical value (F_OLD, F_NEW, TABKEY, OBJECTID). */
export function abapText(type: AbapType, value: CanonicalValue | undefined): string {
  if (value === undefined || value === null) {
    switch (type.kind) {
      case "dats":
        return "00000000";
      case "tims":
        return "000000";
      case "timestamp":
        return "0";
      default:
        return "";
    }
  }
  switch (type.kind) {
    case "raw":
      return String(value).replace(/-/g, "").toUpperCase();
    case "dats":
      return String(value).replace(/-/g, "");
    case "tims":
      return String(value).replace(/:/g, "");
    case "timestamp":
    case "timestampl": {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/.exec(String(value));
      if (m === null) return String(value);
      const whole = `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}${m[6]}`;
      return type.kind === "timestamp" ? whole : `${whole}.${(m[7] ?? "").padEnd(7, "0").slice(0, 7)}`;
    }
    case "bool":
      return value === true ? "X" : "";
    default:
      return String(value);
  }
}

/** The key of an instance in character form: its key fields concatenated, character fields to their length. */
export function keyText(bo: BoEntity, row: Row): string {
  return bo.keys
    .map((k) => {
      const text = abapText(k.type, row[k.name]);
      return (k.type.kind === "char" || k.type.kind === "cuky" || k.type.kind === "unit" || k.type.kind === "lang") && k.type.length !== undefined ? text.padEnd(k.type.length, " ") : text;
    })
    .join("")
    .replace(/\s+$/, "");
}

function changed(type: AbapType, before: CanonicalValue | undefined, after: CanonicalValue | undefined): boolean {
  if (isInitial(type, before) && isInitial(type, after)) {
    return false;
  }
  if (["dec", "curr", "quan", "int8", "decfloat16", "decfloat34", "fltp"].includes(type.kind) && before !== null && after !== null && before !== undefined && after !== undefined) {
    return Number(before) !== Number(after);
  }
  return abapText(type, before) !== abapText(type, after);
}

/**
 * The items of a created, changed or deleted instance, by its logging option: `key` the key only
 * (I, D), `data` the key and each relevant element (J, E with their values; U for a change).
 */
export function changeDocumentItems(bo: BoEntity, kind: "create" | "update" | "delete", logging: ChangeDocumentLogging, before: Row | undefined, after: Row): ChangeDocumentItem[] {
  const cd = bo.behavior.changeDocuments;
  if (cd === undefined || logging === "none") {
    return [];
  }
  const tabname = bo.entity.name.toUpperCase();
  const image = kind === "delete" ? (before ?? after) : after;
  const tabkey = keyText(bo, image);
  const fields = bo.fields.filter((f) => cd.fields.some((name) => same(name, f.name)));
  const label = (name: string): string => {
    const field = bo.fields.find((f) => same(f.name, name));
    const text = getAnnotation(field?.annotations, "EndUserText.label");
    return typeof text === "string" ? text : name;
  };
  const item = (fname: string, chngind: ChangeDocumentItem["chngind"], valueOld = "", valueNew = ""): ChangeDocumentItem => ({ tabname, tabkey, fname, ftext: fname === "KEY" ? "" : label(fname), chngind, valueOld, valueNew });
  const items: ChangeDocumentItem[] = [];
  if (kind === "update") {
    for (const field of fields) {
      if (changed(field.type, before?.[field.name], after[field.name])) {
        items.push({ ...item(field.name.toUpperCase(), "U", abapText(field.type, before?.[field.name]), abapText(field.type, after[field.name])), ftext: label(field.name) });
      }
    }
    return items;
  }
  items.push(item("KEY", kind === "create" ? "I" : "D"));
  if (logging === "data") {
    for (const field of fields) {
      const value = image[field.name];
      if (isInitial(field.type, value)) {
        continue;
      }
      items.push({
        ...item(field.name.toUpperCase(), kind === "create" ? "J" : "E", kind === "delete" ? abapText(field.type, value) : "", kind === "create" ? abapText(field.type, value) : ""),
        ftext: label(field.name),
      });
    }
  }
  return items;
}

/**
 * Writes the change documents of a save: one header per master instance, with a change number of
 * its own (10 digits, from a sequence), the user, and the date and time of the save in UTC (the
 * system time zone of Open RAP Runtime, as of SAP BTP; `utc` gives the same values).
 */
export async function writeChangeDocuments(db: Kysely<unknown>, documents: ChangeDocument[], user: string, now: string): Promise<void> {
  const date = now.slice(0, 10);
  const time = now.slice(11, 19);
  for (const document of documents) {
    if (document.items.length === 0) {
      continue;
    }
    // D160: the change documents of a business object of a component are those of the component,
    // in its tables and with its change numbers
    const component = document.component;
    const { rows } =
      component === undefined
        ? await sql<{ n: string }>`SELECT nextval('rapt_change_number_seq')::text AS n`.execute(db)
        : await sql<{ n: string }>`SELECT ${sql.id(componentRuntimeTable("rapt_change_number", component))}()::text AS n`.execute(db);
    const changenr = String(rows[0]?.n ?? "1").padStart(10, "0");
    await sql`INSERT INTO ${sql.table(componentRuntimeTable("rapt_change_document", component))} (objectclas, objectid, changenr, username, udate, utime, tcode, change_ind, utc)
      VALUES (${document.object}, ${document.objectId}, ${changenr}, ${user}, ${date}::date, ${time}::time, '', ${document.indicator}, ${document.utc})`.execute(db);
    let number = 0;
    for (const item of document.items) {
      number++;
      await sql`INSERT INTO ${sql.table(componentRuntimeTable("rapt_change_document_item", component))} (objectclas, objectid, changenr, item_number, tabname, tabkey, fname, ftext, chngind, value_old, value_new)
        VALUES (${document.object}, ${document.objectId}, ${changenr}, ${number}, ${item.tabname}, ${item.tabkey}, ${item.fname}, ${item.ftext}, ${item.chngind}, ${item.valueOld}, ${item.valueNew})`.execute(db);
    }
  }
}
