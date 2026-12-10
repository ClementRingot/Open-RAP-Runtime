/**
 * Software components of a workspace (D159): a project declares the components it reads in its
 * rapt/config.json; their views, tables and types are loaded read-only, its CDS views are resolved
 * against them, only what a component releases may be used (CMP001, step 1), and its views read
 * the released views of the component in the schema of the component (step 2).
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

describe("software components of a workspace (D159)", () => {
  it("loads the views, tables and types of a component, read-only, in <component:name>", () => {
    const { stocks } = workspace(["ZRT_R_TRAVEL"]);
    const project = loadProject(stocks);
    expect(project.components?.map((c) => c.name)).toEqual(["core"]);
    const read = project.files.filter((f) => f.component === "core");
    expect(read.length).toBeGreaterThan(0);
    expect(new Set(read.map((f) => f.type))).toEqual(new Set(["DDLS", "TABL", "DTEL", "DOMA"].filter((t) => read.some((f) => f.type === t))));
    // no behavior, class, service or binding of the component
    expect(read.some((f) => ["BDEF", "CLAS", "SRVD", "SRVB", "DDLX"].includes(f.type))).toBe(false);
    expect(read.find((f) => f.name === "ZRT_R_TRAVEL" && f.extension === "asddls")).toMatchObject({ path: expect.stringMatching(/^<component:core>\/src\//), released: true });
    expect(read.find((f) => f.name === "ZRT_TRAVEL")?.released).toBeUndefined();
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
