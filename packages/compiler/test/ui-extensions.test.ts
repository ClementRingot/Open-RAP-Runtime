/**
 * Extensions of the generated UI (D126), as the flexible programming model of SAP Fiori elements,
 * in enhanced mode only (UIX004 in standard mode): `ui.extensions` of rapt/config.json read and
 * checked (UIX001 to UIX003), the files of ext/
 * copied to ui/ext/, custom sections, columns and actions placed in the views, the handlers and
 * the controller extension in layout.json.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateApplication } from "../src/build.js";
import { Diagnostics } from "../src/diagnostics.js";
import { buildUiLayout } from "../src/gen/ui/layout.js";
import { place, views } from "../src/gen/ui/views.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const FRAGMENT = `<core:FragmentDefinition xmlns="sap.m" xmlns:core="sap.ui.core"><Text id="days" text="{BeginDate}"/></core:FragmentDefinition>`;
const MODULE = `sap.ui.define([], function () { return { print: function () {}, onInit: function () {} }; });`;

function project(extensions: unknown, files: Record<string, string> = {}): string {
  const variant = fixtureVariant({});
  cleanups.push(variant.cleanup);
  writeFileSync(path.join(variant.dir, "rapt", "config.json"), JSON.stringify({ mode: "enhanced", ui: { extensions } }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(variant.dir, file)), { recursive: true });
    writeFileSync(path.join(variant.dir, file), content);
  }
  return variant.dir;
}

const EXTENSIONS = {
  Travel: {
    objectPage: {
      sections: {
        Planning: { title: "Planning", template: "ext/fragment/Planning", position: { placement: "After", anchor: "Dates" } },
        Notes: { title: "Notes", template: "ext/fragment/Planning", position: { placement: "Before", anchor: "Travel" } },
      },
      actions: { print: { text: "Print", press: "ext/controller/Travel.print" } },
      controller: "ext/controller/Travel",
    },
    listReport: {
      columns: { Days: { header: "Days", template: "ext/fragment/Days", width: "6rem", position: { placement: "After", anchor: "TravelID" } } },
      actions: { export: { text: "Export", press: "ext/controller/Travel.print", requiresSelection: true } },
    },
  },
};

const FILES = { "ext/fragment/Planning.fragment.xml": FRAGMENT, "ext/fragment/Days.fragment.xml": FRAGMENT, "ext/controller/Travel.js": MODULE };

const codes = (d: Diagnostics): string[] => d.items.filter((i) => i.code.startsWith("UIX")).map((i) => `${i.severity} ${i.code}`);

describe("UI extensions (D126)", () => {
  it("places the custom sections, columns and actions, and copies ext/", async () => {
    const dir = project(EXTENSIONS, FILES);
    const result = await generateApplication(loadProject(dir), { transpile: false, scaffold: false });
    expect(codes(result.diagnostics)).toEqual([]);
    const file = (p: string): string => result.files.find((f) => f.path === p)?.content ?? "";
    expect(file("ui/ext/fragment/Planning.fragment.xml")).toBe(FRAGMENT);
    expect(file("ui/ext/controller/Travel.js")).toBe(MODULE);

    const object = file("ui/view/TravelObject.view.xml");
    const order = [...object.matchAll(/<uxap:ObjectPageSection id="section_([A-Za-z_]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(["ext_Notes", "Travel", "Dates", "ext_Planning", "Prices", "Booking"]);
    expect(object).toContain(`<core:Fragment fragmentName="rapt.app.ext.fragment.Planning" type="XML"/>`);
    expect(object).toMatch(/<Button id="objectExt_print" text="Print" press="\.onExtensionAction"/);

    const list = file("ui/view/TravelList.view.xml");
    const columns = [...list.matchAll(/<Column id="TravelCol_([A-Za-z_]+)"/g)].map((m) => m[1]);
    expect(columns.slice(0, 3)).toEqual(["TravelID", "ext_Days", columns[2]]);
    expect(list).toContain(`<Column id="TravelCol_ext_Days" width="6rem"><Text text="Days"/></Column>`);
    // the cell of the custom column at the same place as its column
    const cells = list.slice(list.indexOf("<cells>"), list.indexOf("</cells>"));
    expect(cells.indexOf("rapt.app.ext.fragment.Days")).toBeGreaterThan(cells.indexOf("{TravelID}"));
    expect(list).toMatch(/<Button id="tableExt_export" text="Export" press="\.onExtensionAction" enabled="\{ui>\/tableSelected\}"/);

    // the handlers and the controller extension, read by the controllers from layout.json
    const layout = JSON.parse(file("ui/model/layout.json"));
    const travel = layout.pages.find((p: { set: string }) => p.set === "Travel");
    expect(travel.extensions.objectPage.controller).toBe("rapt/app/ext/controller/Travel");
    expect(travel.extensions.objectPage.actions).toEqual([{ key: "print", text: "Print", module: "rapt/app/ext/controller/Travel", method: "print" }]);
    expect(travel.extensions.listReport.actions[0]).toMatchObject({ key: "export", requiresSelection: true });
    // the generic controllers call the extension API
    expect(file("ui/controller/Object.controller.js")).toContain(`support.extend(this, "objectPage")`);
    expect(file("ui/controller/List.controller.js")).toContain(`support.extend(this, "listReport")`);
  });

  it("reports malformed settings, missing files and unknown anchors", () => {
    const dir = project(
      {
        Travel: {
          objectPage: {
            sections: { Planning: { template: "fragment/Planning" }, Other: { template: "ext/fragment/Missing", position: { placement: "After", anchor: "Nope" } } },
            actions: { print: { press: "print" } },
            columns: {},
          },
          listReport: { columns: { Days: { template: "ext/fragment/Days", position: { placement: "Inside" } } } },
        },
        Nope: { objectPage: {} },
        Booking: { listReport: {} },
      },
      FILES,
    );
    const { diagnostics } = buildModel(loadProject(dir));
    const messages = diagnostics.items.filter((i) => i.code.startsWith("UIX")).map((i) => `${i.code} ${i.message}`);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^UIX001 .*sections\.Planning\.template/),
        expect.stringMatching(/^UIX001 .*actions\.print\.press/),
        expect.stringMatching(/^UIX001 .*objectPage\.columns is unknown/),
        expect.stringMatching(/^UIX001 .*Days\.position/),
        expect.stringMatching(/^UIX001 .*no entity set Nope/),
        expect.stringMatching(/^UIX001 .*Booking\.listReport: Booking has no list report/),
        expect.stringMatching(/^UIX002 .*ext\/fragment\/Missing\.fragment\.xml/),
        expect.stringMatching(/^UIX003 .*Other: no section Nope/),
      ]),
    );
  });

  it("are refused in standard mode: they are not the flexible programming model of SAP (UIX004)", () => {
    const dir = project(EXTENSIONS, FILES);
    writeFileSync(path.join(dir, "rapt", "config.json"), JSON.stringify({ ui: { extensions: EXTENSIONS } }));
    const { diagnostics } = buildModel(loadProject(dir));
    expect(diagnostics.items.filter((i) => i.code.startsWith("UIX")).map((i) => `${i.severity} ${i.code}`)).toEqual(["error UIX004"]);
    expect(diagnostics.items.find((i) => i.code === "UIX004")?.message).toMatch(/needs the enhanced mode .*rapt freestyle/);
  });

  it("places by anchor, before, after, at the start and the end", () => {
    const items = ["a", "b", "c"].map((id) => ({ id, item: id }));
    expect(place(items, [{ id: "x", item: "x", position: { placement: "After", anchor: "a" } }])).toEqual(["a", "x", "b", "c"]);
    expect(place(items, [{ id: "x", item: "x", position: { placement: "Before", anchor: "c" } }])).toEqual(["a", "b", "x", "c"]);
    expect(place(items, [{ id: "x", item: "x" }])).toEqual(["a", "b", "c", "x"]);
    expect(place(items, [{ id: "x", item: "x", position: { placement: "Before" } }])).toEqual(["x", "a", "b", "c"]);
    // an anchor on an extension placed before it
    expect(place(items, [{ id: "x", item: "x", position: { placement: "After", anchor: "a" } }, { id: "y", item: "y", position: { placement: "After", anchor: "x" } }])).toEqual(["a", "x", "y", "b", "c"]);
  });

  it("leaves the views as they were without extensions", () => {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    const { model } = buildModel(loadProject(variant.dir));
    const all = views(buildUiLayout(model!)).map((v) => v.content).join("\n");
    expect(all).not.toContain("onExtensionAction");
    expect(all).not.toContain("core:Fragment");
  });
});

describe("filter bar of the list report (D174)", () => {
  async function listView(config: unknown): Promise<string> {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    if (config !== undefined) writeFileSync(path.join(variant.dir, "rapt", "config.json"), JSON.stringify(config));
    const result = await generateApplication(loadProject(variant.dir), { transpile: false, scaffold: false });
    expect(result.diagnostics.errors()).toEqual([]);
    return result.files.find((f) => f.path === "ui/view/TravelList.view.xml")?.content ?? "";
  }

  it("is as in SAP Fiori elements: a search without label, filters without placeholder, no Clear button", async () => {
    const list = await listView(undefined);
    expect(list).toContain(`<VBox class="raptFilterItem" width="12rem"><SearchField id="search" width="100%" search=".onSearch"/></VBox>`);
    const filterBar = list.slice(list.indexOf(`id="search"`), list.indexOf(`id="go"`));
    expect(filterBar).not.toContain("placeholder=");
    expect(list).not.toContain(`id="clearFilters"`);
  });

  it("shows the Clear button with ui.settings.<set>.listReport.showClearButton, in standard mode too", async () => {
    const list = await listView({ ui: { settings: { Travel: { listReport: { showClearButton: true } } } } });
    expect(list).toContain(`<Button id="clearFilters" text="{i18n>clear}"`);
  });

  it("has no Go button in live mode (D179)", async () => {
    expect(await listView(undefined)).toContain(`<Button id="go" text="{i18n>go}"`);
    const list = await listView({ ui: { settings: { Travel: { listReport: { liveMode: true } } } } });
    expect(list).not.toContain(`id="go"`);
    expect(list).toContain(`id="adaptFilters"`);
  });
});
