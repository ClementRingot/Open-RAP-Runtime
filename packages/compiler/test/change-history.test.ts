/**
 * The change history of the object page (D146): a section of the object pages of the change
 * documents masters in enhanced mode, `ui.changeHistory: false` turns it off; in standard mode,
 * `ui.changeHistory: true` is ignored with UIX005.
 */

import { afterEach, describe, expect, it } from "vitest";
import { findEntityBehavior, type Model } from "@open-rap/model";
import { buildUiLayout } from "../src/gen/ui/layout.js";
import { views } from "../src/gen/ui/views.js";
import { OBJECT_CONTROLLER } from "../src/gen/ui/static.js";
import { APP_TEXTS } from "../src/gen/ui/texts.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function project(config: unknown) {
  const variant = fixtureVariant({ "../rapt/config.json": JSON.stringify(config) });
  cleanups.push(variant.cleanup);
  return buildModel(loadProject(variant.dir));
}

/** The model with Travel as change documents master (as `changedocuments master ( ZRT_TRAVEL_CD )`). */
function master(model: Model): Model {
  const travel = findEntityBehavior(model, "ZRT_R_Travel");
  if (travel === undefined) throw new Error("no behavior of ZRT_R_Travel");
  travel.entity.changeDocuments = { kind: "master", object: "ZRT_TRAVEL_CD", logging: { create: "key", update: "data", delete: "key" }, fields: ["Description"] };
  return model;
}

describe("change history of the object page (D146)", () => {
  it("is a section of the object page of a change documents master, in enhanced mode", () => {
    const { model, diagnostics } = project({ mode: "enhanced" });
    expect(diagnostics.items.filter((d) => d.severity === "error")).toEqual([]);
    const layout = buildUiLayout(master(model!));
    expect(layout.pages.find((p) => p.set === "Travel")?.changeHistory).toBe(true);
    // the dependent entity has no section: its changes are in the documents of its master
    expect(layout.pages.find((p) => p.set === "Booking")?.changeHistory).toBeUndefined();
    const view = views(layout).find((v) => v.path === "view/TravelObject.view.xml")?.content ?? "";
    expect(view).toContain('<uxap:ObjectPageSection id="section_changeHistory" title="{i18n>changeHistory}" titleUppercase="false" visible="{= !${ui>/createMode} }">');
    expect(view).toContain('<Table id="changeHistory" items="{history>/}"');
    expect(view).toContain('press=".onChangeHistoryRefresh"');
    expect(views(layout).find((v) => v.path === "view/BookingObject.view.xml")?.content).not.toContain("changeHistory");
    // the controller reads the active instance from $changes/<set>(<key>)
    expect(OBJECT_CONTROLLER).toContain('fetch(sService + "$changes/" + sPath');
    expect(OBJECT_CONTROLLER).toContain('sKey.replace("IsActiveEntity=false", "IsActiveEntity=true")');
    expect(APP_TEXTS["changeHistory"]).toEqual({ en: "Change History", fr: "Historique des modifications" });
  });

  it("is turned off by ui.changeHistory: false, and absent in standard mode", () => {
    const off = project({ mode: "enhanced", ui: { changeHistory: false } });
    expect(off.model?.ui).toEqual({ changeHistory: false });
    expect(buildUiLayout(master(off.model!)).pages.find((p) => p.set === "Travel")?.changeHistory).toBeUndefined();
    const standard = project({ ui: { changeHistory: true } });
    expect(buildUiLayout(master(standard.model!)).pages.find((p) => p.set === "Travel")?.changeHistory).toBeUndefined();
    expect(standard.diagnostics.items.filter((d) => d.code === "UIX005").map((d) => `${d.severity} ${d.message}`)).toEqual([
      expect.stringMatching(/^warning rapt\/config\.json: ui\.changeHistory needs the enhanced mode \("mode": "enhanced"\)/),
    ]);
    // a setting that is not a boolean
    const wrong = project({ mode: "enhanced", ui: { changeHistory: "yes" } });
    expect(wrong.diagnostics.items.filter((d) => d.code === "CFG003").map((d) => d.message)).toEqual(["rapt/config.json: ui.changeHistory must be true or false"]);
  });
});
