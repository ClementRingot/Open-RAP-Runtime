// The conformance indicators (D193): the report of the repository is up to date, and what goes back.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { acceptedRegressions, conformanceReport, gapsBySection, metadataCounts, regressions } from "./conformance.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const change = (report, edit) => {
  const copy = structuredClone(report);
  edit(copy);
  return copy;
};

describe("conformance indicators (D193)", () => {
  const report = conformanceReport(ROOT);

  it("conformance/report.json is up to date (pnpm conformance)", () => {
    expect(JSON.parse(readFileSync(`${ROOT}/conformance/report.json`, "utf8"))).toEqual(report);
  });

  it("gives every known gap its status for 1.x (D196)", () => {
    const sections = readFileSync(`${ROOT}/KNOWN_GAPS.md`, "utf8").split(/^## /m).slice(1).filter((s) => !/^(Not planned|Status for 1\.x)/.test(s));
    const rows = sections.flatMap((s) => s.split("\n").filter((line, i, all) => /^\| /.test(line) && !/^\|\s*-/.test(all[i + 1] ?? "")));
    const status = /\| (Accepted|SAP trial|Before 1\.0|Planned \((phase \d|D\d+)\)|Solved \([MD]\d+\)) \|$/;
    expect(rows.length).toBeGreaterThan(150);
    expect(rows.filter((row) => !status.test(row))).toEqual([]);
  });

  it("counts the lines of the gaps, without the header and the solved ones", () => {
    const markdown = "# Gaps\n\n## CDS (D86)\n\nText.\n\n| Gap | Status |\n|---|---|\n| a | no |\n| b | Solved (M4) |\n| c | Solved for x, not for y | no |\n\n## Draft\n\n- one\n- two\n  - detail\n";
    expect(gapsBySection(markdown)).toEqual({ CDS: 2, Draft: 2 });
  });

  it("reads the table of rapt conformance compare", () => {
    const table = "| Same | 314 | |\n| Only on SAP BAIP | 1 | 75 |\n| Only in Open RAP Runtime | 20 | 39 |\n| Different | 4 | 2 |\n";
    expect(metadataCounts(table)).toEqual({ same: 314, onlySap: { structure: 1, annotations: 75 }, onlyHere: { structure: 20, annotations: 39 }, different: { structure: 4, annotations: 2 } });
    expect(() => metadataCounts("")).toThrow('no row "Same"');
  });

  it("nothing goes back when nothing changes, or when it improves", () => {
    expect(regressions(report, report)).toEqual([]);
    expect(regressions(report, change(report, (r) => { r.metadata.same += 1; r.metadata.onlySap.annotations -= 1; r.protocol.recorded.cases += 1; }))).toEqual([]);
  });

  it("names what goes back, unless it is accepted with a reason", () => {
    const worse = change(report, (r) => { r.metadata.different.structure += 1; r.protocol.recorded.failing += 1; });
    const { structure } = report.metadata.different;
    expect(regressions(report, worse)).toEqual([
      { indicator: "metadata.different.structure", from: structure, to: structure + 1 },
      { indicator: "protocol.recorded.failing", from: report.protocol.recorded.failing, to: report.protocol.recorded.failing + 1 },
    ]);
    const accepted = { indicator: "metadata.different.structure", from: structure, to: structure + 1 };
    expect(regressions(report, worse, [accepted])).toHaveLength(2);
    expect(regressions(report, worse, [{ ...accepted, reason: "a new entity" }])).toHaveLength(1);
  });

  it("a verdict of SAP that differs goes back, one more verdict does not", () => {
    const settle = (identical) => change(report, (r) => { r.verdicts.settled += 1; r.verdicts.identical += identical; });
    expect(regressions(report, settle(1))).toEqual([]);
    expect(regressions(report, settle(0)).map((r) => r.indicator)).toEqual(["verdicts.different"]);
  });

  it("another release starts a new reference for the $metadata", () => {
    expect(regressions(report, change(report, (r) => { r.release = "2702"; r.metadata.same = 0; }))).toEqual([]);
  });

  it("each accepted regression has its reason", () => {
    for (const a of acceptedRegressions(ROOT)) {
      expect(a).toEqual({ indicator: expect.any(String), from: expect.any(Number), to: expect.any(Number), reason: expect.stringMatching(/\S/) });
    }
  });
});
