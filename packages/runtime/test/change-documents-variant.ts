/**
 * The change documents variant of the fixture (D119), shared by the tests of the change documents
 * and of the change history (D146): `changedocuments master ( ZRT_TRAVEL_CD )` on Travel,
 * `changedocuments dependent by _Travel` on Booking, and the function changeDocs that reads them
 * back with cl_chdo_read_tools.
 */

import { edit } from "./helpers.js";

const dtel = (name: string, length: number, text: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DTEL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD04V>
    <ROLLNAME>${name}</ROLLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <HEADLEN>55</HEADLEN>
    <SCRLEN1>10</SCRLEN1>
    <SCRLEN2>20</SCRLEN2>
    <SCRLEN3>40</SCRLEN3>
    <DDTEXT>${text}</DDTEXT>
    <REPTEXT>${text}</REPTEXT>
    <SCRTEXT_S>${text}</SCRTEXT_S>
    <SCRTEXT_M>${text}</SCRTEXT_M>
    <SCRTEXT_L>${text}</SCRTEXT_L>
    <DTELMASTER>E</DTELMASTER>
    <DATATYPE>CHAR</DATATYPE>
    <LENG>${String(length).padStart(6, "0")}</LENG>
    <OUTPUTLEN>${String(length).padStart(6, "0")}</OUTPUTLEN>
    <LOGFLAG>X</LOGFLAG>
   </DD04V>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const CHDO = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_CHDO" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <CHDO>
    <OBJECTS>
     <TCDOBS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <TABNAME>ZRT_TRAVEL</TABNAME>
     </TCDOBS>
     <TCDOBS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <TABNAME>ZRT_BOOKING</TABNAME>
      <MULTCASE>X</MULTCASE>
     </TCDOBS>
    </OBJECTS>
    <OBJECTS_TEXT>
     <TCDOBTS>
      <SPRAS>E</SPRAS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <OBTEXT>Travel change documents</OBTEXT>
     </TCDOBTS>
    </OBJECTS_TEXT>
   </CHDO>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const rollname = (field: string, type: string, length: number, dataElement: string): [string, string] => [
  `<FIELDNAME>${field}</FIELDNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <INTTYPE>C</INTTYPE>\n     <INTLEN>${String(length * 2).padStart(6, "0")}</INTLEN>\n     <DATATYPE>${type}</DATATYPE>\n     <LENG>${String(length).padStart(6, "0")}</LENG>\n     <MASK>  ${type}</MASK>`,
  `<FIELDNAME>${field}</FIELDNAME>\n     <ROLLNAME>${dataElement}</ROLLNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <COMPTYPE>E</COMPTYPE>`,
];

const ABSTRACT = `@EndUserText.label: 'Item of a change document'
define abstract entity ZRT_A_ChangeDoc
{
  ChangeNumber    : abap.char(10);
  ObjectId        : abap.char(90);
  UserName        : abap.char(12);
  TableName       : abap.char(30);
  FieldName       : abap.char(30);
  ChangeIndicator : abap.char(1);
  OldValue        : abap.char(254);
  NewValue        : abap.char(254);
}
`;

export function changeDocumentsVariant(): Record<string, string | ((content: string) => string)> {
  return {
    "zrt_travel_cd.chdo.xml": CHDO,
    "zrt_cd_description.dtel.xml": dtel("ZRT_CD_DESCRIPTION", 256, "Description"),
    "zrt_cd_status.dtel.xml": dtel("ZRT_CD_STATUS", 1, "Status"),
    "zrt_a_changedoc.ddls.asddls": ABSTRACT,
    "zrt_a_changedoc.ddls.xml": `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DDLS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DDLS>
    <DDLNAME>ZRT_A_CHANGEDOC</DDLNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <DDTEXT>Item of a change document</DDTEXT>
    <SOURCE_TYPE>A</SOURCE_TYPE>
   </DDLS>
  </asx:values>
 </asx:abap>
</abapGit>
`,
    "zrt_travel.tabl.xml": (c) => edit(c.replace(/\r\n/g, "\n"), [rollname("DESCRIPTION", "CHAR", 256, "ZRT_CD_DESCRIPTION"), rollname("OVERALL_STATUS", "CHAR", 1, "ZRT_CD_STATUS")]),
    "zrt_booking.tabl.xml": (c) => edit(c.replace(/\r\n/g, "\n"), [rollname("BOOKING_STATUS", "CHAR", 1, "ZRT_CD_STATUS")]),
    "zrt_r_travel.bdef.asbdef": (c) =>
      edit(c.replace(/\r\n/g, "\n"), [
        ["etag master LocalLastChangedAt\n{\n  create;", "etag master LocalLastChangedAt\nchangedocuments master ( ZRT_TRAVEL_CD )\n{\n  create;"],
        ["  internal action reCalcTotalPrice;", "  internal action reCalcTotalPrice;\n  function changeDocs result [0..*] ZRT_A_ChangeDoc;"],
        ["authorization dependent by _Travel\netag master LocalLastChangedAt\n{", "authorization dependent by _Travel\netag master LocalLastChangedAt\nchangedocuments dependent by _Travel\n{\n  changedocuments ( create : data, update : none, delete : data );"],
      ]),
    "zrt_c_travel.bdef.asbdef": (c) => edit(c.replace(/\r\n/g, "\n"), [["  use action copyTravel;", "  use action copyTravel;\n  use function changeDocs;"]]),
    "zbp_rt_r_travel.clas.locals_imp.abap": (c) =>
      edit(c.replace(/\r\n/g, "\n"), [
        [
          "    METHODS validateMandatory FOR VALIDATE ON SAVE\n      IMPORTING keys FOR Travel~validateMandatory.\nENDCLASS.",
          "    METHODS validateMandatory FOR VALIDATE ON SAVE\n      IMPORTING keys FOR Travel~validateMandatory.\n\n    METHODS changeDocs FOR READ\n      IMPORTING keys FOR FUNCTION Travel~changeDocs RESULT result.\nENDCLASS.",
        ],
        [
          "CLASS lhc_travel IMPLEMENTATION.\n",
          `CLASS lhc_travel IMPLEMENTATION.

  METHOD changeDocs.
    DATA objectids TYPE cl_chdo_read_tools=>tt_r_objectid.
    DATA documents TYPE cl_chdo_read_tools=>tt_cdredadd_tab.
    DATA later TYPE cl_chdo_read_tools=>tt_cdredadd_tab.
    DATA headers TYPE cl_chdo_read_tools=>tt_cdredadd_tab.
    LOOP AT keys INTO DATA(key).
      CLEAR objectids.
      APPEND VALUE #( sign = 'I' option = 'EQ' low = key-TravelUUID ) TO objectids.
      TRY.
          cl_chdo_read_tools=>changedocument_read( EXPORTING i_objectclass = 'ZRT_TRAVEL_CD'
                                                             it_objectid   = objectids
                                                   IMPORTING et_cdredadd_tab = documents ).
          " nothing changed after the end of the year 9999; the headers only, without their items
          cl_chdo_read_tools=>changedocument_read( EXPORTING i_objectclass    = 'ZRT_TRAVEL_CD'
                                                             it_objectid      = objectids
                                                             i_date_of_change = '99991231'
                                                   IMPORTING et_cdredadd_tab  = later ).
          cl_chdo_read_tools=>changedocument_read( EXPORTING i_objectclass   = 'ZRT_TRAVEL_CD'
                                                             it_objectid     = objectids
                                                             is_read_options = VALUE #( only_headers = abap_true )
                                                   IMPORTING et_cdredadd_tab = headers ).
        CATCH cx_chdo_read_error.
          CONTINUE.
      ENDTRY.
      LOOP AT documents INTO DATA(document).
        APPEND VALUE #( %tky   = key-%tky
                        %param = VALUE #( ChangeNumber    = document-changenr
                                          ObjectId        = document-objectid
                                          UserName        = document-username
                                          TableName       = document-tabname
                                          FieldName       = document-fname
                                          ChangeIndicator = document-chngind
                                          OldValue        = document-f_old
                                          NewValue        = document-f_new ) ) TO result.
      ENDLOOP.
      LOOP AT later INTO DATA(future).
        APPEND VALUE #( %tky = key-%tky %param = VALUE #( ChangeNumber = future-changenr TableName = 'LATER' ) ) TO result.
      ENDLOOP.
      LOOP AT headers INTO DATA(header).
        APPEND VALUE #( %tky   = key-%tky
                        %param = VALUE #( ChangeNumber = header-changenr TableName = 'HEADER' FieldName = header-fname ) ) TO result.
      ENDLOOP.
    ENDLOOP.
  ENDMETHOD.
`,
        ],
      ]),
  };
}
