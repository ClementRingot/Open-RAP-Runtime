/**
 * Print forms (D145): the service definitions without binding are form data providers (their
 * entities join the model), the forms of `forms/<NAME>/` with their layouts and settings, the
 * framework classes of the forms in the ABAP of the application; FORM001 to FORM004.
 */

import { afterEach, describe, expect, it } from "vitest";
import { frameworkClosure } from "../src/gen/abap/framework-utils.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const SRVD = `@EndUserText.label: 'Booking form data'
@ObjectModel.leadingEntity.name: 'ZRT_R_BOOKING'
define service ZRT_FP_BOOKING {
  expose ZRT_R_Booking as Booking;
}
`;

const XDP = `<?xml version="1.0" encoding="UTF-8"?>\n<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template/></xdp:xdp>\n`;

function project(changes: Parameters<typeof fixtureVariant>[0]) {
  const variant = fixtureVariant(changes);
  cleanups.push(variant.cleanup);
  const loaded = loadProject(variant.dir);
  return { loaded, ...buildModel(loaded) };
}

const errors = (diagnostics: ReturnType<typeof buildModel>["diagnostics"]) => diagnostics.items.filter((i) => i.severity === "error").map((i) => `${i.code} ${i.message}`);

describe("print forms (D145)", () => {
  it("read their data from the service definitions without binding, whose entities join the model", () => {
    const { model, diagnostics } = project({
      "zrt_fp_booking.srvd.srvdsrv": SRVD,
      "../forms/ZRT_BOOKING_FORM/form.json": JSON.stringify({ dataProvider: "zrt_fp_booking", fontEmbed: true }),
      "../forms/ZRT_BOOKING_FORM/layout.xdp": XDP,
    });
    expect(errors(diagnostics)).toEqual([]);
    expect(model?.service.name).toBe("ZRT_UI_TRAVEL");
    expect(model?.formDataProviders).toEqual([{ name: "ZRT_FP_BOOKING", leadingEntity: "ZRT_R_Booking", entitySets: [{ name: "Booking", entity: "ZRT_R_Booking" }] }]);
    expect(model?.forms).toEqual([{ name: "ZRT_BOOKING_FORM", dataProvider: "ZRT_FP_BOOKING", fontEmbed: true, layoutKind: "xdp", layout: XDP }]);
    expect(model?.entities.some((e) => e.name === "ZRT_R_Booking")).toBe(true);
  });

  it("are checked: name, settings, data provider, layout", () => {
    const { diagnostics } = project({
      "../forms/ZRT_UNKNOWN/form.json": JSON.stringify({ dataProvider: "ZRT_NOTHING" }),
      "../forms/ZRT_UNKNOWN/layout.xdp": XDP,
      "../forms/ZRT_NOT_XDP/layout.xdp": "<form/>",
      "../forms/ZRT_EMPTY/form.json": "{}",
      "../forms/1BAD/layout.xdp": XDP,
      "../forms/ZRT_HTML/layout.html": "<p>{{TravelID}}</p>",
    });
    const found = errors(diagnostics);
    expect(found).toContainEqual(expect.stringMatching(/^FORM002 form\.json: the data provider "ZRT_NOTHING" is not a service definition of the sources \(ZRT_UI_TRAVEL\)/));
    expect(found).toContainEqual(expect.stringMatching(/^FORM001 forms\/ZRT_NOT_XDP\/layout\.xdp is not an XDP template/));
    expect(found).toContainEqual(expect.stringMatching(/^FORM001 forms\/ZRT_EMPTY: no layout, layout\.xdp \(Adobe LiveCycle Designer\)$/));
    expect(found).toContainEqual(expect.stringMatching(/^FORM001 forms\/1BAD: the folder of a form/));
    // an HTML template is of the enhanced mode
    expect(found).toContainEqual(expect.stringMatching(/^FORM003 forms\/ZRT_HTML\/layout\.html: a form template of the application is of the enhanced mode/));
  });

  it("have HTML templates of the application in the enhanced mode, checked", () => {
    const { model, diagnostics } = project({
      "../rapt/config.json": JSON.stringify({ mode: "enhanced" }),
      "../forms/ZRT_SHEET/layout.html": "<h1>{{TravelID}}</h1>\n{{#each _Booking}}<p>{{BookingID}}</p>{{/each}}",
      "../forms/ZRT_BROKEN/layout.html": "<h1>x</h1>\n<p>{{#each _Booking}}</p>",
    });
    const broken = diagnostics.items.find((i) => i.code === "FORM004");
    expect(broken?.message).toBe("layout.html: {{#each _Booking}} is not closed by {{/each}}");
    expect(broken?.line).toBe(2);
    expect(broken?.column).toBe(4);
    expect(model?.forms?.map((f) => [f.name, f.layoutKind])).toEqual([["ZRT_SHEET", "html"]]);
  });

  it("bring their framework classes into the ABAP of the application when the code uses them", () => {
    const names = frameworkClosure([{ content: "DATA(api) = cl_fp_fdp_services=>get_instance( 'X' ). cl_fp_ads_util=>render_pdf( ... ). cl_fp_form_reader=>create_form_reader( 'F' )." }]).map((s) => s.fileName);
    expect(names).toEqual(expect.arrayContaining(["if_fp_fdp_api.intf.abap", "cl_fp_fdp_services.clas.abap", "cl_fp_form_reader.clas.abap", "cl_fp_ads_util.clas.abap", "cx_fp_fdp_error.clas.abap", "cx_fp_form_reader.clas.abap", "cx_fp_ads_util.clas.abap"]));
  });
});
