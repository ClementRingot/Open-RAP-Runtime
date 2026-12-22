import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { addField, addedLines, commands, documented } from "./tutorial.mjs";

const TUTORIAL = readFileSync(fileURLToPath(new URL("../../docs/TUTORIAL.md", import.meta.url)), "utf8");

describe("the tutorial the clean machine follows (D198)", () => {
  it("knows the commands it prints, and no other", () => {
    expect(commands(TUTORIAL)).toContain("npm install -g @open-rap/cli");
    expect(() => documented(TUTORIAL, "rapt abapgit sales --check")).not.toThrow();
    expect(() => documented(TUTORIAL, "npm start")).not.toThrow();
    expect(() => documented(TUTORIAL, "rapt new sales --template sales")).toThrow("does not print the command");
  });

  it("writes its change into the sources", () => {
    const lines = addedLines(TUTORIAL);
    expect([...lines.keys()]).toHaveLength(5);
    expect(lines.get("src/zmg_r_customer.bdef.asbdef")).toEqual(["VATNumber          = vat_number;"]);

    const dir = mkdtempSync(path.join(tmpdir(), "rapt-tutorial-"));
    try {
      mkdirSync(path.join(dir, "src"));
      const table = path.join(dir, "src", "zmg_customer.tabl.astabl");
      writeFileSync(table, "  phone : abap.char(30);\n  created_by : abp_creation_user;\n");
      const change = "**A change.**\n```\nsrc/zmg_customer.tabl.astabl   vat_number : abap.char(20);\n```\n";
      addField(change, dir);
      expect(readFileSync(table, "utf8")).toBe("  phone : abap.char(30);\n  vat_number : abap.char(20);\n  created_by : abp_creation_user;\n");
      // a source that has changed: said, not skipped
      writeFileSync(table, "\n");
      expect(() => addField(change, dir)).toThrow("no place for the lines of the tutorial");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
