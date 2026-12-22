/**
 * The parameters of an intent (D128): the semantic key in layout.json, the generated UI that reads
 * the parameters once and opens an instance or fills the filter bar, the `parameters` of a tile of
 * launchpad.json given to the application (LPD013), and the ones it cannot use (LPD019, D203).
 */

import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Diagnostics } from "../src/diagnostics.js";
import { generateUi } from "../src/gen/ui/index.js";
import { buildUiLayout } from "../src/gen/ui/layout.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { resolveLaunchpad, type BuiltApp } from "../src/launchpad/config.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const SEMANTIC_KEY = (content: string): string => content.replace("define root view entity ZRT_C_Travel", "@ObjectModel.semanticKey: [ 'TravelID' ]\ndefine root view entity ZRT_C_Travel");

function variant(changes: Parameters<typeof fixtureVariant>[0] = {}): string {
  const v = fixtureVariant(changes);
  cleanups.push(v.cleanup);
  return v.dir;
}

describe("intent parameters (D128)", () => {
  it("gives the semantic key of an entity set to the generated UI", () => {
    const { model } = buildModel(loadProject(variant({ "zrt_c_travel.ddls.asddls": SEMANTIC_KEY })));
    const travel = buildUiLayout(model!).pages.find((p) => p.set === "Travel");
    expect(travel?.semanticKey).toEqual(["TravelID"]);
    const { model: plain } = buildModel(loadProject(variant()));
    expect(buildUiLayout(plain!).pages.find((p) => p.set === "Travel")?.semanticKey).toBeUndefined();
  });

  it("reads the parameters once, then opens an instance or fills the filter bar", () => {
    const { model } = buildModel(loadProject(variant()));
    const files = generateUi(model!);
    const component = files.find((f) => f.path === "Component.js")?.content ?? "";
    // only when the application opens on its start page, without the sap- parameters of UI5
    expect(component).toContain(`if (sHash === "" || sHash === "#" || sHash === "#/" || aRoute) {`);
    expect(component).toContain(`new URLSearchParams(window.location.search)`);
    expect(component).toContain(`if (sName.indexOf("sap-") !== 0)`);
    expect(component).toMatch(/takeStartupParameters: function \(\) \{\s+var mStartup = this\._mStartup \|\| \{\};\s+this\._mStartup = \{\};/);
    const list = files.find((f) => f.path === "controller/List.controller.js")?.content ?? "";
    // after the default variant, as SAP Fiori elements merges them into it
    expect(list).toMatch(/that\._selectVariant\(sDefault\);\s+\}\s+that\._startup\(\);/);
    expect(list).toContain(`var aKey = fnCovers(aTechnical) ? aTechnical : fnCovers(oPage.semanticKey || []) ? oPage.semanticKey : null;`);
    expect(list).toContain(`oComponent.getRouter().navTo(that._sSet + "Object", { key: support.keyPredicate(oPage, oRow) }, true);`);
    expect(list).toContain(`oState.filters[sName] = oField.kind === "boolean" || oField.kind === "enum" ? mParams[sName][0] : mParams[sName].map(function (v) { return "=" + v; });`);
    // the generated JavaScript parses
    for (const file of files.filter((f) => f.path.endsWith(".js"))) expect(() => new Function("sap", file.content), file.path).not.toThrow();
  });

  it("gives the parameters of a tile to the application, or refuses malformed ones (LPD013)", () => {
    const dir = variant();
    const { model } = buildModel(loadProject(dir));
    const file = path.join(dir, "launchpad.json");
    const tiles = [
      { title: "Open travels", app: "travel", intent: "Travel-manageOpen", parameters: { OverallStatus: "O", Mine: true } },
      { title: "Bad", app: "travel", intent: "Travel-bad", parameters: ["O"] },
      { title: "Bad too", app: "travel", intent: "Travel-bad2", parameters: { Status: { value: "O" } } },
    ];
    writeFileSync(file, JSON.stringify({ apps: [{ id: "travel", source: ".", url: "http://localhost:8081/" }], groups: [{ title: "Apps", tiles }] }));
    const diagnostics = new Diagnostics();
    const result = resolveLaunchpad(file, diagnostics, { built: new Map<string, BuiltApp>([["travel", { dir, model: model! }]]) });
    expect(result?.model.groups[0]?.tiles.map((t) => t.target)).toEqual(["/apps/travel/ui/index.html?OverallStatus=O&Mine=true"]);
    expect(diagnostics.items.filter((d) => d.code === "LPD013").map((d) => d.message)).toEqual([expect.stringContaining("tile Bad: parameters is an object"), expect.stringContaining("tile Bad too: parameters")]);
  });

  it("offers every simple property that is not hidden as a filter field (D203)", () => {
    const travelOf = (changes: Parameters<typeof fixtureVariant>[0] = {}) => buildUiLayout(buildModel(loadProject(variant(changes))).model!).pages.find((p) => p.set === "Travel");
    const names = (changes?: Parameters<typeof fixtureVariant>[0]): string[] => travelOf(changes)?.list?.filterFields.map((f) => f.property) ?? [];
    // the selection fields, the columns, then the others in the order of the entity
    expect(names()).toEqual(["TravelID", "AgencyID", "CustomerID", "OverallStatus", "BeginDate", "EndDate", "TotalPrice", "BookingFee", "CurrencyCode", "Description", "CreatedBy", "CreatedAt", "LastChangedBy", "LastChangedAt"]);
    // the filter bar shows the selection fields only
    expect(travelOf()?.list?.selectionFields.map((f) => f.property)).toEqual(["TravelID", "AgencyID", "CustomerID", "OverallStatus"]);
    // @Consumption.filter.hidden leaves out a column and a selection field too
    const hidden = names({ "zrt_c_travel.ddls.asddls": (c) => c.replace("      EndDate,", "      @Consumption.filter.hidden: true\n      EndDate,").replace("      Description,", "      @Consumption.filter.hidden: true\n      Description,") });
    expect(hidden).not.toContain("EndDate");
    expect(hidden).not.toContain("Description");
    expect(hidden).toContain("BeginDate");
  });

  it("warns about the parameters of a tile that the list report cannot use (LPD019)", () => {
    const dir = variant({ "zrt_c_travel.ddls.asddls": SEMANTIC_KEY });
    const { model } = buildModel(loadProject(dir));
    const file = path.join(dir, "launchpad.json");
    const tiles = [
      { title: "Good", app: "travel", intent: "Travel-a", parameters: { Description: "Ski holidays", TravelUUID: "x", IsActiveEntity: true, "sap-ui-language": "de" } },
      { title: "Bad", app: "travel", intent: "Travel-b", parameters: { Status: "O", OverallStatus: "O", LocalLastChangedAt: "x" } },
      { title: "Elsewhere", url: "https://example.com/", parameters: { Status: "O" } },
    ];
    writeFileSync(file, JSON.stringify({ apps: [{ id: "travel", source: ".", url: "http://localhost:8081/" }], groups: [{ title: "Apps", tiles }] }));
    const diagnostics = new Diagnostics();
    const result = resolveLaunchpad(file, diagnostics, { built: new Map<string, BuiltApp>([["travel", { dir, model: model! }]]) });
    expect(result?.model.groups[0]?.tiles).toHaveLength(3);
    expect(diagnostics.items.filter((d) => d.code === "LPD019")).toMatchObject([{ severity: "warning", message: expect.stringContaining("tile Bad: Status, LocalLastChangedAt of its parameters") }]);
  });
});
