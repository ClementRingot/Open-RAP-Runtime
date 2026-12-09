/**
 * Intent-based navigation (D132): `#FOR_INTENT_BASED_NAVIGATION` and
 * `#WITH_INTENT_BASED_NAVIGATION` entries of the UI annotations and `@Consumption.semanticObject`
 * in the CSDL as on SAP BTP, in layout.json and in the views (buttons and links); CDS023 without a
 * semantic object; the inbounds of a freestyle application as the intents of its tiles.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newFreestyleApp } from "../src/authoring/freestyle.js";
import { generateApplication } from "../src/build.js";
import { devLaunchpadModel } from "../src/dev.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant, lf } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const SERVICE = "/sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001/";

/** The travel with intent-based navigation: a button (list report and header), links, a semantic object. */
export const INTENT_ANNOTATIONS = (content: string): string =>
  lf(content)
    .replace(
      `  @UI: { lineItem:       [ { position: 10, importance: #HIGH } ],
         identification: [ { position: 10 } ],`,
      `  @UI: { lineItem:       [ { position: 10, importance: #HIGH },
                           { type: #FOR_INTENT_BASED_NAVIGATION, semanticObject: 'TravelPlanner', semanticObjectAction: 'display', label: 'Plan Travel',
                             requiresContext: true, semanticObjectBinding: [ { localElement: 'TravelID', element: 'Trip' } ] } ],
         identification: [ { position: 10 },
                           { type: #FOR_INTENT_BASED_NAVIGATION, semanticObject: 'TravelPlanner', semanticObjectAction: 'display', label: 'Plan Travel',
                             semanticObjectBinding: [ { localElement: 'TravelID', element: 'Trip' } ] } ],`,
    )
    .replace(
      `  @UI: { lineItem:       [ { position: 20, importance: #HIGH } ],`,
      `  @Consumption.semanticObject: 'Agency'
  @UI: { lineItem:       [ { position: 20, importance: #HIGH, type: #WITH_INTENT_BASED_NAVIGATION, semanticObjectAction: 'display' } ],`,
    )
    .replace(
      `  @UI: { lineItem:       [ { position: 30, importance: #MEDIUM } ],`,
      `  @Consumption.semanticObject: 'Customer'
  @UI: { lineItem:       [ { position: 30, importance: #MEDIUM } ],`,
    );

function project(extra: (content: string) => string = (c) => c): string {
  const variant = fixtureVariant({ "zrt_c_travel.ddlx.asddlxs": (c) => extra(INTENT_ANNOTATIONS(c)) });
  cleanups.push(variant.cleanup);
  return variant.dir;
}

describe("intent-based navigation (D132)", () => {
  it("is in the $metadata as on SAP BTP", async () => {
    const result = await generateApplication(loadProject(project()), { transpile: false, scaffold: false });
    expect(result.diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    const csdl = result.files.find((f) => f.path.endsWith("metadata.xml"))?.content ?? "";
    const compact = csdl.replace(/>\s+</g, "><");
    expect(compact).toContain(
      `<Record Type="UI.DataFieldForIntentBasedNavigation"><PropertyValue Property="Label" String="Plan Travel"/><PropertyValue Property="SemanticObject" String="TravelPlanner"/><PropertyValue Property="Action" String="display"/><PropertyValue Property="RequiresContext" Bool="true"/><PropertyValue Property="Mapping"><Collection><Record Type="Common.SemanticObjectMappingType"><PropertyValue Property="LocalProperty" PropertyPath="TravelID"/><PropertyValue Property="SemanticObjectProperty" String="Trip"/></Record></Collection></PropertyValue></Record>`,
    );
    // the link: the semantic object of the element
    expect(compact).toMatch(/<Record Type="UI.DataFieldWithIntentBasedNavigation"><PropertyValue Property="Value" Path="AgencyID"\/><PropertyValue Property="SemanticObject" String="Agency"\/><PropertyValue Property="Action" String="display"\/>/);
    expect(compact).toMatch(/<Annotations Target="[^"]+\.TravelType\/CustomerID">(?:(?!<\/Annotations>).)*<Annotation Term="Common.SemanticObject" String="Customer"\/>/);
  });

  it("gives the buttons and the links of layout.json and of the views", async () => {
    const result = await generateApplication(loadProject(project()), { transpile: false, scaffold: false });
    const file = (p: string): string => result.files.find((f) => f.path === p)?.content ?? "";
    const layout = JSON.parse(file("ui/model/layout.json"));
    const travel = layout.pages.find((p: { set: string }) => p.set === "Travel");
    const plan = { id: "TravelPlanner_display", semanticObject: "TravelPlanner", action: "display", label: "Plan Travel", mapping: [{ local: "TravelID", target: "Trip" }] };
    expect(travel.list.table.intents).toEqual([{ ...plan, requiresContext: true }]);
    expect(travel.intents).toEqual([{ ...plan, requiresContext: false }]);
    const columns = travel.list.table.columns as Array<{ property: string; link?: unknown }>;
    expect(columns.find((c) => c.property === "AgencyID")?.link).toEqual({ kind: "intent", intent: { id: "Agency_display", semanticObject: "Agency", action: "display", label: "Agency ID", requiresContext: false, mapping: [] } });
    // a semantic object alone: its first application
    expect(columns.find((c) => c.property === "CustomerID")?.link).toMatchObject({ kind: "intent", intent: { id: "Customer", semanticObject: "Customer" } });
    // the button is not a column
    expect(columns.filter((c) => c.property === "TravelID")).toHaveLength(1);

    const list = file("ui/view/TravelList.view.xml");
    expect(list).toMatch(/<Button id="tableIntent_TravelPlanner_display" text="Plan Travel" press="\.onIntentNavigation" visible="\{= %\{ui&gt;\/intents\/TravelPlanner_display\} === true \}" enabled="\{ui>\/tableSelected\}" type="Transparent">/);
    expect(list).toContain(`<core:CustomData key="semanticObject" value="TravelPlanner"/><core:CustomData key="action" value="display"/><core:CustomData key="mapping" value="TravelID:Trip"/>`);
    expect(list).toMatch(/<Link text="[^"]*" press="\.onIntentNavigation" enabled="\{= %\{ui&gt;\/intents\/Agency_display\} === true \}">/);
    const object = file("ui/view/TravelObject.view.xml");
    expect(object).toMatch(/<Button id="objectIntent_TravelPlanner_display" text="Plan Travel" press="\.onIntentNavigation"/);
    expect(object).toContain(`intents/Customer}`);
    expect(file("ui/controller/support.js")).toContain("navigateByIntent: function");
  });

  it("needs a semantic object (CDS023)", () => {
    const dir = project((c) =>
      c.replace("  @UI.identification: [ { position: 40 } ]\n  Description;", "  @UI.identification: [ { position: 40 }, { type: #FOR_INTENT_BASED_NAVIGATION, semanticObjectAction: 'display' } ]\n  Description;"),
    );
    const { diagnostics, model } = buildModel(loadProject(dir));
    const found = diagnostics.items.filter((i) => i.code === "CDS023");
    expect(found.map((i) => `${i.severity} ${i.message}`)).toEqual([expect.stringMatching(/^warning ZRT_C_Travel\.Description: @UI\.identification of type #FOR_INTENT_BASED_NAVIGATION without semanticObject/i)]);
    expect(found[0]?.file).toMatch(/\.asddl/);
    expect(found[0]?.line).toBeGreaterThan(0);
    expect(model).toBeDefined();
  });

  it("opens the freestyle applications by the inbounds of their manifest.json", () => {
    const dir = project();
    const folder = path.join(dir, "webapps", "planner");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "manifest.json"),
      JSON.stringify({
        "sap.app": {
          id: "z.planner",
          title: "Planner",
          dataSources: { mainService: { uri: SERVICE, type: "OData" } },
          crossNavigation: {
            inbounds: {
              display: { semanticObject: "TravelPlanner", action: "display", title: "Plan a Travel" },
              agency: { semanticObject: "Agency", action: "display" },
              wrong: { semanticObject: "Agency" },
            },
          },
        },
      }),
    );
    writeFileSync(path.join(folder, "index.html"), "<html></html>");
    const { model, diagnostics } = buildModel(loadProject(dir));
    expect(diagnostics.items.filter((i) => i.code === "WAPP005").map((i) => i.message)).toEqual([expect.stringContaining("the inbound wrong of sap.app.crossNavigation")]);
    expect(model?.webapps?.[0]?.inbounds).toEqual([{ intent: "TravelPlanner-display", title: "Plan a Travel" }, { intent: "Agency-display" }]);
    // a tile of the development launchpad for each inbound
    const tiles = devLaunchpadModel(model!, false).groups[0]!.tiles.filter((t) => t.id.startsWith("webapp-"));
    expect(tiles.map((t) => [t.id, t.title, t.intent, t.target])).toEqual([
      ["webapp-planner", "Plan a Travel", "TravelPlanner-display", "/ui/webapps/planner/index.html"],
      ["webapp-planner-2", "Planner", "Agency-display", "/ui/webapps/planner/index.html"],
    ]);
  });

  it("is written by rapt freestyle in the manifest.json of a new application", () => {
    const dir = project();
    const result = newFreestyleApp(dir, "travel-planner");
    expect(result.ok).toBe(true);
    const { model } = buildModel(loadProject(dir));
    expect(model?.webapps?.[0]?.inbounds).toEqual([{ intent: "TravelPlanner-display", title: "Travel Planner" }]);
  });
});
