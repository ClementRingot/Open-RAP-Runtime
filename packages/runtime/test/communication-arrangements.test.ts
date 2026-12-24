/**
 * The communication arrangements (D213): cl_com_arrangement_factory finds those of the environment by
 * scenario and by property; an HTTP service checks the signature of a request with a key of the
 * environment; a wrong variable is refused without its value.
 */

import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { communicationArrangements } from "../src/abap/communication-arrangements.js";
import { generatedVariant, variantChanges, writableApp, type TestApp } from "./helpers.js";

const HOOK = "/sap/bc/http/sap/zrt_signed";
const KEY = "the key the provider gave";

const SIGNED = `CLASS zcl_rt_signed DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_http_service_extension.
  PRIVATE SECTION.
    METHODS found
      IMPORTING query         TYPE if_com_arrangement_factory=>ty_query
      RETURNING VALUE(result) TYPE string.
ENDCLASS.

CLASS zcl_rt_signed IMPLEMENTATION.
  METHOD if_http_service_extension~handle_request.
    IF request->get_header_field( '~path_info' ) = '/query'.
      DATA properties TYPE if_com_arrangement_factory=>ty_query-ca_property.
      APPEND INITIAL LINE TO properties ASSIGNING FIELD-SYMBOL(<property>).
      <property>-name = 'PLANT'.
      APPEND '2000' TO <property>-values.
      response->set_text(
        |all={ found( VALUE #( ) ) }\\n| &&
        |scenario={ found( VALUE #( cscn_id_range = VALUE #( ( sign = 'I' option = 'EQ' low = 'ZRT_SHOP' ) ) ) ) }\\n| &&
        |pattern={ found( VALUE #( cscn_id_range = VALUE #( ( sign = 'I' option = 'CP' low = 'ZRT_*' ) ) ) ) }\\n| &&
        |namespace={ found( VALUE #( cscn_id_range = VALUE #( ( sign = 'I' option = 'EQ' low = '/ABC/SHOP' ) ) ) ) }\\n| &&
        |unknown={ found( VALUE #( cscn_id_range = VALUE #( ( sign = 'I' option = 'EQ' low = 'ZRT_OTHER' ) ) ) ) }\\n| &&
        |property={ found( VALUE #( ca_property = properties ) ) }| ).
      RETURN.
    ENDIF.

    DATA(key) = zcl_rt_arrangement=>property( scenario = 'ZRT_SIGNED' name = 'SIGNATURE_KEY' ).
    IF key IS INITIAL.
      response->set_status( 503 ).
      RETURN.
    ENDIF.
    cl_abap_hmac=>calculate_hmac_for_raw(
      EXPORTING if_algorithm     = 'SHA256'
                if_key           = cl_abap_hmac=>string_to_xstring( key )
                if_data          = request->get_binary( )
      IMPORTING ef_hmacb64string = DATA(signature) ).
    response->set_status( COND #( WHEN signature = request->get_header_field( 'x-signature' ) THEN 204 ELSE 401 ) ).
  ENDMETHOD.

  METHOD found.
    cl_com_arrangement_factory=>create_instance( )->query_ca( EXPORTING is_query           = query
                                                              IMPORTING et_com_arrangement = DATA(arrangements) ).
    LOOP AT arrangements INTO DATA(arrangement).
      result = |{ result }[|.
      LOOP AT arrangement->get_properties( ) INTO DATA(property).
        result = |{ result }{ property-name }:{ concat_lines_of( table = property-values sep = '+' ) };|.
      ENDLOOP.
      result = |{ result }]|.
    ENDLOOP.
  ENDMETHOD.
ENDCLASS.
`;
const SERVICE = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0"><asx:abap><asx:values><HTTP><HANDLER>ZCL_RT_SIGNED</HANDLER></HTTP></asx:values></asx:abap></abapGit>
`;

describe("the variables of the environment (D213)", () => {
  it("gives the properties of each scenario", () => {
    expect(communicationArrangements({ COMMUNICATION_ARRANGEMENT_ZSHOP: '{"signature_key":"s","PLANT":["1000","2000"]}', COMMUNICATION_ARRANGEMENT_ZEMPTY: "", OTHER: "{}" })).toEqual([
      { scenario: "ZSHOP", properties: [{ name: "SIGNATURE_KEY", values: ["s"] }, { name: "PLANT", values: ["1000", "2000"] }] },
    ]);
  });

  it.each([
    ["not JSON", "top-secret", "a JSON object"],
    ["a list", '["top-secret"]', "a JSON object"],
    ["a number", '{"KEY":1,"OTHER":"top-secret"}', "the property KEY is not a text"],
    ["a property twice", '{"KEY":"top-secret","key":"top-secret"}', "the property KEY is there twice"],
    ["a property without name", '{"":"top-secret"}', "a property has no name"],
  ])("refuses %s and does not repeat the value", (_, text, message) => {
    let error = "";
    try {
      communicationArrangements({ COMMUNICATION_ARRANGEMENT_ZSHOP: text });
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toContain("COMMUNICATION_ARRANGEMENT_ZSHOP");
    expect(error).toContain(message);
    expect(error).not.toContain("top-secret");
  });
});

describe("cl_com_arrangement_factory (D213)", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await writableApp(generatedVariant({ ...variantChanges("arrangement"), "zcl_rt_signed.clas.abap": SIGNED, "zrt_signed.http.xml": SERVICE }));
  }, 180_000);

  afterAll(async () => {
    await app?.close();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const post = async (signature: string): Promise<number> =>
    (await app.app.inject({ method: "POST", url: HOOK, headers: { "x-signature": signature, "content-type": "application/json" }, payload: '{"order":"é"}' })).statusCode;

  it("gives an HTTP service the key of the signatures", async () => {
    const signature = createHmac("sha256", KEY).update('{"order":"é"}').digest("base64");
    expect(await post(signature)).toBe(503);
    vi.stubEnv("COMMUNICATION_ARRANGEMENT_ZRT_SIGNED", JSON.stringify({ SIGNATURE_KEY: KEY }));
    expect(await post(signature)).toBe(204);
    expect(await post("wrong")).toBe(401);
  });

  it("finds the arrangements by scenario and by property", async () => {
    vi.stubEnv("COMMUNICATION_ARRANGEMENT_ZRT_SHOP", '{"PLANT":["1000","2000"]}');
    vi.stubEnv("COMMUNICATION_ARRANGEMENT_ZRT_SIGNED", '{"SIGNATURE_KEY":"k","PLANT":"3000"}');
    vi.stubEnv("COMMUNICATION_ARRANGEMENT__ABC_SHOP", "{}");
    const answer = await app.app.inject({ method: "GET", url: `${HOOK}/query` });
    expect(answer.body.split("\n")).toEqual([
      "all=[PLANT:1000+2000;][SIGNATURE_KEY:k;PLANT:3000;][]",
      "scenario=[PLANT:1000+2000;]",
      "pattern=[PLANT:1000+2000;][SIGNATURE_KEY:k;PLANT:3000;]",
      "namespace=[]",
      "unknown=",
      "property=[PLANT:1000+2000;]",
    ]);
  });
});
