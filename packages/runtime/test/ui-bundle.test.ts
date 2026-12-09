/**
 * The preload bundles of the UI (D129): `sap-ui-core.js` of a UI5 build, the `library-preload.js`
 * of the libraries, the `Component-preload.js` of an application computed from its folder, the
 * debug sources, the gzip compression, and `bundle: false` that serves the sources one by one;
 * in Chromium, an application written by `rapt freestyle` (manifest version 2, D130) from them.
 */

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { newFreestyleApp } from "@open-rap/compiler";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { componentBundle, libraryDependencies, manifestModules, moduleClosure, moduleDependencies, viewModules } from "../src/ui/bundle.js";
import { registerUi } from "../src/ui/plugin.js";
import { Ui5Resources } from "../src/ui/resources.js";
import { chromium } from "./browser.js";
import { FIXTURE_DIR } from "./helpers.js";

const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** The resources a preload bundle holds, by name. */
function preloaded(bundle: string): Map<string, string> {
  const start = bundle.indexOf("sap.ui.require.preload(");
  const object = bundle.slice(start + "sap.ui.require.preload(".length, bundle.lastIndexOf("}, ") + 1);
  return new Map(Object.entries(JSON.parse(object) as Record<string, string>));
}

const MANIFEST = {
  "sap.app": { id: "z.cafe.atelier", type: "application", dataSources: { mainService: { uri: "/odata/", type: "OData", settings: { odataVersion: "4.0" } } } },
  "sap.ui5": {
    dependencies: { libs: { "sap.m": {}, "sap.ui.table": {} } },
    models: { "": { dataSource: "mainService" }, i18n: { type: "sap.ui.model.resource.ResourceModel", settings: { bundleName: "z.cafe.atelier.i18n.i18n" } } },
    routing: { config: { routerClass: "sap.m.routing.Router" } },
    rootView: { viewName: "z.cafe.atelier.view.App", type: "XML" },
  },
};

/** A freestyle application in a folder of its own: manifest, component, controller, view, texts. */
function application(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-bundle-"));
  folders.push(dir);
  const files: Record<string, string> = {
    "manifest.json": JSON.stringify(MANIFEST),
    "Component.js": `sap.ui.define(["sap/ui/core/UIComponent", "./model/models"], function (UIComponent, models) { return UIComponent.extend("z.cafe.atelier.Component", {}); });`,
    "model/models.js": `sap.ui.define(["sap/ui/model/json/JSONModel"], function (JSONModel) { return {}; });`,
    "controller/Main.controller.js": `sap.ui.define(["sap/ui/core/mvc/Controller"], function (Controller) {\n  return Controller.extend("z.cafe.atelier.controller.Main", { onPress: function () { sap.ui.require(["sap/m/PDFViewer"], function () {}); } });\n});`,
    "view/Main.view.xml": `<mvc:View controllerName="z.cafe.atelier.controller.Main" xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:t="sap.ui.table" xmlns:core="sap.ui.core"><Page core:require="{ formatter: 'sap/ui/core/format/FileSizeFormat' }"><t:Table><t:columns><t:Column/></t:columns></t:Table><Button text="Go"/></Page></mvc:View>`,
    "i18n/i18n.properties": "title=Atelier\n",
    "resources/sap/m/Button.js": "not part of the application",
    "test/unit/AllTests.js": "not preloaded either",
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

describe("preload bundles (D129)", () => {
  const resources = new Ui5Resources(RUNTIME_DIR);

  it("reads the dependencies of a module, relative ones resolved, synchronous requires included", () => {
    const source = `/*\n * sap.ui.define(["sap/m/InComment"])\n */\nsap.ui.define([\n  "./Base", "../util/Helper", "sap/m/Button", "require", "module", "exports"\n], function () {\n  sap.ui.requireSync("sap/ui/core/Sync");\n});`;
    expect(moduleDependencies("sap/x/sub/Mod", source)).toEqual(["sap/x/sub/Base", "sap/x/util/Helper", "sap/m/Button", "sap/ui/core/Sync"]);
    // a named definition, a module without dependencies
    expect(moduleDependencies("a/b", `sap.ui.define("a/b", ["c/d"], function () {});`)).toEqual(["c/d"]);
    expect(moduleDependencies("a/b", `window.x = 1;`)).toEqual([]);
  });

  it("orders a closure after the dependencies and leaves out the excluded modules", () => {
    const sources: Record<string, string> = {
      "a.js": `sap.ui.define(["b", "c"], function () {});`,
      "b.js": `sap.ui.define(["c"], function () {});`,
      "c.js": `sap.ui.define([], function () {});`,
      "d.js": `sap.ui.define(["a"], function () {});`,
    };
    const read = (name: string): string | undefined => sources[name];
    expect([...moduleClosure(["d"], read).keys()]).toEqual(["c", "b", "a", "d"]);
    expect([...moduleClosure(["d"], read, new Set(["b"])).keys()]).toEqual(["c", "a", "d"]);
    // a module that does not exist is left to the loader
    expect([...moduleClosure(["x"], read).keys()]).toEqual([]);
  });

  it("finds the controls of a view, its core:require and the classes of a manifest", () => {
    const xml = `<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:f="sap.f" xmlns:core="sap.ui.core" core:require="{ fmt: 'z/app/model/formatter' }"><Page><content><f:Card/><core:Icon/></content></Page></mvc:View>`;
    expect(viewModules(xml).sort()).toEqual(["sap/f/Card", "sap/m/Page", "sap/ui/core/Icon", "sap/ui/core/mvc/View", "z/app/model/formatter"]);
    expect(manifestModules(MANIFEST).sort()).toEqual(["sap/m/routing/Router", "sap/ui/core/mvc/XMLView", "sap/ui/model/odata/v4/ODataModel", "sap/ui/model/resource/ResourceModel", "sap/ui/thirdparty/signals"]);
  });

  it("reads the libraries a library loads with it, not its lazy ones", () => {
    const read = (name: string): string | undefined => (resources as unknown as { readSource(n: string): string | undefined }).readSource(name);
    expect(libraryDependencies("sap/uxap", read)).toEqual(["sap/ui/core", "sap/m", "sap/ui/layout"]);
    // sap.m loads sap.ui.layout and sap.ui.unified lazily: their modules one by one, when needed
    expect(libraryDependencies("sap/m", read)).toEqual(["sap/ui/core"]);
  });

  it("writes sap-ui-core.js as a UI5 build: the loader, the core preloaded, the start of the core", async () => {
    const core = String((await resources.get("sap-ui-core.js"))?.body);
    expect(core.startsWith(`//@ui5-bundle sap-ui-core.js\nwindow["sap-ui-optimized"] = true;\n`)).toBe(true);
    expect(core.indexOf("ui5loader-autoconfig")).toBeGreaterThan(0);
    expect(core.trimEnd().endsWith(`sap.ui.requireSync("sap/ui/core/Core");\nsap.ui.getCore().boot && sap.ui.getCore().boot();`)).toBe(true);
    const modules = preloaded(core);
    for (const name of ["sap/ui/core/Core.js", "sap/ui/core/ComponentSupport.js", "sap/ui/core/mvc/XMLView.js", "sap/ui/thirdparty/jquery.js", "sap/ui/thirdparty/jquery-compat.js", "sap/base/Log.js"]) {
      expect(modules.has(name), name).toBe(true);
    }
    // the sources as they are: the loader evaluates them as when it loads them one by one
    expect(modules.get("sap/base/Log.js")).toBe(String((await new Ui5Resources(RUNTIME_DIR, undefined, { bundle: false }).get("sap/base/Log.js"))?.body));
    // the debug sources (sap-ui-debug=true): the bootstrap of the sources, the modules themselves
    expect(String((await resources.get("sap-ui-core-dbg.js"))?.body)).toContain(`"raw:ui5loader.js"`);
    expect(String((await resources.get("sap/m/Button-dbg.js"))?.body)).toContain('"sap.m.Button"');
  });

  it("writes the preload of a library without the modules of the bootstrap", async () => {
    const table = String((await resources.get("sap/ui/table/library-preload.js"))?.body);
    expect(table.startsWith("//@ui5-bundle sap/ui/table/library-preload.js\n")).toBe(true);
    const modules = preloaded(table);
    expect(modules.has("sap/ui/table/library.js")).toBe(true);
    expect(modules.has("sap/ui/core/Core.js")).toBe(false);
    expect(await resources.get("sap/nope/library-preload.js")).toBeUndefined();
    // the names come from requests: what does not exist is not kept
    const internals = resources as unknown as { sources: Map<string, string>; libraryPreloads: Map<string, unknown> };
    for (let i = 0; i < 20; i++) await resources.get(`sap/nope${i}/library-preload.js`);
    expect([...internals.sources.keys()].filter((k) => k.startsWith("sap/nope"))).toEqual([]);
    expect([...internals.libraryPreloads.keys()].filter((k) => k.startsWith("sap/nope"))).toEqual([]);
  });

  it("writes the preload of an application: its files and the OpenUI5 modules they need", () => {
    const dir = application();
    const bundle = resources.componentPreload(dir) ?? "";
    expect(bundle.startsWith("//@ui5-bundle z/cafe/atelier/Component-preload.js\n")).toBe(true);
    const modules = preloaded(bundle);
    for (const name of ["z/cafe/atelier/manifest.json", "z/cafe/atelier/Component.js", "z/cafe/atelier/model/models.js", "z/cafe/atelier/controller/Main.controller.js", "z/cafe/atelier/view/Main.view.xml", "z/cafe/atelier/i18n/i18n.properties"]) {
      expect(modules.has(name), name).toBe(true);
    }
    expect([...modules.keys()].some((name) => name.includes("/resources/") || name.includes("/test/"))).toBe(false);
    // the controls of the views, the models and router of the manifest, the requires of the controllers
    for (const name of ["sap/ui/table/Table.js", "sap/ui/table/Column.js", "sap/m/Page.js", "sap/ui/model/odata/v4/ODataModel.js", "sap/m/routing/Router.js", "sap/m/PDFViewer.js", "sap/ui/core/format/FileSizeFormat.js"]) {
      expect(modules.has(name), name).toBe(true);
    }
    // not what sap-ui-core.js and the preloads of the libraries bring
    expect(modules.has("sap/ui/core/Core.js")).toBe(false);
    expect(modules.has("sap/ui/table/library.js")).toBe(false);
    expect(componentBundle(path.join(dir, "nope"), () => undefined, new Set())).toBeUndefined();
  });

  it("serves the bundles, compressed with gzip, and the sources one by one with bundle: false", async () => {
    const dir = application();
    const ui = path.join(dir, "ui");
    mkdirSync(path.join(ui, "webapps", "atelier"), { recursive: true });
    for (const file of ["manifest.json", "Component.js"]) writeFileSync(path.join(ui, "webapps", "atelier", file), file === "manifest.json" ? JSON.stringify(MANIFEST) : "sap.ui.define([], function () {});");
    writeFileSync(path.join(ui, "index.html"), "<!DOCTYPE html>");
    const serve = async (bundle: boolean) => {
      const app = Fastify();
      await registerUi(app, { dir: ui, resourcesFrom: RUNTIME_DIR, bundle });
      return app;
    };
    const app = await serve(true);
    const zipped = await app.inject({ url: "/resources/sap-ui-core.js", headers: { "accept-encoding": "gzip, deflate" } });
    expect(zipped.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(zipped.rawPayload).toString().startsWith("//@ui5-bundle sap-ui-core.js")).toBe(true);
    const plain = await app.inject({ url: "/resources/sap-ui-core.js" });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body.length).toBeGreaterThan(zipped.rawPayload.length * 3);
    // the preload of a freestyle application, computed from its folder, and its resources
    const preload = await app.inject({ url: "/ui/webapps/atelier/Component-preload.js" });
    expect(preload.statusCode).toBe(200);
    expect(preload.headers["cache-control"]).toBe("no-cache");
    expect(preload.body).toContain(`"z/cafe/atelier/Component.js":`);
    expect((await app.inject({ url: "/ui/webapps/atelier/resources/sap/ui/table/library-preload.js" })).statusCode).toBe(200);
    // a debug source of the application: the source itself
    expect((await app.inject({ url: "/ui/webapps/atelier/Component-dbg.js" })).body).toBe("sap.ui.define([], function () {});");
    // a folder without manifest has no preload; a Component-preload.js of the folder wins
    expect((await app.inject({ url: "/ui/Component-preload.js" })).statusCode).toBe(404);
    writeFileSync(path.join(ui, "webapps", "atelier", "Component-preload.js"), "// built");
    expect((await app.inject({ url: "/ui/webapps/atelier/Component-preload.js" })).body).toBe("// built");
    await app.close();

    const sources = await serve(false);
    expect((await sources.inject({ url: "/resources/sap-ui-core.js" })).body).toContain(`"raw:ui5loader.js"`);
    expect((await sources.inject({ url: "/resources/sap/m/library-preload.js" })).statusCode).toBe(404);
    rmSync(path.join(ui, "webapps", "atelier", "Component-preload.js"));
    expect((await sources.inject({ url: "/ui/webapps/atelier/Component-preload.js" })).statusCode).toBe(404);
    await sources.close();
  }, 60_000);

  it.skipIf(chromium() === undefined)("starts an application of rapt freestyle in a browser, from the bundles", async () => {
    const project = mkdtempSync(path.join(tmpdir(), "rapt-freestyle-"));
    folders.push(project);
    cpSync(FIXTURE_DIR, project, { recursive: true });
    expect(newFreestyleApp(project, "planning", { title: "Planning", namespace: "z.cafe" }).ok).toBe(true);
    // as rapt build copies it
    cpSync(path.join(project, "webapps", "planning"), path.join(project, "ui", "webapps", "planning"), { recursive: true });
    const app = Fastify();
    await registerUi(app, { dir: path.join(project, "ui"), resourcesFrom: RUNTIME_DIR });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const browser = await chromium()!.launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => {
        const message = m as { type(): string; text(): string };
        if (message.type() === "error" && /Component\.create|failed to load component/i.test(message.text())) errors.push(message.text());
      });
      await page.goto(`http://127.0.0.1:${(app.server.address() as { port: number }).port}/ui/webapps/planning/index.html`);
      await page.getByText("Planning").first().waitFor({ timeout: 60_000 });
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await app.close();
    }
  }, 120_000);
});
