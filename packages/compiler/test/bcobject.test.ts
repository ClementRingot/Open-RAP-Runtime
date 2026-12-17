/**
 * `rapt generate <src> bcobject <table>` (D168, step 3): the business configuration of a table of
 * codes, as the wizard *Maintenance Object* of ADT writes it with *No Transport*; its text table
 * (step 3b).
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bcObjectNames } from "../src/authoring/bcobject.js";
import { generateObject } from "../src/authoring/generate.js";
import { generateApplication } from "../src/build.js";
import { formatDiagnostic } from "../src/diagnostics.js";
import { loadProject } from "../src/input/project.js";

const TABLE = `@EndUserText.label : 'Status codes'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #C
@AbapCatalog.dataMaintenance : #ALLOWED
define table zbx_status {
  key client            : abap.clnt not null;
  key status_code       : abap.char(2) not null;
  description           : abap.char(40);
  sort_order            : abap.int2;
  last_changed_at       : abp_lastchange_tstmpl;
  local_last_changed_at : abp_locinst_lastchange_tstmpl;
}
`;

const TEXT_TABLE = `@EndUserText.label : 'Status code texts'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #C
@AbapCatalog.dataMaintenance : #ALLOWED
define table zbx_statust {
  key client            : abap.clnt not null;
  key langu             : abap.lang not null;
  @AbapCatalog.foreignKey.keyType : #TEXT_KEY
  key status_code       : abap.char(2) not null
    with foreign key zbx_status
      where client = zbx_statust.client
        and status_code = zbx_statust.status_code;
  text                  : abap.char(40);
  local_last_changed_at : abp_locinst_lastchange_tstmpl;
}
`;

const dirs: string[] = [];

function project(table = TABLE): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-bcobject-"));
  dirs.push(dir);
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "zbx_status.tabl.astabl"), table);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("rapt generate bcobject (D168)", () => {
  it("names the objects as the wizard of ADT", () => {
    expect(bcObjectNames("zbx_status")).toMatchObject({
      view: "ZBX_I_Status",
      singleton: "ZBX_I_Status_S",
      projection: "ZBX_C_Status",
      singletonProjection: "ZBX_C_Status_S",
      pool: "ZBP_BX_I_STATUS_S",
      draftTable: "zbx_d_status",
      singletonDraftTable: "zbx_d_status_s",
      service: "ZBX_UI_STATUS",
      binding: "ZBX_UI_STATUS_O4",
      object: "ZBX_STATUS",
    });
    expect(bcObjectNames("status")).toMatchObject({ error: expect.stringContaining("customer namespace") });
  });

  it("writes a business configuration that builds and is listed by its maintenance object", async () => {
    const dir = project();
    const result = generateObject(dir, "bcobject", "zbx_status");
    expect(result.error).toBeUndefined();
    expect(result.written).toEqual(
      expect.arrayContaining([
        "src/zbx_i_status.ddls.asddls",
        "src/zbx_i_status_s.ddls.asddls",
        "src/zbx_c_status.ddls.asddls",
        "src/zbx_c_status_s.ddls.asddls",
        "src/zbx_c_status.ddlx.asddlxs",
        "src/zbx_c_status_s.ddlx.asddlxs",
        "src/zbx_i_status_s.bdef.asbdef",
        "src/zbx_c_status_s.bdef.asbdef",
        "src/zbp_bx_i_status_s.clas.abap",
        "src/zbp_bx_i_status_s.clas.locals_imp.abap",
        "src/zbx_ui_status.srvd.srvdsrv",
        "src/zbx_ui_status_o4.srvb.xml",
        "src/zbx_status.smbc.json",
        "rapt/authorizations.json",
        // the draft tables SAP needs (D164)
        "src/zbx_d_status.tabl.xml",
        "src/zbx_d_status_s.tabl.xml",
      ]),
    );
    const read = (file: string): string => readFileSync(path.join(dir, file), "utf8");
    expect(read("src/zbx_i_status_s.ddls.asddls")).toContain("key 1 as SingletonID,\n      max( zbx_status.last_changed_at ) as LastChangedAtMax,");
    expect(read("src/zbx_i_status_s.bdef.asbdef")).toContain("etag master LocalLastChangedAt\nlock dependent by _StatusAll");
    expect(read("src/zbp_bx_i_status_s.clas.locals_imp.abap")).toContain("AUTHORITY-CHECK OBJECT 'S_TABU_NAM' ID 'ACTVT' FIELD '02' ID 'TABLE' FIELD 'ZBX_I_STATUS'.");
    expect(JSON.parse(read("rapt/authorizations.json"))).toEqual({ objects: { S_TABU_NAM: { fields: ["ACTVT", "TABLE"], activities: ["02", "03"] } }, roles: {} });

    const built = await generateApplication(loadProject(dir), { scaffold: false });
    expect(built.diagnostics.items.filter((d) => d.severity !== "info").map(formatDiagnostic)).toEqual([]);
    expect(built.model?.service).toMatchObject({ name: "ZBX_UI_STATUS", binding: "ZBX_UI_STATUS_O4" });
    expect(built.model?.businessConfigurations).toMatchObject([{ name: "ZBX_STATUS", title: "Status codes", entitySet: "StatusAll", skipTo: "SingletonID=1,IsActiveEntity=true" }]);
    // a second time: nothing is overwritten
    expect(generateObject(dir, "bcobject", "zbx_status").error).toContain("already present");
  });

  it("exposes a second configuration in the service of the application, which a project serves alone", async () => {
    const dir = project();
    expect(generateObject(dir, "bcobject", "zbx_status").error).toBeUndefined();
    writeFileSync(path.join(dir, "src", "zbx_kind.tabl.astabl"), TABLE.replace("Status codes", "Kinds").replace("zbx_status", "zbx_kind").replace("status_code", "kind_code"));
    const result = generateObject(dir, "bcobject", "zbx_kind");
    expect(result.error).toBeUndefined();
    expect(result.written).toContain("src/zbx_ui_status.srvd.srvdsrv");
    expect(result.written).not.toContain("src/zbx_ui_kind.srvd.srvdsrv");
    const read = (file: string): string => readFileSync(path.join(dir, file), "utf8");
    expect(read("src/zbx_ui_status.srvd.srvdsrv")).toBe(
      "@EndUserText.label: 'Maintain Status codes'\ndefine service ZBX_UI_STATUS {\n  expose ZBX_C_Status_S as StatusAll;\n  expose ZBX_C_Status as Status;\n  expose ZBX_C_Kind_S as KindAll;\n  expose ZBX_C_Kind as Kind;\n}\n",
    );
    expect(JSON.parse(read("src/zbx_kind.smbc.json")).serviceConfiguration).toMatchObject({ serviceBinding: "ZBX_UI_STATUS_O4", serviceName: "ZBX_UI_STATUS", serviceVersion: "0001", rootEntitySet: "KindAll" });

    const built = await generateApplication(loadProject(dir), { scaffold: false });
    expect(built.diagnostics.items.filter((d) => d.severity !== "info").map(formatDiagnostic)).toEqual([]);
    expect(built.model?.businessConfigurations?.map((c) => [c.name, c.entitySet])).toEqual([
      ["ZBX_KIND", "KindAll"],
      ["ZBX_STATUS", "StatusAll"],
    ]);
  });

  it("keeps the entity sets of the service of the application", () => {
    const dir = project();
    expect(generateObject(dir, "bcobject", "zbx_status").error).toBeUndefined();
    const service = path.join(dir, "src", "zbx_ui_status.srvd.srvdsrv");
    writeFileSync(service, readFileSync(service, "utf8").replace("as Status;", "as Status;\n  expose ZBX_I_Status as Kind;"));
    writeFileSync(path.join(dir, "src", "zbx_kind.tabl.astabl"), TABLE.replace("zbx_status", "zbx_kind").replace("status_code", "kind_code"));
    expect(generateObject(dir, "bcobject", "zbx_kind").error).toBe(
      "ZBX_UI_STATUS already exposes an entity set Kind: rename it in the service definition (expose … as KindVH), the configuration exposes KindAll and Kind",
    );
    expect(existsSync(path.join(dir, "src", "zbx_i_kind.ddls.asddls"))).toBe(false);
  });

  it("takes the text table of the table as a text entity, the text in the logon language beside each code (step 3b)", async () => {
    const dir = project();
    writeFileSync(path.join(dir, "src", "zbx_statust.tabl.astabl"), TEXT_TABLE);
    const result = generateObject(dir, "bcobject", "zbx_status");
    expect(result.error).toBeUndefined();
    expect(result.written).toEqual(
      expect.arrayContaining(["src/zbx_i_statustext.ddls.asddls", "src/zbx_c_statustext.ddls.asddls", "src/zbx_c_statustext.ddlx.asddlxs", "src/zbx_d_statust.tabl.xml", "src/zbx_statust.tabl.xml"]),
    );
    const read = (file: string): string => readFileSync(path.join(dir, file), "utf8");
    expect(read("src/zbx_i_statustext.ddls.asddls")).toContain("@ObjectModel.dataCategory: #TEXT\ndefine view entity ZBX_I_StatusText");
    expect(read("src/zbx_i_statustext.ddls.asddls")).toContain("association to parent ZBX_I_Status as _Status on $projection.StatusCode = _Status.StatusCode");
    expect(read("src/zbx_i_statustext.ddls.asddls")).toContain("      @Semantics.language: true\n  key langu                 as Langu,");
    expect(read("src/zbx_i_status.ddls.asddls")).toContain("composition [0..*] of ZBX_I_StatusText as _StatusText");
    expect(read("src/zbx_c_status.ddls.asddls")).toContain("      _StatusText.Text : localized,");
    expect(read("src/zbx_c_status.ddls.asddls")).toContain("_StatusText : redirected to composition child ZBX_C_StatusText");
    expect(read("src/zbx_i_status_s.bdef.asbdef")).toContain("define behavior for ZBX_I_StatusText alias StatusText\npersistent table zbx_statust\ndraft table zbx_d_statust\netag master LocalLastChangedAt\nlock dependent by _StatusAll");
    expect(read("src/zbx_i_status_s.bdef.asbdef")).toContain("  association _StatusText { create; with draft; }");
    expect(read("src/zbx_ui_status.srvd.srvdsrv")).toContain("  expose ZBX_C_StatusText as StatusText;");
    // the foreign key #TEXT_KEY in the abapGit XML of the text table
    expect(read("src/zbx_statust.tabl.xml")).toContain("<FRKART>TEXT</FRKART>");

    const built = await generateApplication(loadProject(dir), { scaffold: false });
    expect(built.diagnostics.items.filter((d) => d.severity !== "info").map(formatDiagnostic)).toEqual([]);
    expect(built.model?.service.entitySets.map((s) => s.name)).toEqual(expect.arrayContaining(["StatusAll", "Status", "StatusText"]));
  });

  it("refuses a text table the wizard does not take", () => {
    const error = (text: string): string | undefined => {
      const dir = project();
      writeFileSync(path.join(dir, "src", "zbx_statust.tabl.astabl"), text);
      return generateObject(dir, "bcobject", "zbx_status").error;
    };
    expect(error(TEXT_TABLE.replace("key langu             : abap.lang not null;", "key langu             : abap.char(1) not null;"))).toBe("zbx_statust: the text table has no language key field of type abap.lang");
    expect(error(TEXT_TABLE.replace("#C", "#A"))).toBe("zbx_statust: the delivery class of the text table is A, the wizard needs C (customizing)");
    // a foreign key of type #KEY: an additional table, not a text table
    expect(error(TEXT_TABLE.replace("#TEXT_KEY", "#KEY"))).toBeUndefined();
  });

  it("keeps the roles of rapt/authorizations.json", () => {
    const dir = project();
    mkdirSync(path.join(dir, "rapt"));
    writeFileSync(path.join(dir, "rapt", "authorizations.json"), JSON.stringify({ roles: { config_admin: { authorizations: [{ object: "S_TABU_NAM", fields: { ACTVT: ["02"], TABLE: ["ZBX_I_STATUS"] } }] } } }));
    expect(generateObject(dir, "bcobject", "zbx_status").error).toBeUndefined();
    const json = JSON.parse(readFileSync(path.join(dir, "rapt", "authorizations.json"), "utf8")) as Record<string, Record<string, unknown>>;
    expect(Object.keys(json["roles"] ?? {})).toEqual(["config_admin"]);
    expect(json["objects"]).toHaveProperty("S_TABU_NAM");
  });

  it("refuses a table the wizard does not take", () => {
    const error = (table: string): string | undefined => generateObject(project(table), "bcobject", "zbx_status").error;
    expect(error(TABLE.replace("#C", "#A"))).toBe("zbx_status: the delivery class is A, the wizard needs C (customizing)");
    expect(error(TABLE.replace("abp_lastchange_tstmpl", "timestampl"))).toContain("ABP_LASTCHANGE_TSTMPL");
    expect(error(TABLE.replace("  key client            : abap.clnt not null;\n", ""))).toContain("no client key field");
    expect(generateObject(project(), "bcobject", "zbx_other").error).toBe("zbx_other: no table of that name in the sources");
  });
});
