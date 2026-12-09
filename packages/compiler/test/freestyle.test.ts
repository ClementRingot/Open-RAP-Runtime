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

  it("takes the webapp folder of a project of the SAP Fiori tools", async () => {
    const dir = project();
    webapp(dir, "planning", {}, { "package.json": "{}", "ui5.yaml": "specVersion: '4.0'\n", "webapp/manifest.json": JSON.stringify(manifest("z.planning")), "webapp/index.html": "<html></html>", "node_modules/x/index.js": "" });
    rmSync(path.join(dir, "webapps", "planning", "manifest.json"));
    const result = await generateApplication(loadProject(dir), { transpile: false, scaffold: false });
    expect(codes(result.diagnostics).filter((c) => c.includes("WAPP"))).toEqual([]);
    expect(result.model?.webapps?.[0]).toMatchObject({ name: "planning", id: "z.planning", path: "/ui/webapps/planning/index.html" });
    expect(result.files.filter((f) => f.path.startsWith("ui/webapps/")).map((f) => f.path).sort()).toEqual(["ui/webapps/planning/index.html", "ui/webapps/planning/manifest.json"]);
  });

  it("warns about libraries the application does not serve", () => {
    const dir = project();
    webapp(dir, "planning", { "sap.app": { id: "z.planning", dataSources: {} }, "sap.ui5": { flexEnabled: true, dependencies: { libs: { "sap.m": {}, "sap.ui.table": {}, "sap.ui.fl": {}, "sap.ui.comp": {}, "sap.suite.ui.microchart": { lazy: true } } } } }, { "index.html": "" });
    const { diagnostics } = buildModel(loadProject(dir));
    expect(diagnostics.items.filter((d) => d.code === "WAPP004").map((d) => d.message)).toEqual([expect.stringMatching(/^manifest\.json: sap\.ui\.comp not served/)]);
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
  it("writes the Basic template of the SAP Fiori tools, on the service of the project", () => {
    const dir = project();
    const result = newFreestyleApp(dir, "workshop-planning", { title: "Planning des ateliers", namespace: "z.cafe" });
    expect(result).toMatchObject({ ok: true, name: "workshop-planning", id: "z.cafe.workshopplanning", title: "Planning des ateliers" });
    const folder = path.join(dir, "webapps", "workshop-planning");
    const files = result.ok ? result.files.map((f) => f.slice("webapps/workshop-planning/".length)) : [];
    expect(files.sort()).toEqual(["Component.js", "controller/App.controller.js", "controller/Main.controller.js", "css/style.css", "i18n/i18n.properties", "index.html", "manifest.json", "model/models.js", "view/App.view.xml", "view/Main.view.xml"]);
    const app = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
    expect(app["sap.app"]).toMatchObject({ id: "z.cafe.workshopplanning", i18n: "i18n/i18n.properties", dataSources: { mainService: { uri: SERVICE, type: "OData", settings: { odataVersion: "4.0" } } } });
    expect(app["sap.ui5"].dependencies).toEqual({ minUI5Version: "1.136.0", libs: { "sap.m": {}, "sap.ui.core": {} } });
    // the manifest version 2 (D130): always asynchronous, without the async flags
    expect(app._version).toBe("2.0.0");
    expect(app["sap.ui5"].rootView.async).toBeUndefined();
    expect(app["sap.ui5"].routing.config.async).toBeUndefined();
    // viewPath is refused by UI5 with the manifest version 2: path only
    expect(app["sap.ui5"].routing.config).toMatchObject({ path: "z.cafe.workshopplanning.view", viewType: "XML" });
    expect(app["sap.ui5"].routing.config.viewPath).toBeUndefined();
    expect(app["sap.ui5"].routing.routes).toEqual([{ name: "RouteMain", pattern: ":?query:", target: ["TargetMain"] }]);
    // nothing of Open RAP Runtime's own: the bootstrap of the UI5 tooling, an empty page
    expect(readFileSync(path.join(folder, "index.html"), "utf8")).toContain(`src="resources/sap-ui-core.js"`);
    expect(readFileSync(path.join(folder, "Component.js"), "utf8")).not.toContain("launchpad");
    expect(readFileSync(path.join(folder, "view", "Main.view.xml"), "utf8")).toContain(`<Page id="page" title="{i18n>title}">\n    <content />`);
    expect(readFileSync(path.join(folder, "i18n", "i18n.properties"), "utf8")).toContain("appTitle=Planning des ateliers");
    // it builds without a diagnostic of its own
    const { diagnostics, model } = buildModel(loadProject(dir));
    expect(codes(diagnostics).filter((c) => c.includes("WAPP"))).toEqual([]);
    expect(model?.webapps?.[0]).toMatchObject({ name: "workshop-planning", id: "z.cafe.workshopplanning", title: "Planning des ateliers" });
  });

  it("is written once, and refuses wrong names", () => {
    const dir = project();
    expect(newFreestyleApp(dir, "screen")).toMatchObject({ ok: true, id: "screen", title: "Screen" });
    expect(newFreestyleApp(dir, "screen")).toMatchObject({ ok: false, error: expect.stringContaining("already exists") });
    expect(newFreestyleApp(dir, "Planning")).toMatchObject({ ok: false });
    expect(newFreestyleApp(dir, "planning", { namespace: "z..cafe" })).toMatchObject({ ok: false, error: expect.stringContaining("--namespace") });
    expect(existsSync(path.join(dir, "webapps", "planning"))).toBe(false);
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
    expect(await main(["freestyle", dir, "planning", "--json"])).toBe(0);
    const json = JSON.parse(String(out.mock.calls.at(-1)?.[0]));
    expect(json).toMatchObject({ command: "freestyle", ok: true, launchpad: { added: true, created: true } });
    const launchpad = JSON.parse(readFileSync(path.join(workspace, "launchpad.json"), "utf8"));
    expect(launchpad.apps).toEqual([{ id: "travel", source: "travel", url: "http://localhost:8081/" }]);
    expect(launchpad.groups[0].tiles).toEqual([{ title: "Planning", app: "travel", webapp: "planning", intent: "Planning-display", icon: "sap-icon://add-document" }]);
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
