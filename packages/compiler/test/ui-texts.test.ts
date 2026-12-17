/**
 * The texts of the generated UI and of the launchpad in English and French (D127): the i18n files,
 * every key the views and controllers use defined in both languages, no English text left in the
 * views, the texts module awaited before the views.
 */

import { afterEach, describe, expect, it } from "vitest";
import { generateLaunchpadUi } from "../src/gen/launchpad/index.js";
import { generateUi } from "../src/gen/ui/index.js";
import { APP_TEXTS, i18nFiles, LAUNCHPAD_TEXTS } from "../src/gen/ui/texts.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The keys a set of generated files uses: `texts("key"`, `{i18n>key}`, `${i18n>key}`. */
function usedKeys(files: Array<{ path: string; content: string }>): Set<string> {
  const keys = new Set<string>();
  for (const file of files) {
    for (const match of file.content.matchAll(/texts\("([A-Za-z_]+)"[,)]|\{i18n>([A-Za-z_]+)\}/g)) keys.add((match[1] ?? match[2]) as string);
  }
  return keys;
}

function properties(content: string): Map<string, string> {
  return new Map(content.trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

describe("texts of the generated UI (D127)", () => {
  it("writes the English and French texts, every key used defined in both", () => {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    const { model } = buildModel(loadProject(variant.dir));
    const files = generateUi(model!);
    const en = properties(files.find((f) => f.path === "i18n/i18n.properties")?.content ?? "");
    const fr = properties(files.find((f) => f.path === "i18n/i18n_fr.properties")?.content ?? "");
    expect([...fr.keys()]).toEqual([...en.keys()]);
    expect(en.get("save")).toBe("Save");
    // non-ASCII characters escaped, as UI5 reads .properties files
    expect(fr.get("create")).toBe("Cr\\u00E9er");
    for (const key of usedKeys(files)) expect(en.has(key), key).toBe(true);
    // the operators of "Define Conditions", by their key
    const filters = files.find((f) => f.path === "controller/filters.js")?.content ?? "";
    expect(filters).toContain(`texts("op_" + sOp)`);
    for (const op of filters.slice(filters.indexOf("var OPERATORS"), filters.indexOf("};", filters.indexOf("var OPERATORS"))).matchAll(/\n\s+([A-Za-z]+): \{/g)) {
      expect(en.has(`op_${op[1]}`), op[1]).toBe(true);
    }
    // the bundle loaded before the views, in the scope of the component
    const component = files.find((f) => f.path === "Component.js")?.content ?? "";
    expect(component).toMatch(/createContent: function \(\) \{[\s\S]*this\._ready\(\)\.then[\s\S]*runAsOwner/);
    expect(component).toMatch(/this\._ready\(\)\.then\(function \(\) \{\s+that\.getRouter\(\)\.initialize\(\);/);
    expect(component).toContain(`this._pReady = Promise.all([texts.ready, pLayout, this._pPermissions]);`);
    expect(files.find((f) => f.path === "controller/texts.js")?.content).toContain(`bundleName: "rapt.app.i18n.i18n", supportedLocales: ["","fr"], fallbackLocale: ""`);
  });

  it("guards the shadow of the overflow popover of a toolbar on a phone (D171)", () => {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    const { model } = buildModel(loadProject(variant.dir));
    const texts = generateUi(model!).find((f) => f.path === "controller/texts.js")?.content ?? "";
    expect(texts).toMatch(/sap\.ui\.define\(\[\s*"sap\/base\/i18n\/ResourceBundle",\s*"sap\/m\/OverflowToolbar"\s*\], function \(ResourceBundle, OverflowToolbar\)/);
    expect(texts).toContain(`var fnShiftPopupShadow = OverflowToolbar.prototype._shiftPopupShadow;`);
    expect(texts).toContain(`if (oPopover && oPopover.getDomRef()) {`);
    expect(texts).toContain(`OverflowToolbar.prototype._shiftPopupShadow.raptGuarded = true;`);
    // the module runs once per page: a second load does not wrap the guard again
    const proto: Record<string, unknown> = {};
    let shifted = 0;
    const original = function () { shifted++; };
    proto._shiftPopupShadow = original;
    let rendered: unknown = null;
    const fakeToolbar = { prototype: proto };
    const define = (_deps: string[], factory: (rb: unknown, ot: unknown) => unknown) => factory({ create: () => Promise.resolve({}) }, fakeToolbar);
    for (let i = 0; i < 2; i++) new Function("sap", texts)({ ui: { define } });
    const guarded = proto._shiftPopupShadow as (this: unknown) => void;
    expect(guarded).not.toBe(original);
    const toolbar = { _getPopover: () => ({ getDomRef: () => rendered }) };
    guarded.call(toolbar);
    expect(shifted).toBe(0);
    rendered = {};
    guarded.call(toolbar);
    expect(shifted).toBe(1);
  });

  it("leaves no English text of its own in the views", () => {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    const { model } = buildModel(loadProject(variant.dir));
    const views = generateUi(model!).filter((f) => f.path.endsWith(".view.xml"));
    for (const word of ["Go", "Clear", "Create", "Delete", "Edit", "Save", "Cancel", "Editing Status", "Adapt Filters", "General Information"]) {
      for (const view of views) expect(view.content, `${view.path}: ${word}`).not.toMatch(new RegExp(`(text|title|tooltip)="${word}"|'${word}'`));
    }
    expect(views.find((v) => v.path === "view/TravelObject.view.xml")?.content).toContain(`text="{= \${ui>/createMode} ? \${i18n>create} : \${i18n>save} }"`);
  });

  it("translates the default section of an object page without facets", () => {
    const files = i18nFiles({ generalInformation: APP_TEXTS["generalInformation"]! });
    expect(files.map((f) => f.content)).toEqual(["generalInformation=General Information\n", "generalInformation=Informations g\\u00E9n\\u00E9rales\n"]);
  });

  it("writes the texts of the launchpad", () => {
    const files = generateLaunchpadUi({ title: "Launchpad", groups: [], tiles: [], spaces: [] } as never);
    const en = properties(files.find((f) => f.path === "i18n/i18n.properties")?.content ?? "");
    expect([...en.keys()].sort()).toEqual(Object.keys(LAUNCHPAD_TEXTS).sort());
    for (const key of usedKeys(files.filter((f) => !f.path.startsWith("admin/") && !f.path.startsWith("users/") && !f.path.startsWith("configurations/")))) expect(en.has(key), key).toBe(true);
    // D138: the administration app, with its own texts
    const admin = properties(files.find((f) => f.path === "admin/i18n/i18n.properties")?.content ?? "");
    for (const key of usedKeys(files.filter((f) => f.path.startsWith("admin/")))) expect(admin.has(key), key).toBe(true);
    // D142: Maintain Business Users, with its own texts
    const users = properties(files.find((f) => f.path === "users/i18n/i18n.properties")?.content ?? "");
    for (const key of usedKeys(files.filter((f) => f.path.startsWith("users/")))) expect(users.has(key), key).toBe(true);
    expect(files.find((f) => f.path === "users/i18n/i18n_fr.properties")?.content).toContain("adminUsers=G\\u00E9rer les utilisateurs m\\u00E9tier");
    // D168: Custom Business Configurations, with its own texts
    const configurations = properties(files.find((f) => f.path === "configurations/i18n/i18n.properties")?.content ?? "");
    for (const key of usedKeys(files.filter((f) => f.path.startsWith("configurations/")))) expect(configurations.has(key), key).toBe(true);
    expect(files.find((f) => f.path === "controller/texts.js")?.content).toContain(`bundleName: "rapt.launchpad.i18n.i18n"`);
    expect(files.find((f) => f.path === "view/Launchpad.view.xml")?.content).toContain(`placeholder="{i18n>searchApps}"`);
  });
});
