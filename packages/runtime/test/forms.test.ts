/**
 * Print forms (D145): an action reads the data of a service definition without binding as XML
 * (cl_fp_fdp_services, the root node and its compositions), its XML schema, a form of the project
 * (cl_fp_form_reader), and renders PDFs (cl_fp_ads_util): an XDP layout by the Adobe Document
 * Services of the destination ADS (a server of the test), an HTML template of the application in
 * the enhanced mode.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFormTemplate, expandFormTemplate } from "@open-rap/model";
import { adsLocale, formValue, pdfPages } from "../src/abap/forms.js";
import { formData, layoutHtml, parseHtml } from "../src/forms/layout.js";
import { textWidth, winAnsi } from "../src/forms/pdf.js";
import { edit, generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

const SRVD = `@EndUserText.label: 'Travel form data'
@ObjectModel.leadingEntity.name: 'ZRT_R_TRAVEL'
define service ZRT_FP_TRAVEL {
  expose ZRT_R_Travel  as Travel;
  expose ZRT_R_Booking as Booking;
}
`;

const SRVD_XML = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_SRVD" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <SRVD>
    <NAME>ZRT_FP_TRAVEL</NAME>
    <TYPE>SRVD/SRV</TYPE>
    <DESCRIPTION>Travel form data</DESCRIPTION>
    <LANGUAGE>EN</LANGUAGE>
    <SOURCE_TYPE>S</SOURCE_TYPE>
   </SRVD>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const HTML = `<html><head><title>Travel {{TravelID}}</title></head>
<body>
<header align="right">Travel sheet</header>
<h1>Travel {{TravelID}}</h1>
<p>{{Description}}, from {{BeginDate}} to {{EndDate}}</p>
{{#if _Booking}}
<table>
  <tr><th width="20%">Booking</th><th>Carrier</th><th align="right">Price</th></tr>
  {{#each _Booking}}<tr><td>{{BookingID}}</td><td>{{CarrierID}}</td><td align="right">{{FlightPrice}} {{CurrencyCode}}</td></tr>{{/each}}
</table>
{{else}}<p>No booking</p>{{/if}}
<footer align="center">Page {{page}} of {{pages}}</footer>
</body></html>
`;

const XDP = `<?xml version="1.0" encoding="UTF-8"?>
<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="Form"/></template></xdp:xdp>
`;

const PRINT = `
    DATA fp_pdf TYPE xstring.
    DATA fp_pages TYPE i.
    TRY.
        DATA(fdp) = cl_fp_fdp_services=>get_instance( iv_service_definition = 'ZRT_FP_TRAVEL' ).
        DATA(fp_keys) = fdp->get_keys( ).
        LOOP AT keys INTO DATA(fp_key).
          fp_keys[ name = 'TRAVELUUID' ]-value = fp_key-TravelUUID.
        ENDLOOP.
        DATA(fp_xml) = fdp->read_to_xml( fp_keys ).
        APPEND VALUE #( %msg = new_message_with_text( severity = if_abap_behv_message=>severity-information text = |XML { cl_web_http_utility=>encode_x_base64( fp_xml ) }| ) ) TO reported-travel.
        DATA(fp_xsd) = fdp->get_xsd( ).
        APPEND VALUE #( %msg = new_message_with_text( severity = if_abap_behv_message=>severity-information text = |XSD { cl_web_http_utility=>encode_x_base64( fp_xsd ) }| ) ) TO reported-travel.
        DATA(sheet) = cl_fp_form_reader=>create_form_reader( 'ZRT_TRAVEL_SHEET' ).
        cl_fp_ads_util=>render_pdf( EXPORTING iv_xml_data = fp_xml iv_xdp_layout = sheet->get_layout( ) iv_locale = 'en_US'
                                    IMPORTING ev_pdf = fp_pdf ev_pages = fp_pages ).
        APPEND VALUE #( %msg = new_message_with_text( severity = if_abap_behv_message=>severity-information text = |HTML { fp_pages } { sheet->get_fdp_name( ) } { cl_web_http_utility=>encode_x_base64( fp_pdf ) }| ) ) TO reported-travel.
        DATA(ads) = cl_fp_form_reader=>create_form_reader( 'zrt_travel_ads' ).
        cl_fp_ads_util=>render_pdf( EXPORTING iv_xml_data = fp_xml iv_xdp_layout = ads->get_layout( ) iv_locale = 'DE' is_options = VALUE #( trace_level = 2 )
                                    IMPORTING ev_pdf = fp_pdf ev_pages = fp_pages ).
        APPEND VALUE #( %msg = new_message_with_text( severity = if_abap_behv_message=>severity-information text = |ADS { fp_pages } { cl_web_http_utility=>encode_x_base64( fp_pdf ) }| ) ) TO reported-travel.
        cl_fp_form_reader=>create_form_reader( 'ZRT_NOTHING' ).
      CATCH cx_fp_fdp_error cx_fp_form_reader cx_fp_ads_util INTO DATA(form_error).
        APPEND VALUE #( %msg = new_message_with_text( severity = if_abap_behv_message=>severity-warning text = form_error->get_text( ) ) ) TO reported-travel.
    ENDTRY.
`;

export function formsVariant(): Record<string, string | ((content: string) => string)> {
  return {
    [ABP]: (c) => edit(c, [["  ENDMETHOD.\n\n  METHOD deductDiscount.", `${PRINT}  ENDMETHOD.\n\n  METHOD deductDiscount.`]]),
    "zrt_fp_travel.srvd.srvdsrv": SRVD,
    "zrt_fp_travel.srvd.xml": SRVD_XML,
    "../rapt/config.json": JSON.stringify({ mode: "enhanced" }),
    "../forms/ZRT_TRAVEL_SHEET/form.json": JSON.stringify({ dataProvider: "ZRT_FP_TRAVEL" }),
    "../forms/ZRT_TRAVEL_SHEET/layout.html": HTML,
    "../forms/ZRT_TRAVEL_ADS/layout.xdp": XDP,
  };
}

/** A PDF the Adobe Document Services of the test answer. */
const ADS_PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Pages /Count 2 >> endobj\n%%EOF\n", "latin1");

let app: TestApp;
let ads: Server;
const requests: Array<{ url: string; body: Record<string, unknown> }> = [];

beforeAll(async () => {
  ads = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      requests.push({ url: request.url ?? "", body: JSON.parse(body) as Record<string, unknown> });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ fileName: "PDFOut.pdf", fileContent: ADS_PDF.toString("base64") }));
    });
  });
  await new Promise<void>((resolve) => ads.listen(0, "127.0.0.1", resolve));
  process.env["DESTINATION_ADS_URL"] = `http://127.0.0.1:${(ads.address() as AddressInfo).port}`;
  app = await writableApp(generatedVariant(formsVariant()));
}, 180_000);

afterAll(async () => {
  delete process.env["DESTINATION_ADS_URL"];
  await app?.close();
  await new Promise((resolve) => ads?.close(resolve));
});

/** The texts of the messages of a response. */
function messages(header: unknown): string[] {
  return (JSON.parse(String(header ?? "[]")) as Array<{ message: string }>).map((m) => m.message);
}

/** The text streams of a PDF of the application, inflated. */
function pdfText(pdf: Buffer): string {
  const text = pdf.toString("latin1");
  const streams: string[] = [];
  for (const match of text.matchAll(/(?<!end)stream\n/g)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = text.indexOf("\nendstream", start);
    streams.push(inflateSync(pdf.subarray(start, end)).toString("latin1"));
  }
  return streams.join("\n");
}

describe("print forms (D145)", () => {
  let found: string[] = [];

  beforeAll(async () => {
    const response = await app.app.inject({ method: "POST", url: `${SERVICE}Travel(${T1})/${NS}.acceptTravel`, headers: JSON_HEADERS, payload: "{}" });
    expect(response.statusCode, response.body).toBe(200);
    found = messages(response.headers["sap-messages"]);
  });

  const message = (prefix: string): string => found.find((m) => m.startsWith(`${prefix} `))?.slice(prefix.length + 1) ?? "";

  it("read the data of a service definition without binding as XML: the root node and its compositions", () => {
    const xml = Buffer.from(message("XML"), "base64").toString("utf8");
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<Form>\n  <Travel>/);
    expect(xml).toContain("<TravelID>00000001</TravelID>");
    expect(xml).toContain("<BeginDate>2026-06-01</BeginDate>");
    expect(xml).toContain("<Description>Paris and Rome</Description>");
    expect(xml.match(/<_Booking>/g)).toHaveLength(3);
    expect(xml).toContain("<FlightPrice>750.25</FlightPrice>");
    expect(xml.indexOf("<BookingID>0001</BookingID>")).toBeLessThan(xml.indexOf("<BookingID>0002</BookingID>"));
  });

  it("give the XML schema of that data", () => {
    const xsd = Buffer.from(message("XSD"), "base64").toString("utf8");
    expect(xsd).toContain('<xs:element name="Travel">');
    expect(xsd).toContain('<xs:element name="BeginDate" type="xs:date" minOccurs="0"/>');
    expect(xsd).toContain('<xs:element name="_Booking" minOccurs="0" maxOccurs="unbounded">');
    expect(xsd).toContain('<xs:element name="FlightPrice" type="xs:decimal" minOccurs="0"/>');
  });

  it("render an HTML template of the application into a PDF (enhanced mode)", () => {
    const [pages = "", fdp = "", base64 = ""] = message("HTML").split(" ");
    expect(pages).toBe("1");
    expect(fdp).toBe("ZRT_FP_TRAVEL");
    const pdf = Buffer.from(base64, "base64");
    expect(pdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(pdf.toString("latin1")).toContain("/Title (Travel 00000001)");
    const text = pdfText(pdf);
    expect(text).toContain("(Travel 00000001) Tj");
    expect(text).toContain("(Travel sheet) Tj");
    expect(text).toContain("(750.25 EUR) Tj");
    expect(text).toContain("(LH) Tj");
    expect(text).toContain("(Page 1 of 1) Tj");
    expect(text).not.toContain("{{page}}");
  });

  it("send an XDP layout and its data to the Adobe Document Services of the destination ADS", () => {
    const [pages = "", base64 = ""] = message("ADS").split(" ");
    expect(Buffer.from(base64, "base64").equals(ADS_PDF)).toBe(true);
    expect(pages).toBe("2");
    const request = requests[0];
    expect(request?.url).toBe("/v1/adsRender/pdf?TraceLevel=2");
    expect(request?.body["formLocale"]).toBe("de_DE");
    expect(request?.body["formType"]).toBe("print");
    expect(Buffer.from(String(request?.body["xdpTemplate"]), "base64").toString("utf8")).toBe(XDP);
    expect(Buffer.from(String(request?.body["xmlData"]), "base64").toString("utf8")).toContain("<TravelID>00000001</TravelID>");
  });

  it("raise cx_fp_form_reader for an unknown form", () => {
    expect(found.join("\n")).toMatch(/the form ZRT_NOTHING does not exist/);
  });
});

describe("the form templates of the application (D145)", () => {
  const data = formData(`<?xml version="1.0"?><Form><Travel><ID>1</ID><Name>A &amp; B</Name><Flag></Flag><_Item><N>x</N></_Item><_Item><N>y</N></_Item></Travel></Form>`);

  it("fill placeholders, blocks and conditions from the node of the root", () => {
    expect(data.name).toBe("Travel");
    expect(expandFormTemplate("{{Name}}|{{#each _Item}}[{{N}}:{{ID}}]{{/each}}|{{#if Flag}}yes{{else}}no{{/if}}|{{_Item.N}}|{{page}}", data)).toBe("A &amp; B|[x:1][y:1]|no|x|{{page}}");
  });

  it("are checked", () => {
    expect(checkFormTemplate("{{#each _Item}}")).toEqual([{ message: "{{#each _Item}} is not closed by {{/each}}", offset: 0 }]);
    expect(checkFormTemplate("a {{/if}}")[0]?.message).toBe("{{/if}} closes no {{#if}}");
    expect(checkFormTemplate("{{#with X}}{{/with}}")[0]?.message).toMatch(/a block is/);
    expect(checkFormTemplate("{{#if A}}{{else}}{{/if}}")).toEqual([]);
  });

  it("are laid out on pages: long tables continue on the next page with their header", () => {
    const rows = Array.from({ length: 120 }, (_, i) => `<tr><td>Row ${i + 1}</td><td align="right">${i}</td></tr>`).join("");
    const { pdf, pages } = layoutHtml(`<body><h1>Long</h1><table><tr><th>Name</th><th>Value</th></tr>${rows}</table><footer>{{page}}/{{pages}}</footer></body>`);
    expect(pages).toBeGreaterThan(1);
    expect(pdfPages(pdf)).toBe(pages);
    const text = pdfText(pdf);
    expect(text.match(/\(Name\) Tj/g)?.length).toBe(pages);
    expect(text).toContain(`(${pages}/${pages}) Tj`);
    expect(layoutHtml(`<body size="letter" orientation="landscape"><p>x</p></body>`).pdf.toString("latin1")).toContain("/MediaBox [0 0 792 612]");
  });

  it("parse HTML leniently and write the text in WinAnsi", () => {
    const root = parseHtml("<p>a<b>b<br>c</p><!-- x --><hr>&euro;&#233;");
    expect(root.children).toHaveLength(3);
    expect(winAnsi("€é€✓")).toEqual([0x80, 0xe9, 0x80, 63]);
    expect(textWidth("AV", "regular", 10)).toBeCloseTo(13.34, 2);
    expect(textWidth("AV", "bold", 10)).toBeCloseTo(13.89, 2);
  });

  it("write the values of the XML of a form, and the locales of the ADS", () => {
    expect(formValue("20270301", { kind: "dats" })).toBe("2027-03-01");
    expect(formValue("00000000", { kind: "dats" })).toBe("");
    expect(formValue("123000", { kind: "tims" })).toBe("12:30:00");
    expect(formValue("20270301123000.5", { kind: "timestampl" })).toBe("2027-03-01T12:30:00.5");
    expect(formValue(Buffer.from("hi"), { kind: "rawstring" })).toBe("aGk=");
    expect(adsLocale("DE")).toBe("de_DE");
    expect(adsLocale("en-gb")).toBe("en_GB");
    expect(adsLocale("")).toBe("en_US");
  });
});
