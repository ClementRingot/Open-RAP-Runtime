/**
 * D168: the singleton pattern of a business configuration, as the SAP generator of a Maintenance
 * Object writes it (variant bcconfig of fixtures/variants.json): the compiler accepts it and
 * writes the draft tables, the draft views, the derived types and the UI it needs.
 */

import { findEntity, findEntityBehavior, type Model } from "@open-rap/model";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { srvbXml } from "../src/authoring/abapgit.js";
import { formatDiagnostic } from "../src/diagnostics.js";
import { generateDerivedTypes } from "../src/gen/abap/derived-types.js";
import { generateSql } from "../src/gen/sql.js";
import { generateLaunchpadUi } from "../src/gen/launchpad/index.js";
import { buildUiLayout } from "../src/gen/ui/index.js";
import { APP_CONTROLLER, APP_VIEW, SHELL_STYLE } from "../src/gen/ui/static.js";
import { views } from "../src/gen/ui/views.js";
import { resolveLaunchpad } from "../src/launchpad/config.js";
import { Diagnostics } from "../src/diagnostics.js";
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

describe("texts of a business configuration (D168, step 3b)", () => {
  it("reads the text of the logon language through a localized path, from the draft in a draft", () => {
    const text = findEntity(model, "ZRT_C_Status")?.fields.find((f) => f.name === "Text");
    expect(text?.expression).toMatchObject({ kind: "path", from: "source", associations: ["_StatusText"], element: "Text", textLanguage: "Langu" });
    const schema = generateSql(model).schema;
    const language = `"Langu" = coalesce(nullif(current_setting('rapt.language', true), ''), 'E')`;
    // the active view, and the draft part of the view of the drafts (the text in the draft)
    expect(schema).toContain(`FROM "zrt_i_statustext" p0_0 WHERE p0_0."StatusCode" = "zrt_i_status"."StatusCode" AND p0_0.${language} LIMIT 1`);
    expect(schema).toContain(`FROM "zrt_d_statust" p1_0 WHERE p1_0."StatusCode" = d."StatusCode" AND p1_0.${language} AND p1_0."DraftUUID" = d."DraftUUID" LIMIT 1`);
  });

  it("accepts localized in a projection on a text association only", () => {
    const errors = (file: string, from: string, to: string): string[] => build({ [file]: (c) => c.replace(from, to) }).errors.map((e) => e.replace(/^.*?: error /, ""));
    // a view entity
    expect(errors("zrt_i_status.ddls.asddls", "      1                     as SingletonID,", "      _StatusText.Text : localized,\n      1                     as SingletonID,")).toEqual(
      expect.arrayContaining([expect.stringContaining("CDS002")]),
    );
    // an association to an entity that is not a text provider view
    // (the element is left out: the metadata extension annotates an unknown element, CDS008)
    expect(errors("zrt_i_statustext.ddls.asddls", "@ObjectModel.dataCategory: #TEXT\n", "")).toEqual([
      "CDS002 ZRT_C_Status.Text: _StatusText.Text: localized needs a text association: ZRT_I_StatusText is not a text provider view (@ObjectModel.dataCategory: #TEXT with a key element of @Semantics.language)",
      "src/zrt_c_status.ddlx.asddlxs:26:3: warning CDS008 metadata extension annotates unknown element ZRT_C_Status.Text",
    ]);
    // a to-many path without localized
    expect(errors("zrt_c_status.ddls.asddls", "_StatusText.Text : localized", "_StatusText.Text")).toEqual([
      "CDS002 ZRT_C_Status.Text: _StatusText.Text: _StatusText is a to-many association: a path in the select list needs one value per instance",
      "src/zrt_c_status.ddlx.asddlxs:26:3: warning CDS008 metadata extension annotates unknown element ZRT_C_Status.Text",
    ]);
  });
});

describe("business configuration maintenance object (D168, step 2)", () => {
  const smbc = (change: (json: Record<string, Record<string, unknown>>) => void) => (content: string): string => {
    const json = JSON.parse(content) as Record<string, Record<string, unknown>>;
    change(json);
    return JSON.stringify(json, null, 2);
  };

  it("reads the object: its name, description, group, and the one instance it opens", () => {
    expect(model.businessConfigurations).toEqual([
      { name: "ZRT_STATUS", title: "Travel Status Codes", description: "Travel status codes", entitySet: "StatusAll", skipTo: "SingletonID=1,IsActiveEntity=true", group: "ZRT_TRAVEL", src: { file: "src/zrt_status.smbc.json", line: 1, column: 1 } },
    ]);
    // without skipRootEntity, the list of the root entity set
    const list = build({ "zrt_status.smbc.json": smbc((j) => delete j["serviceConfiguration"]!["skipRootEntity"]) });
    expect(list.model?.businessConfigurations?.[0]).not.toHaveProperty("skipTo");
  });

  it("checks the object against the service of the application", () => {
    const errors = (change: (json: Record<string, Record<string, unknown>>) => void): string[] => build({ "zrt_status.smbc.json": smbc(change) }).errors.map((e) => e.replace(/^.*?: (error|warning) /, "$1 "));
    expect(errors((j) => delete j["serviceConfiguration"]!["rootEntitySet"])).toEqual(["error SMBC001 ZRT_STATUS: the object needs formatVersion, header and serviceConfiguration with rootEntitySet (format smbc-v1)"]);
    expect(errors((j) => (j["serviceConfiguration"]!["serviceBinding"] = "ZRT_OTHER_O4"))).toEqual(["error SMBC002 ZRT_STATUS: the service binding ZRT_OTHER_O4 is not the binding of the application (ZRT_UI_TRAVEL_O4)"]);
    expect(errors((j) => (j["serviceConfiguration"]!["serviceVersion"] = "0002"))).toEqual(["error SMBC002 ZRT_STATUS: the binding ZRT_UI_TRAVEL_O4 has no version 0002 of the service (0001)"]);
    expect(errors((j) => (j["serviceConfiguration"]!["rootEntitySet"] = "Status"))).toEqual(["error SMBC003 ZRT_STATUS: Status is not a root entity set of the service ZRT_UI_TRAVEL"]);
    expect(errors((j) => (j["serviceConfiguration"]!["rootEntitySet"] = "Travel"))).toEqual(["warning SMBC004 ZRT_STATUS: skipRootEntity opens the one instance of Travel, but its keys are not literals (a singleton root): the list is opened"]);
  });
});

describe("a business configuration of a service with a Web API binding (D168, D158)", () => {
  const API = srvbXml({ name: "ZRT_API_TRAVEL_O4", service: "ZRT_UI_TRAVEL", description: "Travel (OData V4, Web API)", webApi: true });
  const errorsOf = (options: { binding?: string }, extra: Record<string, (content: string) => string> = {}): { model: Model | undefined; errors: string[] } => {
    const variant = fixtureVariant({ ...changes(extra), "zrt_api_travel_o4.srvb.xml": API });
    try {
      const { model, diagnostics } = buildModel(loadProject(variant.dir), options);
      return { model, errors: diagnostics.items.filter((d) => d.severity === "error").map(formatDiagnostic).map((e) => e.replace(/^.*?: error /, "")) };
    } finally {
      variant.cleanup();
    }
  };

  it("keeps the object with the UI binding: the build of the Web API served beside it leaves it", () => {
    const ui = errorsOf({});
    expect(ui.errors).toEqual([]);
    expect(ui.model?.service.webApis?.map((a) => a.binding)).toEqual(["ZRT_API_TRAVEL_O4"]);
    expect(ui.model?.businessConfigurations?.map((c) => c.name)).toEqual(["ZRT_STATUS"]);
    const api = errorsOf({ binding: "ZRT_API_TRAVEL_O4" });
    expect(api.errors).toEqual([]);
    expect(api.model?.businessConfigurations).toBeUndefined();
  });

  it("refuses an object on the Web API binding", () => {
    const onApi = (content: string): string => content.replace('"ZRT_UI_TRAVEL_O4"', '"ZRT_API_TRAVEL_O4"');
    const message = "SMBC002 ZRT_STATUS: the service binding ZRT_API_TRAVEL_O4 is a Web API binding: a business configuration needs the UI binding of the service";
    expect(errorsOf({}, { "zrt_status.smbc.json": onApi }).errors).toEqual([message]);
    expect(errorsOf({ binding: "ZRT_API_TRAVEL_O4" }, { "zrt_status.smbc.json": onApi }).errors).toEqual([message]);
  });
});

describe("Custom Business Configurations in the launchpad (D168, step 2)", () => {
  it("gives the launchpad the configurations of an application, with the route that opens each", () => {
    const work = mkdtempSync(path.join(tmpdir(), "rapt-smbc-"));
    try {
      mkdirSync(path.join(work, "build", "travel", "model"), { recursive: true });
      writeFileSync(path.join(work, "build", "travel", "model", "model.json"), JSON.stringify(model));
      const file = path.join(work, "launchpad.json");
      writeFileSync(file, JSON.stringify({ title: "Travel Agency", apps: [{ id: "travel", build: "build/travel", url: "http://localhost:8080" }], groups: [] }));
      const diagnostics = new Diagnostics();
      const resolved = resolveLaunchpad(file, diagnostics);
      expect(diagnostics.items.filter((d) => d.severity === "error")).toEqual([]);
      expect(resolved?.model.apps[0]?.configurations).toEqual([
        { name: "ZRT_STATUS", title: "Travel Status Codes", description: "Travel status codes", group: "ZRT_TRAVEL", route: "StatusAll(SingletonID=1,IsActiveEntity=true)" },
      ]);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("skips the list report of the singleton root: no breadcrumb to it, its route opens the instance (D170)", () => {
    const layout = buildUiLayout(model);
    expect(layout.pages.find((p) => p.set === "StatusAll")?.skipTo).toBe("SingletonID=1,IsActiveEntity=true");
    // the start page stays the list report of the application
    expect(layout.start).toBe("Travel");
    const files = views(layout);
    const view = (name: string): string => files.find((f) => f.path === `view/${name}.view.xml`)?.content ?? "";
    expect(view("StatusAllObject")).not.toContain('id="crumbList"');
    // a code: the singleton above it, not its list report
    expect(view("StatusObject")).not.toContain('id="crumbList"');
    expect(view("StatusObject")).toContain('id="crumbParent"');
    // the other pages keep their list report
    expect(view("TravelObject")).toContain('id="crumbList"');
    // without skipRootEntity, the list of the singleton is a list report as any
    const list = build({ "zrt_status.smbc.json": (content) => content.replace(/,\s*"skipRootEntity": true/, "") });
    const singleton = buildUiLayout(list.model as Model).pages.find((p) => p.set === "StatusAll");
    expect(singleton?.list).toBeDefined();
    expect(singleton).not.toHaveProperty("skipTo");
  });

  it("shows the shell header of the SAP Fiori launchpad: back button, launchpad name then title (D170)", () => {
    // D178: only with a page to go back to
    expect(APP_VIEW).toContain('showNavButton="{= ${ui>/shell/canGoBack} === true }" navButtonPressed=".onBack"');
    expect(APP_CONTROLLER).toContain("onBack: function ()");
    expect(APP_CONTROLLER).toContain("History.getInstance().getPreviousHash()");
    expect(SHELL_STYLE).toContain(":has(> .sapFShellBarSecondTitle) { order: -1 !important;");
  });

  it("lists the configurations by name, description and application, grouped by configuration group (D170)", () => {
    const files = generateLaunchpadUi({ title: "Travel Agency", apps: [], groups: [], claims: [], roles: [] });
    const file = (name: string): string => files.find((f) => f.path === name)?.content ?? "";
    const view = file("configurations/view/Configurations.view.xml");
    expect(view).toContain('secondTitle="{/launchpad}"');
    expect(view).toContain('visible="{/described}"');
    expect(view).not.toContain("{i18n>object}");
    expect(view).not.toContain("{i18n>group}");
    expect(file("configurations/controller/Configurations.controller.js")).toContain('path: "group"');
    expect(file("configurations/i18n/i18n_fr.properties")).toContain("notAssigned=Non affect\\u00E9");
    expect(file("configurations/index.html")).toContain(".sapFShellBarSecondTitle");
  });

  it("writes the app and its tile in the Administration space", () => {
    const files = generateLaunchpadUi({ title: "Travel Agency", apps: [], groups: [], claims: [], roles: [] });
    expect(files.map((f) => f.path)).toEqual(expect.arrayContaining(["configurations/index.html", "configurations/Component.js", "configurations/view/Configurations.view.xml", "configurations/controller/Configurations.controller.js", "configurations/i18n/i18n_fr.properties"]));
    const controller = files.find((f) => f.path === "controller/Launchpad.controller.js")?.content ?? "";
    expect(controller).toContain('id: "admin-configurations"');
  });
});
