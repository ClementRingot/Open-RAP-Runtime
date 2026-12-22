// The conformance indicators (D193): what is known of the distance between Open RAP Runtime and SAP
// BAIP, counted from the files the tests keep true. Used by scripts/conformance.mjs.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const json = (...parts) => JSON.parse(readFileSync(path.join(...parts), "utf8"));

/** The latest release of SAP BAIP with a round trip: the last folder of conformance/btp/. */
function latestTrial(root) {
  const releases = readdirSync(path.join(root, "conformance", "btp"), { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d+$/.test(e.name));
  return releases.map((e) => e.name).sort((a, b) => Number(a) - Number(b)).at(-1);
}

/** The counts of the table that opens metadata-diff.md (`rapt conformance compare`, D90). */
export function metadataCounts(markdown) {
  const row = (label) => {
    const match = new RegExp(`^\\| ${label} \\| (\\d+) \\| (\\d*) ?\\|$`, "m").exec(markdown);
    if (match === null) throw new Error(`metadata-diff.md: no row "${label}"`);
    return { structure: Number(match[1]), annotations: Number(match[2]) };
  };
  return { same: row("Same").structure, onlySap: row("Only on SAP BAIP"), onlyHere: row("Only in Open RAP Runtime"), different: row("Different") };
}

/**
 * The lines of the tables and of the lists of each section of KNOWN_GAPS.md, without the solved
 * ones. Printed, neither recorded nor checked: writing a gap down must stay free, and two pull
 * requests that each add one would merge into a wrong count.
 */
export function gapsBySection(markdown) {
  const sections = {};
  for (const section of markdown.split(/^## /m).slice(1)) {
    const [title, ...lines] = section.split("\n");
    const rows = lines.filter((line, i) => /^\|/.test(line) && !/^\|\s*-/.test(line) && !/^\|\s*-/.test(lines[i + 1] ?? ""));
    const open = [...rows, ...lines.filter((line) => /^- /.test(line))].filter((line) => !/\|\s*Solved[^|]*\|\s*$/.test(line));
    sections[title.replace(/ \([^)]*D\d[^)]*\)$/, "").trim()] = open.length;
  }
  return sections;
}

/** The report, from the files of the repository `root`. */
export function conformanceReport(root) {
  const trial = latestTrial(root);
  const negative = json(root, "fixtures", "negative", "cases.json").cases;
  const settled = negative.filter((c) => c.sap !== null);
  const here = (c) => (c.expect.code === null ? "activates" : "refuses");
  const cases = path.join(root, "packages", "runtime", "test", "fe-protocol", "cases");
  const protocol = { har: { cases: 0, failing: 0 }, specification: { cases: 0, failing: 0 } };
  for (const name of readdirSync(cases).filter((n) => n.endsWith(".json"))) {
    const file = json(cases, name);
    protocol[file.source].cases += file.cases.length;
    protocol[file.source].failing += file.cases.filter((c) => c.fails !== undefined).length;
  }
  return {
    release: trial,
    verdicts: { cases: negative.length, settled: settled.length, identical: settled.filter((c) => c.sap.outcome === here(c)).length },
    metadata: metadataCounts(readFileSync(path.join(root, "conformance", "btp", trial, "metadata-diff.md"), "utf8")),
    protocol: { recorded: protocol.har, specification: protocol.specification },
  };
}

/** The indicators that must not go back: their value, and whether more is better. */
function indicators(report) {
  const { verdicts, metadata, protocol } = report;
  const list = [
    ["verdicts.settled", verdicts.settled, "more"],
    ["verdicts.different", verdicts.settled - verdicts.identical, "less"],
    ["metadata.same", metadata.same, "more"],
  ];
  for (const kind of ["onlySap", "onlyHere", "different"]) {
    list.push([`metadata.${kind}.structure`, metadata[kind].structure, "less"], [`metadata.${kind}.annotations`, metadata[kind].annotations, "less"]);
  }
  for (const source of ["recorded", "specification"]) {
    list.push([`protocol.${source}.cases`, protocol[source].cases, "more"], [`protocol.${source}.failing`, protocol[source].failing, "less"]);
  }
  return list;
}

/**
 * What goes back between two reports. The $metadata of two releases of SAP BAIP is not comparable:
 * a new round trip starts a new reference. `accepted`: { indicator, from, to, reason }.
 */
export function regressions(before, after, accepted = []) {
  const old = new Map(indicators(before).map(([name, value]) => [name, value]));
  return indicators(after)
    .filter(([name]) => before.release === after.release || !name.startsWith("metadata."))
    .map(([indicator, to, better]) => ({ indicator, from: old.get(indicator), to, better }))
    .filter(({ from, to, better }) => (better === "more" ? to < from : to > from))
    .filter(({ indicator, from, to }) => !accepted.some((a) => a.indicator === indicator && a.from === from && a.to === to && a.reason))
    .map(({ indicator, from, to }) => ({ indicator, from, to }));
}

/** conformance/accepted.json, when there is one. */
export function acceptedRegressions(root) {
  const file = path.join(root, "conformance", "accepted.json");
  return existsSync(file) ? json(file) : [];
}
