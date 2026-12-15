/** `rapt abapgit` writes the draft tables SAP needs, as the other abapGit files the sources lack (D164). */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { generateAbapGitFiles } from "../src/authoring/abapgit.js";
import { newFromTemplate } from "../src/authoring/new.js";

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-draft-tables-"));
  dirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("rapt abapgit and the draft tables (D164)", () => {
  it("reports, then writes, the draft tables a BDEF names and the project does not define", () => {
    const dir = temp();
    expect(newFromTemplate(dir, "management").error).toBeUndefined();
    const header = path.join(dir, "src", "zmg_d_sorder.tabl.xml");
    const items = path.join(dir, "src", "zmg_d_sorder_it.tabl.xml");
    const written = readFileSync(header, "utf8");
    rmSync(header);
    rmSync(items);

    const check = generateAbapGitFiles(dir, { check: true });
    expect(check.written).toEqual(["src/zmg_d_sorder.tabl.xml", "src/zmg_d_sorder_it.tabl.xml"]);
    expect(check.skipped).toEqual([]);

    expect(generateAbapGitFiles(dir).written).toEqual(["src/zmg_d_sorder.tabl.xml", "src/zmg_d_sorder_it.tabl.xml"]);
    const content = readFileSync(header, "utf8");
    expect(content).toBe(written);
    expect(content).toContain("<TABNAME>ZMG_D_SORDER</TABNAME>");
    expect(content).toContain("SYCH_BDL_DRAFT_ADMIN_INC");
    expect(content).toContain("%ADMIN");

    // once written, a draft table is the project's: up to date
    expect(generateAbapGitFiles(dir, { check: true }).written).toEqual([]);
  });

  it("leaves a draft table the project defines as it is", () => {
    const dir = temp();
    expect(newFromTemplate(dir, "management").error).toBeUndefined();
    const header = path.join(dir, "src", "zmg_d_sorder.tabl.xml");
    const changed = readFileSync(header, "utf8").replace("<DDTEXT>", "<DDTEXT>Mine: ");
    expect(changed).toContain("Mine: ");
    writeFileSync(header, changed);
    expect(generateAbapGitFiles(dir, { check: true }).written).toEqual([]);
    expect(readFileSync(header, "utf8")).toBe(changed);
  });
});
