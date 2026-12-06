/**
 * E-mail templates (D136): an action renders the template of a CDS view into a mail
 * (cl_smtg_email_templ_renderer, render_email_message): the subject, the HTML (values escaped)
 * and the plain text with the values of the row of the keys, in the language of the user; an
 * unknown template is cx_smtg_email_common.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fillPlaceholders, htmlToText, mailValue } from "../src/abap/mail-templates.js";
import { edit, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const TEMPLATE = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_SMTG" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <SMTG>
    <HEADER>
     <ID>ZRT_TRAVEL_ACCEPTED</ID>
     <CDS_VIEW>ZRT_R_TRAVEL</CDS_VIEW>
    </HEADER>
    <HEADER_T>
     <item>
      <ID>ZRT_TRAVEL_ACCEPTED</ID>
      <LANGU>E</LANGU>
      <DESCRIPTION>Travel accepted</DESCRIPTION>
     </item>
    </HEADER_T>
    <CONTENT>
     <item>
      <ID>ZRT_TRAVEL_ACCEPTED</ID>
      <LANGU>E</LANGU>
      <SUBJECT>Travel {{TravelID}} accepted</SUBJECT>
      <BODY_HTML>${escape("<p>Your travel <b>{{ Description }}</b> starts on {{BeginDate}}.</p>")}</BODY_HTML>
      <BODY_TEXT>Your travel {{Description}} starts on {{BeginDate}}.</BODY_TEXT>
     </item>
     <item>
      <ID>ZRT_TRAVEL_ACCEPTED</ID>
      <LANGU>F</LANGU>
      <SUBJECT>Voyage {{TravelID}} accepté</SUBJECT>
      <BODY_HTML>${escape("<p>Votre voyage <b>{{Description}}</b> commence le {{BeginDate}}.</p>")}</BODY_HTML>
      <BODY_TEXT>Votre voyage {{Description}} commence le {{BeginDate}}.</BODY_TEXT>
     </item>
    </CONTENT>
   </SMTG>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const RENDER = `
    TRY.
        DATA(mail) = cl_bcs_mail_message=>create_instance( ).
        mail->set_sender( 'noreply@example.com' ).
        mail->add_recipient( 'customer@example.com' ).
        DATA(renderer) = cl_smtg_email_templ_renderer=>create_instance( iv_template_id = 'ZRT_TRAVEL_ACCEPTED' ).
        renderer->render_email_message( io_message  = mail
                                        iv_language = sy-langu
                                        it_data_key = VALUE #( FOR k IN keys ( name = 'TravelUUID' value = k-TravelUUID ) ) ).
        mail->send( ).
        cl_smtg_email_templ_renderer=>create_instance( iv_template_id = 'ZRT_NOTHING' ).
      CATCH cx_bcs_mail cx_smtg_email_common INTO DATA(mail_error).
        APPEND VALUE #( %msg = new_message_with_text( severity = if_abap_behv_message=>severity-warning text = mail_error->get_text( ) ) ) TO reported-travel.
    ENDTRY.
`;

export function mailTemplatesVariant(): Record<string, string | ((content: string) => string)> {
  return {
    [ABP]: (c) => edit(c, [["  ENDMETHOD.\n\n  METHOD deductDiscount.", `${RENDER}  ENDMETHOD.\n\n  METHOD deductDiscount.`]]),
    "zrt_travel_accepted.smtg.xml": TEMPLATE,
  };
}

let app: TestApp;

beforeAll(async () => {
  delete process.env["MAIL_SMTP_URL"];
  app = await writableApp(generatedVariant(mailTemplatesVariant()));
}, 180_000);

afterAll(async () => {
  await app?.rap?.idle();
  await app?.close();
});

async function accept(id: string, language: string): Promise<{ status: number; messages: string }> {
  const created = await app.app.inject({
    method: "POST",
    url: `${SERVICE}Travel`,
    headers: JSON_HEADERS,
    payload: JSON.stringify({ TravelID: id, AgencyID: "070001", CustomerID: "000042", BeginDate: "2027-03-01", EndDate: "2027-03-10", BookingFee: "5.00", CurrencyCode: "EUR", Description: "Rome & <Paris>" }),
  });
  expect(created.statusCode, created.body).toBe(201);
  const uuid = String((JSON.parse(created.body) as Record<string, unknown>)["TravelUUID"]);
  const accepted = await app.app.inject({ method: "POST", url: `${SERVICE}Travel(${uuid})/${NS}.acceptTravel`, headers: { ...JSON_HEADERS, "accept-language": language }, payload: "{}" });
  return { status: accepted.statusCode, messages: String(accepted.headers["sap-messages"] ?? "") };
}

async function lastMail(): Promise<{ subject: string; raw_message: string }> {
  const { rows } = await app.pglite.query<{ subject: string; raw_message: string }>("SELECT subject, raw_message FROM rapt_mail ORDER BY created_at DESC LIMIT 1");
  return rows[0] ?? { subject: "", raw_message: "" };
}

describe("e-mail templates (D136)", () => {
  it("render the values of the CDS view into the subject, the HTML and the plain text of a mail", async () => {
    const result = await accept("00000470", "en");
    expect(result.status).toBe(200);
    // the second create_instance: an unknown template
    expect(result.messages).toMatch(/the e-mail template ZRT_NOTHING does not exist/);
    const mail = await lastMail();
    expect(mail.subject).toBe("Travel 00000470 accepted");
    const raw = mail.raw_message.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
    expect(raw).toMatch(/multipart\/alternative/);
    expect(raw).toContain("<p>Your travel <b>Rome &amp; &lt;Paris&gt;</b> starts on 2027-03-01.</p>");
    expect(raw).toContain("Your travel Rome & <Paris> starts on 2027-03-01.");
  });

  it("are rendered in the language of the user", async () => {
    const result = await accept("00000471", "fr");
    expect(result.status).toBe(200);
    const mail = await lastMail();
    expect(mail.subject).toBe("Voyage 00000471 accepté");
  });
});

describe("the placeholders of e-mail templates (D136)", () => {
  it("are filled with the values written for a mail", () => {
    const fields = [
      { name: "BeginDate", type: { kind: "dats" as const } },
      { name: "Stamp", type: { kind: "timestamp" as const } },
      { name: "Text", type: { kind: "char" as const, length: 20 } },
    ];
    const row = { begindate: "20270301", stamp: "20270301123000", text: "a < b   " };
    expect(fillPlaceholders("{{BeginDate}} {{ stamp }} {{Text}}", fields as never, row, false)).toBe("2027-03-01 2027-03-01 12:30:00 a < b");
    expect(fillPlaceholders("{{Text}}", fields as never, row, true)).toBe("a &lt; b");
    expect(mailValue("00000000", { kind: "dats" })).toBe("");
    expect(htmlToText("<p>Hello&nbsp;<b>you</b></p><p>A &amp; B</p>")).toBe("Hello you\nA & B");
  });
});

describe("the administration of the sent e-mails (D138)", () => {
  it("lists the mails, shows one, and cannot send it again without an SMTP server", async () => {
    const response = await app.app.inject({ method: "GET", url: `${SERVICE}$admin/mails`, headers: { accept: "application/json" } });
    expect(response.statusCode).toBe(200);
    const mails = (JSON.parse(response.body) as { value: Array<{ id: string; subject: string; state: string }> }).value;
    const mail = mails.find((m) => m.subject === "Travel 00000470 accepted");
    expect(mail?.state).toBe("STORED");
    const shown = await app.app.inject({ method: "GET", url: `${SERVICE}$admin/mails/${mail?.id}`, headers: { accept: "application/json" } });
    expect((JSON.parse(shown.body) as { raw: string }).raw).toMatch(/Subject: Travel 00000470 accepted/);
    const resent = await app.app.inject({ method: "POST", url: `${SERVICE}$admin/mails`, headers: { "content-type": "application/json", accept: "application/json" }, payload: JSON.stringify({ operation: "resend", id: mail?.id }) });
    expect(JSON.parse(resent.body)).toEqual({ state: "STORED", error: "MAIL_SMTP_URL is not set: no SMTP server to send the mail" });
  });
});
