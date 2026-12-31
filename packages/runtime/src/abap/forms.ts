/**
 * Print forms (decision D145): the kernel of cl_fp_fdp_services (the RAP data services for print
 * forms), cl_fp_form_reader and cl_fp_ads_util.
 *
 * - The data of a form data provider (a service definition of the sources) is read in the ABAP
 *   SQL schema, from the instance of the root node of the keys, then down the compositions and
 *   associations to its other exposed entities; it is written as XML: `<Form>`, the element of
 *   the root node (the entity set), its elements, and an element for each instance of an
 *   association (named after the association). `get_xsd` gives the XML schema of that data.
 * - A form is a folder `forms/<NAME>/` of the project (its layout and settings).
 * - `render_pdf` sends an XDP layout and its data to the Adobe Document Services (the SAP Forms
 *   Service by Adobe, REST API `/v1/adsRender/pdf`) of the destination ADS; in the enhanced mode,
 *   a layout of the application (an HTML template) is rendered by the application.
 */

import { sql } from "kysely";
import { findEntity, isUuid, same, type AbapType, type EntityModel, type FieldModel, type FormDataProviderModel } from "@open-rap/model";
import type { RapRuntime } from "../rap/runtime.js";
import { renderHtmlForm } from "../forms/layout.js";
import { abapGlobal, abapString, appendRow, component, rowsOf, type AbapData } from "./convert.js";
import { exchangeWith, requestUrl, resolveDestination, type Exchange } from "./http.js";
import { abapSqlSchema } from "../db/abap-schema.js";

type Input = Record<string, AbapData> | undefined;

/** The destination of the Adobe Document Services. */
export const ADS_DESTINATION = "ADS";

/** The levels of associations read below the root node when get_instance gives no iv_max_depth. */
const DEFAULT_DEPTH = 10;

/** The instances read for an association of an instance, at most. */
const MAX_ROWS = 10_000;

/** The countries of the languages of a locale given without country (`DE` → `de_DE`). */
const COUNTRIES: Record<string, string> = { en: "US", de: "DE", fr: "FR", es: "ES", it: "IT", pt: "BR", nl: "NL", ja: "JP", zh: "CN", ru: "RU", pl: "PL", cs: "CZ", da: "DK", fi: "FI", sv: "SE", tr: "TR", ko: "KR" };

/** A locale of the ADS: `language_COUNTRY`. */
export function adsLocale(locale: string): string {
  const [language = "", country = ""] = locale.trim().split(/[_-]/);
  const lang = language.toLowerCase() || "en";
  return `${lang}_${(country || COUNTRIES[lang] || lang).toUpperCase()}`;
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => XML_ESCAPES[c] ?? c).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

/** The text of a value of the ABAP SQL schema in the XML of a form. */
export function formValue(value: unknown, type: AbapType): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (Buffer.isBuffer(value)) {
    return type.kind === "rawstring" ? value.toString("base64") : value.toString("hex").toUpperCase();
  }
  const text = String(value).trimEnd();
  switch (type.kind) {
    case "dats":
      return /^\d{8}$/.test(text) ? (text === "00000000" ? "" : `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`) : text;
    case "tims":
      return /^\d{6}$/.test(text) ? `${text.slice(0, 2)}:${text.slice(2, 4)}:${text.slice(4, 6)}` : text;
    case "timestamp":
    case "timestampl": {
      const [digits = "", fraction = ""] = text.split(".");
      if (/^0*$/.test(digits)) return "";
      const s = digits.padStart(14, "0");
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}${fraction === "" ? "" : `.${fraction}`}`;
    }
    case "utclong":
      return text.replace(" ", "T").replace(/Z$/, "");
    default:
      return text;
  }
}

/** The XML schema type of an ABAP type. */
function xsdType(type: AbapType): string {
  switch (type.kind) {
    case "dec":
    case "curr":
    case "quan":
    case "decfloat16":
    case "decfloat34":
      return "xs:decimal";
    case "int1":
    case "int2":
    case "int4":
      return "xs:int";
    case "int8":
      return "xs:long";
    case "fltp":
      return "xs:double";
    case "dats":
      return "xs:date";
    case "tims":
      return "xs:time";
    case "timestamp":
    case "timestampl":
    case "utclong":
      return "xs:dateTime";
    case "rawstring":
      return "xs:base64Binary";
    default:
      return "xs:string";
  }
}

/** The elements of an entity in the XML: its fields, without the draft ones. */
function elementsOf(entity: EntityModel): FieldModel[] {
  return entity.fields.filter((f) => f.draft !== true);
}

/** A node of the tree of a form data provider: an entity, and the associations followed from it. */
interface TreeNode {
  name: string;
  entity: EntityModel;
  children: Array<{ association: EntityModel["associations"][number]; node: TreeNode; many: boolean }>;
}

/** The tree of a provider from its root node: the associations to its exposed entities, no cycle. */
export function providerTree(provider: FormDataProviderModel, root: { name: string; entity: EntityModel }, entities: (name: string) => EntityModel | undefined, maxDepth: number): TreeNode {
  const exposed = (name: string): boolean => provider.entitySets.some((s) => same(s.entity, name));
  const build = (name: string, entity: EntityModel, path: string[], depth: number): TreeNode => {
    const node: TreeNode = { name, entity, children: [] };
    if (depth >= maxDepth) return node;
    for (const association of entity.associations) {
      if (association.kind === "toParent" || association.sibling === true || !exposed(association.target) || path.some((p) => same(p, association.target))) continue;
      const target = entities(association.target);
      if (target === undefined || association.on.length === 0) continue;
      node.children.push({ association, many: association.cardinality.max === "*" || association.cardinality.max > 1, node: build(association.name, target, [...path, target.name], depth + 1) });
    }
    return node;
  };
  return build(root.name, root.entity, [root.entity.name], 0);
}

/** The XML schema of the data of a tree. */
export function providerXsd(tree: TreeNode): string {
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" elementFormDefault="qualified">', '  <xs:element name="Form">', "    <xs:complexType>", "      <xs:sequence>"];
  const element = (node: TreeNode, indent: string, occurs: string): void => {
    lines.push(`${indent}<xs:element name="${escapeXml(node.name)}"${occurs}>`, `${indent}  <xs:complexType>`, `${indent}    <xs:sequence>`);
    for (const field of elementsOf(node.entity)) {
      lines.push(`${indent}      <xs:element name="${escapeXml(field.name)}" type="${xsdType(field.type)}" minOccurs="0"/>`);
    }
    for (const child of node.children) {
      element(child.node, `${indent}      `, child.many ? ' minOccurs="0" maxOccurs="unbounded"' : ' minOccurs="0"');
    }
    lines.push(`${indent}    </xs:sequence>`, `${indent}  </xs:complexType>`, `${indent}</xs:element>`);
  };
  element(tree, "        ", "");
  lines.push("      </xs:sequence>", "    </xs:complexType>", "  </xs:element>", "</xs:schema>", "");
  return lines.join("\n");
}

/** The pages of a PDF: its page objects. */
export function pdfPages(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

export function installForms(kernel: AbapData, runtime: RapRuntime): void {
  const model = runtime.model;
  const abap = abapGlobal();
  const xstring = (bytes: Buffer): AbapData => new abap.types.XString().set(bytes.toString("hex").toUpperCase());
  const hexOf = (value: AbapData | undefined): string => (value === undefined ? "" : String(value.get?.() ?? ""));
  const entityOf = (name: string): EntityModel | undefined => findEntity(model, name);

  /** The providers: the form data providers, and the served service. */
  const providerOf = (name: string): FormDataProviderModel | undefined => {
    const upper = name.trim().toUpperCase();
    const provider = (model.formDataProviders ?? []).find((p) => p.name === upper);
    if (provider !== undefined) return provider;
    if (model.service.name === upper) {
      return { name: upper, entitySets: model.service.entitySets.filter((s) => s.valueHelp !== true && s.draftAdministrativeData !== true).map((s) => ({ name: s.name, entity: s.entity })) };
    }
    return undefined;
  };
  const unknownProvider = (name: string): string => {
    const names = [model.service.name, ...(model.formDataProviders ?? []).map((p) => p.name)];
    return `the service definition ${name.trim()} is not a service definition of the application (${names.join(", ")})`;
  };
  /** The root node of a provider: an entity set or an entity name. */
  const rootOf = (provider: FormDataProviderModel, node: string): { name: string; entity: EntityModel } | undefined => {
    const set = provider.entitySets.find((s) => same(s.name, node) || same(s.entity, node));
    const entity = set === undefined ? undefined : entityOf(set.entity);
    return set === undefined || entity === undefined ? undefined : { name: set.name, entity };
  };

  kernel.fdp_open = async (input: Input): Promise<void> => {
    const service = abapString(input?.["service"]);
    const provider = providerOf(service);
    if (provider === undefined) {
      input?.["error"]?.set(unknownProvider(service));
      return;
    }
    const root = abapString(input?.["root"]).trim();
    let node: string | undefined;
    if (root !== "") {
      node = rootOf(provider, root)?.name;
      if (node === undefined) {
        input?.["error"]?.set(`${root} is not an entity exposed by the service definition ${provider.name} (${provider.entitySets.map((s) => s.name).join(", ")})`);
        return;
      }
    } else if (provider.leadingEntity !== undefined) {
      node = rootOf(provider, provider.leadingEntity)?.name;
    } else if (provider.entitySets.length === 1) {
      node = provider.entitySets[0]?.name;
    } else {
      const roots = provider.entitySets.filter((s) => entityOf(s.entity)?.root === true);
      node = roots.length === 1 ? roots[0]?.name : undefined;
    }
    if (node === undefined) {
      input?.["error"]?.set(`the service definition ${provider.name} exposes several entities: give the root node (iv_root_node) or annotate the service definition with @ObjectModel.leadingEntity.name`);
      return;
    }
    input?.["node"]?.set(node);
  };

  kernel.fdp_keys = async (input: Input): Promise<void> => {
    const provider = providerOf(abapString(input?.["service"]));
    const root = provider === undefined ? undefined : rootOf(provider, abapString(input?.["node"]));
    for (const field of root?.entity.fields.filter((f) => f.key && f.draft !== true) ?? []) {
      appendRow(input?.["keys"], (row) => {
        component(row, "name")?.set(field.name.toUpperCase());
        component(row, "data_type")?.set(field.type.dataElement ?? field.type.kind.toUpperCase());
      });
    }
  };

  kernel.fdp_read = async (input: Input): Promise<void> => {
    const fail = (text: string): void => {
      input?.["error"]?.set(text);
    };
    const service = abapString(input?.["service"]);
    const provider = providerOf(service);
    const root = provider === undefined ? undefined : rootOf(provider, abapString(input?.["node"]));
    if (provider === undefined || root === undefined) {
      fail(unknownProvider(service));
      return;
    }
    const depth = Number(input?.["max_depth"]?.get?.() ?? 0);
    const tree = providerTree(provider, root, entityOf, depth > 0 ? depth : DEFAULT_DEPTH);
    if (abapString(input?.["schema"]) !== "") {
      input?.["xml"]?.set(xstring(Buffer.from(providerXsd(tree), "utf8")).get());
      return;
    }
    const conditions = [];
    for (const row of rowsOf(input?.["keys"])) {
      const name = abapString(component(row, "name")).trim();
      if (same(name, "IsActiveEntity") || same(name, "DraftUUID")) {
        continue; // the active instances are read (KNOWN_GAPS)
      }
      const field = root.entity.fields.find((f) => same(f.name, name) && f.draft !== true);
      if (field === undefined) {
        fail(`${name} is not an element of ${root.entity.name}, the root node of the service definition ${provider.name}`);
        return;
      }
      let value = abapString(component(row, "value")).trim();
      if (isUuid(field.type)) {
        value = value.replace(/-/g, "").toUpperCase();
      } else if (field.type.kind === "numc" && /^\d+$/.test(value) && field.type.length !== undefined) {
        value = value.padStart(field.type.length, "0");
      } else if (field.type.kind === "dats") {
        value = value.replace(/-/g, "");
      }
      conditions.push(sql`${sql.id(field.name.toLowerCase())}::text = ${value}`);
    }
    if (conditions.length === 0) {
      fail(`the keys of the root node ${root.name} are missing (it_select: get_keys gives them)`);
      return;
    }
    const db = runtime.context().tx.db;
    const view = (entity: EntityModel): ReturnType<typeof sql.id> => sql.id(abapSqlSchema(), entity.name.toLowerCase());
    const { rows } = await sql<Record<string, unknown>>`SELECT * FROM ${view(root.entity)} WHERE ${sql.join(conditions, sql` AND `)} LIMIT 2`.execute(db);
    const data = rows[0];
    if (data === undefined) {
      fail(`no instance of ${root.entity.name} for the keys of the service definition ${provider.name}`);
      return;
    }
    const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', "<Form>"];
    const write = async (node: TreeNode, row: Record<string, unknown>, indent: string): Promise<void> => {
      out.push(`${indent}<${node.name}>`);
      for (const field of elementsOf(node.entity)) {
        const column = field.name.toLowerCase();
        if (!(column in row)) continue;
        const text = formValue(row[column], field.type);
        out.push(text === "" ? `${indent}  <${field.name}/>` : `${indent}  <${field.name}>${escapeXml(text)}</${field.name}>`);
      }
      for (const child of node.children) {
        const on = child.association.on.map((pair) => {
          const value = row[pair.source.toLowerCase()];
          return value === null || value === undefined ? sql`${sql.id(pair.target.toLowerCase())} IS NULL` : sql`${sql.id(pair.target.toLowerCase())} = ${value}`;
        });
        const keys = child.node.entity.fields.filter((f) => f.key && f.draft !== true).map((f) => sql.id(f.name.toLowerCase()));
        const order = keys.length === 0 ? sql`` : sql` ORDER BY ${sql.join(keys, sql`, `)}`;
        const result = await sql<Record<string, unknown>>`SELECT * FROM ${view(child.node.entity)} WHERE ${sql.join(on, sql` AND `)}${order} LIMIT ${child.many ? MAX_ROWS : 1}`.execute(db);
        for (const childRow of result.rows) {
          await write(child.node, childRow, `${indent}  `);
        }
      }
      out.push(`${indent}</${node.name}>`);
    };
    await write(tree, data, "  ");
    out.push("</Form>", "");
    input?.["xml"]?.set(xstring(Buffer.from(out.join("\n"), "utf8")).get());
  };

  kernel.form_read = async (input: Input): Promise<void> => {
    const name = abapString(input?.["name"]).trim().toUpperCase();
    const form = (model.forms ?? []).find((f) => f.name === name);
    if (form === undefined) {
      const names = (model.forms ?? []).map((f) => f.name);
      input?.["error"]?.set(`the form ${name} does not exist (forms/<NAME>/ of the project${names.length === 0 ? "" : `: ${names.join(", ")}`})`);
      return;
    }
    input?.["layout"]?.set(xstring(Buffer.from(form.layout, "utf8")).get());
    input?.["fdp"]?.set(form.dataProvider ?? "");
    input?.["font_embed"]?.set(form.fontEmbed === true ? "X" : "");
    input?.["data_optimized"]?.set(form.dataOptimized === true ? "X" : "");
  };

  kernel.ads_render = async (input: Input): Promise<void> => {
    const fail = (text: string): void => {
      input?.["error"]?.set(text);
    };
    const layout = Buffer.from(hexOf(input?.["layout"]), "hex");
    const xml = Buffer.from(hexOf(input?.["xml"]), "hex");
    const done = (pdf: Buffer, pages: number, trace = ""): void => {
      input?.["pdf"]?.set(xstring(pdf).get());
      input?.["pages"]?.set(pages);
      input?.["trace"]?.set(trace);
    };
    if (layout.length === 0) {
      fail("the layout is empty (iv_xdp_layout)");
      return;
    }
    const text = layout.toString("utf8");
    if (!/<xdp:xdp\b/.test(text)) {
      if (model.mode !== "enhanced") {
        fail("the layout is not an XDP template of Adobe LiveCycle Designer (no <xdp:xdp> element)");
        return;
      }
      // D145, enhanced mode: a template of the application, rendered by the application
      try {
        const { pdf, pages } = renderHtmlForm(text, xml.toString("utf8"));
        done(pdf, pages);
      } catch (error) {
        fail(`the form template cannot be rendered: ${(error as Error).message}`);
      }
      return;
    }
    let destination;
    try {
      destination = resolveDestination(ADS_DESTINATION);
    } catch (error) {
      fail(`the destination ${ADS_DESTINATION} of the Adobe Document Services is not configured correctly: ${(error as Error).message}`);
      return;
    }
    if (destination === undefined) {
      fail(`the Adobe Document Services are not configured: set DESTINATION_${ADS_DESTINATION}_URL (the REST API of the SAP Forms Service by Adobe) and its OAuth client (DESTINATION_${ADS_DESTINATION}_TOKEN_URL, _CLIENT_ID, _CLIENT_SECRET)`);
      return;
    }
    const traceLevel = Number(input?.["trace_level"]?.get?.() ?? 0);
    const url = requestUrl(destination.url, "/v1/adsRender/pdf", traceLevel > 0 ? `TraceLevel=${traceLevel}` : "");
    const body = JSON.stringify({
      xdpTemplate: layout.toString("base64"),
      xmlData: xml.toString("base64"),
      formType: "print",
      formLocale: adsLocale(abapString(input?.["locale"])),
      taggedPdf: 1,
      embedFont: 0,
      changeNotAllowed: false,
      printNotAllowed: false,
    });
    let response: Exchange;
    try {
      response = await exchangeWith(destination, "POST", url, { "content-type": "application/json", accept: "application/json" }, body);
    } catch (error) {
      fail(`the Adobe Document Services cannot be reached (${url}): ${(error as Error).message}`);
      return;
    }
    const answer = response.body.toString("utf8");
    let json: { fileContent?: unknown; message?: unknown; trace?: unknown } | undefined;
    try {
      json = JSON.parse(answer) as typeof json;
    } catch {
      json = undefined;
    }
    if (response.status < 200 || response.status >= 300 || typeof json?.fileContent !== "string") {
      const message = typeof json?.message === "string" ? json.message : answer.slice(0, 500);
      fail(`the Adobe Document Services answered ${response.status} ${response.reason}: ${message}`);
      return;
    }
    const pdf = Buffer.from(json.fileContent, "base64");
    done(pdf, pdfPages(pdf), typeof json.trace === "string" ? json.trace : "");
  };
}
