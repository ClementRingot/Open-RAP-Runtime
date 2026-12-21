/**
 * The bridges of decision D180: ABAP syntax of newer releases that @abaplint/core does not parse
 * or type yet, written by the rewrite pass in the ABAP it knows.
 *
 * The probes fail on purpose when the pinned abaplint accepts a construct: its bridge must then be
 * removed (docs/ABAPLINT_BRIDGES.md); the monthly review does it when it upgrades abaplint.
 */

import * as abaplint from "@abaplint/core";
import { describe, expect, it } from "vitest";
import { Diagnostics, type Diagnostic } from "../src/diagnostics.js";
import { BRIDGES, bareOperands, bridgeStatement, WORKAROUNDS } from "../src/gen/abap/bridges.js";
import { abapSources, generateAbap } from "../src/gen/abap/generate.js";
import { toks } from "../src/gen/abap/tokens.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const ANCHOR = "    DELETE travels WHERE OverallStatus IS NOT INITIAL.";

/** A transparent table for the probes of SELECT: zprobe, one INT4 key field A. */
const ZPROBE = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_TABL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD02V><TABNAME>ZPROBE</TABNAME><DDLANGUAGE>E</DDLANGUAGE><TABCLASS>TRANSP</TABCLASS><DDTEXT>Probe</DDTEXT><CONTFLAG>A</CONTFLAG></DD02V>
   <DD03P_TABLE>
    <DD03P><FIELDNAME>A</FIELDNAME><KEYFLAG>X</KEYFLAG><INTTYPE>X</INTTYPE><INTLEN>000004</INTLEN><NOTNULL>X</NOTNULL><DATATYPE>INT4</DATATYPE><LENG>000010</LENG></DD03P>
   </DD03P_TABLE>
  </asx:values>
 </asx:abap>
</abapGit>`;

/** A registry (ABAP for Cloud Development) with zprobe and a class whose method m holds the statements. */
function probeRegistry(statements: string): abaplint.Registry {
  const source = `CLASS zcl_rapt_probe DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\n    METHODS m.\nENDCLASS.\nCLASS zcl_rapt_probe IMPLEMENTATION.\n  METHOD m.\n${statements}\n  ENDMETHOD.\nENDCLASS.\n`;
  const config = abaplint.Config.getDefault().get();
  config.syntax.version = abaplint.Version.Cloud;
  config.syntax.errorNamespace = ".";
  const registry = new abaplint.Registry(new abaplint.Config(JSON.stringify({ ...config, rules: { parser_error: true, check_syntax: true } })));
  registry.addFile(new abaplint.MemoryFile("zcl_rapt_probe.clas.abap", source));
  registry.addFile(new abaplint.MemoryFile("zprobe.tabl.xml", ZPROBE));
  return registry.parse();
}

/** The issues of abaplint (parser and syntax check) on a method of a class with the statements. */
function abaplintIssues(statements: string): Array<{ key: string; message: string }> {
  return probeRegistry(statements)
    .findIssues()
    .map((i) => ({ key: i.getKey(), message: i.getMessage() }));
}

/** Whether abaplint types the variable v of the statements void ("SELECT_todo…"), alone or as rows. */
function voidTarget(statements: string): boolean {
  const registry = probeRegistry(statements);
  const { spaghetti } = new abaplint.SyntaxLogic(registry, registry.getObject("CLAS", "ZCL_RAPT_PROBE") as abaplint.ABAPObject).run();
  const type = spaghetti.lookupPosition(new abaplint.Position(7, 1), "zcl_rapt_probe.clas.abap")?.findVariable("v")?.getType();
  const row = type instanceof abaplint.BasicTypes.TableType ? type.getRowType() : type;
  return row instanceof abaplint.BasicTypes.VoidType && (row.getVoided() ?? "").startsWith("SELECT_todo");
}

/** The tokens of the statements of a method body (each with its period). */
function statements(body: string): Array<ReturnType<typeof toks>> {
  const source = `CLASS zcl_rapt_probe DEFINITION PUBLIC FINAL CREATE PUBLIC.\n  PUBLIC SECTION.\n    METHODS m.\nENDCLASS.\nCLASS zcl_rapt_probe IMPLEMENTATION.\n  METHOD m.\n${body}\n  ENDMETHOD.\nENDCLASS.\n`;
  const registry = new abaplint.Registry().addFile(new abaplint.MemoryFile("zcl_rapt_probe.clas.abap", source));
  registry.parse();
  const file = (registry.getFirstObject() as abaplint.ABAPObject).getABAPFiles()[0] as abaplint.ABAPFile;
  return file.getStatements().filter((s) => s.getStart().getRow() >= 7 && s.getStart().getRow() < 7 + body.split("\n").length).map((s) => toks(s.getTokens()));
}

function bridge(statement: string): string | undefined {
  const tokens = statements(statement)[0] ?? [];
  return bridgeStatement(tokens)?.text;
}

async function generate(code: string): Promise<{ errors: Diagnostic[]; rewritten: string }> {
  const variant = fixtureVariant({ [ABP]: (c) => c.replace(ANCHOR, `${code}\n${ANCHOR}`) });
  try {
    const project = loadProject(variant.dir);
    const { model, diagnostics } = buildModel(project);
    if (model === undefined) {
      return { errors: diagnostics.items.filter((d) => d.severity === "error"), rewritten: "" };
    }
    const rewritten = abapSources(project, model, new Diagnostics()).find((s) => s.fileName === ABP)?.content ?? "";
    await generateAbap(project, model, diagnostics, { transpile: false });
    return { errors: diagnostics.items.filter((d) => d.severity === "error"), rewritten };
  } finally {
    variant.cleanup();
  }
}

describe("abaplint probes (D180)", () => {
  for (const b of BRIDGES) {
    it(`abaplint does not know ${b.id} yet (${b.release}): remove the bridge once it does`, () => {
      const keys = new Set(abaplintIssues(b.probe).map((i) => i.key));
      const still = b.fails === "parser" ? keys.has("parser_error") : keys.has("check_syntax") || keys.has("parser_error");
      expect(still, `@abaplint/core ${abaplint.Registry.abaplintVersion()} now accepts "${b.construct}": remove the bridge ${b.id} (docs/ABAPLINT_BRIDGES.md)`).toBe(true);
    });
  }
});

describe("abaplint gaps the RAP layers work around (D180)", () => {
  for (const w of WORKAROUNDS.filter((w) => w.fails !== "runtime")) {
    it(`abaplint still has the gap ${w.id} (${w.decision})`, () => {
      const still = w.fails === "parser" ? abaplintIssues(w.probe).some((i) => i.key === "parser_error") : voidTarget(w.probe);
      expect(still, `@abaplint/core ${abaplint.Registry.abaplintVersion()} no longer has the gap "${w.gap}" (${w.probe}): ${w.realign} (docs/ABAPLINT_BRIDGES.md)`).toBe(true);
    });
  }

  it("the probe of a SELECT target sees the forms abaplint types", () => {
    expect(voidTarget("SELECT COUNT(*) FROM zprobe INTO @DATA(v).")).toBe(false);
  });
});

describe("bridges of statements (D180)", () => {
  it("writes DELETE DUPLICATES as a call of the kernel", () => {
    expect(bridge("DELETE DUPLICATES FROM lt_rows.")).toBe("zrap_eml=>delete_duplicates( EXPORTING comparing = `` CHANGING table = lt_rows ).");
    expect(bridge("DELETE DUPLICATES FROM ls_data-rows COMPARING carrier connid.")).toBe("zrap_eml=>delete_duplicates( EXPORTING comparing = `CARRIER CONNID` CHANGING table = ls_data-rows ).");
    expect(bridge("DELETE DUPLICATES FROM <rows> COMPARING ALL FIELDS.")).toBe("zrap_eml=>delete_duplicates( EXPORTING comparing = `*` CHANGING table = <rows> ).");
    expect(bridge("DELETE DUPLICATES FROM lt_ids COMPARING table_line.")).toBe("zrap_eml=>delete_duplicates( EXPORTING comparing = `*` CHANGING table = lt_ids ).");
    expect(() => bridge("DELETE DUPLICATES FROM lt_rows USING KEY sk.")).toThrow(/USING KEY/);
  });

  it("completes a data object used as a condition with IS NOT INITIAL", () => {
    expect(bridge("IF lv_count.")).toBe("IF lv_count IS NOT INITIAL.");
    expect(bridge("ELSEIF ls_row-flag AND lv_text IS INITIAL OR NOT ( lo_object ).")).toBe("ELSEIF ls_row-flag IS NOT INITIAL AND lv_text IS INITIAL OR NOT ( lo_object IS NOT INITIAL ).");
    expect(bridge("WHILE lt_rows[ 1 ]-id AND lv_a BETWEEN 1 AND 5.")).toBe("WHILE lt_rows[ 1 ]-id IS NOT INITIAL AND lv_a BETWEEN 1 AND 5.");
    expect(bridge("CHECK lv_ok.")).toBe("CHECK lv_ok IS NOT INITIAL.");
    // a predicative method call, a predicate and NOT IN stay as they are
    expect(bareOperands(statements("IF lo->is_valid( ) AND lv_a NOT IN lt_range AND lv_b IS NOT BOUND.\nENDIF.")[0]?.slice(1, -1) ?? []).size).toBe(0);
  });

  it("writes a Boolean value expression with xsdbool( )", () => {
    expect(bridge("lv_flag = lv_count > 0.")).toBe("lv_flag = xsdbool( lv_count > 0 ).");
    expect(bridge("ls_row-flag = lv_a AND NOT lv_b.")).toBe("ls_row-flag = xsdbool( lv_a IS NOT INITIAL AND NOT lv_b IS NOT INITIAL ).");
    expect(() => bridge("DATA(lv_flag) = lv_count > 0.")).toThrow(/inline/);
  });

  it("leaves the statements no bridge knows", () => {
    expect(bridge("MERGE INTO ztab USING ( SELECT * FROM zsrc ) AS s ON s~id = ztab~id.")).toBeUndefined();
  });
});

describe("bridges in a behavior pool (D180)", () => {
  it("accepts the constructs of 9.15 to 9.21 and rewrites them on the same lines", async () => {
    const code = [
      "    DATA lt_ids TYPE STANDARD TABLE OF i WITH EMPTY KEY.",
      "    DATA lv_count TYPE i.",
      "    DATA lv_flag TYPE abap_boolean.",
      "    lt_ids = VALUE #( ( 3 ) ( 1 ) ( 3 ) ( 2 ) ( 1 ) ).",
      "    DELETE DUPLICATES FROM lt_ids COMPARING table_line.",
      "    lv_count = lines( lt_ids ).",
      "    IF lv_count AND",
      "       lt_ids IS NOT INITIAL.",
      "      lv_flag = lv_count > 2.",
      "    ENDIF.",
      "    DATA(lv_text) = COND string( WHEN lv_flag THEN `yes` ELSE `no` ) && xsdbool( lv_count ).",
      "    DATA(lv_math) = factorial( 5 ) + binomial( n = 5 k = 2 ) + erf( 1 ) + erfc( 1 ) + erf_inv( '0.5' ) + erfc_inv( '0.5' ) + gamma( 3 ) + log_gamma( 3 ) + gamma_lower( arg = 2 limit = 1 ).",
    ].join("\n");
    const { errors, rewritten } = await generate(code);
    expect(errors).toEqual([]);
    const lines = rewritten.split("\n");
    const at = (text: string): number => lines.findIndex((l) => l.includes(text));
    expect(lines[at("zrap_eml=>delete_duplicates")]).toBe("    zrap_eml=>delete_duplicates( EXPORTING comparing = `*` CHANGING table = lt_ids ).");
    // a statement on two lines stays on two lines
    expect(lines[at("IF lv_count")]).toBe("    IF lv_count IS NOT INITIAL AND lt_ids IS NOT INITIAL.");
    expect(lines[at("IF lv_count") + 1]).toBe("");
    expect(rewritten).toContain("      lv_flag = xsdbool( lv_count > 2 ).");
    expect(rewritten).toContain("COND string( WHEN lv_flag IS NOT INITIAL THEN `yes` ELSE `no` ) && xsdbool( lv_count IS NOT INITIAL ).");
    expect(rewritten).toContain("zrap_eml=>math_factorial( 5 ) + zrap_eml=>math_binomial( n = 5 k = 2 ) + zrap_eml=>math_erf( 1 )");
    expect(rewritten).toContain("zrap_eml=>math_gamma_lower( arg = 2 limit = 1 )");
  });

  it("reports the forms the bridges do not cover (ABP014)", async () => {
    const usingKey = await generate(
      ["    DATA lt_ids TYPE SORTED TABLE OF i WITH NON-UNIQUE KEY table_line WITH NON-UNIQUE SORTED KEY sk COMPONENTS table_line.", "    DELETE DUPLICATES FROM lt_ids USING KEY sk."].join("\n"),
    );
    expect(usingKey.errors.map((e) => e.code)).toEqual(["ABP014"]);
    expect(usingKey.errors[0]?.message).toContain("USING KEY");
    const target = await generate(["    DATA lv_number TYPE i.", "    DATA lt_ids TYPE STANDARD TABLE OF i WITH EMPTY KEY.", "    lv_number = lt_ids IS INITIAL."].join("\n"));
    expect(target.errors.map((e) => e.code)).toEqual(["ABP014"]);
    expect(target.errors[0]?.message).toContain("is typed i:");
    const line = target.rewritten.split("\n").findIndex((l) => l.includes("lv_number = xsdbool(")) + 1;
    expect(target.errors[0]?.line).toBe(line);
  });

  it("calls the kernel for a built-in function of 9.16", async () => {
    const { rewritten } = await generate("    DATA(lv_g) = gamma( 3 ).");
    expect(rewritten).toContain("DATA(lv_g) = zrap_eml=>math_gamma( 3 ).");
  });
});
