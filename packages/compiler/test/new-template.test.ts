/** `rapt new <src> --template management` (D148): a sales management application to start from. */

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { newFromTemplate } from "../src/authoring/new.js";
import { main } from "../src/cli.js";
import { generateApplication } from "../src/build.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-template-"));
  dirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("rapt new --template management (D148)", () => {
  it("writes the sources of a sales management application that build without diagnostics", () => {
    const dir = temp();
    const result = newFromTemplate(dir, "management");
    expect(result.error).toBeUndefined();
    expect(result.written).toEqual(
      expect.arrayContaining([
        "src/zmg_customer.tabl.astabl",
        "src/zmg_r_salesorder.bdef.asbdef",
        "src/zbp_mg_r_salesorder.clas.locals_imp.abap",
        "src/zmg_sales.msag.xml",
        "src/zmg_ui_sales_o4.srvb.xml",
        "src/zmg_fp_salesorder.srvd.srvdsrv",
        "rapt/number-ranges.json",
        "rapt/seed.json",
        "rapt/config.json",
        "forms/ZMG_SALES_ORDER/form.json",
        "forms/ZMG_SALES_ORDER/layout.xdp",
        "README.md",
        "AGENTS.md",
        // the abapGit XML of the sources
        "src/zmg_customer.tabl.xml",
        "src/zbp_mg_r_salesorder.clas.xml",
        "src/zmg_ui_sales.srvd.xml",
        // the draft tables SAP needs (D84, D164)
        "src/zmg_d_sorder.tabl.xml",
        "src/zmg_d_sorder_it.tabl.xml",
      ]),
    );
    const built = buildModel(loadProject(dir));
    expect(built.diagnostics.items.filter((d) => d.severity !== "info")).toEqual([]);
    expect(built.model?.mode ?? "standard").toBe("standard");
    // four entity sets, the sales orders with draft
    expect(built.model?.service?.entitySets.map((e) => e.name)).toEqual(expect.arrayContaining(["Customer", "Product", "SalesOrder", "SalesOrderItem"]));
    expect(built.model?.behaviors.find((b) => b.name === "ZMG_R_SALESORDER")?.draft).toBe(true);
    expect(JSON.parse(readFileSync(path.join(dir, "rapt", "config.json"), "utf8"))).toMatchObject({ mode: "standard", ui: { overview: { cards: expect.any(Array) } } });
  });

  it("renames every object with the prefix, and writes the HTML layout in the enhanced mode", () => {
    const dir = temp();
    const result = newFromTemplate(dir, "management", { prefix: "ysd", mode: "enhanced" });
    expect(result.error).toBeUndefined();
    expect(result.written).toEqual(expect.arrayContaining(["src/ysd_sorder.tabl.astabl", "src/ybp_sd_r_salesorder.clas.abap", "src/ysd_sales.msag.xml", "forms/YSD_SALES_ORDER/layout.html"]));
    expect(result.written.some((f) => /zmg|ZMG|zbp_mg/.test(f))).toBe(false);
    for (const file of result.written.filter((f) => !f.endsWith(".xml"))) {
      expect(readFileSync(path.join(dir, file), "utf8"), file).not.toMatch(/zmg|ZMG|zbp_mg/i);
    }
    expect(JSON.parse(readFileSync(path.join(dir, "rapt", "number-ranges.json"), "utf8"))).toHaveProperty("YSD_ORDER");
    const built = buildModel(loadProject(dir));
    expect(built.diagnostics.items.filter((d) => d.severity !== "info")).toEqual([]);
    expect(built.model?.mode).toBe("enhanced");
  });

  it("refuses a prefix too long for the number range objects, an unknown template and files already there", () => {
    expect(newFromTemplate(temp(), "management", { prefix: "ZSALES" }).error).toMatch(/at most 3 more letters or digits/);
    expect(newFromTemplate(temp(), "management", { prefix: "AB" }).error).toMatch(/Z or Y/);
    expect(newFromTemplate(temp(), "crm").error).toMatch(/unknown template \(management\)/);
    expect(newFromTemplate(temp(), "management", { mode: "extended" }).error).toMatch(/standard or enhanced/);
    const dir = temp();
    expect(newFromTemplate(dir, "management").error).toBeUndefined();
    const again = newFromTemplate(dir, "management");
    expect(again.error).toMatch(/^already present: .*src\/zmg_customer\.tabl\.astabl/);
    expect(again.written).toEqual([]);
    expect(existsSync(path.join(dir, ".gitignore"))).toBe(true);
  });

  it("compares the columns of a path in a projection with the row of the view (D100)", async () => {
    const dir = temp();
    newFromTemplate(dir, "management");
    const result = await generateApplication(loadProject(dir), { scaffold: false });
    const schema = result.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    // _Customer.Name: the CustomerID of the sales order, not the one of the customer read
    expect(schema).toContain(`(SELECT p0_0."Name" FROM "zmg_r_customer" p0_0 WHERE p0_0."CustomerID" = "zmg_r_salesorder"."CustomerID" LIMIT 1)`);
    expect(schema).not.toMatch(/p0_0\."CustomerID" = "CustomerID"/);
  });

  it("is the command rapt new <src> --template management, which adds the application to the launchpad", async () => {
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const ws = temp();
      expect(await main(["new", path.join(ws, "sales"), "--template", "management", "--prefix", "ZSO", "--json"])).toBe(0);
      const result = JSON.parse(out.at(-1) ?? "{}") as { ok: boolean; template: string; written: string[]; launchpad?: { added: boolean } };
      expect(result).toMatchObject({ ok: true, template: "management", launchpad: { added: true } });
      expect(result.written).toContain("src/zso_r_salesorder.bdef.asbdef");
      expect(existsSync(path.join(ws, "launchpad.json"))).toBe(true);
      expect(await main(["new", path.join(ws, "other"), "--template", "management", "--prefix", "ZTOOLONG", "--json"])).toBe(1);
      expect(JSON.parse(out.at(-1) ?? "{}")).toMatchObject({ ok: false, error: expect.stringContaining("at most 3 more") });
    } finally {
      vi.restoreAllMocks();
    }
  }, 60_000);
});
