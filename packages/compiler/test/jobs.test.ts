/**
 * Application jobs (D135): the job catalog entries (SAJC001, SAJC002, SAJC003), the job templates
 * (SAJT001, SAJT002, SAJT003), the classes of the jobs in the rewrite pass and the table of the jobs.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Diagnostics } from "../src/diagnostics.js";
import { abapSources } from "../src/gen/abap/generate.js";
import { generateSql } from "../src/gen/sql.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const RUN_CLASS = `CLASS zcl_rt_job DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_apj_rt_run.
    DATA p_text TYPE c LENGTH 40.
    DATA s_id TYPE RANGE OF zrt_travel-travel_id.
    CONSTANTS c_max TYPE i VALUE 10.
  PRIVATE SECTION.
    DATA hidden TYPE i.
ENDCLASS.

CLASS zcl_rt_job IMPLEMENTATION.
  METHOD if_apj_rt_run~execute.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( ( TravelUUID = '1' Description = p_text ) ).
  ENDMETHOD.
ENDCLASS.
`;

const LEGACY_CLASS = `CLASS zcl_rt_legacy DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_apj_dt_exec_object.
    INTERFACES if_apj_rt_exec_object.
ENDCLASS.

CLASS zcl_rt_legacy IMPLEMENTATION.
  METHOD if_apj_dt_exec_object~get_parameters.
    CLEAR et_parameter_def.
  ENDMETHOD.
  METHOD if_apj_rt_exec_object~execute.
    CLEAR it_parameters.
  ENDMETHOD.
ENDCLASS.
`;

const OTHER_CLASS = `CLASS zcl_rt_other DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
ENDCLASS.

CLASS zcl_rt_other IMPLEMENTATION.
ENDCLASS.
`;

const catalog = (className: string, parameters: object[]): string =>
  JSON.stringify({ formatVersion: "1", header: { description: "Job", originalLanguage: "en" }, generalInformation: { className }, parameters }, null, 2);

const template = (catalogName: string, parameters: object): string =>
  JSON.stringify({ formatVersion: "1", header: { description: "Template", originalLanguage: "en" }, generalInformation: { catalogName }, parameters }, null, 2);

function project(changes: Parameters<typeof fixtureVariant>[0]) {
  const variant = fixtureVariant(changes);
  cleanups.push(variant.cleanup);
  const loaded = loadProject(variant.dir);
  return { loaded, ...buildModel(loaded) };
}

const codes = (diagnostics: Diagnostics): string[] => diagnostics.items.filter((i) => /^SAJ[CT]/.test(i.code)).map((i) => `${i.code} ${i.message}`);

describe("application jobs (D135)", () => {
  it("are catalog entries of a class and templates of their values", () => {
    const { loaded, model, diagnostics } = project({
      "zcl_rt_job.clas.abap": RUN_CLASS,
      "zcl_rt_legacy.clas.abap": LEGACY_CLASS,
      "zrt_job.sajc.json": catalog("zcl_rt_job", [{ name: "p_text", title: "Text", mandatory: true }, { name: "S_ID" }]),
      "zrt_legacy.sajc.json": catalog("ZCL_RT_LEGACY", [{ name: "P_FAIL", hidden: true }]),
      "zrt_job_t.sajt.json": template("ZRT_JOB", {
        singleValueParameters: [{ name: "P_TEXT", value: "Hello" }],
        valueRangesParameters: [
          {
            name: "S_ID",
            valueRanges: [
              { sign: "include", option: "between", low: "00000001", high: "00000009" },
              { sign: "exclude", option: "EQ", low: "00000005" },
            ],
          },
        ],
      }),
    });
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    expect(model?.services?.jobs).toBe(true);
    expect(model?.jobs?.catalogs.map((c) => [c.name, c.className, c.kind, c.text, c.parameters])).toEqual([
      ["ZRT_JOB", "ZCL_RT_JOB", "run", "Job", [{ name: "P_TEXT", title: "Text", mandatory: true }, { name: "S_ID" }]],
      ["ZRT_LEGACY", "ZCL_RT_LEGACY", "legacy", "Job", [{ name: "P_FAIL", hidden: true }]],
    ]);
    expect(model?.jobs?.templates.map((t) => [t.name, t.catalog, t.parameters])).toEqual([
      [
        "ZRT_JOB_T",
        "ZRT_JOB",
        [
          { name: "P_TEXT", ranges: [{ sign: "I", option: "EQ", low: "Hello", high: "" }] },
          {
            name: "S_ID",
            ranges: [
              { sign: "I", option: "BT", low: "00000001", high: "00000009" },
              { sign: "E", option: "EQ", low: "00000005", high: "" },
            ],
          },
        ],
      ],
    ]);
    expect(generateSql(model!).schema).toContain(`CREATE TABLE IF NOT EXISTS "rapt_application_job"`);
    // the classes of the jobs are rewritten (their EML) and transpiled with cl_apj_rt_api
    const check = new Diagnostics();
    const sources = abapSources(loaded, model!, check);
    expect(check.items.filter((i) => i.severity === "error")).toEqual([]);
    expect(sources.find((s) => s.fileName === "zcl_rt_job.clas.abap")?.content).toMatch(/zrap_eml=>/);
    expect(sources.some((s) => s.fileName === "cl_apj_rt_api.clas.abap")).toBe(true);
    expect(sources.some((s) => s.fileName === "zrap_cl_apj_runner.clas.abap")).toBe(true);
  });

  it("are checked against their classes and catalog entries", () => {
    const { diagnostics } = project({
      "zcl_rt_job.clas.abap": RUN_CLASS,
      "zcl_rt_legacy.clas.abap": LEGACY_CLASS,
      "zcl_rt_other.clas.abap": OTHER_CLASS,
      "zrt_job.sajc.json": catalog("ZCL_RT_JOB", [{ name: "P_TEXT" }, { name: "HIDDEN" }, { name: "C_MAX" }]),
      "zrt_legacy.sajc.json": catalog("ZCL_RT_LEGACY", [{ name: "P_TOO_LONG_NAME" }]),
      "zrt_other.sajc.json": catalog("ZCL_RT_OTHER", []),
      "zrt_missing.sajc.json": catalog("ZCL_RT_MISSING", []),
      "zrt_nothing.sajc.json": JSON.stringify({ formatVersion: "1", generalInformation: {} }),
      "zrt_broken.sajc.json": "{",
      "zrt_job_t.sajt.json": template("ZRT_JOB", {
        singleValueParameters: [{ name: "P_UNKNOWN", value: "x" }],
        valueRangesParameters: [{ name: "P_TEXT", valueRanges: [{ sign: "include", option: "around", low: "x" }] }],
      }),
      "zrt_orphan_t.sajt.json": template("ZRT_NONE", {}),
      "zrt_broken_t.sajt.json": "[",
    });
    expect(codes(diagnostics)).toEqual(
      expect.arrayContaining([
        "SAJC003 ZRT_JOB: the parameter HIDDEN is not a public attribute of the class ZCL_RT_JOB",
        "SAJC003 ZRT_JOB: the parameter C_MAX is not a public attribute of the class ZCL_RT_JOB",
        "SAJC003 ZRT_LEGACY: the parameter P_TOO_LONG_NAME is longer than 8 characters (a selname of IF_APJ_DT_EXEC_OBJECT)",
        "SAJC002 ZRT_OTHER: the class ZCL_RT_OTHER implements neither IF_APJ_RT_RUN nor IF_APJ_RT_EXEC_OBJECT",
        "SAJC002 ZRT_MISSING: the class ZCL_RT_MISSING is not in the sources",
        "SAJC001 ZRT_NOTHING: the job catalog entry has no class (generalInformation.className)",
        expect.stringMatching(/^SAJC001 ZRT_BROKEN: unreadable job catalog entry/),
        "SAJT003 ZRT_JOB_T: the job catalog entry ZRT_JOB has no parameter P_UNKNOWN",
        "SAJT003 ZRT_JOB_T: P_TEXT: unknown option around",
        "SAJT002 ZRT_ORPHAN_T: unknown job catalog entry ZRT_NONE",
        expect.stringMatching(/^SAJT001 ZRT_BROKEN_T: unreadable job template/),
      ]),
    );
    const hidden = diagnostics.items.find((i) => i.message.includes("HIDDEN"));
    expect(hidden?.file).toMatch(/zrt_job\.sajc\.json$/);
    expect(hidden?.line).toBeGreaterThan(1);
  });
});
