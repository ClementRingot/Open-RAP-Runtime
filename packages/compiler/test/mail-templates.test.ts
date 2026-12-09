/**
 * E-mail templates (D136): `<name>.smtg.xml` in the model (its CDS view joins the model), SMTG001,
 * SMTG002 and SMTG003.
 */

import { afterEach, describe, expect, it } from "vitest";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const smtg = (body: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_SMTG" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <SMTG>
${body}
   </SMTG>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const content = (language: string, subject: string, html: string, text = ""): string =>
  `    <CONTENT>\n     <item>\n      <LANGU>${language}</LANGU>\n      <SUBJECT>${subject}</SUBJECT>\n      <BODY_HTML>${html}</BODY_HTML>\n      <BODY_TEXT>${text}</BODY_TEXT>\n     </item>\n    </CONTENT>`;

const header = (view: string, extra = ""): string => `    <HEADER>\n     <ID>ZRT_MAIL</ID>\n     <CDS_VIEW>${view}</CDS_VIEW>${extra}\n    </HEADER>\n    <HEADER_T>\n     <item>\n      <LANGU>E</LANGU>\n      <DESCRIPTION>Booking mail</DESCRIPTION>\n     </item>\n    </HEADER_T>`;

function project(changes: Parameters<typeof fixtureVariant>[0]) {
  const variant = fixtureVariant(changes);
  cleanups.push(variant.cleanup);
  const loaded = loadProject(variant.dir);
  return { loaded, ...buildModel(loaded) };
}

describe("e-mail templates (D136)", () => {
  it("are templates of a CDS view, which joins the model", () => {
    const { model, diagnostics } = project({
      "zrt_mail.smtg.xml": smtg(`${header("zrt_r_booking", "\n     <IS_PLAINTEXT_AUTO_GENERATED>X</IS_PLAINTEXT_AUTO_GENERATED>")}\n${content("EN", "Booking {{ bookingid }}", "&lt;p&gt;{{BookingDate}}&lt;/p&gt;")}`),
    });
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    expect(model?.mailTemplates).toEqual([
      {
        name: "ZRT_MAIL",
        cdsView: "ZRT_R_Booking",
        description: "Booking mail",
        plainTextFromHtml: true,
        contents: [{ language: "E", subject: "Booking {{BookingID}}", html: "<p>{{BookingDate}}</p>", text: "" }],
        src: expect.objectContaining({ file: expect.stringMatching(/zrt_mail\.smtg\.xml$/) }),
      },
    ]);
    expect(model?.entities.some((e) => e.name === "ZRT_R_Booking")).toBe(true);
  });

  it("are checked against their CDS views", () => {
    const { diagnostics } = project({
      "zrt_mail.smtg.xml": smtg(`${header("ZRT_R_BOOKING")}\n${content("E", "Booking {{BookingID}}", "&lt;p&gt;{{Nothing}}&lt;/p&gt;")}`),
      "zrt_unknown.smtg.xml": smtg(`${header("ZRT_NOTHING")}\n${content("E", "Hello", "")}`),
      "zrt_empty.smtg.xml": smtg(header("ZRT_R_BOOKING")),
      "zrt_noview.smtg.xml": smtg(`    <HEADER>\n     <ID>ZRT_NOVIEW</ID>\n    </HEADER>`),
      "zrt_broken.smtg.xml": "<abapGit>",
    });
    const codes = diagnostics.items.filter((i) => i.code.startsWith("SMTG")).map((i) => `${i.code} ${i.message}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        "SMTG003 ZRT_MAIL: the placeholder {{Nothing}} is not an element of ZRT_R_Booking",
        "SMTG002 ZRT_UNKNOWN: unknown CDS view ZRT_NOTHING",
        "SMTG001 ZRT_EMPTY: the e-mail template has no content (CONTENT: subject, BODY_HTML, BODY_TEXT)",
        "SMTG001 ZRT_NOVIEW: the e-mail template has no CDS view (HEADER-CDS_VIEW)",
        expect.stringMatching(/^SMTG001 ZRT_BROKEN: unreadable e-mail template/),
      ]),
    );
    const placeholder = diagnostics.items.find((i) => i.code === "SMTG003");
    expect(placeholder?.line).toBeGreaterThan(5);
  });
});
