/**
 * Business object interfaces (decision D158, step 1): a BDEF `interface;` over views with
 * provider contract transactional_interface. EML on the interface runs the business object behind
 * it, with its checks (determinations, validations, authorization, feature control), restricted
 * to what the interface uses.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { edit, generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";

const xml = (type: string, body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_${type}" serializer_version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n${body}\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
const ddls = (name: string, label: string): string => xml("DDLS", `   <DDLS>\n    <DDLNAME>${name}</DDLNAME>\n    <DDLANGUAGE>E</DDLANGUAGE>\n    <DDTEXT>${label}</DDTEXT>\n    <SOURCE_TYPE>P</SOURCE_TYPE>\n   </DDLS>`);

/** The BO interface of the Travel fixture: two views and their BDEF. */
export const INTERFACE_FILES: Record<string, string> = {
  "zrt_i_travel_tp.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travel (BO interface)'
define root view entity ZRT_I_Travel_TP
  provider contract transactional_interface
  as projection on ZRT_R_Travel
{
  key TravelUUID,
      TravelID,
      BeginDate,
      EndDate,
      BookingFee,
      TotalPrice,
      CurrencyCode,
      Description,
      LocalLastChangedAt,
      _Booking : redirected to composition child ZRT_I_Booking_TP
}
`,
  "zrt_i_travel_tp.ddls.xml": ddls("ZRT_I_TRAVEL_TP", "Travel (BO interface)"),
  "zrt_i_booking_tp.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Booking (BO interface)'
define view entity ZRT_I_Booking_TP
  as projection on ZRT_R_Booking
{
  key BookingUUID,
      TravelUUID,
      BookingID,
      FlightPrice,
      CurrencyCode,
      _Travel : redirected to parent ZRT_I_Travel_TP
}
`,
  "zrt_i_booking_tp.ddls.xml": ddls("ZRT_I_BOOKING_TP", "Booking (BO interface)"),
  "zrt_i_travel_tp.bdef.asbdef": `interface;

define behavior for ZRT_I_Travel_TP alias Travel
{
  use update;
  use action deductDiscount;
  use association _Booking;
}

define behavior for ZRT_I_Booking_TP alias Booking
{
  use update;
  use association _Travel;
}
`,
  "zrt_i_travel_tp.bdef.xml": xml("BDEF", "   <BDEF>\n    <NAME>ZRT_I_TRAVEL_TP</NAME>\n    <TYPE>BDEF/BDO</TYPE>\n    <DESCRIPTION>Travel (BO interface)</DESCRIPTION>\n    <DESCRIPTION_TEXT_LIMIT>60</DESCRIPTION_TEXT_LIMIT>\n    <LANGUAGE>EN</LANGUAGE>\n   </BDEF>"),
};

let t: TestApp;

beforeAll(async () => {
  t = await writableApp(
    generatedVariant({
      ...INTERFACE_FILES,
      // the discount of the fixture, written with EML on the BO interface rather than in local mode
      "zbp_rt_r_travel.clas.locals_imp.abap": (content) =>
        edit(content, [
          ["DATA travels_for_update TYPE TABLE FOR UPDATE zrt_r_travel\\\\Travel.", "DATA travels_for_update TYPE TABLE FOR UPDATE zrt_i_travel_tp\\\\Travel."],
          ["    READ ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        FIELDS ( BookingFee ) WITH CORRESPONDING #( keys )", "    READ ENTITIES OF zrt_i_travel_tp\n      ENTITY Travel\n        FIELDS ( BookingFee ) WITH CORRESPONDING #( keys )"],
          ["    MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        UPDATE FIELDS ( BookingFee )\n        WITH travels_for_update.", "    MODIFY ENTITIES OF zrt_i_travel_tp\n      ENTITY Travel\n        UPDATE FIELDS ( BookingFee )\n        WITH travels_for_update."],
        ]),
    }),
  );
});

afterAll(async () => {
  await t.close();
});

describe("business object interfaces (D158, step 1)", () => {
  it("are in the model, on their base business object, and not exposed", () => {
    const iface = t.model.behaviors.find((b) => b.name === "ZRT_I_TRAVEL_TP");
    expect(iface).toMatchObject({ implementationType: "interface", base: "ZRT_R_TRAVEL" });
    expect(iface?.entities.map((e) => [e.entity, e.alias])).toEqual([
      ["ZRT_I_Travel_TP", "Travel"],
      ["ZRT_I_Booking_TP", "Booking"],
    ]);
  });

  it("runs EML on the interface with the behavior of the base: its determinations recalculate the total", async () => {
    const response = await t.app.inject({ method: "POST", url: `${SERVICE}Travel(${T1})/${NS}.deductDiscount`, headers: { "if-match": "*", "content-type": "application/json" }, payload: { DiscountPercent: 10 } });
    expect(response.statusCode).toBe(200);
    // 20.00 - 10 %, through the interface; the determination of the base: 18.00 + 1500.50
    expect(response.json()).toMatchObject({ TravelUUID: T1, BookingFee: 18, TotalPrice: 1518.5 });
  });
});
