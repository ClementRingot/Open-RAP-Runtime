/**
 * OpenUI5 from a CDN (D166, `UI5_CDN`, by default): the address of the CDN, the bootstrap of the
 * pages rewritten, the `Component-preload.js` of an application with its own files only, the
 * resources sent to the CDN; in Chromium, an application of `rapt freestyle` started from a CDN on
 * another origin, without a request of OpenUI5 to the server. With `UI5_CDN=off`, the bundles,
 * themes and preloads prepared at build time (`prepareUi5`), served as they are.
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFreestyleApp } from "@open-rap/compiler";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { cdnBase, cdnBootstrap, cdnFromEnvironment, registerUi } from "../src/ui/plugin.js";
import { prepareUi5, Ui5Resources } from "../src/ui/resources.js";
import { chromium } from "./browser.js";
import { FIXTURE_DIR } from "./helpers.js";

const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const VERSION = new Ui5Resources(RUNTIME_DIR).version;
const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** The names of the resources a preload bundle holds. */
function preloaded(bundle: string): string[] {
  const start = bundle.indexOf("sap.ui.require.preload(") + "sap.ui.require.preload(".length;
  return Object.keys(JSON.parse(bundle.slice(start, bundle.lastIndexOf("}, ") + 1)) as Record<string, string>);
}

const MANIFEST = {
  "sap.app": { id: "z.cafe.atelier", type: "application" },
  "sap.ui5": { dependencies: { libs: { "sap.m": {} } }, rootView: { viewName: "z.cafe.atelier.view.Main", type: "XML" } },
};

describe("OpenUI5 from a CDN (D166)", () => {
  it("reads UI5_CDN: openui5 at the version of the packages by default, a URL, or off", () => {
    expect(cdnFromEnvironment({})).toBe("openui5");
    expect(cdnFromEnvironment({ UI5_CDN: "" })).toBe("openui5");
    expect(cdnFromEnvironment({ UI5_CDN: "off" })).toBeUndefined();
    expect(cdnFromEnvironment({ UI5_CDN: "https://cdn.example.com/1.154.0/" })).toBe("https://cdn.example.com/1.154.0/");
    expect(VERSION).toMatch(/^1\.\d+\.\d+$/);
    expect(cdnBase("openui5", VERSION)).toBe(`https://sdk.openui5.org/${VERSION}/`);
    expect(cdnBase("https://cdn.example.com/ui5/1.154.0", VERSION)).toBe("https://cdn.example.com/ui5/1.154.0/");
    expect(cdnBase("https://cdn.example.com/ui5/1.154.0/", VERSION)).toBe("https://cdn.example.com/ui5/1.154.0/");
    // the folder of resources/ given rather than the folder holding it
    expect(cdnBase("https://cdn.example.com/1.154.0/resources/", VERSION)).toBe("https://cdn.example.com/1.154.0/");
    expect(() => cdnBase("sdk.openui5.org", VERSION)).toThrow(/UI5_CDN: "sdk.openui5.org" is neither openui5 nor an http\(s\) URL/);
    expect(() => cdnBase("ftp://cdn.example.com/", VERSION)).toThrow(/UI5_CDN/);
  });

  it("rewrites the bootstrap of a page, and only that", () => {
    const base = "https://cdn.example.com/1.154.0/";
    const page = (src: string, before = false): string =>
      before ? `<script src="${src}" id="sap-ui-bootstrap" data-sap-ui-async="true"></script>` : `<script id="sap-ui-bootstrap" src="${src}"\n    data-sap-ui-async="true"></script>`;
    // the generated UI, the launchpad (../), its spaces (../../), a freestyle application of the SAP Fiori tools
    expect(cdnBootstrap(page("../resources/sap-ui-core.js"), base)).toBe(page(`${base}resources/sap-ui-core.js`));
    expect(cdnBootstrap(page("../../resources/sap-ui-core.js"), base)).toBe(page(`${base}resources/sap-ui-core.js`));
    expect(cdnBootstrap(page("resources/sap-ui-core.js", true), base)).toBe(page(`${base}resources/sap-ui-core.js`, true));
    expect(cdnBootstrap(page("/resources/sap-ui-custom.js"), base)).toBe(page(`${base}resources/sap-ui-custom.js`));
    expect(cdnBootstrap(`<script id='sap-ui-bootstrap' src='resources/sap-ui-core.js'></script>`, base)).toBe(`<script id='sap-ui-bootstrap' src='${base}resources/sap-ui-core.js'></script>`);
    // a bootstrap from another address, another script: as they are
    for (const html of [page("https://ui5.sap.com/resources/sap-ui-core.js"), page("//ui5.sap.com/resources/sap-ui-core.js"), `<script src="resources/sap-ui-core.js"></script>`, page("lib/sap-ui-core.js")]) {
      expect(cdnBootstrap(html, base)).toBe(html);
    }
  });

  it("serves the pages from the CDN, the preload of an application with its files, and sends the resources to the CDN", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rapt-cdn-"));
    folders.push(dir);
    const ui = path.join(dir, "ui");
    const atelier = path.join(ui, "webapps", "atelier");
    mkdirSync(path.join(atelier, "view"), { recursive: true });
    writeFileSync(path.join(ui, "index.html"), `<!DOCTYPE html><script id="sap-ui-bootstrap" src="../resources/sap-ui-core.js"></script>`);
    writeFileSync(path.join(atelier, "manifest.json"), JSON.stringify(MANIFEST));
    writeFileSync(path.join(atelier, "Component.js"), `sap.ui.define(["sap/ui/core/UIComponent", "sap/ui/core/format/FileSizeFormat"], function (UIComponent) { return UIComponent.extend("z.cafe.atelier.Component", {}); });`);
    writeFileSync(path.join(atelier, "view", "Main.view.xml"), `<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m"><Button text="Go"/></mvc:View>`);
    const app = Fastify();
    await registerUi(app, { dir: ui, resourcesFrom: RUNTIME_DIR, cdn: "openui5" });
    const base = `https://sdk.openui5.org/${VERSION}/`;
    const index = await app.inject({ url: "/ui/index.html" });
    expect(index.body).toBe(`<!DOCTYPE html><script id="sap-ui-bootstrap" src="${base}resources/sap-ui-core.js"></script>`);
    expect(index.headers["content-type"]).toBe("text/html; charset=utf-8");
    // its own files, none of OpenUI5
    const preload = await app.inject({ url: "/ui/webapps/atelier/Component-preload.js" });
    expect(preload.statusCode).toBe(200);
    expect(preloaded(preload.body).sort()).toEqual(["z/cafe/atelier/Component.js", "z/cafe/atelier/manifest.json", "z/cafe/atelier/view/Main.view.xml"]);
    // a resource asked of the server: the same on the CDN, nothing compiled
    for (const [url, resource] of [
      ["/resources/sap/m/themes/sap_horizon/library.css", "sap/m/themes/sap_horizon/library.css"],
      ["/resources/sap-ui-core.js", "sap-ui-core.js"],
      ["/resources/sap/m/messagebundle_fr.properties", "sap/m/messagebundle_fr.properties"],
      ["/ui/webapps/atelier/resources/sap/m/library-preload.js", "sap/m/library-preload.js"],
    ] as const) {
      const response = await app.inject({ url });
      expect(response.statusCode, url).toBe(302);
      expect(response.headers.location, url).toBe(`${base}resources/${resource}`);
    }
    await app.close();
    // without CDN, as before
    const local = Fastify();
    await registerUi(local, { dir: ui, resourcesFrom: RUNTIME_DIR });
    expect((await local.inject({ url: "/ui/index.html" })).body).toContain(`src="../resources/sap-ui-core.js"`);
    expect(preloaded((await local.inject({ url: "/ui/webapps/atelier/Component-preload.js" })).body)).toContain("sap/ui/core/format/FileSizeFormat.js");
    await local.close();
    await expect(registerUi(Fastify(), { dir: ui, resourcesFrom: RUNTIME_DIR, cdn: "nope" })).rejects.toThrow(/UI5_CDN/);
  }, 60_000);

  it("serves the bundles, the themes and the preloads prepared at build time with UI5_CDN=off", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rapt-prepared-"));
    folders.push(dir);
    // as an image: the packages in node_modules, the application in ui/
    symlinkSync(path.join(RUNTIME_DIR, "node_modules"), path.join(dir, "node_modules"), "dir");
    writeFileSync(path.join(dir, "package.json"), "{}");
    const ui = path.join(dir, "ui");
    mkdirSync(path.join(ui, "view"), { recursive: true });
    writeFileSync(path.join(ui, "manifest.json"), JSON.stringify(MANIFEST));
    writeFileSync(path.join(ui, "Component.js"), `sap.ui.define(["sap/ui/core/UIComponent", "sap/ui/core/format/FileSizeFormat"], function (UIComponent) { return UIComponent.extend("z.cafe.atelier.Component", {}); });`);
    writeFileSync(path.join(ui, "view", "Main.view.xml"), `<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m"><Button text="Go"/></mvc:View>`);
    const files = await prepareUi5(dir);
    for (const file of ["sap-ui-core.js", "sap/m/library-preload.js", "sap/ui/core/themes/sap_horizon/library.css", "sap/m/themes/sap_horizon_dark/library-RTL.css", "sap/m/themes/sap_horizon_hcw/library-parameters.json", "../preloads/ui/Component-preload.js"]) {
      expect(files, file).toContain(file);
    }
    const prepared = (name: string): string => path.join(dir, "ui5-build", "resources", name);
    expect(preloaded(readFileSync(prepared("../preloads/ui/Component-preload.js"), "utf8"))).toContain("sap/ui/core/format/FileSizeFormat.js");
    // what the server sends is what was prepared: nothing computed
    writeFileSync(prepared("sap-ui-core.js"), "// prepared core");
    writeFileSync(prepared("sap/m/library-preload.js"), "// prepared library");
    writeFileSync(prepared("sap/m/themes/sap_horizon/library.css"), "/* prepared theme */");
    writeFileSync(prepared("../preloads/ui/Component-preload.js"), "// prepared application");
    const app = Fastify();
    await registerUi(app, { dir: ui, resourcesFrom: dir });
    expect((await app.inject({ url: "/resources/sap-ui-core.js" })).body).toBe("// prepared core");
    expect((await app.inject({ url: "/resources/sap/m/library-preload.js" })).body).toBe("// prepared library");
    expect((await app.inject({ url: "/resources/sap/m/themes/sap_horizon/library.css" })).body).toBe("/* prepared theme */");
    expect((await app.inject({ url: "/ui/Component-preload.js" })).body).toBe("// prepared application");
    await app.close();
    // the sources one by one (UI_BUNDLE=off): no prepared bundle
    const sources = Fastify();
    await registerUi(sources, { dir: ui, resourcesFrom: dir, bundle: false });
    expect((await sources.inject({ url: "/resources/sap-ui-core.js" })).body).toContain(`"raw:ui5loader.js"`);
    expect((await sources.inject({ url: "/ui/Component-preload.js" })).statusCode).toBe(404);
    await sources.close();
    // prepared for another version of the packages: computed again
    const modules = path.join(dir, "ui5-build", "modules.json");
    writeFileSync(modules, JSON.stringify({ ...(JSON.parse(readFileSync(modules, "utf8")) as object), version: "1.0.0" }));
    const other = Fastify();
    await registerUi(other, { dir: ui, resourcesFrom: dir });
    expect((await other.inject({ url: "/resources/sap-ui-core.js" })).body.startsWith("//@ui5-bundle sap-ui-core.js")).toBe(true);
    expect((await other.inject({ url: "/ui/Component-preload.js" })).body).toContain(`"z/cafe/atelier/Component.js":`);
    await other.close();
  }, 120_000);

  it.skipIf(chromium() === undefined)("starts an application of rapt freestyle from a CDN on another origin, without OpenUI5 from the server", async () => {
    const project = mkdtempSync(path.join(tmpdir(), "rapt-cdn-freestyle-"));
    folders.push(project);
    cpSync(FIXTURE_DIR, project, { recursive: true });
    expect(newFreestyleApp(project, "planning", { title: "Planning", namespace: "z.cafe" }).ok).toBe(true);
    cpSync(path.join(project, "webapps", "planning"), path.join(project, "ui", "webapps", "planning"), { recursive: true });
    // the CDN: a UI5 build at /<version>/resources/, readable from any origin (as sdk.openui5.org)
    const cdn = Fastify();
    const cdnRequests: string[] = [];
    cdn.addHook("onSend", async (request, reply) => {
      cdnRequests.push(request.url);
      reply.header("Access-Control-Allow-Origin", "*");
    });
    await registerUi(cdn, { dir: path.join(project, "ui"), resourcesFrom: RUNTIME_DIR });
    cdn.get(`/${VERSION}/resources/*`, async (request, reply) => reply.redirect(`/resources/${(request.params as { "*": string })["*"]}`));
    await cdn.listen({ port: 0, host: "127.0.0.1" });
    const cdnPort = (cdn.server.address() as { port: number }).port;

    const app = Fastify();
    const requests: string[] = [];
    app.addHook("onRequest", async (request) => {
      requests.push(request.url);
    });
    // another origin: localhost for the application, 127.0.0.1 for the CDN
    await registerUi(app, { dir: path.join(project, "ui"), resourcesFrom: RUNTIME_DIR, cdn: `http://127.0.0.1:${cdnPort}/${VERSION}/` });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const browser = await chromium()!.launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => {
        const message = m as { type(): string; text(): string };
        if (message.type() === "error" && /Component\.create|failed to load component|CORS/i.test(message.text())) errors.push(message.text());
      });
      const failed: string[] = [];
      page.on("response", (r) => {
        const response = r as { status(): number; url(): string };
        if (response.status() >= 400) failed.push(response.url());
      });
      await page.goto(`http://localhost:${(app.server.address() as { port: number }).port}/ui/webapps/planning/index.html`);
      await page.getByText("Planning").first().waitFor({ timeout: 60_000 });
      expect(errors).toEqual([]);
      // only the files of the application and the texts of a language it does not have
      expect(failed.filter((url) => !/\/i18n\/i18n_|messagebundle_|\/sap\/m\/manifest\.json$|\/sap\/opu\//.test(url))).toEqual([]);
      // the theme and the core from the CDN; from the server, the page and the application only
      expect(cdnRequests.some((url) => url.endsWith("/sap-ui-core.js"))).toBe(true);
      expect(cdnRequests.some((url) => url.includes("/themes/sap_horizon/library.css"))).toBe(true);
      expect(requests.filter((url) => url.includes("/resources/"))).toEqual([]);
      expect(requests).toContain("/ui/webapps/planning/Component-preload.js");
    } finally {
      await browser.close();
      await app.close();
      await cdn.close();
    }
  }, 120_000);
});
