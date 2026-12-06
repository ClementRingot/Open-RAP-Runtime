/**
 * Attachments (D133): `@Semantics.largeObject` on a RAWSTRING element gives an Edm.Stream
 * property with its media settings, an attachment field of the generated UI; CDS024 on another
 * type or an unknown element of its settings.
 */

import { afterEach, describe, expect, it } from "vitest";
import { buildODataService } from "@open-rap/model";
import { buildUiLayout } from "../src/gen/ui/layout.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant, lf } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function build(annotation: string, element = "description           as Description,") {
  const variant = fixtureVariant({ "zrt_r_travel.ddls.asddls": (c) => lf(c).replace(`      ${element}`, `      ${annotation}\n      ${element}`) });
  cleanups.push(variant.cleanup);
  return buildModel(loadProject(variant.dir));
}

describe("attachments (D133)", () => {
  it("are for RAWSTRING elements, with elements of the entity in their settings (CDS024)", () => {
    const wrongType = build("@Semantics.largeObject: { mimeType: 'CurrencyCode', contentDispositionPreference: #ATTACHMENT }");
    expect(wrongType.diagnostics.items.filter((i) => i.code === "CDS024").map((i) => `${i.severity} ${i.message}`)).toEqual([
      expect.stringMatching(/^error ZRT_C_Travel\.Description: @Semantics\.largeObject is for an element of type RAWSTRING .* stays a CHAR$/),
    ]);
    const property = buildODataService(wrongType.model!).entityTypes.find((t) => t.name === "TravelType")?.properties.find((p) => p.name === "Description");
    expect(property?.edm.type).toBe("Edm.String");
  });

  it("are streams with their MIME type, file name, disposition and accepted types, and a field of the UI", () => {
    const variant = fixtureVariant({
      "zrt_travel.tabl.xml": (c) =>
        lf(c).replace(
          "    <DD03P>\n     <FIELDNAME>OVERALL_STATUS</FIELDNAME>",
          "    <DD03P>\n     <FIELDNAME>ATTACHMENT</FIELDNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <INTTYPE>y</INTTYPE>\n     <INTLEN>000008</INTLEN>\n     <DATATYPE>RSTR</DATATYPE>\n     <LENG>000000</LENG>\n     <MASK>  RSTR</MASK>\n    </DD03P>\n    <DD03P>\n     <FIELDNAME>OVERALL_STATUS</FIELDNAME>",
        ),
      "zrt_r_travel.ddls.asddls": (c) =>
        lf(c).replace(
          "      @EndUserText.label: 'Status'\n",
          "      @Semantics.largeObject: { mimeType: 'currencycode', fileName: 'Nope', acceptableMimeTypes: [ 'image/*' ] }\n      attachment            as Attachment,\n      @EndUserText.label: 'Status'\n",
        ),
      "zrt_c_travel.ddls.asddls": (c) => lf(c).replace("      OverallStatus,\n", "      Attachment,\n      OverallStatus,\n"),
      "zrt_c_travel.ddlx.asddlxs": (c) => lf(c).replace("  @UI.identification: [ { position: 40 } ]\n  Description;", "  @UI.identification: [ { position: 40 } ]\n  Description;\n\n  @UI.identification: [ { position: 45 } ]\n  Attachment;"),
    });
    cleanups.push(variant.cleanup);
    const { model, diagnostics } = buildModel(loadProject(variant.dir));
    // an unknown element of the settings
    // (the exposed entity: the projection inherits the annotation)
    expect(diagnostics.items.filter((i) => i.code === "CDS024").map((i) => i.message)).toEqual(["ZRT_C_Travel.Attachment: @Semantics.largeObject.fileName: no element Nope in ZRT_C_Travel"]);
    const property = buildODataService(model!).entityTypes.find((t) => t.name === "TravelType")?.properties.find((p) => p.name === "Attachment");
    // the element as the entity names it
    expect(property).toMatchObject({ edm: { type: "Edm.Stream" }, media: { mimeType: "CurrencyCode", disposition: "attachment", acceptableMimeTypes: ["image/*"] } });
    const travel = buildUiLayout(model!).pages.find((p) => p.set === "Travel")!;
    expect(travel.fields["Attachment"]).toMatchObject({ kind: "stream", computed: true, stream: { accept: ["image/*"], draft: false } });
  });
});
