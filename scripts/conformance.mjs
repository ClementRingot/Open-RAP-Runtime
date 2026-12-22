// The conformance indicators (D193): `pnpm conformance` writes conformance/report.json;
// `--against <git ref>` compares it with the report of that commit and fails when one goes back.

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acceptedRegressions, conformanceReport, gapsBySection, regressions } from "./lib/conformance.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const at = process.argv.indexOf("--against");
const report = conformanceReport(ROOT);
const total = (sections) => Object.values(sections).reduce((a, b) => a + b, 0);
const gaps = gapsBySection(readFileSync(path.join(ROOT, "KNOWN_GAPS.md"), "utf8"));

if (at === -1) {
  writeFileSync(path.join(ROOT, "conformance", "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log("conformance/report.json written");
  console.log(`Known gaps: ${total(gaps)}`);
  for (const [section, count] of Object.entries(gaps)) {
    console.log(`  ${String(count).padStart(3)}  ${section}`);
  }
} else {
  const ref = process.argv[at + 1];
  if (ref === undefined) {
    console.error("usage: node scripts/conformance.mjs [--against <git ref>]");
    process.exit(2);
  }
  // a wrong ref is an error; a commit from before the report has nothing to compare
  if (spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: ROOT }).status !== 0) {
    console.error(`${ref} is not a commit of this repository`);
    process.exit(2);
  }
  const known = execFileSync("git", ["ls-tree", "--name-only", ref, "conformance/report.json"], { cwd: ROOT, encoding: "utf8" }).trim() !== "";
  const gapsBefore = gapsBySection(execFileSync("git", ["show", `${ref}:KNOWN_GAPS.md`], { cwd: ROOT, encoding: "utf8" }));
  console.log(`Known gaps: ${total(gapsBefore)} → ${total(gaps)}`);
  if (!known) {
    console.log(`${ref} has no conformance/report.json: nothing to compare`);
    process.exit(0);
  }
  const before = JSON.parse(execFileSync("git", ["show", `${ref}:conformance/report.json`], { cwd: ROOT, encoding: "utf8" }));
  const back = regressions(before, report, acceptedRegressions(ROOT));
  for (const { indicator, from, to } of back) {
    console.error(`✗ ${indicator}: ${from} → ${to}`);
  }
  if (back.length > 0) {
    console.error("The conformance with SAP BAIP goes back. When it is meant (a fixture that changes), say why in conformance/accepted.json: conformance/README.md.");
    process.exit(1);
  }
  console.log(`✓ conformance: no indicator goes back from ${ref}`);
}
