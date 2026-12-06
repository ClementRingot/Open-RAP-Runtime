/**
 * Freestyle OpenUI5 applications (D125): `webapps/<name>/` of a project checked (WAPP001 to
 * WAPP003), copied to `ui/webapps/<name>/`, described in model.json; `rapt freestyle` writes the
 * start of one (list, calendar) and its tile; a tile of launchpad.json opens it (LPD012).
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newFreestyleApp } from "../src/authoring/freestyle.js";
import { generateApplication } from "../src/build.js";
import { main } from "../src/cli.js";
import { devLaunchpadModel } from "../src/dev.js";
import { Diagnostics } from "../src/diagnostics.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { resolveLaunchpad, type BuiltApp } from "../src/launchpad/config.js";
import { fixtureVariant } from "./helpers.js";

const SERVICE = "/sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001/";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});

function project(): string {
  const variant = fixtureVariant({});
  cleanups.push(variant.cleanup);
  return variant.dir;
}

function webapp(dir: string, name: string, manifest: unknown, extra: Record<string, string | Buffer> = {}): void {
  const folder = path.join(dir, "webapps", name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "manifest.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  for (const [file, content] of Object.entries(extra)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), content);
  }
}

const manifest = (id: string, uri = SERVICE, title: string = "Planning"): unknown => ({ "sap.app": { id, title, dataSources: { mainService: { uri, type: "OData" } } } });
const codes = (d: Diagnostics): string[] => d.items.map((i) => `${i.severity} ${i.code}`);

describe("freestyle applications (D125)", () => {
  it("are described in the model and copied as they are, binary files included", async () => {
    const dir = project();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    webapp(dir, "planning", manifest("z.planning", SERVICE, "{{appTitle}}"), { "index.html": "<html></html>", "i18n/i18n.properties": "appTitle=Planning des ateliers\n", "img/logo.png": png });
    const result = await generateApplication(loadProject(dir), { transpile: false, scaffold: false });
    expect(codes(result.diagnostics).filter((c) => c.includes("WAPP"))).toEqual([]);
    // the title of the manifest, resolved from i18n/i18n.properties
    expect(result.model?.webapps).toEqual([{ name: "planning", id: "z.planning", title: "Planning des ateliers", path: "/ui/webapps/planning/index.html" }]);
    expect(result.files.find((f) => f.path === "ui/webapps/planning/index.html")?.content).toBe("<html></html>");
    const image = result.files.find((f) => f.path === "ui/webapps/planning/img/logo.png");
    expect(image?.data?.equals(png)).toBe(true);
    expect(JSON.parse(result.files.find((f) => f.path === "model/model.json")!.content).webapps).toHaveLength(1);
    // the generated UI is still there
    expect(result.files.some((f) => f.path === "ui/index.html")).toBe(true);
  });

  it("checks the folder name, the manifest and its data sources", () => {
    const dir = project();
    webapp(dir, "Bad_Name", manifest("z.bad"));
    webapp(dir, "no-id", { "sap.app": {} });
    webapp(dir, "broken", "{ not json");
    webapp(dir, "other", manifest("z.other", "/sap/opu/odata4/sap/zother/srvd/sap/zother/0001/"), { "index.html": "" });
    webapp(dir, "twin", manifest("z.other"), { "index.html": "" });
    mkdirSync(path.join(dir, "webapps", "empty"));
    const { diagnostics, model } = buildModel(loadProject(dir));
    const wapp = diagnostics.items.filter((d) => d.code.startsWith("WAPP")).map((d) => `${d.severity} ${d.code} ${d.file}`);
    expect(wapp).toEqual(
      expect.arrayContaining([
        "error WAPP001 webapps/Bad_Name",
        "error WAPP001 webapps/no-id/manifest.json",
        "error WAPP001 webapps/broken/manifest.json",
        "error WAPP001 webapps/empty",
        // another service: the application does not serve it
        "warning WAPP002 webapps/other/manifest.json",
        // the same sap.app.id twice
        "error WAPP001 webapps/twin/manifest.json",
      ]),
    );
    expect(model?.webapps?.map((w) => w.name)).toEqual(["other"]);
  });

  it("warns about a missing index.html", () => {
    const dir = project();
    webapp(dir, "planning", manifest("z.planning"));
    const { diagnostics } = buildModel(loadProject(dir));
    expect(codes(diagnostics)).toContain("warning WAPP003");
  });

  it("are tiles of the development launchpad", () => {
    const dir = project();
    webapp(dir, "planning", { "sap.app": { id: "z.planning", title: "Planning", description: "Ateliers", dataSources: {} } }, { "index.html": "" });
    const { model } = buildModel(loadProject(dir));
    const tiles = devLaunchpadModel(model!, false).groups[0]!.tiles;
    expect(tiles.map((t) => [t.id, t.target])).toEqual([
      ["app", "/ui/index.html"],
      ["webapp-planning", "/ui/webapps/planning/index.html"],
    ]);
    expect(tiles[1]).toMatchObject({ title: "Planning", subtitle: "Ateliers" });
  });
});

describe("rapt freestyle", () => {
  it("writes a calendar on the dates of the entity set", () => {
    const dir = project();
    const result = newFreestyleApp(dir, "planning", { template: "calendar", set: "Travel", title: "Planning des voyages" });
    expect(result).toMatchObject({ ok: true, name: "planning", template: "calendar", set: "Travel", id: "rapt.freestyle.planning" });
    const folder = path.join(dir, "webapps", "planning");
    const view = readFileSync(path.join(folder, "view", "Main.view.xml"), "utf8");
    // the first two dates, the first descriptive text; the raw OData values for the formatter
    expect(view).toContain(`startDate="{path: 'BeginDate', targetType: 'any', formatter: '.toDate'}"`);
    expect(view).toContain(`endDate="{path: 'EndDate', targetType: 'any', formatter: '.toDate'}"`);
    expect(view).toContain(`title="{Description}"`);
    expect(view).toContain(`appointments="{path: '/Travel'}"`);
    const app = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
    expect(app["sap.app"].dataSources.mainService.uri).toBe(SERVICE);
    expect(app["sap.ui5"].dependencies.libs).toHaveProperty("sap.ui.unified");
    expect(readFileSync(path.join(folder, "i18n", "i18n_fr.properties"), "utf8")).toContain("day=Jour");
    expect(readFileSync(path.join(folder, "controller", "Main.controller.js"), "utf8")).toContain("var DATE_ONLY = true;");
    // it builds without a diagnostic of its own
    const { diagnostics, model } = buildModel(loadProject(dir));
    expect(codes(diagnostics).filter((c) => c.includes("WAPP"))).toEqual([]);
    expect(model?.webapps?.[0]).toMatchObject({ name: "planning", title: "Planning des voyages" });
  });

  it("writes a list, and is written once", () => {
    const dir = project();
    expect(newFreestyleApp(dir, "travels")).toMatchObject({ ok: true, template: "list", set: "Travel" });
    expect(readFileSync(path.join(dir, "webapps", "travels", "view", "Main.view.xml"), "utf8")).toContain(`items="{path: '/Travel', parameters: {$count: true}}"`);
    expect(newFreestyleApp(dir, "travels")).toMatchObject({ ok: false, error: expect.stringContaining("already exists") });
  });

  it("refuses wrong names, templates, sets and properties", () => {
    const dir = project();
    expect(newFreestyleApp(dir, "Planning")).toMatchObject({ ok: false });
    expect(newFreestyleApp(dir, "planning", { template: "gantt" })).toMatchObject({ ok: false, error: expect.stringContaining("--template") });
    expect(newFreestyleApp(dir, "planning", { set: "Nope" })).toMatchObject({ ok: false, error: expect.stringContaining("Nope") });
    expect(newFreestyleApp(dir, "planning", { template: "calendar", start: "Description" })).toMatchObject({ ok: false, error: expect.stringContaining("Edm.String") });
    expect(existsSync(path.join(dir, "webapps"))).toBe(false);
  });

  it("adds the tile of the application to the launchpad of the workspace", async () => {
    const workspace = mkdtempSync(path.join(tmpdir(), "rapt-freestyle-"));
    cleanups.push(() => rmSync(workspace, { recursive: true, force: true }));
    mkdirSync(path.join(workspace, ".git"));
    const variant = project();
    const dir = path.join(workspace, "travel");
    rmSync(dir, { recursive: true, force: true });
    (await import("node:fs")).cpSync(variant, dir, { recursive: true });
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main(["freestyle", dir, "planning", "--template", "calendar", "--json"])).toBe(0);
    const json = JSON.parse(String(out.mock.calls.at(-1)?.[0]));
    expect(json).toMatchObject({ command: "freestyle", ok: true, launchpad: { added: true, created: true } });
    const launchpad = JSON.parse(readFileSync(path.join(workspace, "launchpad.json"), "utf8"));
    expect(launchpad.apps).toEqual([{ id: "travel", source: "travel", url: "http://localhost:8081/" }]);
    expect(launchpad.groups[0].tiles).toEqual([{ title: "Planning", app: "travel", webapp: "planning", intent: "Planning-display", icon: "sap-icon://appointment" }]);
    // a second one next to it, on the application already there
    expect(await main(["freestyle", dir, "travels", "--json"])).toBe(0);
    const again = JSON.parse(readFileSync(path.join(workspace, "launchpad.json"), "utf8"));
    expect(again.apps).toHaveLength(1);
    expect(again.groups[0].tiles.map((t: { webapp: string }) => t.webapp)).toEqual(["planning", "travels"]);
  });
});

describe("launchpad tiles of freestyle applications (LPD012)", () => {
  function resolve(dir: string, tiles: unknown[]): { diagnostics: Diagnostics; result: ReturnType<typeof resolveLaunchpad> } {
    const { model } = buildModel(loadProject(dir));
    const file = path.join(dir, "launchpad.json");
    writeFileSync(file, JSON.stringify({ apps: [{ id: "travel", source: ".", url: "http://localhost:8081/" }], groups: [{ title: "Apps", tiles }] }));
    const diagnostics = new Diagnostics();
    const built = new Map<string, BuiltApp>([["travel", { dir, model: model! }]]);
    return { diagnostics, result: resolveLaunchpad(file, diagnostics, { built }) };
  }

  it("opens the freestyle application of the application", () => {
    const dir = project();
    webapp(dir, "planning", manifest("z.planning"), { "index.html": "" });
    const { diagnostics, result } = resolve(dir, [{ app: "travel", webapp: "planning", intent: "Planning-display" }]);
    expect(diagnostics.items.filter((d) => d.severity === "error")).toEqual([]);
    expect(result?.model.groups[0]?.tiles[0]).toMatchObject({ title: "Planning", target: "/apps/travel/ui/webapps/planning/index.html", app: "travel", intent: "Planning-display" });
  });

  it("refuses an unknown freestyle application, or one without its application", () => {
    const dir = project();
    const { diagnostics } = resolve(dir, [{ app: "travel", webapp: "nope" }, { webapp: "planning", url: "https://example.org" }]);
    expect(diagnostics.items.filter((d) => d.code === "LPD012").map((d) => d.message)).toEqual([expect.stringContaining("no freestyle application nope"), expect.stringContaining("webapp is the name")]);
  });
});
