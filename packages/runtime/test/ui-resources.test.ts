/**
 * The OpenUI5 resources served from the npm packages (D27): the sources of the libraries, the
 * themes compiled by less-openui5, and the version info that a UI5 build would write (D121).
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Ui5Resources } from "../src/ui/resources.js";

const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const CORE_VERSION = (createRequire(import.meta.url)("@openui5/sap.ui.core/package.json") as { version: string }).version;

describe("OpenUI5 resources", () => {
  const resources = new Ui5Resources(RUNTIME_DIR);

  it("serves the version info of the packages (sap-ui-version.json)", async () => {
    const resource = await resources.get("sap-ui-version.json");
    expect(resource?.type).toBe("application/json; charset=utf-8");
    const info = JSON.parse(String(resource?.body)) as { version: string; libraries: { name: string; version: string }[] };
    expect(info.version).toBe(CORE_VERSION);
    expect(info.libraries.map((l) => l.name)).toEqual(["sap.ui.core", "sap.m", "sap.f", "sap.uxap", "sap.ui.layout", "sap.ui.unified", "sap.ui.table", "sap.ui.fl", "themelib_sap_horizon"]);
    expect(info.libraries.every((l) => l.version === CORE_VERSION)).toBe(true);
  });

  it("serves the sources of the libraries and nothing outside them", async () => {
    expect(String((await resources.get("sap/m/Button.js"))?.body)).toContain('"sap.m.Button"');
    expect(await resources.get("../package.json")).toBeUndefined();
    expect(await resources.get("sap/m/NoSuchControl.js")).toBeUndefined();
  });

  it("compiles the Horizon theme of a library with less-openui5", async () => {
    const css = await resources.get("sap/m/themes/sap_horizon/library.css");
    expect(css?.type).toBe("text/css; charset=utf-8");
    expect(String(css?.body)).toContain(".sapMBtn");
    // the base parameters of the theme (themelib) with the core, the private ones with their library
    const core = JSON.parse(String((await resources.get("sap/ui/core/themes/sap_horizon/library-parameters.json"))?.body)) as Record<string, string>;
    expect(core["sapBrandColor"]).toMatch(/^#/);
    const m = JSON.parse(String((await resources.get("sap/m/themes/sap_horizon/library-parameters.json"))?.body)) as Record<string, string>;
    expect(Object.keys(m).some((name) => name.startsWith("_sap_m_"))).toBe(true);
  }, 120_000);
});
