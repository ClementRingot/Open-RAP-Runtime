/** The JSON schemas of the files of a project (D184): their validator, compared with Ajv, and what rapt reports. */

import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { generateApplication } from "../src/build.js";
import { Diagnostics } from "../src/diagnostics.js";
import { KEYWORDS, LAUNCHPAD_SCHEMA, PROJECT_SCHEMAS, readSchema, SCHEMAS_DIR, validateJson, type JsonSchema } from "../src/input/json-schema.js";
import { loadProject } from "../src/input/project.js";
import { resolveLaunchpad } from "../src/launchpad/config.js";

const TABLE_ENTITY = fileURLToPath(new URL("../../../fixtures/table-entity", import.meta.url));

it("a deprecated setting is reported where it is, and the file stays valid (D192)", () => {
  const schema: JsonSchema = {
    type: "object",
    properties: { color: { type: "string", description: "The colour." }, colour: { type: "string", deprecated: true, description: "Use color." } },
    additionalProperties: false,
  };
  const found = [{ path: "colour", message: "is deprecated and goes in the next major version: Use color.", deprecated: true, line: 2, column: 3 }];
  expect(validateJson('{\n  "colour": "red"\n}', schema)).toEqual(found);
  expect(validateJson('{\n  "colour": "red"\n}', { anyOf: [{ type: "string" }, schema] })).toEqual(found);
  expect(validateJson('{ "color": "red" }', schema)).toEqual([]);
});

const SAMPLES: Record<string, unknown[]> = {
  "config.schema.json": [
    {},
    { $schema: "x", mode: "enhanced", released: ["ZA"], components: [{ name: "core", source: "../core" }] },
    { mode: "turbo" },
    { components: [{ name: "Core" }] },
    { colour: 1 },
    { http: { services: { ZA: { public: true }, ZB: { public: { user: "HOOK", roles: ["r"], requestsPerMinute: 60, maxBodyKB: 10 } } } } },
    { http: { services: { ZA: { public: { user: "a b" } } } } },
    { http: { services: { ZA: { open: true } } } },
    { ui: { overview: { cards: [{ type: "kpi", entitySet: "A", aggregation: "sum", measur: "B" }] } } },
    { ui: { floorplans: { A: "worklist" }, settings: { A: { listReport: { liveMode: "yes" } } } } },
    { ui: { extensions: { A: { objectPage: { sections: { S: { template: "ext/S", position: { placement: "After" } } } } } } } },
    [],
    null,
  ],
  "authorizations.schema.json": [
    { roles: {} },
    {},
    { roles: { R: { authorizations: [{ object: "O", fields: { ACTVT: ["01", { from: "02", to: "03" }], F: "*" } }] } } },
    { roles: { R: { authorizations: [{ object: "O", fields: { ACTVT: [1] } }] } } },
    { roles: { R: { authorizations: [{ object: "O", fields: { ACTVT: { from: "1" } } }] } } },
    { roles: { R: { catalog: ["Z"] } } },
    { roles: {}, objects: { O: { fields: ["A"], activities: ["01", 2] } }, apps: { A: { services: ["S"] } }, catalogs: { C: { apps: ["A"] } } },
  ],
  "number-ranges.schema.json": [{ $schema: "x", ZA: { "01": { from: "1", to: 99 } } }, { ZA: { "01": { from: 1.5, to: "9" } } }, { ZA: { "01": { from: "1" } } }, { ZA: [] }],
  "seed.schema.json": [{ $schema: "x", za: [{ a: 1, b: "x", c: null, d: true }] }, { za: {} }, { za: [{ a: { b: 1 } }] }, { za: [1] }],
  "mcp.schema.json": [{}, { server: { name: "a", instructions: "b" }, tools: { A: "text", B: false } }, { tools: { A: true } }, { server: { nam: "a" } }],
  "launchpad.schema.json": [
    { groups: [{ title: "G", tiles: [{ title: "T", app: "a", count: "Set", roles: ["r"], parameters: { A: 1, B: "x", C: true } }] }] },
    { groups: [{ title: "G", tiles: [{ count: { entitySet: "Set", filter: "a eq 1" } }, { count: 3 }, { count: { entityset: "x" } }] }] },
    { groups: [{ title: "G", tiles: [{ role: ["r"] }] }] },
    { apps: [{ id: "A", url: "http://x/" }], spaces: [{ title: "S", pages: [{ sections: [{ title: "x", tiles: [{ refresh: 5 }, { refresh: 10.5 }, { refresh: 30 }] }] }] }] },
    { groups: [{ title: "G", tiles: [{ intent: "Travel", kpi: { entitySet: "A", decimals: 7, criticality: { improvementDirection: "up" } } }] }] },
  ],
};

describe("JSON schemas of the project files", () => {
  const names = [...Object.values(PROJECT_SCHEMAS), LAUNCHPAD_SCHEMA];

  it("are all known to the compiler, and use the keywords of its validator only", () => {
    expect(readdirSync(SCHEMAS_DIR).sort()).toEqual([...names].sort());
    const visit = (schema: JsonSchema, where: string): void => {
      expect(Object.keys(schema).filter((k) => !KEYWORDS.has(k)), where).toEqual([]);
      const inner = [...Object.values(schema.properties ?? {}), ...Object.values(schema.$defs ?? {}), ...(schema.anyOf ?? []), schema.items, schema.additionalProperties];
      for (const s of inner) if (typeof s === "object") visit(s, where);
    };
    for (const name of names) {
      const schema = readSchema(name);
      visit(schema, name);
      expect(schema.$id).toBe(`https://unpkg.com/@open-rap/compiler/schemas/${name}`);
    }
  });

  it("have the verdicts of Ajv", () => {
    const ajv = new Ajv2020({ strict: true, strictTypes: false, strictRequired: false, allErrors: true });
    let refused = 0;
    for (const name of names) {
      const validate = ajv.compile(readSchema(name));
      for (const sample of SAMPLES[name] ?? []) {
        const problems = validateJson(JSON.stringify(sample, null, 2), readSchema(name));
        expect(problems.length === 0, `${name} ${JSON.stringify(sample)}: ${JSON.stringify(problems)}`).toBe(validate(sample));
        if (problems.length > 0) refused++;
      }
      expect(SAMPLES[name]?.length, name).toBeGreaterThan(3);
    }
    expect(refused).toBeGreaterThan(15);
  });

  it("gives the position of a problem, whatever the text", () => {
    const schema = readSchema("launchpad.schema.json");
    const text = '{\r\n  "title": "a \\"quoted\\" { [ , title \\\\",\n  "groups": [ { "title": "G", "tiles": [\n    { "title": "T",\n      "role": [ "boss" ], "refresh": 3e0 } ] } ],\n  "claims": [] , "help": 1 }';
    expect(validateJson(text, schema)).toEqual([
      { path: "groups[0].tiles[0].role", message: expect.stringMatching(/^is not a known setting \(id, title, .*roles, catalogs\): it is ignored$/) as string, unknown: true, line: 5, column: 7 },
      { path: "groups[0].tiles[0].refresh", message: "must be at least 10", line: 5, column: 38 },
      { path: "help", message: "must be a text", line: 6, column: 26 },
    ]);
    expect(() => validateJson("{,}", schema)).toThrow(SyntaxError);
  });

  it("explains a value with several forms", () => {
    const messages = (count: unknown): string[] => validateJson(JSON.stringify({ groups: [{ title: "G", tiles: [{ count }] }] }), readSchema("launchpad.schema.json")).map((p) => `${p.path} ${p.message}`);
    expect(messages(3)).toEqual(["groups[0].tiles[0].count must be a text, or an object"]);
    expect(messages({ entitySet: "A", filtre: "x" })).toEqual(["groups[0].tiles[0].count.filtre is not a known setting (entitySet, filter): it is ignored"]);
    expect(messages({})).toEqual(["groups[0].tiles[0].count needs entitySet"]);
  });
});

describe("rapt check of the project files (CFG004)", () => {
  async function check(files: Record<string, string>): Promise<string[]> {
    const dir = mkdtempSync(path.join(tmpdir(), "rapt-schema-"));
    try {
      cpSync(TABLE_ENTITY, dir, { recursive: true });
      for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, "rapt", name), content);
      const { diagnostics } = await generateApplication(loadProject(dir), { scaffold: false, transpile: false });
      return diagnostics.sorted().filter((d) => d.file?.startsWith("rapt/")).map((d) => `${d.file}:${d.line}:${d.column ?? ""} ${d.severity} ${d.code} ${d.message}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const config = JSON.parse(readFileSync(path.join(TABLE_ENTITY, "rapt", "config.json"), "utf8")) as Record<string, unknown>;

  it("reports what the readers leave out in silence", async () => {
    expect(await check({})).toEqual([]);
    expect(
      await check({
        "mcp.json": '{ "server": { "name": "x", "instruction": "y" } }',
        "authorizations.json": '{\n  "roles": {},\n  "catalog": {} }',
      }),
    ).toEqual([
      "rapt/authorizations.json:3:3 warning CFG004 rapt/authorizations.json: catalog is not a known setting (objects, apps, catalogs, roles): it is ignored",
      "rapt/mcp.json:1:28 warning CFG004 rapt/mcp.json: server.instruction is not a known setting (name, instructions): it is ignored",
    ]);
  });

  it("does not repeat what the readers report", async () => {
    expect((await check({ "config.json": JSON.stringify({ ...config, colour: 1, ui: { theme: 1 } }) })).map((d) => d.split(" ")[2])).toEqual(["CFG002", "CFG002"]);
    expect((await check({ "authorizations.json": '{ "roles": [], "catalog": 1 }' })).map((d) => d.split(" ")[2])).toEqual(["AUTH001"]);
    expect((await check({ "authorizations.json": "null" })).map((d) => d.split(" ")[2])).toEqual(["AUTH001"]);
    expect((await check({ "mcp.json": "{" })).map((d) => d.split(" ")[2])).toEqual(["MCP001"]);
  });

  it("accepts the address of the schema in every file", async () => {
    const files: Record<string, unknown> = { "config.json": config, "authorizations.json": { roles: {} }, "number-ranges.json": { ZA: { "01": { from: "1", to: "9" } } }, "seed.json": {}, "mcp.json": {} };
    expect(await check(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, JSON.stringify({ $schema: `https://unpkg.com/@open-rap/compiler/schemas/${name.replace(".json", ".schema.json")}`, ...(value as object) })])))).toEqual([]);
  });
});

describe("launchpad.json (LPD018)", () => {
  it("reports a misspelled setting, which would show the tile to everyone", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rapt-schema-"));
    try {
      const file = path.join(dir, "launchpad.json");
      writeFileSync(file, '{ "groups": [{ "title": "G", "tiles": [\n  { "title": "T", "url": "https://example.org", "role": ["boss"] }] }] }');
      const diagnostics = new Diagnostics();
      expect(resolveLaunchpad(file, diagnostics)?.model.groups[0]?.tiles[0]?.roles).toEqual([]);
      expect(diagnostics.items).toEqual([{ severity: "warning", code: "LPD018", message: expect.stringMatching(/^launchpad\.json: groups\[0\]\.tiles\[0\]\.role is not a known setting/) as string, file, line: 2, column: 49 }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
