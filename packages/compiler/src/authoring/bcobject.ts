/**
 * `rapt generate <src> bcobject <table>` (decision D168, step 3): the business configuration
 * maintenance object of a table of codes and the RAP business object that maintains it, as the
 * wizard *Generate ABAP Repository Objects → Business Configuration Management → Maintenance
 * Object* of ADT writes them with the transport selection *No Transport* (SAP Help, *Generating a
 * Business Configuration Maintenance Object with the Generate ABAP Repository Objects Wizard*):
 * the view of the table and its singleton root over I_Language, their projections and metadata
 * extensions, the behavior definitions (managed, draft, the root `with unmanaged save`), the
 * behavior pool (instance features, the global authorization of `S_TABU_NAM`), the service
 * definition and binding, and the maintenance object (`<table>.smbc.json`). A text table of the
 * table (step 3b: a language key and a foreign key `#TEXT_KEY` to the table) is taken as the wizard
 * takes it: a text entity, child of the entity of the codes, and the text in the logon language.
 * A project of Open RAP Runtime serves one service: when the project already has one with a UI
 * binding, the entities are exposed in it and the maintenance object names its binding, instead of
 * a service and binding of their own.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ColumnModel, TableModel } from "@open-rap/model";
import { AUTHORIZATIONS_FILE } from "../ir/authorizations.js";
import type { SourceFile } from "../input/project.js";
import { parseTableSource } from "../ddic/table-source.js";
import { readTablXml } from "../ddic/xml.js";
import { srvbXml } from "./abapgit.js";
import { elementName } from "./generate.js";

export interface BcObjectNames {
  table: string;
  entity: string;
  view: string;
  singleton: string;
  projection: string;
  singletonProjection: string;
  pool: string;
  draftTable: string;
  singletonDraftTable: string;
  service: string;
  binding: string;
  object: string;
}

/** The names of the objects, from the table: `zbx_status` → ZBX_I_Status, ZBX_I_Status_S, ZBX_C_Status… */
export function bcObjectNames(table: string): BcObjectNames | { error: string } {
  const lower = table.toLowerCase();
  const separator = lower.indexOf("_");
  const prefix = separator > 0 ? lower.slice(0, separator).toUpperCase() : lower.charAt(0).toUpperCase();
  const rest = separator > 0 ? lower.slice(separator + 1) : lower.slice(1);
  if (!/^[ZY]/.test(prefix) || rest === "") {
    return { error: `${table}: the table is in the customer namespace (Z…, Y…) and named <prefix>_<name>, e.g. zbx_status` };
  }
  const entity = elementName(rest);
  const short = prefix.replace(/^[ZY]/, "");
  const names: BcObjectNames = {
    table: lower,
    entity,
    view: `${prefix}_I_${entity}`,
    singleton: `${prefix}_I_${entity}_S`,
    projection: `${prefix}_C_${entity}`,
    singletonProjection: `${prefix}_C_${entity}_S`,
    pool: `${prefix.charAt(0)}BP_${short === "" ? "" : `${short}_`}I_${rest}_S`.toUpperCase(),
    draftTable: `${prefix}_d_${rest}`.toLowerCase(),
    singletonDraftTable: `${prefix}_d_${rest}_s`.toLowerCase(),
    service: `${prefix}_UI_${rest}`.toUpperCase(),
    binding: `${prefix}_UI_${rest}_O4`.toUpperCase(),
    object: lower.toUpperCase(),
  };
  for (const name of [names.view, names.singleton, names.projection, names.singletonProjection, names.pool, names.service, names.binding]) {
    if (name.length > 30) return { error: `${name}: an object name has at most 30 characters, use a shorter table name` };
  }
  for (const name of [names.draftTable, names.singletonDraftTable]) {
    if (name.length > 16) return { error: `${name}: the draft table would have more than 16 characters, use a shorter table name` };
  }
  return names;
}

/** What the wizard reads of the table: its delivery class and the columns of its change times. */
interface TableInfo {
  deliveryClass: string | undefined;
  lastChangedAt: string | undefined;
  localLastChangedAt: string | undefined;
}

/** The delivery class and the columns typed with the RAP reuse data elements, from the source of the table. */
function tableInfo(file: SourceFile): TableInfo {
  const content = file.content;
  if (file.extension === "xml") {
    const fields = [...content.matchAll(/<DD03P>([\s\S]*?)<\/DD03P>/g)].map((m) => m[1] ?? "");
    const typed = (element: string): string | undefined =>
      fields
        .find((f) => new RegExp(`<ROLLNAME>${element}</ROLLNAME>`, "i").test(f))
        ?.match(/<FIELDNAME>([^<]+)<\/FIELDNAME>/)?.[1]
        ?.toLowerCase();
    return { deliveryClass: /<CONTFLAG>([^<]*)<\/CONTFLAG>/.exec(content)?.[1], lastChangedAt: typed("ABP_LASTCHANGE_TSTMPL"), localLastChangedAt: typed("ABP_LOCINST_LASTCHANGE_TSTMPL") };
  }
  const typed = (element: string): string | undefined => new RegExp(`^\\s*(?:key\\s+)?(\\w+)\\s*:\\s*${element}\\b`, "im").exec(content)?.[1]?.toLowerCase();
  return { deliveryClass: /@AbapCatalog\.deliveryClass\s*:\s*#(\w+)/i.exec(content)?.[1], lastChangedAt: typed("abp_lastchange_tstmpl"), localLastChangedAt: typed("abp_locinst_lastchange_tstmpl") };
}

const label = (text: string): string => text.replace(/'/g, "''").slice(0, 60);

/** D168: the foreign keys of a table: the field, the check table, the key type, the pairs (check field = field). */
interface ForeignKey {
  field: string;
  checkTable: string;
  keyType: string | undefined;
  pairs: Array<{ checkField: string; field?: string }>;
}

function foreignKeys(file: SourceFile): ForeignKey[] {
  if (file.extension === "xml") {
    return (readTablXml(file.content)?.foreignKeys ?? []).map((k) => ({
      field: k.fieldName.toLowerCase(),
      checkTable: k.checkTable.toLowerCase(),
      keyType: k.keyType,
      pairs: k.fields.map((p) => ({ checkField: p.checkField.toLowerCase(), ...(p.field === undefined ? {} : { field: p.field.toLowerCase() }) })),
    }));
  }
  return (parseTableSource(file.content).table?.fields ?? []).flatMap((f) =>
    f.foreignKey === undefined
      ? []
      : [
          {
            field: f.name.toLowerCase(),
            checkTable: f.foreignKey.checkTable.toLowerCase(),
            keyType: f.foreignKey.keyType,
            pairs: f.foreignKey.fields.map((p) => ({ checkField: p.checkField.toLowerCase(), ...(p.field === undefined ? {} : { field: p.field.toLowerCase() }) })),
          },
        ],
  );
}

/** A text table of the table: its model, its file and the column of its language. */
export interface TextTable {
  table: TableModel;
  file: SourceFile;
}

/**
 * D168: the text tables of a table, among the tables of the project: a foreign key of type
 * `#TEXT_KEY` (DD08V-FRKART TEXT) whose check table is the table, as the wizard adds them.
 */
export function textTablesOf(table: string, tables: Array<{ file: SourceFile; table: TableModel | undefined }>): TextTable[] {
  return tables
    .filter((t): t is { file: SourceFile; table: TableModel } => t.table !== undefined && t.table.name !== table.toLowerCase())
    .filter((t) => foreignKeys(t.file).some((k) => k.keyType === "TEXT" && k.checkTable === table.toLowerCase()))
    .sort((a, b) => a.table.name.localeCompare(b.table.name));
}

/** The requirements of the wizard on a text table; the language column, or an error. */
function checkTextTable(base: TableModel, text: TextTable): { language: string } | { error: string } {
  const info = tableInfo(text.file);
  if (!text.table.columns.some((c) => c.client && c.key)) return { error: `${text.table.name}: the text table has no client key field, which the wizard needs` };
  if ((info.deliveryClass ?? "").toUpperCase() !== "C") return { error: `${text.table.name}: the delivery class of the text table is ${info.deliveryClass ?? "not given"}, the wizard needs C (customizing)` };
  const language = text.table.columns.find((c) => c.key && c.type.kind === "lang");
  if (language === undefined) return { error: `${text.table.name}: the text table has no language key field of type abap.lang` };
  // the foreign key #TEXT_KEY matches the primary key of the table
  const key = foreignKeys(text.file).find((k) => k.keyType === "TEXT" && k.checkTable === base.name);
  const baseKeys = base.columns.filter((c) => c.key && !c.client).map((c) => c.name);
  const textKeys = text.table.columns.filter((c) => c.key && !c.client && c !== language).map((c) => c.name);
  const mapped = new Map((key?.pairs ?? []).filter((p) => p.field !== undefined).map((p) => [p.checkField, p.field as string]));
  if (baseKeys.some((k) => !textKeys.includes(mapped.get(k) ?? k)) || textKeys.length !== baseKeys.length) {
    return { error: `${text.table.name}: the foreign key #TEXT_KEY of the text table does not match the key of ${base.name} (${baseKeys.join(", ")})` };
  }
  return { language: language.name };
}

/** The service of the application, with a UI binding, in which the configuration is exposed. */
export interface ApplicationService {
  service: string;
  binding: string;
  version: string;
  /** The entity sets it exposes already, and their entities. */
  entitySets: Array<{ set: string; entity: string }>;
}

/** The entity sets of a service definition: the aliases of its `expose` statements, else the entities. */
export function exposedEntitySets(source: string): Array<{ set: string; entity: string }> {
  return [...source.replace(/\/\/.*$/gm, "").matchAll(/\bexpose\s+([\w/]+)(?:\s+as\s+([\w/]+))?\s*;/gi)].map((m) => ({ set: m[2] ?? m[1] ?? "", entity: m[1] ?? "" }));
}

/** The source of a service definition with more `expose` statements, before its closing brace. */
export function exposeInService(source: string, exposes: string[]): string {
  const end = source.lastIndexOf("}");
  if (end < 0) return source;
  const before = source.slice(0, end).replace(/\s*$/, "");
  return `${before}\n${exposes.map((e) => `  ${e}`).join("\n")}\n${source.slice(end)}`;
}

/** The business configuration of a table: the new files (file name → content) and the `expose` statements of its service; an error when the table does not qualify. */
export function bcObjectFiles(
  table: TableModel,
  file: SourceFile,
  description: string | undefined,
  textTable?: TextTable,
  application?: ApplicationService,
): { files: Array<[string, string]>; exposes: string[] } | { error: string } {
  const names = bcObjectNames(table.name);
  if ("error" in names) return names;
  const info = tableInfo(file);
  // the requirements of the wizard
  if (!table.columns.some((c) => c.client && c.key)) {
    return { error: `${table.name}: the table has no client key field, which the wizard needs` };
  }
  if ((info.deliveryClass ?? "").toUpperCase() !== "C") {
    return { error: `${table.name}: the delivery class is ${info.deliveryClass ?? "not given"}, the wizard needs C (customizing)` };
  }
  if (info.lastChangedAt === undefined) {
    return { error: `${table.name}: no field of the data element ABP_LASTCHANGE_TSTMPL (last_changed_at), which the wizard needs for the total ETag` };
  }
  const columns = table.columns.filter((c) => !c.client);
  const keys = columns.filter((c) => c.key);
  if (keys.length === 0) {
    return { error: `${table.name}: the table has no key field besides the client` };
  }
  const e = names.entity;
  const all = `${e}All`;
  const text = description ?? (table.description !== undefined && table.description !== "" ? table.description : e);
  const element = (c: ColumnModel): string => elementName(c.name);
  const lastChanged = elementName(info.lastChangedAt);
  const local = info.localLastChangedAt === undefined ? undefined : elementName(info.localLastChangedAt);
  const admin = new Set([info.lastChangedAt, info.localLastChangedAt].filter((c): c is string => c !== undefined));
  const shown = columns.filter((c) => !admin.has(c.name));
  const width = Math.max(...columns.map((c) => c.name.length));

  // D168 (step 3b): the text table, a child of the entity of the codes
  const texts = textTable === undefined ? undefined : textEntity(names, table, textTable, text);
  if (texts !== undefined && "error" in texts) return texts;

  const viewSource = `@EndUserText.label: '${label(text)}'
@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ${names.view}
  as select from ${table.name}
  association to parent ${names.singleton} as _${all} on $projection.SingletonID = _${all}.SingletonID
${texts === undefined ? "" : `  composition [0..*] of ${texts.view} as _${texts.alias}\n`}{
${columns
  .map((c) => {
    const semantics = c.name === info.lastChangedAt ? "      @Semantics.systemDateTime.lastChangedAt: true\n" : c.name === info.localLastChangedAt ? "      @Semantics.systemDateTime.localInstanceLastChangedAt: true\n" : "";
    return `${semantics}  ${c.key ? "key " : "    "}${c.name.padEnd(width)} as ${element(c)},`;
  })
  .join("\n")}
      1 as SingletonID,
      _${all}${texts === undefined ? "" : `,\n      _${texts.alias}`}
}
`;

  const singletonSource = `@EndUserText.label: '${label(`${text} Singleton`)}'
@AccessControl.authorizationCheck: #NOT_REQUIRED
define root view entity ${names.singleton}
  as select from I_Language
    left outer join ${table.name} on 0 = 0
  composition [0..*] of ${names.view} as _${e}
{
  key 1 as SingletonID,
      max( ${table.name}.${info.lastChangedAt} ) as LastChangedAtMax,
      _${e}
}
where
  I_Language.Language = $session.system_language
`;

  const projectionSource = `@EndUserText.label: '${label(`Maintain ${text}`)}'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@Metadata.allowExtensions: true
define view entity ${names.projection}
  as projection on ${names.view}
{
${columns.map((c) => `  ${c.key ? "key " : "    "}${element(c)},`).join("\n")}
${texts?.localized === undefined ? "" : `      _${texts.alias}.${texts.text} : localized,\n`}      SingletonID,
      _${all} : redirected to parent ${names.singletonProjection}${texts === undefined ? "" : `,\n      _${texts.alias} : redirected to composition child ${texts.projection}`}
}
`;

  const singletonProjectionSource = `@EndUserText.label: '${label(`Maintain ${text} Singleton`)}'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@Metadata.allowExtensions: true
@ObjectModel.semanticKey: [ 'SingletonID' ]
define root view entity ${names.singletonProjection}
  provider contract transactional_query
  as projection on ${names.singleton}
{
  key SingletonID,
      LastChangedAtMax,
      _${e} : redirected to composition child ${names.projection}
}
`;

  const singletonMetadata = `@Metadata.layer: #CUSTOMER
@UI: {
  headerInfo: {
    typeName: '${label(text)}',
    typeNamePlural: '${label(text)}',
    title: { type: #STANDARD, label: '${label(text)}', value: 'SingletonID' }
  }
}
annotate entity ${names.singletonProjection} with
{
  @UI.facet: [ {
    id: '${names.view}',
    purpose: #STANDARD,
    type: #LINEITEM_REFERENCE,
    label: '${label(text)}',
    position: 1,
    targetElement: '_${e}'
  } ]
  @UI.lineItem: [ { position: 1 } ]
  SingletonID;

  @UI.hidden: true
  LastChangedAtMax;
}
`;

  const metadata = `@Metadata.layer: #CUSTOMER
@UI: {
  headerInfo: {
    typeName: '${label(text)}',
    typeNamePlural: '${label(text)}',
    title: { type: #STANDARD, value: '${element(keys[0] as ColumnModel)}' }
  }
}
annotate entity ${names.projection} with
{
  @UI.facet: [ { id: '${names.view}', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: '${label(text)}', position: 1 }${
    texts === undefined ? "" : `,\n               { id: '${texts.view}', purpose: #STANDARD, type: #LINEITEM_REFERENCE, label: 'Texts', position: 2, targetElement: '_${texts.alias}' }`
  } ]
${shown
  .map((c, i) => `  @UI.identification: [ { position: ${(i + 1) * 10} } ]
  @UI.lineItem: [ { position: ${(i + 1) * 10} } ]
  ${element(c)};`)
  .join("\n\n")}
${texts?.localized === undefined ? "" : `\n  @UI.lineItem: [ { position: ${(shown.length + 1) * 10} } ]\n  ${texts.text};\n`}${[...admin].map((c) => `\n  @UI.hidden: true\n  ${elementName(c)};`).join("\n")}
}
`;

  const readonly = ["SingletonID", lastChanged, ...(local === undefined ? [] : [local])];
  const bdef = `managed with additional save implementation in class ${names.pool} unique;
strict;
with draft;

define behavior for ${names.singleton} alias ${all}
draft table ${names.singletonDraftTable}
with unmanaged save
lock master total etag LastChangedAtMax
authorization master ( global )
{
  field ( readonly ) SingletonID;
  field ( notrigger ) SingletonID, LastChangedAtMax;

  update;
  internal create;
  internal delete;

  draft action ( features : instance ) Edit;
  draft action Activate optimized;
  draft action Discard;
  draft action Resume;
  draft determine action Prepare;

  association _${e} { create ( features : instance ); with draft; }
}

define behavior for ${names.view} alias ${e}
persistent table ${table.name}
draft table ${names.draftTable}
${local === undefined ? "" : `etag master ${local}\n`}lock dependent by _${all}
authorization dependent by _${all}
{
  field ( mandatory : create, readonly : update ) ${keys.map(element).join(", ")};
  field ( readonly ) ${readonly.join(", ")};
  field ( notrigger ) ${readonly.join(", ")};

  update;
  delete;

  mapping for ${table.name}
  {
${columns.map((c) => `    ${element(c)} = ${c.name};`).join("\n")}
  }

  association _${all} { with draft; }${texts === undefined ? "" : `\n  association _${texts.alias} { create; with draft; }`}
}
${texts === undefined ? "" : `\n${texts.bdef}`}`;

  const projectionBdef = `projection;
strict;
use draft;

define behavior for ${names.singletonProjection} alias ${all}
{
  use update;

  use action Edit;
  use action Activate;
  use action Discard;
  use action Resume;
  use action Prepare;

  use association _${e} { create; with draft; }
}

define behavior for ${names.projection} alias ${e}
{
  use update;
  use delete;

  use association _${all} { with draft; }${texts === undefined ? "" : `\n  use association _${texts.alias} { create; with draft; }`}
}
${texts === undefined ? "" : `\n${texts.projectionBdef}`}`;

  const pool = `CLASS ${names.pool.toLowerCase()} DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF ${names.singleton.toLowerCase()}.
ENDCLASS.

CLASS ${names.pool.toLowerCase()} IMPLEMENTATION.
ENDCLASS.
`;

  const handler = all.toLowerCase();
  const locals = `CLASS lhc_${handler} DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_instance_features FOR INSTANCE FEATURES
      IMPORTING keys REQUEST requested_features FOR ${all} RESULT result.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR ${all} RESULT result.
ENDCLASS.

CLASS lhc_${handler} IMPLEMENTATION.
  METHOD get_instance_features.
    result = VALUE #( FOR key IN keys ( %tky = key-%tky
                                        %action-Edit = if_abap_behv=>fc-o-enabled
                                        %assoc-_${e} = if_abap_behv=>fc-o-enabled ) ).
  ENDMETHOD.

  METHOD get_global_authorizations.
    " as the generated business configurations: a change of the table, S_TABU_NAM on its view
    AUTHORITY-CHECK OBJECT 'S_TABU_NAM' ID 'ACTVT' FIELD '02' ID 'TABLE' FIELD '${names.view.toUpperCase()}'.
    DATA(is_authorized) = COND #( WHEN sy-subrc = 0 THEN if_abap_behv=>auth-allowed ELSE if_abap_behv=>auth-unauthorized ).
    result-%update = is_authorized.
    result-%action-Edit = is_authorized.
  ENDMETHOD.
ENDCLASS.

CLASS lsc_${names.singleton.toLowerCase()} DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS save_modified REDEFINITION.
ENDCLASS.

CLASS lsc_${names.singleton.toLowerCase()} IMPLEMENTATION.
  METHOD save_modified.
    " the singleton has no table; the entries are saved by the managed runtime (No Transport:
    " no transport request is recorded)
  ENDMETHOD.
ENDCLASS.
`;

  const exposes = [`expose ${names.singletonProjection} as ${all};`, `expose ${names.projection} as ${e};`, ...(texts === undefined ? [] : [`expose ${texts.projection} as ${texts.alias};`])];
  // the service of the application: its entity sets keep their names
  const ours = [
    [all, names.singletonProjection],
    [e, names.projection],
    ...(texts === undefined ? [] : [[texts.alias, texts.projection]]),
  ];
  const clash = ours
    .filter(([set, entity]) => (application?.entitySets ?? []).some((s) => s.set.toUpperCase() === set?.toUpperCase() && s.entity.toUpperCase() !== entity?.toUpperCase()))
    .map(([set]) => set);
  if (application !== undefined && clash.length > 0) {
    return { error: `${application.service} already exposes an entity set ${clash.join(", ")}: rename it in the service definition (expose … as ${clash[0]}VH), the configuration exposes ${all} and ${e}` };
  }
  const service = `@EndUserText.label: '${label(`Maintain ${text}`)}'
define service ${names.service} {
${exposes.map((x) => `  ${x}`).join("\n")}
}
`;
  const target = application ?? { service: names.service, binding: names.binding, version: "0001" };

  const smbc = `${JSON.stringify(
    {
      formatVersion: "1",
      header: { description: text.slice(0, 50), originalLanguage: "en" },
      serviceConfiguration: { serviceBinding: target.binding, serviceName: target.service, serviceVersion: target.version, rootEntitySet: all, name: text.slice(0, 50), skipRootEntity: true },
    },
    null,
    2,
  )}\n`;

  const files: Array<[string, string]> = [
    [`${names.view.toLowerCase()}.ddls.asddls`, viewSource],
    [`${names.singleton.toLowerCase()}.ddls.asddls`, singletonSource],
    [`${names.projection.toLowerCase()}.ddls.asddls`, projectionSource],
    [`${names.singletonProjection.toLowerCase()}.ddls.asddls`, singletonProjectionSource],
    [`${names.projection.toLowerCase()}.ddlx.asddlxs`, metadata],
    [`${names.singletonProjection.toLowerCase()}.ddlx.asddlxs`, singletonMetadata],
    [`${names.singleton.toLowerCase()}.bdef.asbdef`, bdef],
    [`${names.singletonProjection.toLowerCase()}.bdef.asbdef`, projectionBdef],
    [`${names.pool.toLowerCase()}.clas.abap`, pool],
    [`${names.pool.toLowerCase()}.clas.locals_imp.abap`, locals],
    ...(application !== undefined
      ? []
      : ([
          [`${names.service.toLowerCase()}.srvd.srvdsrv`, service],
          [`${names.binding.toLowerCase()}.srvb.xml`, srvbXml({ name: names.binding, service: names.service, description: `${text} (OData V4, UI)`.slice(0, 60), webApi: false })],
        ] as Array<[string, string]>)),
    [`${names.object.toLowerCase()}.smbc.json`, smbc],
    ...(texts === undefined ? [] : texts.files),
  ];
  return { files, exposes: application === undefined ? [] : exposes };
}

/** D168 (step 3b): the objects of the text entity: names, BDEF parts, files. */
function textEntity(
  names: BcObjectNames,
  base: TableModel,
  textTable: TextTable,
  description: string,
): { view: string; projection: string; alias: string; text: string; localized: string | undefined; bdef: string; projectionBdef: string; files: Array<[string, string]> } | { error: string } {
  const checked = checkTextTable(base, textTable);
  if ("error" in checked) return checked;
  const table = textTable.table;
  const info = tableInfo(textTable.file);
  const prefix = names.view.slice(0, names.view.indexOf("_I_"));
  const rest = table.name.slice(table.name.indexOf("_") + 1);
  const alias = `${names.entity}Text`;
  const view = `${prefix}_I_${alias}`;
  const projection = `${prefix}_C_${alias}`;
  const draftTable = `${prefix}_d_${rest}`.toLowerCase();
  if (view.length > 30 || projection.length > 30) return { error: `${view}: an object name has at most 30 characters, use a shorter table name` };
  if (draftTable.length > 16) return { error: `${draftTable}: the draft table of the texts would have more than 16 characters, use a shorter name for the text table` };
  const all = `${names.entity}All`;
  const element = (c: ColumnModel): string => elementName(c.name);
  const columns = table.columns.filter((c) => !c.client);
  const language = columns.find((c) => c.name === checked.language) as ColumnModel;
  const parentKeys = columns.filter((c) => c.key && c !== language);
  const local = info.localLastChangedAt;
  const textColumn = columns.find((c) => !c.key && c.name !== local && c.name !== info.lastChangedAt && (c.type.kind === "char" || c.type.kind === "string" || c.type.kind === "sstring"));
  if (textColumn === undefined) return { error: `${table.name}: the text table has no text field (a character field besides the keys)` };
  const textName = element(textColumn);
  const baseKeys = base.columns.filter((c) => c.key && !c.client);
  const width = Math.max(...columns.map((c) => c.name.length));
  const languageName = element(language);
  const localName = local === undefined ? undefined : elementName(local);
  const labelText = `${description} Text`;

  const viewSource = `@EndUserText.label: '${label(labelText)}'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@ObjectModel.dataCategory: #TEXT
define view entity ${view}
  as select from ${table.name}
  association [1..1] to ${names.singleton} as _${all} on $projection.SingletonID = _${all}.SingletonID
  association to parent ${names.view} as _${names.entity} on ${parentKeys.map((c, i) => `$projection.${element(c)} = _${names.entity}.${elementName((baseKeys[i] as ColumnModel).name)}`).join(" and ")}
  association [0..*] to I_LanguageText as _LanguageText on $projection.${languageName} = _LanguageText.LanguageCode
{
${columns
  .map((c) => {
    const semantics =
      c === language ? "      @Semantics.language: true\n" : c === textColumn ? "      @Semantics.text: true\n" : c.name === local ? "      @Semantics.systemDateTime.localInstanceLastChangedAt: true\n" : "";
    return `${semantics}  ${c.key ? "key " : "    "}${c.name.padEnd(width)} as ${element(c)},`;
  })
  .join("\n")}
      1 as SingletonID,
      _${all},
      _${names.entity},
      _LanguageText
}
`;

  const projectionSource = `@EndUserText.label: '${label(`Maintain ${labelText}`)}'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@Metadata.allowExtensions: true
define view entity ${projection}
  as projection on ${view}
{
${columns
  .map((c) =>
    c === language
      ? `      @ObjectModel.text.element: [ 'LanguageName' ]
      @Consumption.valueHelpDefinition: [ { entity: { name: 'I_Language', element: 'Language' } } ]
  key ${element(c)},`
      : `  ${c.key ? "key " : "    "}${element(c)},`,
  )
  .join("\n")}
      SingletonID,
      _LanguageText.LanguageName : localized,
      _${names.entity} : redirected to parent ${names.projection},
      _${all} : redirected to ${names.singletonProjection}
}
`;

  const shown = columns.filter((c) => !parentKeys.includes(c) && c.name !== local);
  const metadata = `@Metadata.layer: #CUSTOMER
@UI: {
  headerInfo: {
    typeName: '${label(labelText)}',
    typeNamePlural: '${label(`${description} Texts`)}',
    title: { type: #STANDARD, value: '${textName}' }
  }
}
annotate entity ${projection} with
{
  @UI.facet: [ { id: '${view}', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: '${label(labelText)}', position: 1 } ]
${shown
  .map((c, i) => `  @UI.identification: [ { position: ${(i + 1) * 10} } ]
  @UI.lineItem: [ { position: ${(i + 1) * 10} } ]
  ${element(c)};`)
  .join("\n\n")}
${parentKeys.map((c) => `\n  @UI.hidden: true\n  ${element(c)};`).join("\n")}${localName === undefined ? "" : `\n\n  @UI.hidden: true\n  ${localName};`}
}
`;

  const readonly = [...parentKeys.map(element), "SingletonID", ...(localName === undefined ? [] : [localName])];
  const bdef = `define behavior for ${view} alias ${alias}
persistent table ${table.name}
draft table ${draftTable}
${localName === undefined ? "" : `etag master ${localName}\n`}lock dependent by _${all}
authorization dependent by _${all}
{
  field ( mandatory : create, readonly : update ) ${languageName};
  field ( readonly ) ${readonly.join(", ")};
  field ( notrigger ) ${["SingletonID", ...(localName === undefined ? [] : [localName])].join(", ")};

  update;
  delete;

  mapping for ${table.name}
  {
${columns.map((c) => `    ${element(c)} = ${c.name};`).join("\n")}
  }

  association _${all} { with draft; }
  association _${names.entity} { with draft; }
}
`;

  const projectionBdef = `define behavior for ${projection} alias ${alias}
{
  use update;
  use delete;

  use association _${all} { with draft; }
  use association _${names.entity} { with draft; }
}
`;

  return {
    view,
    projection,
    alias,
    text: textName,
    // the text in the logon language beside the codes, unless the codes have an element of that name
    localized: base.columns.some((c) => elementName(c.name).toUpperCase() === textName.toUpperCase()) ? undefined : textName,
    bdef,
    projectionBdef,
    files: [
      [`${view.toLowerCase()}.ddls.asddls`, viewSource],
      [`${projection.toLowerCase()}.ddls.asddls`, projectionSource],
      [`${projection.toLowerCase()}.ddlx.asddlxs`, metadata],
    ],
  };
}

/**
 * Declares the authorization object S_TABU_NAM of SAP (fields ACTVT and TABLE) in
 * rapt/authorizations.json, which the roles then grant (`TABLE`: the view of the table); true when
 * the file was written. The roles of the file are kept as they are.
 */
export function declareTableAuthorizationObject(root: string): boolean {
  const file = path.join(root, AUTHORIZATIONS_FILE);
  let json: Record<string, unknown> = { objects: {}, roles: {} };
  if (existsSync(file)) {
    try {
      json = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    } catch {
      return false; // rapt check says what is wrong with it
    }
  }
  const objects = (json["objects"] ?? {}) as Record<string, unknown>;
  if (Object.keys(objects).some((o) => o.toUpperCase() === "S_TABU_NAM")) return false;
  json = { ...json, objects: { ...objects, S_TABU_NAM: { fields: ["ACTVT", "TABLE"], activities: ["02", "03"] } }, ...(json["roles"] === undefined ? { roles: {} } : {}) };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  return true;
}
