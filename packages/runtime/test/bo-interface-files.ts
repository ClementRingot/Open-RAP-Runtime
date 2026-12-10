/**
 * The BO interface of the Travel fixture (decision D160): two views and their BDEF; and a
 * workspace of two applications on it (core, which releases it, and agency, which uses it).
 */

import { generateApplication, loadProject, newBusinessObject, writeFiles } from "@open-rap/compiler";
import type { Model } from "@open-rap/model";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { edit, FIXTURE_DIR, variantChanges } from "./helpers.js";

const xml = (type: string, body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_${type}" serializer_version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n${body}\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
const ddls = (name: string, label: string): string => xml("DDLS", `   <DDLS>\n    <DDLNAME>${name}</DDLNAME>\n    <DDLANGUAGE>E</DDLANGUAGE>\n    <DDTEXT>${label}</DDTEXT>\n    <SOURCE_TYPE>P</SOURCE_TYPE>\n   </DDLS>`);

export const INTERFACE_FILES: Record<string, string> = {
  "zrt_i_travel_tp.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travel (BO interface)'
define root view entity ZRT_I_Travel_TP
  provider contract transactional_interface
  as projection on ZRT_R_Travel
{
  key TravelUUID,
      TravelID,
      BeginDate,
      EndDate,
      BookingFee,
      TotalPrice,
      CurrencyCode,
      Description,
      LocalLastChangedAt,
      _Booking : redirected to composition child ZRT_I_Booking_TP
}
`,
  "zrt_i_travel_tp.ddls.xml": ddls("ZRT_I_TRAVEL_TP", "Travel (BO interface)"),
  "zrt_i_booking_tp.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Booking (BO interface)'
define view entity ZRT_I_Booking_TP
  as projection on ZRT_R_Booking
{
  key BookingUUID,
      TravelUUID,
      BookingID,
      FlightPrice,
      CurrencyCode,
      _Travel : redirected to parent ZRT_I_Travel_TP
}
`,
  "zrt_i_booking_tp.ddls.xml": ddls("ZRT_I_BOOKING_TP", "Booking (BO interface)"),
  "zrt_i_travel_tp.bdef.asbdef": `interface;

define behavior for ZRT_I_Travel_TP alias Travel
{
  use update;
  use action deductDiscount;
  use association _Booking;
}

define behavior for ZRT_I_Booking_TP alias Booking
{
  use update;
  use association _Travel;
}
`,
  "zrt_i_travel_tp.bdef.xml": xml("BDEF", "   <BDEF>\n    <NAME>ZRT_I_TRAVEL_TP</NAME>\n    <TYPE>BDEF/BDO</TYPE>\n    <DESCRIPTION>Travel (BO interface)</DESCRIPTION>\n    <DESCRIPTION_TEXT_LIMIT>60</DESCRIPTION_TEXT_LIMIT>\n    <LANGUAGE>EN</LANGUAGE>\n   </BDEF>"),
};


/** The OData service of the notes of the agency. */
export const NOTES = "/sap/opu/odata4/sap/zag_ui_note_o4/srvd/sap/zag_ui_note/0001/";

export interface InterfaceWorkspace {
  /** The schema script of core. */
  coreSchema: string;
  /** The agency, built with its ABAP transpiled. */
  agency: { model: Model; metadata: string; schema: string; abapDir: string };
  remove: () => void;
}

/**
 * Two applications of a workspace (D160): core, the Travel fixture (its draft variant with
 * `draft`, the variants of fixtures/variants.json with `variants`) and its BO interface, released; agency, notes on travels (rapt new), whose determination
 * on create runs `abap` after reading its instances (`instances`, with NoteID and Description).
 */
export async function interfaceWorkspace(name: string, abap: string, options: { draft?: boolean; variants?: string[]; core?: Record<string, string | ((content: string) => string)> } = {}): Promise<InterfaceWorkspace> {
  const root = mkdtempSync(path.join(tmpdir(), `rapt-${name}-`));
  const core = path.join(root, "core");
  cpSync(FIXTURE_DIR, core, { recursive: true });
  // the draft variant, the interface, then the changes of the test
  for (const changes of [options.draft === true ? variantChanges("draft") : {}, ...(options.variants ?? []).map((v) => variantChanges(v)), INTERFACE_FILES, options.core ?? {}]) {
    for (const [file, change] of Object.entries(changes)) {
      const target = path.join(core, "src", file);
      writeFileSync(target, typeof change === "function" ? change(readFileSync(target, "utf8")) : change);
    }
  }
  writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"] }));
  const built = await generateApplication(loadProject(core), { scaffold: false, transpile: false });
  if (built.model === undefined || built.diagnostics.hasErrors()) {
    throw new Error(`core does not build: ${JSON.stringify(built.diagnostics.errors())}`);
  }
  const coreSchema = built.files.find((f) => f.path === "db/schema.sql")?.content ?? "";

  const agencyDir = path.join(root, "agency");
  const result = newBusinessObject(agencyDir, "Note", { prefix: "ZAG" });
  if (result.error !== undefined) {
    throw new Error(result.error);
  }
  mkdirSync(path.join(agencyDir, "rapt"), { recursive: true });
  writeFileSync(path.join(agencyDir, "rapt", "config.json"), JSON.stringify({ components: [{ name: "core", source: "../core" }] }));
  const pool = path.join(agencyDir, "src", "zbp_ag_r_note.clas.locals_imp.abap");
  const from = "    DELETE instances WHERE Status IS NOT INITIAL.";
  writeFileSync(
    pool,
    edit(readFileSync(pool, "utf8"), [
      ["FIELDS ( Status ) WITH CORRESPONDING #( keys )", "FIELDS ( Status NoteID Description ) WITH CORRESPONDING #( keys )"],
      [from, `${abap}\n\n${from}`],
    ]),
  );
  const agency = await generateApplication(loadProject(agencyDir), { scaffold: false });
  if (agency.model === undefined || agency.diagnostics.hasErrors()) {
    throw new Error(`agency does not build: ${JSON.stringify(agency.diagnostics.errors())}`);
  }
  // under test/.generated, so that the generated modules resolve @abaplint/runtime
  const out = fileURLToPath(new URL(`./.generated/${name}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`, import.meta.url));
  mkdirSync(out, { recursive: true });
  writeFiles(out, agency.files);
  const file = (path: string): string => agency.files.find((f) => f.path === path)?.content ?? "";
  return {
    coreSchema,
    agency: { model: agency.model, metadata: file("odata/metadata.xml"), schema: file("db/schema.sql"), abapDir: path.join(out, "abap") },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
