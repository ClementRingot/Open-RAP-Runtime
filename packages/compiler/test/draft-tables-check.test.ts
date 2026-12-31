/** The draft tables checked as SAP checks them (D164): BDEF039, CDS025. */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { generateAbapGitFiles } from "../src/authoring/abapgit.js";
import { newFromTemplate } from "../src/authoring/new.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";

const dirs: string[] = [];
/** The application of `rapt new --template management`: a draft BO with its two draft tables. */
const management = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-draft-check-"));
  dirs.push(dir);
  expect(newFromTemplate(dir, "management").error).toBeUndefined();
  return dir;
};
const file = (dir: string, name: string): string => path.join(dir, "src", name);
const change = (dir: string, name: string, from: string | RegExp, to: string): void => {
  const content = readFileSync(file(dir, name), "utf8");
  const changed = content.replace(from, to);
  expect(changed).not.toBe(content);
  writeFileSync(file(dir, name), changed);
};
const check = (dir: string, mode?: string): Array<{ severity: string; code: string; message: string; file?: string; line?: number }> =>
  buildModel(loadProject(dir), mode === undefined ? {} : { mode }).diagnostics.items.filter((d) => d.code === "BDEF039" || d.code === "CDS025" || d.code === "CDS020");

/** The draft table of the items as a table entity, as the SAP Help page *Using Table Entities* shows it. */
const ITEM_TABLE_ENTITY = `define table entity ZMG_D_SORDER_IT
{
  key ItemUUID       : sysuuid_x16 not null;
  SalesOrderUUID     : sysuuid_x16;
  ItemNumber         : abap.numc(4);
  ProductID          : abap.numc(10);
  Quantity           : abap.quan(13,3);
  QuantityUnit       : abap.unit(3);
  UnitPrice          : abap.curr(15,2);
  Amount             : abap.curr(15,2);
  CurrencyCode       : abap.cuky;
  LocalLastChangedAt : abp_locinst_lastchange_tstmpl;
  include SYCH_BDL_DRAFT_ADMIN_INC.* signature only;
}
`;

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("draft tables as SAP needs them (D164)", () => {
  it("accepts the draft tables rapt abapgit writes", () => {
    expect(check(management())).toEqual([]);
  });

  it("needs the draft table: an error in standard mode, a warning in enhanced mode", () => {
    const dir = management();
    rmSync(file(dir, "zmg_d_sorder_it.tabl.xml"));
    const [standard] = check(dir);
    expect(standard).toMatchObject({ severity: "error", code: "BDEF039", file: "src/zmg_r_salesorder.bdef.asbdef" });
    expect(standard?.message).toContain("the draft table zmg_d_sorder_it is not defined");
    expect(check(dir, "enhanced")).toEqual([expect.objectContaining({ severity: "warning", code: "BDEF039" })]);
    // rapt abapgit writes it again, and the check passes
    expect(generateAbapGitFiles(dir).written).toEqual(["src/zmg_d_sorder_it.tabl.xml"]);
    expect(check(dir)).toEqual([]);
  });

  it("refuses a missing, an extra or a differently typed field, the client not first, no admin include", () => {
    const dir = management();
    const name = "zmg_d_sorder_it.tabl.xml";
    change(dir, name, "<FIELDNAME>PRODUCTID</FIELDNAME>", "<FIELDNAME>PRODUCT</FIELDNAME>");
    change(dir, name, /(<FIELDNAME>ITEMNUMBER<\/FIELDNAME>[\s\S]*?<DATATYPE>)NUMC(<\/DATATYPE>)/, "$1CHAR$2");
    change(dir, name, /<PRECFIELD>SYCH_BDL_DRAFT_ADMIN_INC<\/PRECFIELD>/, "<PRECFIELD>ZMG_OTHER_INC</PRECFIELD>");
    change(dir, name, /(<FIELDNAME>CLIENT<\/FIELDNAME>[\s\S]*?<DATATYPE>)CLNT(<\/DATATYPE>)/, "$1CHAR$2");
    const messages = check(dir).map((d) => `${d.severity} ${d.code} ${d.message}`);
    const of = "error BDEF039 the draft table zmg_d_sorder_it of ZMG_R_SalesOrderItem:";
    expect(messages).toEqual([
      `${of} its first field is the client (key client : abap.clnt not null)`,
      `${of} the draft admin data is missing (include sych_bdl_draft_admin_inc)`,
      `${of} ITEMNUMBER is of type char(4), the element ItemNumber of type numc(4): the same type is needed`,
      `${of} no field for the element ProductID (a field for each element, named as the element)`,
      `${of} CLIENT is not an element of the entity (a field for each element, and no other)`,
      `${of} PRODUCT is not an element of the entity (a field for each element, and no other)`,
    ]);
  });

  it("needs the key DRAFTUUID with late numbering, which rapt abapgit writes", () => {
    const dir = management();
    change(dir, "zmg_r_salesorder.bdef.asbdef", "draft table zmg_d_sorder_it", "draft table zmg_d_sorder_it\nlate numbering");
    expect(check(dir).map((d) => d.message)).toEqual([expect.stringContaining("with late numbering, the key field DRAFTUUID of type raw(16) is needed")]);
    rmSync(file(dir, "zmg_d_sorder_it.tabl.xml"));
    generateAbapGitFiles(dir);
    expect(readFileSync(file(dir, "zmg_d_sorder_it.tabl.xml"), "utf8")).toMatch(/<FIELDNAME>DRAFTUUID<\/FIELDNAME>\s*<KEYFLAG>X<\/KEYFLAG>/);
    expect(check(dir)).toEqual([]);
  });

  it("needs PARENTDRAFTUUID below a parent with late numbering, which rapt abapgit writes (D240)", () => {
    const dir = management();
    change(dir, "zmg_r_salesorder.bdef.asbdef", /^(draft table \w+)/gm, "$1\nlate numbering");
    const messages = check(dir).map((d) => d.message);
    expect(messages.filter((m) => m.includes("DRAFTUUID of type raw(16)") && !m.includes("PARENTDRAFTUUID")).length).toBeGreaterThan(1);
    expect(messages).toContainEqual(expect.stringMatching(/zmg_d_sorder_it .*the field PARENTDRAFTUUID of type raw\(16\) is needed/));
    for (const table of messages.map((m) => /the draft table (\w+) of/.exec(m)?.[1]).filter((t): t is string => t !== undefined)) rmSync(file(dir, `${table}.tabl.xml`), { force: true });
    generateAbapGitFiles(dir);
    expect(readFileSync(file(dir, "zmg_d_sorder_it.tabl.xml"), "utf8")).toContain("<FIELDNAME>PARENTDRAFTUUID</FIELDNAME>");
    expect(check(dir).filter((d) => d.code === "BDEF039")).toEqual([]);
  });

  it("accepts a table entity as draft table, without annotations, with the admin include signature only", () => {
    const dir = management();
    rmSync(file(dir, "zmg_d_sorder_it.tabl.xml"));
    writeFileSync(file(dir, "zmg_d_sorder_it.ddls.asddls"), ITEM_TABLE_ENTITY);
    expect(check(dir)).toEqual([]);
    // rapt abapgit writes no dictionary table for it
    expect(generateAbapGitFiles(dir, { check: true }).written.filter((f) => f.endsWith(".tabl.xml"))).toEqual([]);

    writeFileSync(file(dir, "zmg_d_sorder_it.ddls.asddls"), `@EndUserText.label: 'Draft'\n${ITEM_TABLE_ENTITY.replace("include SYCH_BDL_DRAFT_ADMIN_INC.* signature only;", "include zmg_other_inc;")}`);
    expect(check(dir).map((d) => `${d.code} ${d.message}`)).toEqual([
      "CDS025 ZMG_D_SORDER_IT: include zmg_other_inc: a table entity includes only the draft admin data of a draft table (include SYCH_BDL_DRAFT_ADMIN_INC.* signature only)",
      "BDEF039 ZMG_D_SORDER_IT: a draft table entity has no annotations and no associations",
      "BDEF039 the draft table zmg_d_sorder_it of ZMG_R_SalesOrderItem: the draft admin data is missing (include SYCH_BDL_DRAFT_ADMIN_INC.* signature only)",
    ]);
  });
});
