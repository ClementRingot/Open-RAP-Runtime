/** Readers of the abapGit XML serializations: TABL, DTEL, DOMA, MSAG, SRVB. */

import { XMLParser } from "fast-xml-parser";

/** The e-mail templates (D136): their HTML bodies keep their spaces. */
const rawParser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: false,
  isArray: (name) => name === "item",
});

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ["DD03P", "DD05M", "DD08V", "item", "T100", "DD07V"].includes(name),
});

type XmlObject = Record<string, unknown>;

function values(xml: string): XmlObject | undefined {
  const doc = parser.parse(xml) as XmlObject;
  const root = (doc["abapGit"] ?? doc) as XmlObject;
  const abap = root["asx:abap"] as XmlObject | undefined;
  return abap?.["asx:values"] as XmlObject | undefined;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
const int = (v: unknown): number | undefined => {
  const s = str(v);
  return s === undefined || s === "" ? undefined : Number.parseInt(s, 10);
};

export interface Dd03pField {
  fieldName: string;
  key: boolean;
  notNull: boolean;
  rollName?: string;
  dataType?: string;
  length?: number;
  decimals?: number;
  refTable?: string;
  refField?: string;
  compType?: string;
  /** The line is an `.INCLUDE` of a structure. */
  include?: string;
}

export interface TablXml {
  name: string;
  description?: string;
  tableClass: string;
  fields: Dd03pField[];
  /** D168: the foreign keys (DD08V) and their fields (DD05M). */
  foreignKeys: TablForeignKey[];
}

/** D168: a foreign key of a field: DD08V-FRKART (KEY, TEXT, REF), the pairs of DD05M. */
export interface TablForeignKey {
  fieldName: string;
  checkTable: string;
  keyType?: string;
  /** CHECKFIELD of the check table = FORTABLE-FORKEY of this table (or a constant in FORTABLE). */
  fields: Array<{ checkField: string; table: string; field?: string }>;
}

export function readTablXml(xml: string): TablXml | undefined {
  const v = values(xml);
  const dd02v = v?.["DD02V"] as XmlObject | undefined;
  if (dd02v === undefined) {
    return undefined;
  }
  const lines = ((v?.["DD03P_TABLE"] as XmlObject | undefined)?.["DD03P"] as XmlObject[] | undefined) ?? [];
  const fields: Dd03pField[] = lines.map((line) => {
    const fieldName = str(line["FIELDNAME"]) ?? "";
    const field: Dd03pField = { fieldName, key: str(line["KEYFLAG"]) === "X", notNull: str(line["NOTNULL"]) === "X" };
    const set = <K extends keyof Dd03pField>(k: K, value: Dd03pField[K] | undefined): void => {
      if (value !== undefined) {
        field[k] = value;
      }
    };
    set("rollName", str(line["ROLLNAME"]));
    set("dataType", str(line["DATATYPE"]));
    set("length", int(line["LENG"]));
    set("decimals", int(line["DECIMALS"]));
    set("refTable", str(line["REFTABLE"]));
    set("refField", str(line["REFFIELD"]));
    set("compType", str(line["COMPTYPE"]));
    if (fieldName.startsWith(".INCLU")) {
      set("include", str(line["PRECFIELD"]) ?? str(line["ROLLNAME"]));
    }
    return field;
  });
  const dd05m = ((v?.["DD05M_TABLE"] as XmlObject | undefined)?.["DD05M"] as XmlObject[] | undefined) ?? [];
  const dd08v = ((v?.["DD08V_TABLE"] as XmlObject | undefined)?.["DD08V"] as XmlObject[] | undefined) ?? [];
  const foreignKeys: TablForeignKey[] = dd08v.map((line) => {
    const fieldName = str(line["FIELDNAME"]) ?? "";
    const key: TablForeignKey = {
      fieldName,
      checkTable: str(line["CHECKTABLE"]) ?? "",
      fields: dd05m
        .filter((m) => str(m["FIELDNAME"]) === fieldName)
        .sort((a, b) => (int(a["PRIMPOS"]) ?? 0) - (int(b["PRIMPOS"]) ?? 0))
        .map((m) => {
          const pair: { checkField: string; table: string; field?: string } = { checkField: str(m["CHECKFIELD"]) ?? "", table: str(m["FORTABLE"]) ?? "" };
          const field = str(m["FORKEY"]);
          if (field !== undefined && field !== "") pair.field = field;
          return pair;
        }),
    };
    const keyType = str(line["FRKART"]);
    if (keyType !== undefined && keyType !== "") key.keyType = keyType;
    return key;
  });
  const result: TablXml = { name: str(dd02v["TABNAME"]) ?? "", tableClass: str(dd02v["TABCLASS"]) ?? "TRANSP", fields, foreignKeys };
  const description = str(dd02v["DDTEXT"]);
  if (description !== undefined) {
    result.description = description;
  }
  return result;
}

export interface DtelXml {
  name: string;
  domain?: string;
  dataType?: string;
  length?: number;
  decimals?: number;
  labels: { short?: string; medium?: string; long?: string; heading?: string; description?: string };
  /** D119: the change document flag (DD04V-LOGFLAG, "Change Document Logging" in ADT). */
  changeDocument?: true;
}

export function readDtelXml(xml: string): DtelXml | undefined {
  const dd04v = values(xml)?.["DD04V"] as XmlObject | undefined;
  if (dd04v === undefined) {
    return undefined;
  }
  const result: DtelXml = { name: str(dd04v["ROLLNAME"]) ?? "", labels: {} };
  const domain = str(dd04v["DOMNAME"]);
  if (domain !== undefined && domain !== "") {
    result.domain = domain;
  }
  const dataType = str(dd04v["DATATYPE"]);
  if (dataType !== undefined) {
    result.dataType = dataType;
  }
  const length = int(dd04v["LENG"]);
  if (length !== undefined) {
    result.length = length;
  }
  const decimals = int(dd04v["DECIMALS"]);
  if (decimals !== undefined) {
    result.decimals = decimals;
  }
  if (str(dd04v["LOGFLAG"]) === "X") {
    result.changeDocument = true;
  }
  const label = (k: string): string | undefined => str(dd04v[k]);
  const labels: DtelXml["labels"] = {};
  const short = label("SCRTEXT_S");
  const medium = label("SCRTEXT_M");
  const long = label("SCRTEXT_L");
  const heading = label("REPTEXT");
  const description = label("DDTEXT");
  if (short !== undefined) labels.short = short;
  if (medium !== undefined) labels.medium = medium;
  if (long !== undefined) labels.long = long;
  if (heading !== undefined) labels.heading = heading;
  if (description !== undefined) labels.description = description;
  result.labels = labels;
  return result;
}

/**
 * D119: a change document object (CHDO) as abapGit serializes it: `<CHDO>` with its tables
 * (`TCDOBS`) and texts (`TCDOBTS`). RAP only uses its name; the tables are kept for the record.
 */
export interface ChdoXml {
  tables: string[];
  description?: string;
}

export function readChdoXml(xml: string): ChdoXml | undefined {
  let chdo: XmlObject | undefined;
  try {
    chdo = values(xml)?.["CHDO"] as XmlObject | undefined;
  } catch {
    return undefined;
  }
  if (chdo === undefined || typeof chdo !== "object") {
    return undefined;
  }
  const tables = [...JSON.stringify(chdo).matchAll(/"TABNAME":"([^"]+)"/g)].map((m) => (m[1] ?? "").toUpperCase());
  const description = /"OBTEXT":"([^"]*)"/.exec(JSON.stringify(chdo))?.[1];
  const result: ChdoXml = { tables: [...new Set(tables)] };
  if (description !== undefined && description !== "") {
    result.description = description;
  }
  return result;
}

export interface DomaXml {
  name: string;
  dataType: string;
  length?: number;
  decimals?: number;
  conversionExit?: string;
  fixedValues: Array<{ low: string; text?: string }>;
}

export function readDomaXml(xml: string): DomaXml | undefined {
  const v = values(xml);
  const dd01v = v?.["DD01V"] as XmlObject | undefined;
  if (dd01v === undefined) {
    return undefined;
  }
  const result: DomaXml = { name: str(dd01v["DOMNAME"]) ?? "", dataType: str(dd01v["DATATYPE"]) ?? "CHAR", fixedValues: [] };
  const length = int(dd01v["LENG"]);
  if (length !== undefined) {
    result.length = length;
  }
  const decimals = int(dd01v["DECIMALS"]);
  if (decimals !== undefined) {
    result.decimals = decimals;
  }
  const exit = str(dd01v["CONVEXIT"]);
  if (exit !== undefined && exit !== "") {
    result.conversionExit = exit;
  }
  const fixed = ((v?.["DD07V_TAB"] as XmlObject | undefined)?.["DD07V"] as XmlObject[] | undefined) ?? [];
  for (const f of fixed) {
    const low = str(f["DOMVALUE_L"]);
    if (low !== undefined) {
      const entry: { low: string; text?: string } = { low };
      const text = str(f["DDTEXT"]);
      if (text !== undefined) {
        entry.text = text;
      }
      result.fixedValues.push(entry);
    }
  }
  return result;
}

/** Message class texts: number → text (`&1`…`&4` placeholders kept). */
export function readMsagXml(xml: string): { name: string; texts: Record<string, string> } | undefined {
  const v = values(xml);
  const header = v?.["T100A"] as XmlObject | undefined;
  const lines = ((v?.["T100"] as XmlObject[] | undefined)?.[0]?.["T100"] as XmlObject[] | undefined) ?? [];
  if (header === undefined) {
    return undefined;
  }
  const texts: Record<string, string> = {};
  const master = str(header["MASTERLANG"]) ?? "E";
  for (const line of lines) {
    const language = str(line["SPRSL"]) ?? master;
    const number = str(line["MSGNR"]);
    const text = str(line["TEXT"]);
    if (number !== undefined && text !== undefined && (language === master || texts[number] === undefined)) {
      texts[number] = text;
    }
  }
  return { name: str(header["ARBGB"]) ?? "", texts };
}

export interface SrvbXml {
  name?: string;
  serviceDefinition?: string;
  version?: string;
  bindingType?: string;
  bindingVersion?: string;
  /** BINDING_TYPE_CATEGORY: 0 UI, 1 Web API (D60). */
  bindingCategory?: string;
}

/** Tolerant reader: looks for the binding facts wherever the serialization puts them. */
export function readSrvbXml(xml: string): SrvbXml {
  const result: SrvbXml = {};
  const find = (o: unknown, key: string): string | undefined => {
    if (o === null || typeof o !== "object") {
      return undefined;
    }
    for (const [k, value] of Object.entries(o as XmlObject)) {
      if (k === key && str(value) !== undefined) {
        return str(value);
      }
    }
    for (const value of Object.values(o as XmlObject)) {
      const found = find(value, key);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  /** The first element of this name, at any depth. */
  const node = (o: unknown, key: string): unknown => {
    if (o === null || typeof o !== "object") {
      return undefined;
    }
    if (key in (o as XmlObject)) {
      return (o as XmlObject)[key];
    }
    for (const value of Object.values(o as XmlObject)) {
      const found = node(value, key);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  const doc = parser.parse(xml) as XmlObject;
  // the abapGit of SAP BTP: METADATA/NAME, CONTENT/BIND_TYPE…, SRVD_REF/NAME (D85); before: flat
  const name = find(node(doc, "METADATA") ?? doc, "NAME");
  if (name !== undefined) result.name = name;
  const srvd = find(doc, "SERVICE_DEFINITION") ?? find(node(doc, "SRVD_REF"), "NAME");
  if (srvd !== undefined) result.serviceDefinition = srvd;
  const version = find(doc, "SERVICE_VERSION");
  if (version !== undefined) result.version = version.padStart(4, "0");
  const bindingType = find(doc, "BINDING_TYPE") ?? find(doc, "BIND_TYPE");
  if (bindingType !== undefined) result.bindingType = bindingType;
  const bindingVersion = find(doc, "BINDING_TYPE_VERSION") ?? find(doc, "BIND_TYPE_VERSION");
  if (bindingVersion !== undefined) result.bindingVersion = bindingVersion;
  const bindingCategory = find(doc, "BINDING_TYPE_CATEGORY") ?? find(doc, "BIND_TYPE_CATEGORY");
  if (bindingCategory !== undefined) result.bindingCategory = bindingCategory;
  // ADT serializations: srvb:version="0001", adtcore:name="ZUI_X" in the service definition reference
  if (result.version === undefined) {
    const m = /srvb:version="(\d{1,4})"/.exec(xml);
    if (m?.[1] !== undefined) result.version = m[1].padStart(4, "0");
  }
  if (result.serviceDefinition === undefined) {
    const m = /<srvb:serviceDefinition[^>]*adtcore:name="([^"]+)"/.exec(xml);
    if (m?.[1] !== undefined) result.serviceDefinition = m[1];
  }
  return result;
}

export interface SmtgXml {
  name: string;
  cdsView: string;
  plainTextFromHtml: boolean;
  description?: string;
  contents: Array<{ language: string; subject: string; html: string; text: string }>;
}

/** The first of the tags of an object that has a value. */
function first(o: XmlObject | undefined, tags: string[]): string {
  for (const tag of tags) {
    const value = str(o?.[tag]);
    if (value !== undefined && value.trim() !== "") {
      return value;
    }
  }
  return "";
}

/**
 * An e-mail template as abapGit serializes it (`<name>.smtg.xml`, LCL_OBJECT_SMTG): HEADER (the
 * CDS view), HEADER_T (the descriptions) and CONTENT (subject, HTML and plain text by language).
 */
export function readSmtgXml(xml: string): SmtgXml | undefined {
  const doc = rawParser.parse(xml) as XmlObject;
  const root = (doc["abapGit"] ?? doc) as XmlObject;
  const smtg = ((root["asx:abap"] as XmlObject | undefined)?.["asx:values"] as XmlObject | undefined)?.["SMTG"] as XmlObject | undefined;
  if (smtg === undefined) {
    return undefined;
  }
  const header = smtg["HEADER"] as XmlObject | undefined;
  const items = (tag: string): XmlObject[] => ((smtg[tag] as XmlObject | undefined)?.["item"] as XmlObject[] | undefined) ?? [];
  const description = first(items("HEADER_T")[0], ["DESCRIPTION", "TEMPLATE_DESCRIPTION", "TEXT"]).trim();
  return {
    name: first(header, ["ID", "TEMPLATE_ID"]).trim(),
    cdsView: first(header, ["CDS_VIEW", "CDS_VIEW_NAME", "CDS_ENTITY"]).trim(),
    plainTextFromHtml: ["X", "TRUE"].includes(first(header, ["IS_PLAINTEXT_AUTO_GENERATED", "IS_PLAINTEXT_AUTO_GEN", "TEXT_AUTO_GENERATED"]).trim().toUpperCase()),
    ...(description === "" ? {} : { description }),
    contents: items("CONTENT").map((item) => ({
      language: first(item, ["LANGU", "LANGUAGE", "SPRAS"]).trim(),
      subject: first(item, ["SUBJECT", "EMAIL_SUBJECT"]).trim(),
      html: first(item, ["BODY_HTML", "HTML", "CONTENT_HTML"]),
      text: first(item, ["BODY_TEXT", "BODY_PLAIN_TEXT", "TEXT", "CONTENT_TEXT"]),
    })),
  };
}
