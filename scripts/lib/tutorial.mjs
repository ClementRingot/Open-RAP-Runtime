// What scripts/clean-machine.mjs reads in docs/TUTORIAL.md (D198).

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The commands of the tutorial: the lines of its `sh` blocks without comments, and its inline code. */
export function commands(tutorial) {
  const blocks = [...tutorial.matchAll(/^```sh\n([\s\S]*?)^```/gm)].flatMap((m) => m[1].split("\n"));
  return new Set(blocks.map((line) => line.replace(/\s+#.*$/, "").trim()).filter((line) => line !== "" && !line.startsWith("#")));
}

/** Fails for a command the tutorial does not print. */
export function documented(tutorial, command) {
  const known = commands(tutorial);
  // `npm start` is there with its variables
  if (![...known].some((line) => line === command || line.endsWith(` ${command}`))) {
    throw new Error(`docs/TUTORIAL.md does not print the command: ${command}`);
  }
}

/** The lines the tutorial adds for the VAT number: file → text. */
export function addedLines(tutorial) {
  const block = /\*\*A change\.\*\*[\s\S]*?```\n([\s\S]*?)```/.exec(tutorial)?.[1];
  if (block === undefined) {
    throw new Error("docs/TUTORIAL.md has no change to follow (A change.)");
  }
  const files = new Map();
  let file;
  for (const line of block.split("\n").filter((l) => l.trim() !== "")) {
    const named = /^(src\/\S+)\s+(.*)$/.exec(line);
    file = named?.[1] ?? file;
    const text = (named?.[2] ?? line).trim().replace(/\s{2,}\(.*\)$/, "");
    files.set(file, [...(files.get(file) ?? []), text]);
  }
  return files;
}

/** After which line of each file a reader writes them. */
const AFTER = new Map([
  ["src/zmg_customer.tabl.astabl", /^ *phone .*\n/m],
  ["src/zmg_r_customer.ddls.asddls", /^ *phone .*\n/m],
  ["src/zmg_c_customer.ddls.asddls", /^ *PhoneNumber,\n/m],
  ["src/zmg_r_customer.bdef.asbdef", /^ *PhoneNumber .*\n/m],
  ["src/zmg_c_customer.ddlx.asddlxs", /^ *PhoneNumber;\n/m],
]);

/** Writes the change of the tutorial into the sources. */
export function addField(tutorial, project) {
  for (const [name, lines] of addedLines(tutorial)) {
    const file = path.join(project, name);
    const source = readFileSync(file, "utf8");
    const at = AFTER.get(name)?.exec(source);
    if (at === null || at === undefined) {
      throw new Error(`${name}: no place for the lines of the tutorial`);
    }
    const end = at.index + at[0].length;
    writeFileSync(file, `${source.slice(0, end)}${lines.map((line) => `  ${line}\n`).join("")}${source.slice(end)}`);
  }
}
