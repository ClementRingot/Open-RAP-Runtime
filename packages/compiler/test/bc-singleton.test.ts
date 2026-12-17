/**
 * D168: the singleton pattern of a business configuration, as the SAP generator of a Maintenance
 * Object writes it (variant bcconfig of fixtures/variants.json): the compiler accepts it and
 * writes the draft tables, the draft views, the derived types and the UI it needs.
 */

import { findEntity, findEntityBehavior, type Model } from "@open-rap/model";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { formatDiagnostic } from "../src/diagnostics.js";
import { generateDerivedTypes } from "../src/gen/abap/derived-types.js";
import { generateSql } from "../src/gen/sql.js";
import { buildUiLayout } from "../src/gen/ui/index.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant, lf } from "./helpers.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const VARIANT = (JSON.parse(readFileSync(path.join(ROOT, "fixtures/variants.json"), "utf8")) as Record<string, { add: string; files: Record<string, Array<[string, string]>> }>)["bcconfig"];

function changes(extra: Record<string, (content: string) => string> = {}): Record<string, string | ((content: string) => string)> {
  if (VARIANT === undefined) throw new Error("no variant bcconfig");
  const folder = path.join(ROOT, VARIANT.add);
  const result: Record<string, string | ((content: string) => string)> = {};
  for (const file of readdirSync(folder)) result[file] = lf(readFileSync(path.join(folder, file), "utf8"));
  for (const [file, replacements] of Object.entries(VARIANT.files)) {
    result[file] = (content) => replacements.reduce((c, [from, to]) => c.replace(from, to), lf(content));
  }
  for (const [file, change] of Object.entries(extra)) {
    const before = result[file];
    result[file] = typeof before === "string" ? change(before) : (content) => change(before === undefined ? content : before(content));
  }
  return result;
}

function build(extra: Record<string, (content: string) => string> = {}): { model: Model | undefined; errors: string[] } {
  const variant = fixtureVariant(changes(extra));
  try {
    const { model, diagnostics } = buildModel(loadProject(variant.dir));
    return { model, errors: diagnostics.items.filter((d) => d.severity !== "info").map(formatDiagnostic) };
  } finally {
    variant.cleanup();
  }
}

let model: Model;

beforeAll(() => {
  const built = build();
  expect(built.errors).toEqual([]);
  if (built.model === undefined) throw new Error("no model");
  model = built.model;
});

describe("business configuration: singleton root (D168)", () => {
  it("reads the root: a literal key, the max of the change times without GROUP BY", () => {
    const root = findEntity(model, "ZRT_I_Status_S");
    expect(root?.fields.find((f) => f.name === "SingletonID")).toMatchObject({ key: true, expression: { kind: "literal" } });
    expect(root?.fields.find((f) => f.name === "LastChangedAtMax")).toMatchObject({ expression: { kind: "aggregate" } });
    // an element read from the table beside the aggregate still needs a GROUP BY
    const grouped = build({ "zrt_i_status_s.ddls.asddls": (c) => c.replace("      _Status\n", "      zrt_status.description as Description,\n      _Status\n") });
    expect(grouped.errors.join("\n")).toContain("CDS022");
  });

  it("accepts a draft root without a persistent table under an unmanaged save", () => {
    const behavior = model.behaviors.find((b) => b.name === "ZRT_I_STATUS_S");
    expect(behavior).toBeDefined();
    expect(findEntityBehavior(model, "ZRT_I_Status_S")?.entity).toMatchObject({ draftEdit: { features: "instance" } });
    // without the unmanaged save, the root needs its table (BDEF028)
    const managed = build({ "zrt_i_status_s.bdef.asbdef": (c) => c.replace("with unmanaged save\n", "") });
    expect(managed.errors.join("\n")).toContain("BDEF028");
  });

  it("authorizes and controls Edit in the derived types", () => {
    const behavior = model.behaviors.find((b) => b.name === "ZRT_I_STATUS_S");
    if (behavior === undefined) throw new Error("no behavior");
    const source = generateDerivedTypes(model, behavior).source.toLowerCase();
    expect(source).toMatch(/begin of ts_e1_act,\s+edit type flag/);
  });

  it("keeps the literal and the aggregate in the draft tables, and reads the draft root apart from the language", () => {
    const { schema } = generateSql(model);
    const table = (name: string): string => schema.slice(schema.indexOf(`CREATE TABLE IF NOT EXISTS "${name}"`)).split(");")[0] ?? "";
    expect(table("zrt_d_status_s")).toContain('"SingletonID"');
    expect(table("zrt_d_status_s")).toContain('"LastChangedAtMax"');
    expect(table("zrt_d_status")).toContain('"SingletonID"');
  });

  it("asks the keys of a new code before it creates the draft child", () => {
    const page = buildUiLayout(model).pages.find((p) => p.set === "StatusAll");
    const section = page?.sections.find((s) => s.kind === "table");
    expect(section?.kind === "table" ? section.table.createKeys?.map((k) => k.property) : undefined).toEqual(["StatusCode"]);
  });
});
