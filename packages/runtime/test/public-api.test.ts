/**
 * The public contract (D184): docs/public-api.json records what docs/PUBLIC_API.md promises, and
 * this test compares it with the code. An entry that disappears breaks the users of Open RAP
 * Runtime; a new one is recorded, so that it is protected from then on:
 *
 *   UPDATE_PUBLIC_API=1 npx vitest run packages/runtime/test/public-api.test.ts
 *
 * adds the new entries. It never removes one: that is done by hand, under the rules of
 * docs/PUBLIC_API.md.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { FastifyInstance } from "fastify";
import { PGliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COMMANDS, main, OPTIONS } from "../../compiler/src/cli.js";
import { LAUNCHPAD_SCHEMA, PROJECT_SCHEMAS, readSchema, type JsonSchema } from "../../compiler/src/input/json-schema.js";
import { COMMAND_USAGE } from "../src/command.js";
import { BACKUP_FORMAT, BACKUP_VERSION } from "../src/db/backup.js";
import { createDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import * as runtime from "../src/index.js";
import { createLaunchpad } from "../src/launchpad/server.js";
import { start, type RunningServer } from "../src/server.js";
import { FIXTURE_DIR, generatedVariant, SERVICE, testLaunchpad } from "./helpers.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const FILE = path.join(REPO, "docs", "public-api.json");

interface Contract {
  commands: string[];
  options: string[];
  serverCommands: string[];
  checkOutput: string[];
  files: Record<string, string[]>;
  environment: string[];
  applicationRoutes: string[];
  launchpadRoutes: string[];
  runtimeExports: string[];
  tables: string[];
  diagnostics: string[];
  backup: { format: string; version: number };
}

const recorded = JSON.parse(readFileSync(FILE, "utf8")) as Contract;

/** Variables the servers read that are not part of the contract: the development loop and the diagnosis. */
const INTERNAL_VARIABLES = new Set(["DEV_LAUNCHPAD", "RAPT_DEBUG", "VCAP_APPLICATION", "VCAP_SERVICES"]);

function sources(...packages: string[]): string {
  return packages
    .flatMap((name) => {
      const dir = path.join(REPO, "packages", name, "src");
      return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(path.join(dir, f), "utf8"));
    })
    .join("\n");
}

const matches = (text: string, pattern: RegExp): string[] => [...new Set([...text.matchAll(pattern)].map((m) => m[1] as string))].sort();

/** The settings of a schema, by path, with the values of the enumerations: `ui.overview.cards[].type = list`. */
function settings(schema: JsonSchema, root: JsonSchema = schema, where = ""): string[] {
  const s = schema.$ref === undefined ? schema : (root.$defs?.[schema.$ref.replace("#/$defs/", "")] as JsonSchema);
  const at = (name: string): string => (where === "" ? name : `${where}.${name}`);
  return [
    ...(s.enum ?? []).map((v) => `${where} = ${String(v)}`),
    ...Object.entries(s.properties ?? {}).flatMap(([name, value]) => [at(name), ...settings(value, root, at(name))]),
    ...(typeof s.additionalProperties === "object" ? settings(s.additionalProperties, root, at("*")) : []),
    ...(s.items === undefined ? [] : settings(s.items, root, `${where}[]`)),
    ...(s.anyOf ?? []).flatMap((option) => settings(option, root, where)),
  ];
}

/** The variables of the table of the guide: `DESTINATION_<NAME>_URL`, then `_USER` for `DESTINATION_<NAME>_USER`. */
function documentedVariables(): string[] {
  const guide = readFileSync(path.join(REPO, "docs", "GUIDE.md"), "utf8");
  const section = guide.slice(guide.indexOf("## 12. Environment variables"), guide.indexOf("## 12b."));
  return section
    .split("\n")
    .filter((line) => line.startsWith("| `"))
    .flatMap((line) => matches((line.split("|")[1] ?? "").replace(/\([^)]*\)/g, ""), /`([^`]+)`/g).map((name) => (name.startsWith("_") ? `DESTINATION_<NAME>${name}` : name)))
    .sort();
}

const unique = (list: string[]): string[] => [...new Set(list)].sort();

describe("public contract (docs/PUBLIC_API.md)", () => {
  let server: RunningServer;
  let launchpad: FastifyInstance;
  let output: string[];

  beforeAll(async () => {
    const fixture = await generatedVariant({ "../rapt/mcp.json": "{}" });
    const env = { PUBLIC_URL: "http://localhost:8080/", LOG_LEVEL: "silent", IDENTITY: "on", IDENTITY_ADMIN_PASSWORD: "first admin 1", SESSION_SECRET: "x".repeat(40) };
    const db = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
    server = await start({ dir: fixture.dir, db, env, listen: false });
    const { config, uiDir } = testLaunchpad(fixture.dir, "http://localhost:8080/");
    launchpad = await createLaunchpad({ config, auth: { mode: "none" }, ui: { dir: uiDir } });
    await launchpad.ready();
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      await main(["check", FIXTURE_DIR, "--json"]);
      output = Object.keys(JSON.parse(write.mock.calls.map((c) => String(c[0])).join("")) as object).sort();
    } finally {
      write.mockRestore();
    }
  }, 180_000);

  afterAll(async () => {
    await launchpad?.close();
    await server?.close();
  });

  /** What the code offers today. The routes and the exports of the runtime are chosen: only their presence is checked. */
  const current = (): Omit<Contract, "applicationRoutes" | "launchpadRoutes" | "runtimeExports"> => ({
    commands: unique([...COMMANDS]),
    options: Object.keys(OPTIONS).sort(),
    serverCommands: matches(COMMAND_USAGE, /node server\.mjs ([a-z]+)/g),
    checkOutput: output,
    files: Object.fromEntries([...Object.entries(PROJECT_SCHEMAS), ["launchpad.json", LAUNCHPAD_SCHEMA] as const].map(([file, schema]) => [file, unique(settings(readSchema(schema)))])),
    environment: unique(documentedVariables()),
    tables: unique([...matches(sources("compiler", "runtime"), /CREATE TABLE IF NOT EXISTS \\?"?(rapt_\w+)/g), ...matches(sources("compiler"), /\btable\(\s*"(rapt_\w+)"/g)]),
    diagnostics: matches(sources("compiler"), /"([A-Z]{2,5}\d{3})"/g),
    backup: { format: BACKUP_FORMAT, version: BACKUP_VERSION },
  });

  it("keeps every recorded entry, and records the new ones", () => {
    const now = current();
    const lists = (c: typeof now): Array<[string, string[]]> => [
      ...(["commands", "options", "serverCommands", "checkOutput", "environment", "tables", "diagnostics"] as const).map((k): [string, string[]] => [k, c[k]]),
      ...Object.entries(c.files).map(([file, list]): [string, string[]] => [file, list]),
    ];
    const before = new Map(lists(recorded));
    const after = new Map(lists(now));
    const removed = [...before].flatMap(([key, list]) => list.filter((e) => !(after.get(key) ?? []).includes(e)).map((e) => `${key}: ${e}`));
    expect(removed, "part of the public contract: a removal follows docs/PUBLIC_API.md, then is taken out of docs/public-api.json by hand").toEqual([]);
    if (process.env["UPDATE_PUBLIC_API"] !== undefined) {
      writeFileSync(FILE, `${JSON.stringify({ ...recorded, ...now }, null, 2)}\n`);
      return;
    }
    const added = [...after].flatMap(([key, list]) => list.filter((e) => !(before.get(key) ?? []).includes(e)).map((e) => `${key}: ${e}`));
    expect(added, "new entries of the public contract: record them with UPDATE_PUBLIC_API=1 (see the top of this test)").toEqual([]);
    expect(now.backup, "the format of the backups").toEqual(recorded.backup);
  });

  it("documents every command and every diagnostic code", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    let usage: string;
    try {
      expect(await main(["--help"])).toBe(0);
      usage = write.mock.calls.map((c) => String(c[0])).join("");
    } finally {
      write.mockRestore();
    }
    expect(matches(usage, /^ {2}rapt ([a-z0-9]+)/gm)).toEqual(recorded.commands);
    for (const option of recorded.options) expect(usage, option).toContain(`--${option}`);
    const documented = matches(readFileSync(path.join(REPO, "docs", "DIAGNOSTICS.md"), "utf8"), /^\| ([A-Z]{2,5}\d{3}) \|/gm);
    expect(recorded.diagnostics.filter((code) => !documented.includes(code))).toEqual([]);
  });

  it("answers a wrong command with the exit code 2", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect(await main(["chekc", FIXTURE_DIR])).toBe(2);
      expect(String(write.mock.calls[0]?.[0])).toContain("unknown command chekc");
      expect(await main(["check"])).toBe(2);
      expect(await main(["check", FIXTURE_DIR, "--nothing"])).toBe(2);
    } finally {
      write.mockRestore();
    }
  });

  it("documents the environment variables the servers read, and reads those it documents", () => {
    const code = sources("runtime");
    const read = matches(code, /\b(?:env|environment|platform|process\.env|result)\["([A-Z][A-Z0-9_]+)"\]/g);
    const known = (name: string): boolean => recorded.environment.includes(name) || INTERNAL_VARIABLES.has(name);
    expect(read.length).toBeGreaterThan(30);
    expect(read.filter((name) => !known(name))).toEqual([]);
    // the names built from another one (a destination, a component, an application) apart
    for (const name of recorded.environment.filter((n) => !n.includes("<") && n !== "DESTINATION_ADS_URL")) {
      expect(code, name).toContain(`"${name}"`);
    }
  });

  it("serves the recorded routes", () => {
    const missing = (app: FastifyInstance, routes: string[]): string[] =>
      routes.filter((route) => {
        const space = route.indexOf(" ");
        return !app.hasRoute({ method: route.slice(0, space) as "GET", url: route.slice(space + 1).replace("<service path>/", SERVICE) });
      });
    expect(missing(server.app, recorded.applicationRoutes)).toEqual([]);
    expect(missing(launchpad, recorded.launchpadRoutes)).toEqual([]);
  });

  it("exports what the generated servers use from @open-rap/runtime", () => {
    expect(recorded.runtimeExports.filter((name) => !(name in runtime))).toEqual([]);
    const generated = matches(sources("compiler"), /import \{ ([^}]+) \} from "@open-rap\/runtime"/g).flatMap((names) => names.split(", "));
    expect(generated.length).toBeGreaterThan(0);
    expect(generated.filter((name) => !recorded.runtimeExports.includes(name))).toEqual([]);
  });
});
