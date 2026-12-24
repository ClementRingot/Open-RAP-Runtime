/**
 * Software components of a workspace (D159): a project declares the components it reads in its
 * rapt/config.json; their views, tables and types are loaded read-only, its CDS views are resolved
 * against them, only what a component releases may be used (CMP001, step 1), and its views read
 * the released views of the component in the schema of the component (step 2).
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAbapGitFiles } from "../src/authoring/abapgit.js";
import { newBusinessObject } from "../src/authoring/new.js";
import { generateApplication } from "../src/build.js";
import { main } from "../src/cli.js";
import { Diagnostics } from "../src/diagnostics.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { launchpadComponents } from "../src/launchpad/components.js";
import { LaunchpadDevSession, type LaunchpadDevEvent } from "../src/launchpad/dev.js";

const TRAVEL = fileURLToPath(new URL("../../../fixtures/travel", import.meta.url));
const workspaces: string[] = [];

afterEach(() => {
  for (const dir of workspaces.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const VIEW = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travels for the stocks'
define view entity ZST_I_TravelStock
  as select from ZRT_R_Travel
{
  key TravelUUID,
      TravelID,
      // ZRT_TRAVEL in a comment is not a use
      Description
}
`;

const VIEW_XML = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DDLS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DDLS>
    <DDLNAME>ZST_I_TRAVELSTOCK</DDLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <DDTEXT>Travels for the stocks</DDTEXT>
    <SOURCE_TYPE>W</SOURCE_TYPE>
   </DDLS>
  </asx:values>
 </asx:abap>
</abapGit>
`;

/** A workspace: core (the Travel fixture, releasing `released`), stocks (a BO with a view on core, exposed). */
function workspace(released: string[] | undefined, components: unknown = [{ name: "core", source: "../core" }]): { core: string; stocks: string } {
  const root = mkdtempSync(path.join(tmpdir(), "rapt-components-"));
  workspaces.push(root);
  const core = path.join(root, "core");
  cpSync(TRAVEL, core, { recursive: true });
  if (released !== undefined) {
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released }));
  }
  const stocks = path.join(root, "stocks");
  mkdirSync(stocks);
  expect(newBusinessObject(stocks, "Stock", { prefix: "ZST" }).error).toBeUndefined();
  mkdirSync(path.join(stocks, "rapt"), { recursive: true });
  writeFileSync(path.join(stocks, "rapt", "config.json"), JSON.stringify({ components }));
  writeFileSync(path.join(stocks, "src", "zst_i_travelstock.ddls.asddls"), VIEW);
  writeFileSync(path.join(stocks, "src", "zst_i_travelstock.ddls.xml"), VIEW_XML);
  writeFileSync(path.join(stocks, "src", "zst_ui_stock.srvd.srvdsrv"), "@EndUserText.label: 'Stock service'\ndefine service ZST_UI_STOCK {\n  expose ZST_C_Stock as Stock;\n  expose ZST_I_TravelStock as TravelStock;\n}\n");
  return { core, stocks };
}

const codes = (items: Array<{ code: string; severity: string }>, prefix = "CMP"): string[] => items.filter((d) => d.code.startsWith(prefix)).map((d) => `${d.severity} ${d.code}`);

/** An API state as abapGit writes it (object APIS, structure ARS_S_API_ABAPGIT of SAP), one row per contract. */
function apiState(header: string, rows: Array<[contract: string, state: string]>): string {
  const items = rows.map(([contract, state]) => `      <item>\n       <COMPATIBILITY_CONTRACT>${contract}</COMPATIBILITY_CONTRACT>\n       <RELEASE_STATE>${state}</RELEASE_STATE>\n      </item>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_APIS" serializer_version="v2.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <APIS>
${header}
    <API_STATES>
${items}
    </API_STATES>
   </APIS>
  </asx:values>
 </asx:abap>
</abapGit>
`;
}

describe("software components of a workspace (D159)", () => {
  it("loads the views, tables and types of a component, read-only, in <component:name>", () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const project = loadProject(stocks);
    expect(project.components?.map((c) => c.name)).toEqual(["core"]);
    const read = project.files.filter((f) => f.component === "core");
    expect(read.length).toBeGreaterThan(0);
    expect(new Set(read.map((f) => f.type))).toEqual(new Set(["DDLS", "TABL", "DTEL", "DOMA", "BDEF", "CLAS", "MSAG", "SUSO"].filter((t) => read.some((f) => f.type === t))));
    // no service, binding, UI or access control of the component; its behaviors and classes are
    // for its business objects behind a released BO interface (D160), and not run here
    expect(read.some((f) => ["SRVD", "SRVB", "DDLX", "DCLS"].includes(f.type))).toBe(false);
    const model = buildModel(project).model;
    expect(model?.behaviors.some((b) => b.component !== undefined)).toBe(false);
    // nor its authorizations (D160: with its business objects only)
    expect(model?.authorizations?.objects.some((o) => o.name === "ZAO_TRAVL") ?? false).toBe(false);
    expect(read.find((f) => f.name === "ZRT_R_TRAVEL" && f.extension === "asddls")).toMatchObject({ path: expect.stringMatching(/^<component:core>\/src\//), released: true });
    expect(read.find((f) => f.name === "ZRT_TRAVEL")?.released).toBeUndefined();
  });

  it("reads the objects a component saves with only for its business objects the project runs (D160, step 4)", () => {
    const { core, stocks } = workspace(["ZRT_R_TRAVEL"]);
    for (const variant of ["events", "jobs", "mail"]) {
      const folder = path.join(TRAVEL, "..", "variants", variant);
      cpSync(folder, path.join(core, "src"), { recursive: true });
    }
    const project = loadProject(stocks);
    // loaded with the component, for the business objects behind its BO interfaces
    expect(new Set(project.files.filter((f) => f.component === "core" && ["EVTB", "SAJC", "SAJT", "SMTG"].includes(f.type)).map((f) => f.type))).toEqual(new Set(["EVTB", "SAJC", "SAJT", "SMTG"]));
    // a project that only reads the views of the component has none of them, nor its release
    const model = buildModel(project).model;
    expect(model?.events).toBeUndefined();
    expect(model?.jobs).toBeUndefined();
    expect(model?.mailTemplates).toBeUndefined();
    expect(model?.componentReleases).toBeUndefined();
    expect(model?.release).toBeUndefined();
  });

  it("fingerprints the release of a component from what its consumers read of it (D160, step 4)", () => {
    const { core, stocks } = workspace(["ZRT_R_TRAVEL"]);
    const fingerprint = (): string | undefined => loadProject(stocks).components?.[0]?.fingerprint;
    const first = fingerprint();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint()).toBe(first);
    // its service and its UI are not read by its consumers
    const ddlx = readdirSync(path.join(core, "src")).find((f) => f.endsWith(".ddlx.asddlxs")) as string;
    writeFileSync(path.join(core, "src", ddlx), `${readFileSync(path.join(core, "src", ddlx), "utf8")}\n`);
    expect(fingerprint()).toBe(first);
    // its classes, its behavior and its authorizations are
    const pool = path.join(core, "src", "zbp_rt_r_travel.clas.locals_imp.abap");
    writeFileSync(pool, `${readFileSync(pool, "utf8")}\n`);
    const second = fingerprint();
    expect(second).not.toBe(first);
    writeFileSync(path.join(core, "rapt", "authorizations.json"), `${readFileSync(path.join(core, "rapt", "authorizations.json"), "utf8")}\n`);
    expect(fingerprint()).not.toBe(second);
  });

  it("resolves a view of the project on a released view of a component", () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const { model, diagnostics } = buildModel(loadProject(stocks));
    expect(diagnostics.errors()).toEqual([]);
    const view = model?.entities.find((e) => e.name.toUpperCase() === "ZST_I_TRAVELSTOCK");
    expect(view?.fields.map((f) => f.name)).toEqual(["TravelUUID", "TravelID", "Description"]);
    expect(view?.fields.find((f) => f.name === "TravelID")?.type).toMatchObject({ kind: "numc" });
    // the project creates none of the tables of the component of its own accord
    expect(model?.tables.some((t) => t.name === "zrt_booking")).toBe(false);
  });

  it("refuses an object the component does not release, at its position (CMP001)", () => {
    const { stocks } = workspace(undefined);
    const { diagnostics } = buildModel(loadProject(stocks));
    const refused = diagnostics.items.filter((d) => d.code === "CMP001");
    expect(refused).toEqual([
      expect.objectContaining({
        severity: "error",
        file: "src/zst_i_travelstock.ddls.asddls",
        line: 4,
        column: 18,
        message: expect.stringContaining("ZRT_R_TRAVEL of the component core is not released"),
      }),
    ]);
    // a table is never released: the CMP001 of a direct read
    writeFileSync(path.join(stocks, "src", "zst_i_travelstock.ddls.asddls"), VIEW.replace("ZRT_R_Travel", "zrt_travel").replace("TravelUUID", "travel_uuid as TravelUUID").replace("      TravelID,", "      travel_id as TravelID,").replace("      Description", "      description as Description"));
    writeFileSync(path.join(path.dirname(stocks), "core", "rapt", "config.json"), JSON.stringify({ released: ["ZRT_TRAVEL", "ZRT_R_TRAVEL"] }));
    expect(codes(buildModel(loadProject(stocks)).diagnostics.items)).toEqual(["error CMP001"]);
  });

  it("checks the declaration (CMP002) and the objects defined twice (CMP003)", () => {
    expect(codes(buildModel(loadProject(workspace(["ZRT_R_TRAVEL"], [{ name: "core", source: "../nowhere" }]).stocks)).diagnostics.items)).toContain("error CMP002");
    expect(codes(buildModel(loadProject(workspace(["ZRT_R_TRAVEL"], { core: "../core" }).stocks)).diagnostics.items)).toContain("error CMP002");
    expect(codes(buildModel(loadProject(workspace(["ZRT_R_TRAVEL"], [{ name: "Core", source: "../core" }]).stocks)).diagnostics.items)).toContain("error CMP002");
    const { core, stocks } = workspace(["ZRT_R_TRAVEL"]);
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: "ZRT_R_TRAVEL" }));
    expect(codes(buildModel(loadProject(stocks)).diagnostics.items)).toContain("error CMP002");
    cpSync(path.join(core, "src", "zrt_a_discount.ddls.asddls"), path.join(stocks, "src", "zrt_a_discount.ddls.asddls"));
    expect(buildModel(loadProject(stocks)).diagnostics.items.filter((d) => d.code === "CMP003")).toEqual([
      expect.objectContaining({ severity: "error", file: "src/zrt_a_discount.ddls.asddls", message: "ZRT_A_DISCOUNT is defined by the project and by the component core" }),
    ]);
  });

  it("builds views of the project on the released views of a component, in its placeholder schema (step 2)", async () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const built = await generateApplication(loadProject(stocks), { transpile: false });
    expect(built.diagnostics.errors()).toEqual([]);
    const schema = built.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    // a view of the project with the name and the released columns of the view of the component
    expect(schema).toContain(`CREATE VIEW "zrt_r_travel" AS SELECT\n  "TravelUUID",\n  "TravelID",`);
    expect(schema).toContain(`FROM "rapt_component_core"."zrt_r_travel";`);
    // the view of the project reads it by its element names
    expect(schema).toMatch(/CREATE VIEW "zst_i_travelstock" AS SELECT\n  "TravelUUID" AS "TravelUUID",[\s\S]*?FROM "zrt_r_travel";/);
    // never the tables, the abstract entities nor the business object of the component
    expect(schema).not.toMatch(/CREATE TABLE IF NOT EXISTS "zrt_/);
    const entity = built.model?.entities.find((e) => e.name === "ZRT_R_Travel");
    expect(entity).toMatchObject({ component: "core", root: false });
    expect(entity?.associations.some((a) => a.kind !== "association")).toBe(false);
    expect(built.model?.entities.some((e) => e.name === "ZRT_A_Discount")).toBe(false);
    expect(built.model?.behaviors.map((b) => b.name).sort()).toEqual(["ZST_C_STOCK", "ZST_R_STOCK"]);
  });

  it("builds the views a component releases and its own service does not expose, and checks them (D165)", async () => {
    const { core, stocks } = workspace(["ZRT_I_TRAVELAGENCY"]);
    const view = (body: string): string => `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travels with their agency'
define view entity ZRT_I_TravelAgency
  as select from ZRT_R_Travel as Travel
    inner join   zrt_travel   as Row on Row.travel_uuid = Travel.TravelUUID
{
${body}
}
`;
    writeFileSync(path.join(core, "src", "zrt_i_travelagency.ddls.asddls"), view("  key Travel.TravelUUID,\n      Travel.TravelID,\n      Travel.Description,\n      Row.agency_id as AgencyID"));
    writeFileSync(path.join(stocks, "src", "zst_i_travelstock.ddls.asddls"), VIEW.replace("ZRT_R_Travel", "ZRT_I_TravelAgency"));
    // the component builds it, with what its SQL reads, though its service does not reach it
    const component = await generateApplication(loadProject(core), { transpile: false });
    expect(component.diagnostics.errors()).toEqual([]);
    expect(component.model?.entities.some((e) => e.name === "ZRT_I_TravelAgency")).toBe(true);
    expect(component.files.find((f) => f.path === "db/schema.sql")?.content).toMatch(/CREATE VIEW "zrt_i_travelagency" AS SELECT/);
    // and its consumer reads it
    expect(buildModel(loadProject(stocks)).diagnostics.errors()).toEqual([]);
    // a released view that does not build is an error of the component, not only of its consumers
    writeFileSync(path.join(core, "src", "zrt_i_travelagency.ddls.asddls"), view("  key Travel.TravelUUID,\n      Travel.Unknown"));
    expect(buildModel(loadProject(core)).diagnostics.errors().map((d) => d.code)).toContain("CDS004");
    // a view the component does not release is still built only when its service reaches it
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: [] }));
    expect(buildModel(loadProject(core)).diagnostics.errors()).toEqual([]);
  });

  it("builds the views an exposed view joins, though the service does not expose them (D165)", async () => {
    const { core } = workspace(undefined);
    const write = (name: string, body: string): void => writeFileSync(path.join(core, "src", `${name.toLowerCase()}.ddls.asddls`), `@AccessControl.authorizationCheck: #NOT_REQUIRED\n@EndUserText.label: '${name}'\n${body}`);
    write("ZRT_I_BookingCount", "define view entity ZRT_I_BookingCount\n  as select from zrt_booking\n{\n  key parent_uuid as TravelUUID,\n      count(*)    as Bookings\n}\ngroup by\n  parent_uuid\n");
    write("ZRT_I_TravelBase", "define view entity ZRT_I_TravelBase\n  as select from zrt_travel\n{\n  key travel_uuid as TravelUUID,\n      travel_id   as TravelID\n}\n");
    write("ZRT_I_TravelLoad", "define view entity ZRT_I_TravelLoad\n  as select from    ZRT_I_TravelBase   as Travel\n    left outer join ZRT_I_BookingCount as Counted on Counted.TravelUUID = Travel.TravelUUID\n{\n  key Travel.TravelUUID,\n      Travel.TravelID,\n      coalesce( Counted.Bookings, 0 ) as Bookings\n}\n");
    writeFileSync(path.join(core, "src", "zrt_ui_travel.srvd.srvdsrv"), "@EndUserText.label: 'Travel service'\ndefine service ZRT_UI_TRAVEL {\n  expose ZRT_C_Travel  as Travel;\n  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_TravelLoad as TravelLoad;\n}\n");
    const built = await generateApplication(loadProject(core), { transpile: false });
    expect(built.diagnostics.errors()).toEqual([]);
    const schema = built.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    expect(schema).toContain(`CREATE VIEW "zrt_i_bookingcount" AS SELECT`);
    expect(schema).toContain(`CREATE VIEW "zrt_i_travelbase" AS SELECT`);
    expect(schema).toContain(`LEFT OUTER JOIN "zrt_i_bookingcount" AS "counted"`);
    expect(schema).not.toContain(`JOIN "" AS`);
  });

  it("builds the views the views of the service read, through their data source and the branches of a UNION (D214)", async () => {
    const { core } = workspace(undefined);
    const write = (name: string, body: string): void => writeFileSync(path.join(core, "src", `${name.toLowerCase()}.ddls.asddls`), `@AccessControl.authorizationCheck: #NOT_REQUIRED\n@EndUserText.label: '${name}'\n${body}`);
    write("ZRT_I_TravelBase", "define view entity ZRT_I_TravelBase\n  as select from zrt_travel\n{\n  key travel_uuid as Id,\n      travel_id   as Number\n}\n");
    write("ZRT_I_BookingBase", "define view entity ZRT_I_BookingBase\n  as select from zrt_booking\n{\n  key booking_uuid as Id,\n      booking_id   as Number\n}\n");
    write("ZRT_I_Entry", "@Metadata.ignorePropagatedAnnotations: true\ndefine view entity ZRT_I_Entry\n  as select from ZRT_I_TravelBase\n{\n  key Id,\n      Number\n}\nunion all select from ZRT_I_BookingBase\n{\n  key Id,\n      Number\n}\n");
    write("ZRT_I_EntryList", "define view entity ZRT_I_EntryList\n  as select from ZRT_I_Entry\n{\n  key Id,\n      Number\n}\n");
    const service = "@EndUserText.label: 'Travel service'\ndefine service ZRT_UI_TRAVEL {\n  expose ZRT_C_Travel  as Travel;\n  expose ZRT_C_Booking as Booking;\n";
    const views = async (): Promise<string[]> => {
      const built = await generateApplication(loadProject(core), { transpile: false });
      expect(built.diagnostics.errors()).toEqual([]);
      const schema = built.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
      const at = (name: string): number => schema.indexOf(`CREATE VIEW "zrt_i_${name}" AS SELECT`);
      // in the order PostgreSQL needs: a view after those it reads
      return ["entrylist", "entry", "travelbase", "bookingbase"].filter((n) => at(n) > 0 && at(n) >= at("entry") === n.startsWith("entry") && at(n) <= at("entrylist"));
    };
    writeFileSync(path.join(core, "src", "zrt_ui_travel.srvd.srvdsrv"), `${service}  expose ZRT_I_EntryList as Entry;\n}\n`);
    expect(await views()).toEqual(["entrylist", "entry", "travelbase", "bookingbase"]);
    // the same for a view the project releases
    writeFileSync(path.join(core, "src", "zrt_ui_travel.srvd.srvdsrv"), `${service}}\n`);
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_I_ENTRYLIST"] }));
    expect(await views()).toEqual(["entrylist", "entry", "travelbase", "bookingbase"]);
  });

  it("refuses what the database of the component does not hold: a custom entity (CMP004)", () => {
    const { core, stocks } = workspace(["ZRT_R_TRAVEL", "ZRT_CE_WEATHER"]);
    writeFileSync(path.join(core, "src", "zrt_ce_weather.ddls.asddls"), "@EndUserText.label: 'Weather'\n@ObjectModel.query.implementedBy: 'ZCL_RT_WEATHER'\ndefine custom entity ZRT_CE_Weather\n{\n  key City : abap.char(20);\n  Temperature : abap.int4;\n}\n");
    writeFileSync(path.join(core, "src", "zrt_ce_weather.ddls.xml"), VIEW_XML.replace("ZST_I_TRAVELSTOCK", "ZRT_CE_WEATHER"));
    writeFileSync(path.join(stocks, "src", "zst_ui_stock.srvd.srvdsrv"), "@EndUserText.label: 'Stock service'\ndefine service ZST_UI_STOCK {\n  expose ZST_C_Stock as Stock;\n  expose ZRT_CE_Weather as Weather;\n}\n");
    const { diagnostics } = buildModel(loadProject(stocks));
    expect(diagnostics.items.filter((d) => d.code === "CMP004")).toEqual([
      expect.objectContaining({ severity: "error", file: "src/zst_ui_stock.srvd.srvdsrv", line: 4, message: "ZRT_CE_Weather of the component core cannot be read by another application: a custom entity is read by its query class, in the component" }),
    ]);
  });

  it("never writes the objects of a component with rapt abapgit", () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const result = generateAbapGitFiles(stocks, { check: true });
    expect(result.written.some((f) => /zrt_|component/i.test(f))).toBe(false);
  });

  it("reads the release from the API state of the component in its abapGit files (step 4)", () => {
    const { core, stocks } = workspace(undefined);
    const state = path.join(core, "src", "zrt_r_travel.apis.xml");
    // C1 released: the view is used, with no config.json list
    writeFileSync(state, apiState("    <OBJECT_TYPE>DDLS</OBJECT_TYPE>\n    <OBJECT_KEY>ZRT_R_TRAVEL</OBJECT_KEY>", [["C1", "RELEASED"]]));
    expect(codes(buildModel(loadProject(stocks)).diagnostics.items)).toEqual([]);
    // C1 deprecated: usable, a warning at the use
    writeFileSync(state, apiState("    <OBJECT_KEY>ZRT_R_TRAVEL</OBJECT_KEY>", [["C1", "DEPRECATED"]]));
    expect(buildModel(loadProject(stocks)).diagnostics.items.filter((d) => d.code.startsWith("CMP"))).toEqual([
      expect.objectContaining({ severity: "warning", code: "CMP006", file: "src/zst_i_travelstock.ddls.asddls", line: 4, message: "ZRT_R_TRAVEL of the component core is deprecated (API state C1): use its successor" }),
    ]);
    // a C2 release only, or a C1 not to be released: not released, even if config.json lists it
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL"] }));
    writeFileSync(state, apiState("    <OBJECT_KEY>ZRT_R_TRAVEL</OBJECT_KEY>", [["C2", "RELEASED"]]));
    expect(buildModel(loadProject(stocks)).diagnostics.items.find((d) => d.code === "CMP001")?.message).toContain("API state Use System-Internally (C1) in ADT");
    writeFileSync(state, apiState("    <OBJECT_KEY>ZRT_R_TRAVEL</OBJECT_KEY>", [["C1", "NOT_TO_BE_RELEASED"], ["C2", "RELEASED"]]));
    expect(codes(buildModel(loadProject(stocks)).diagnostics.items)).toEqual(["error CMP001"]);
    // a key with the object type in the name of the file, no name in the header
    rmSync(state);
    writeFileSync(path.join(core, "rapt", "config.json"), "{}");
    writeFileSync(path.join(core, "src", "ddls%20zrt_r_travel.apis.xml"), apiState("    <OBJECT_TYPE>DDLS</OBJECT_TYPE>", [["C1", "RELEASED"]]));
    expect(codes(buildModel(loadProject(stocks)).diagnostics.items)).toEqual([]);
  });

  it("releases data elements and classes too, as ADT does (D162)", async () => {
    const { core, stocks } = workspace(["ZRT_R_TRAVEL"]);
    for (const name of ["zrt_agency_id.dtel.xml", "zrt_agency.doma.xml"]) {
      cpSync(path.join(TRAVEL, "..", "variants", "alpha", name), path.join(core, "src", name));
    }
    writeFileSync(path.join(core, "src", "zcl_rt_format.clas.abap"), "CLASS zcl_rt_format DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\n    CLASS-METHODS label RETURNING VALUE(result) TYPE string.\nENDCLASS.\n\nCLASS zcl_rt_format IMPLEMENTATION.\n  METHOD label.\n    result = `formatted`.\n  ENDMETHOD.\nENDCLASS.\n");
    writeFileSync(path.join(core, "src", "zcl_rt_format.clas.xml"), readFileSync(path.join(core, "src", "zbp_rt_r_travel.clas.xml"), "utf8").replace(/ZBP_RT_R_TRAVEL/g, "ZCL_RT_FORMAT"));
    // a data element in a cast of the view, a class in the behavior pool
    writeFileSync(path.join(stocks, "src", "zst_i_travelstock.ddls.asddls"), VIEW.replace("      TravelID,", "      TravelID,\n      cast( AgencyID as zrt_agency_id preserving type ) as Agency,"));
    const pool = path.join(stocks, "src", "zbp_st_r_stock.clas.locals_imp.abap");
    const source = readFileSync(pool, "utf8");
    const end = source.indexOf("  ENDMETHOD.", source.indexOf("  METHOD setStatus."));
    writeFileSync(pool, `${source.slice(0, end)}    DATA(label) = zcl_rt_format=>label( ).\n${source.slice(end)}`);
    // not released: CMP001 at each name, which ADT can release
    const refused = buildModel(loadProject(stocks)).diagnostics.items.filter((d) => d.code === "CMP001");
    expect(refused.map((d) => [d.file, d.line, d.message.split(" ")[0]])).toEqual([
      ["src/zbp_st_r_stock.clas.locals_imp.abap", expect.any(Number), "ZCL_RT_FORMAT"],
      ["src/zst_i_travelstock.ddls.asddls", 8, "ZRT_AGENCY_ID"],
    ]);
    // released by their API states (the object type in the header), or by the list of config.json
    writeFileSync(path.join(core, "src", "zrt_agency_id.apis.xml"), apiState("    <OBJECT_TYPE>DTEL</OBJECT_TYPE>\n    <OBJECT_KEY>ZRT_AGENCY_ID</OBJECT_KEY>", [["C1", "RELEASED"]]));
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL", "ZCL_RT_FORMAT"] }));
    const built = await generateApplication(loadProject(stocks));
    expect(codes(built.diagnostics.items)).toEqual([]);
    expect(built.diagnostics.errors()).toEqual([]);
    expect(built.model?.entities.find((e) => e.name.toUpperCase() === "ZST_I_TRAVELSTOCK")?.fields.find((f) => f.name === "Agency")?.type).toMatchObject({ dataElement: "ZRT_AGENCY_ID" });
    // the released class runs in the application: transpiled with its behavior pool
    expect(built.files.some((f) => f.path === "abap/src/zcl_rt_format.clas.abap")).toBe(true);
    // a database table is never released, even when listed
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL", "ZCL_RT_FORMAT", "ZRT_TRAVEL"] }));
    writeFileSync(pool, `${source.slice(0, end)}    SELECT SINGLE * FROM zrt_travel INTO @DATA(row).\n${source.slice(end)}`);
    expect(codes(buildModel(loadProject(stocks)).diagnostics.items)).toEqual(["error CMP001"]);
  });

  it("warns of an API state it does not understand, and takes nothing as released (CMP005)", () => {
    const { core, stocks } = workspace(undefined);
    writeFileSync(path.join(core, "src", "zrt_r_travel.apis.xml"), apiState("    <OBJECT_KEY>ZRT_R_TRAVEL</OBJECT_KEY>", []).replace("<API_STATES>", "<STATES>").replace("</API_STATES>", "</STATES>"));
    writeFileSync(path.join(core, "src", "zrt_nothing.apis.xml"), apiState("", [["C1", "RELEASED"]]));
    const items = buildModel(loadProject(stocks)).diagnostics.items;
    expect(items.filter((d) => d.code === "CMP005")).toEqual([
      expect.objectContaining({ severity: "warning", file: "<component:core>/src/zrt_nothing.apis.xml", message: "the API state zrt_nothing.apis.xml names no object of the component that can be released: the object is not taken as released" }),
      expect.objectContaining({ severity: "warning", file: "<component:core>/src/zrt_r_travel.apis.xml", message: "the API state zrt_r_travel.apis.xml of ZRT_R_TRAVEL has no COMPATIBILITY_CONTRACT with a RELEASE_STATE: the object is not taken as released" }),
    ]);
    expect(codes(items)).toContain("error CMP001");
    // the component alone builds with its API states
    expect(buildModel(loadProject(core)).diagnostics.errors()).toEqual([]);
  });

  it("copies a consumer for the trial with the names its component gets from the same suffix (rapt abapgit --suffix, step 4)", async () => {
    const { core, stocks } = workspace(undefined);
    writeFileSync(path.join(core, "src", "zrt_r_travel.apis.xml"), apiState("    <OBJECT_KEY>ZRT_R_TRAVEL</OBJECT_KEY>", [["C1", "RELEASED"]]));
    const root = path.dirname(core);
    for (const project of [core, stocks]) {
      generateAbapGitFiles(project);
    }
    const out = (name: string): string => path.join(root, "trial", name);
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => lines.push(String(chunk)) > 0);
    try {
      expect(await main(["abapgit", core, "--suffix", "CR1", "--out", out("core"), "--json"]), lines.join("")).toBe(0);
      expect(await main(["abapgit", stocks, "--suffix", "CR1", "--out", out("stocks"), "--json"]), lines.join("")).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
    // the API state follows its view; the consumer reads the renamed view, and writes none of the component
    expect(readFileSync(path.join(out("core"), "src", "zrt_r_travelcr1.apis.xml"), "utf8")).toContain("<OBJECT_KEY>ZRT_R_TRAVELCR1</OBJECT_KEY>");
    expect(readFileSync(path.join(out("core"), "src", "zrt_r_travelcr1.ddls.asddls"), "utf8")).toContain("define root view entity ZRT_R_Travelcr1");
    expect(readFileSync(path.join(out("stocks"), "src", "zst_i_travelstockcr1.ddls.asddls"), "utf8")).toContain("as select from ZRT_R_Travelcr1");
    expect(existsSync(path.join(out("stocks"), "src", "zrt_r_travelcr1.ddls.asddls"))).toBe(false);
  });

  it("runs the applications linked by components on one database, a component first (rapt launchpad, step 3)", async () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const root = path.dirname(stocks);
    const file = path.join(root, "launchpad.json");
    writeFileSync(
      file,
      JSON.stringify({
        title: "Launchpad",
        apps: [
          { id: "stocks", source: "stocks", url: "http://localhost:8082/" },
          { id: "core-travel", source: "core", url: "http://localhost:8081/" },
        ],
        groups: [{ title: "Applications", tiles: [{ app: "core-travel", count: "Travel" }] }],
      }),
    );
    const out = path.join(root, "out");
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await main(["launchpad", file, "--out", out, "--json"])).toBe(0);
    } finally {
      write.mockRestore();
      vi.restoreAllMocks();
    }
    const compose = readFileSync(path.join(out, "docker-compose.yml"), "utf8");
    const service = (id: string): string => compose.slice(compose.indexOf(`\n  ${id}:\n`), compose.indexOf("\n\n", compose.indexOf(`\n  ${id}:\n`)));
    expect(service("stocks")).toContain("DATABASE_URL: postgres://app:app@db-workspace:5432/app?options=-c%20search_path%3Dstocks");
    expect(service("stocks")).toContain("RAPT_COMPONENT_CORE_SCHEMA: core_travel");
    expect(service("stocks")).toContain("      core-travel:\n        condition: service_healthy");
    expect(service("core-travel")).toContain("search_path%3Dcore_travel");
    expect(service("core-travel")).not.toContain("RAPT_COMPONENT_");
    expect(service("db-workspace-schemas")).toContain("CREATE SCHEMA IF NOT EXISTS stocks; CREATE SCHEMA IF NOT EXISTS core_travel;");
    expect(compose).not.toContain("db-stocks");
    expect(compose).toContain("  db-workspace-data:");
  }, 180_000);

  it("refuses a component that is no application of the launchpad, and a cycle (LPD016)", () => {
    const { core, stocks } = workspace(["ZRT_R_TRAVEL"]);
    const file = path.join(path.dirname(stocks), "launchpad.json");
    const missing = new Diagnostics();
    expect(launchpadComponents([{ id: "stocks", source: stocks }], missing, file).reads.size).toBe(0);
    expect(missing.items).toEqual([expect.objectContaining({ code: "LPD016", message: "the application stocks reads the component core (core), which is no application of the launchpad with sources: add it" })]);
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL"], components: [{ name: "stocks", source: "../stocks" }] }));
    const cycle = new Diagnostics();
    launchpadComponents([{ id: "stocks", source: stocks }, { id: "core", source: core }], cycle, file);
    expect(cycle.items).toEqual([expect.objectContaining({ code: "LPD016", message: "the components of the applications form a cycle (stocks → core → stocks): a component starts before the applications that read it" })]);
    const fine = new Diagnostics();
    writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL"] }));
    expect(launchpadComponents([{ id: "stocks", source: stocks }, { id: "core", source: core }], fine, file)).toMatchObject({ order: ["core", "stocks"], reads: new Map([["stocks", [{ name: "core", app: "core" }]]]) });
    expect(fine.items).toEqual([]);
  });

  it("runs the applications linked by components on one PostgreSQL database in rapt launchpad dev (LPD016)", async () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const file = path.join(path.dirname(stocks), "launchpad.json");
    writeFileSync(file, JSON.stringify({ title: "Launchpad", apps: [{ id: "stocks", source: "stocks", url: "http://localhost:8182/" }, { id: "core", source: "core", url: "http://localhost:8181/" }], groups: [] }));
    const events: LaunchpadDevEvent[] = [];
    const session = new LaunchpadDevSession(file, { port: 8190, env: { ...process.env, DATABASE_URL: "" }, events: (e) => events.push(e) });
    try {
      expect(await session.start()).toBe(false);
    } finally {
      await session.close();
    }
    const diagnostics = events.flatMap((e) => (e.type === "launchpad-diagnostics" ? e.diagnostics : []));
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "LPD016", message: "the applications stocks, core read the views of one another (components, D159): rapt launchpad dev runs them on one PostgreSQL database, a schema each; set DATABASE_URL" }),
    ]);
    // nothing started
    expect(events.some((e) => e.type === "building")).toBe(false);
  });
});
