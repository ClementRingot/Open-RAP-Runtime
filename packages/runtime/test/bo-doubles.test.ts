/**
 * The RAP BO test doubles (decision D194): the test classes of the variant `bodoubles` (the ones to
 * run on a trial system, conformance/btp/round-3.md), and the cases around them.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { UnitTestResult } from "@open-rap/model";
import { runUnitTests } from "../src/unit.js";
import { generatedVariant, variantChanges } from "./helpers.js";

let results: UnitTestResult[] = [];

const failures = (cls: string): string[] =>
  results.filter((r) => r.class === cls && r.status !== "passed").map((r) => `${r.method} ${r.status}: ${r.alerts.map((a) => `${a.message}${a.expected === undefined ? "" : ` (expected ${a.expected}, actual ${a.actual ?? ""})`} at ${a.file ?? ""}:${a.line ?? ""}`).join("; ")}`);

describe("RAP BO test doubles", () => {
  beforeAll(async () => {
    const built = await generatedVariant(variantChanges("bodoubles"), { tests: true });
    results = (await runUnitTests({ dir: built.dir, env: {} })).tests;
  });

  it.each([
    ["LTC_BUFFER", 10],
    ["LTC_MOCK", 6],
  ])("runs the tests of round 3: %s", (cls, count) => {
    expect(failures(cls)).toEqual([]);
    expect(results.filter((r) => r.class === cls)).toHaveLength(count);
  });
});
