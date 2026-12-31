/**
 * "Shadow" dictionary objects given to the transpiler (decision D19): the tables of the model,
 * with built-in types only, so that neither the standard data elements of SAP (ABP_*,
 * SYSUUID_X16…) nor CDS associations are needed to type the ABAP code. The CDS entities are given
 * as tables of the same name and elements (decision D26): the ABAP SQL of the behavior pools reads
 * them, and the ABAP code can type data with them.
 */

import type { AbapType, EntityModel, TableModel } from "@open-rap/model";
import { catalogDataElements } from "../../ddic/catalog.js";

export interface ShadowFile {
  fileName: string;
  content: string;
}

/** DDIC built-in type of an ABAP type: DATATYPE, LENG, DECIMALS. */
function ddicType(t: AbapType): { datatype: string; length?: number; decimals?: number } {
  switch (t.kind) {
    case "char":
      return { datatype: "CHAR", length: t.length ?? 1 };
    case "numc":
      return { datatype: "NUMC", length: t.length ?? 1 };
    case "string":
      return { datatype: "STRING" };
    case "sstring":
      return { datatype: "SSTRING", length: t.length ?? 255 };
    case "dec":
      return { datatype: "DEC", length: t.length ?? 16, decimals: t.decimals ?? 0 };
    case "curr":
      return { datatype: "CURR", length: t.length ?? 16, decimals: t.decimals ?? 2 };
    case "quan":
      return { datatype: "QUAN", length: t.length ?? 13, decimals: t.decimals ?? 3 };
    case "cuky":
      return { datatype: "CUKY", length: 5 };
    case "unit":
      return { datatype: "UNIT", length: t.length ?? 3 };
    case "lang":
      return { datatype: "LANG", length: 1 };
    case "clnt":
      return { datatype: "CLNT", length: 3 };
    case "bool":
      return { datatype: "CHAR", length: 1 };
    case "int1":
      return { datatype: "INT1" };
    case "int2":
      return { datatype: "INT2" };
    case "int4":
      return { datatype: "INT4" };
    case "int8":
      return { datatype: "INT8" };
    case "fltp":
      return { datatype: "FLTP" };
    case "decfloat16":
      return { datatype: "D16D" };
    case "decfloat34":
      return { datatype: "D34D" };
    case "dats":
      return { datatype: "DATS" };
    case "tims":
      return { datatype: "TIMS" };
    case "timestamp":
      return { datatype: "DEC", length: 15, decimals: 0 };
    case "timestampl":
      return { datatype: "DEC", length: 21, decimals: 7 };
    case "utclong":
      return { datatype: "UTCLONG" };
    case "raw":
      return { datatype: "RAW", length: t.length ?? 1 };
    case "rawstring":
      return { datatype: "RAWSTRING" };
  }
}

const pad = (n: number): string => String(n).padStart(6, "0");

const escape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const encode = (name: string): string => name.toLowerCase().replace(/\//g, "#");

/** A data element with a predefined type. */
export function shadowDataElement(name: string, type: AbapType, text = name): ShadowFile {
  const t = ddicType(type);
  const content = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DTEL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD04V>
    <ROLLNAME>${escape(name.toUpperCase())}</ROLLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <DDTEXT>${escape(text)}</DDTEXT>
    <DATATYPE>${t.datatype}</DATATYPE>
${t.length === undefined ? "" : `    <LENG>${pad(t.length)}</LENG>\n`}${t.decimals === undefined ? "" : `    <DECIMALS>${pad(t.decimals)}</DECIMALS>\n`}   </DD04V>
  </asx:values>
 </asx:abap>
</abapGit>
`;
  return { fileName: `${encode(name)}.dtel.xml`, content };
}

/** Message types of the T100 framework (if_t100_message), with predefined types. */
const MESSAGE_ELEMENTS: Array<[string, AbapType, string]> = [
  ["SYMSGID", { kind: "char", length: 20 }, "Message class"],
  ["SYMSGNO", { kind: "numc", length: 3 }, "Message number"],
  ["SYMSGV", { kind: "char", length: 50 }, "Message variable"],
  ["SYMSGTY", { kind: "char", length: 1 }, "Message type"],
  ["SCX_ATTRNAME", { kind: "char", length: 30 }, "Attribute name of an exception"],
  ["SOTR_CONC", { kind: "char", length: 32 }, "Text key of an exception"],
];

/** The names and operations of a RAP business object, as the test doubles take them (D194). */
const BEHAVIOR_ELEMENTS: Array<[string, AbapType, string]> = [
  ["ABP_ENTITY_NAME", { kind: "char", length: 30 }, "Entity of a business object"],
  ["ABP_ROOT_ENTITY_NAME", { kind: "char", length: 30 }, "Root entity of a business object"],
  ["ABP_ASSOCIATION_NAME", { kind: "char", length: 30 }, "Association of an entity"],
  ["ABP_BEHV_OP_MODIFY", { kind: "char", length: 1 }, "Operation of MODIFY ENTITIES"],
];

/**
 * The dictionary of the clean-room framework: the standard data elements of the catalog and the
 * types of the T100 messages. Objects of the project with the same name take precedence.
 */
export function frameworkDictionary(projectObjects: Set<string>): ShadowFile[] {
  const files: ShadowFile[] = [];
  const add = (key: string, file: ShadowFile): void => {
    if (!projectObjects.has(key)) {
      files.push(file);
    }
  };
  for (const [name, type] of catalogDataElements()) {
    if (name !== "STRING") {
      add(`DTEL:${name}`, shadowDataElement(name, type));
    }
  }
  for (const [name, type, text] of [...MESSAGE_ELEMENTS, ...BEHAVIOR_ELEMENTS]) {
    add(`DTEL:${name}`, shadowDataElement(name, type, text));
  }
  add(
    "TABL:SCX_T100KEY",
    shadowTable({
      name: "scx_t100key",
      description: "Key of a T100 message of an exception",
      structure: true,
      columns: [
        { name: "msgid", type: { kind: "char", length: 20 }, key: false, notNull: false, client: false },
        { name: "msgno", type: { kind: "numc", length: 3 }, key: false, notNull: false, client: false },
        ...[1, 2, 3, 4].map((n) => ({ name: `attr${n}`, type: { kind: "char" as const, length: 30 }, key: false, notNull: false, client: false })),
      ],
    }),
  );
  return files;
}

/** A CDS entity as a shadow table (an abstract entity as a structure): its elements, in order. */
export function shadowEntity(entity: EntityModel): ShadowFile {
  return shadowTable({
    name: entity.name.toLowerCase(),
    description: `CDS entity ${entity.name}`,
    columns: entity.fields.filter((f) => f.draft !== true).map((f) => ({ name: f.name.toLowerCase(), type: f.type, key: f.key, notNull: false, client: false })),
    ...(entity.kind === "abstract" ? { structure: true } : {}),
  });
}

/** A table (without its client column: the database has none, decision D9) or a structure. */
export function shadowTable(table: TableModel & { structure?: boolean }): ShadowFile {
  const columns = table.structure === true ? table.columns : table.columns.filter((c) => !c.client);
  const fields = columns.map((column) => {
    // D117: a UTCLONG column stays CHAR 27, as @abaplint/core typed it up to 2.120.107; since
    // 2.120.126 it is utclong, which the database schema of @abaplint/transpiler rejects
    // D232: the same for a decimal floating point number, a packed one with the most digits
    const t =
      column.type.kind === "utclong"
        ? { datatype: "CHAR", length: 27, decimals: undefined }
        : table.structure !== true && column.type.kind.startsWith("decfloat")
          ? { datatype: "DEC", length: 31, decimals: 14 }
          : ddicType(column.type);
    return [
      "    <DD03P>",
      `     <FIELDNAME>${escape(column.name.toUpperCase())}</FIELDNAME>`,
      column.key ? "     <KEYFLAG>X</KEYFLAG>" : "",
      `     <DATATYPE>${t.datatype}</DATATYPE>`,
      t.length === undefined ? "" : `     <LENG>${pad(t.length)}</LENG>`,
      t.decimals === undefined ? "" : `     <DECIMALS>${pad(t.decimals)}</DECIMALS>`,
      column.notNull ? "     <NOTNULL>X</NOTNULL>" : "",
      "    </DD03P>",
    ]
      .filter((l) => l !== "")
      .join("\n");
  });
  const content = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_TABL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD02V>
    <TABNAME>${escape(table.name.toUpperCase())}</TABNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <TABCLASS>${table.structure === true ? "INTTAB" : "TRANSP"}</TABCLASS>
    <DDTEXT>${escape(table.description ?? table.name)}</DDTEXT>
    <CONTFLAG>A</CONTFLAG>
   </DD02V>
   <DD03P_TABLE>
${fields.join("\n")}
   </DD03P_TABLE>
  </asx:values>
 </asx:abap>
</abapGit>
`;
  return { fileName: `${encode(table.name)}.tabl.xml`, content };
}
