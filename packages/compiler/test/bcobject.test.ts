/**
 * `rapt generate <src> bcobject <table>` (D168, step 3): the business configuration of a table of
 * codes, as the wizard *Maintenance Object* of ADT writes it with *No Transport*.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
