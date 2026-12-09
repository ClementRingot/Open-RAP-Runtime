/** The BO interface of the Travel fixture (decision D158): two views and their BDEF. */

const xml = (type: string, body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_${type}" serializer_version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n${body}\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
const ddls = (name: string, label: string): string => xml("DDLS", `   <DDLS>\n    <DDLNAME>${name}</DDLNAME>\n    <DDLANGUAGE>E</DDLANGUAGE>\n    <DDTEXT>${label}</DDTEXT>\n    <SOURCE_TYPE>P</SOURCE_TYPE>\n   </DDLS>`);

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

