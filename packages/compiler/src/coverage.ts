/**
 * The coverage of the ABAP Unit tests (`rapt test --coverage`, decision D237): V8 counts what the
 * transpiled modules execute, their source maps lead back to the ABAP statements.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as abaplint from "@abaplint/core";
import type { Project } from "./input/project.js";
import { abaplintRegistry } from "./ir/handlers.js";
import { TEST_INCLUDE } from "./gen/abap/unit-tests.js";

/** A method of a file: its executable statements, by line. */
export interface MethodCoverage {
  /** `ZCL_FOO->BAR`. */
  name: string;
  line: number;
  statements: number;
  covered: number;
}

export interface FileCoverage {
  /** From the root of the project, with `/`. */
  file: string;
  statements: number;
  covered: number;
  methods: MethodCoverage[];
  /** The lines with an executable statement, and how often it ran. */
  lines: Array<{ line: number; hits: number }>;
}

type Statement = ReturnType<abaplint.ABAPFile["getStatements"]>[number];

interface Position {
  line: number;
  column: number;
}
/** How often the code of a position of an ABAP file ran. */
type Hit = Position & { hits: number };

interface V8Coverage {
  result: Array<{ url: string; functions: Array<{ ranges: Array<{ startOffset: number; endOffset: number; count: number }> }> }>;
}

/** What is not executed by itself: the declarations, the ends of the blocks, the branches without a condition. */
const NOT_EXECUTABLE = /^(End|Data|Type|Constant|Static|FieldSymbol|Include|Else$|Try$|Catch|Cleanup|When|Comment|Empty|Public|Private|Protected|NativeSQL|Ranges|TestSeam|TestInjection)/;

/** The coverage of the classes of the project; `coverageDir` is what Node.js wrote for NODE_V8_COVERAGE, `abapDir` the modules. */
export function readCoverage(project: Project, coverageDir: string, abapDir: string): FileCoverage[] {
  const hits = abapHits(coverageDir, abapDir);
  const registry = abaplintRegistry(project);
  const files: FileCoverage[] = [];
  for (const source of project.files.filter((f) => f.component === undefined && f.type === "CLAS" && f.extension.endsWith("abap") && !TEST_INCLUDE.test(f.fileName))) {
    const object = registry.getObject("CLAS", source.name);
    const file = object instanceof abaplint.ABAPObject ? object.getABAPFileByName(source.fileName) : undefined;
    const found = hits.get(source.fileName.toLowerCase()) ?? [];
    if (file === undefined) {
      continue;
    }
    const tests = new Set(file.getInfo().listClassDefinitions().filter((c) => c.isForTesting).map((c) => c.name.toUpperCase()));
    const methods: MethodCoverage[] = [];
    const lines = new Map<number, number>();
    let owner = "";
    let method: MethodCoverage | undefined;
    for (const statement of file.getStatements()) {
      const kind = statement.get().constructor.name;
      if (kind === "ClassImplementation") {
        owner = statement.getTokens()[1]?.getStr().toUpperCase() ?? "";
      } else if (kind === "MethodImplementation" && !tests.has(owner)) {
        method = { name: `${owner}->${statement.getTokens().slice(1, -1).map((t) => t.getStr()).join("").toUpperCase()}`, line: statement.getStart().getRow(), statements: 0, covered: 0 };
        methods.push(method);
      } else if (kind === "EndMethod") {
        method = undefined;
      } else if (method !== undefined && !NOT_EXECUTABLE.test(kind)) {
        const count = statementHits(statement, found);
        method.statements++;
        if (count > 0) method.covered++;
        const line = statement.getStart().getRow();
        // two statements on a line: the line is covered when both are
        lines.set(line, Math.min(lines.get(line) ?? count, count));
      }
    }
    const statements = methods.reduce((n, m) => n + m.statements, 0);
    if (statements > 0) {
      files.push({ file: source.path, statements, covered: methods.reduce((n, m) => n + m.covered, 0), methods, lines: [...lines].map(([line, count]) => ({ line, hits: count })) });
    }
  }
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

function statementHits(statement: Statement, hits: readonly Hit[]): number {
  const start = statement.getStart();
  const end = statement.getEnd();
  const own = hits.filter((h) => h.line >= start.getRow() && h.line <= end.getRow());
  // the columns separate the statements of one line; a rewritten statement may have others
  const within = own.filter((h) => (h.line > start.getRow() || h.column >= start.getCol()) && (h.line < end.getRow() || h.column < end.getCol()));
  return Math.max(0, ...(within.length > 0 ? within : own).map((h) => h.hits));
}

/** The positions of the ABAP files (by name, in lower case) that have JavaScript code, with its counts. */
function abapHits(coverageDir: string, abapDir: string): Map<string, Hit[]> {
  const modules = new Map<string, V8Coverage["result"][number]["functions"]>();
  for (const name of readdirSync(coverageDir).filter((n) => n.endsWith(".json"))) {
    const { result } = JSON.parse(readFileSync(path.join(coverageDir, name), "utf8")) as V8Coverage;
    for (const { url, functions } of result) {
      if (!url.startsWith("file:")) continue;
      const file = fileURLToPath(url);
      if (path.dirname(file) === path.resolve(abapDir)) modules.set(path.basename(file), functions);
    }
  }
  const hits = new Map<string, Hit[]>();
  for (const name of readdirSync(abapDir).filter((n) => n.endsWith(".map"))) {
    const module = name.slice(0, -".map".length);
    const map = JSON.parse(readFileSync(path.join(abapDir, name), "utf8")) as { sources: string[]; mappings: string };
    // the shortest range first: V8 nests them, the innermost has the count
    const ranges = (modules.get(module) ?? []).flatMap((f) => f.ranges).sort((a, b) => a.endOffset - a.startOffset - (b.endOffset - b.startOffset));
    const offsets = lineOffsets(readFileSync(path.join(abapDir, module), "utf8"));
    for (const segment of segments(map.mappings)) {
      const source = decodeURIComponent(path.posix.basename(map.sources[segment.source] ?? "")).toLowerCase();
      const offset = (offsets[segment.generatedLine] ?? 0) + segment.generatedColumn;
      const count = ranges.find((r) => r.startOffset <= offset && offset < r.endOffset)?.count ?? 0;
      const list = hits.get(source) ?? [];
      list.push({ line: segment.line + 1, column: segment.column + 1, hits: count });
      hits.set(source, list);
    }
  }
  return hits;
}

function lineOffsets(text: string): number[] {
  const offsets = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) offsets.push(i + 1);
  return offsets;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The segments of the `mappings` of a source map (revision 3), every number from 0. */
export function segments(mappings: string): Array<{ generatedLine: number; generatedColumn: number; source: number; line: number; column: number }> {
  const result = [];
  let source = 0;
  let line = 0;
  let column = 0;
  for (const [generatedLine, group] of mappings.split(";").entries()) {
    let generatedColumn = 0;
    for (const segment of group.split(",").filter((s) => s !== "")) {
      const values: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = BASE64.indexOf(char);
        value += (digit & 31) << shift;
        if ((digit & 32) !== 0) {
          shift += 5;
        } else {
          values.push((value & 1) === 1 ? -(value >> 1) : value >> 1);
          value = 0;
          shift = 0;
        }
      }
      generatedColumn += values[0] ?? 0;
      if (values.length < 4) continue; // JavaScript without a source
      source += values[1] ?? 0;
      line += values[2] ?? 0;
      column += values[3] ?? 0;
      result.push({ generatedLine, generatedColumn, source, line, column });
    }
  }
  return result;
}

const percent = (covered: number, statements: number): string => `${statements === 0 ? 100 : Math.floor((covered * 100) / statements)} %`;

/** The report of `rapt test --coverage`: the files, their methods that are not covered in full, the lines nothing ran. */
export function formatCoverage(files: readonly FileCoverage[]): string {
  const lines = ["", "Coverage (statements)"];
  for (const file of files) {
    lines.push(`${percent(file.covered, file.statements).padStart(6)}  ${file.file} (${file.covered}/${file.statements})`);
    for (const m of file.methods.filter((x) => x.covered < x.statements)) {
      const next = file.methods.find((x) => x.line > m.line)?.line ?? Infinity;
      const missed = file.lines.filter((l) => l.hits === 0 && l.line > m.line && l.line < next).map((l) => l.line);
      lines.push(`${percent(m.covered, m.statements).padStart(10)}  ${m.name}: line${missed.length === 1 ? "" : "s"} ${intervals(missed, file.lines.map((l) => l.line))}`);
    }
  }
  const covered = files.reduce((n, f) => n + f.covered, 0);
  const statements = files.reduce((n, f) => n + f.statements, 0);
  lines.push(`${percent(covered, statements).padStart(6)}  all (${covered}/${statements})`);
  return `${lines.join("\n")}\n`;
}

/** `12-15, 20`: lines that follow each other among the executable ones. */
function intervals(missed: readonly number[], executable: readonly number[]): string {
  const parts: Array<[number, number]> = [];
  for (const line of missed) {
    const last = parts.at(-1);
    if (last !== undefined && !executable.some((l) => l > last[1] && l < line)) last[1] = line;
    else parts.push([line, line]);
  }
  return parts.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(", ");
}

/** The LCOV file the CI servers and the editors read. */
export function lcov(files: readonly FileCoverage[]): string {
  return files
    .map((f) =>
      [
        "TN:",
        `SF:${f.file}`,
        ...f.methods.flatMap((m) => [`FN:${m.line},${m.name}`, `FNDA:${m.covered > 0 ? 1 : 0},${m.name}`]),
        `FNF:${f.methods.length}`,
        `FNH:${f.methods.filter((m) => m.covered > 0).length}`,
        ...f.lines.map((l) => `DA:${l.line},${l.hits}`),
        `LF:${f.lines.length}`,
        `LH:${f.lines.filter((l) => l.hits > 0).length}`,
        "end_of_record",
      ].join("\n") + "\n",
    )
    .join("");
}
