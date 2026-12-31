/**
 * The conversions of the CDS view entities (D232): CURRENCY_CONVERSION on the exchange rates of
 * I_ExchangeRate, UNIT_CONVERSION, GET_NUMERIC_VALUE, CURR_TO_DECFLOAT_AMOUNT, BINTOHEX, HEXTOBIN and
 * FLTP_TO_DEC.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildModel, loadProject } from "@open-rap/compiler";
import { edit, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";
import { fixtureVariant } from "../../compiler/test/helpers.js";

const lf = (content: string): string => content.replace(/\r\n/g, "\n");
const convert = (target: string, more = ""): string => `currency_conversion( amount => booking_fee, source_currency => currency_code, target_currency => cast( '${target}' as abap.cuky( 5 ) ), exchange_rate_date => begin_date${more} )`;

const CONVERSIONS = `@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Conversions
  as select from zrt_travel
{
  key travel_uuid as TravelUUID,
      travel_id as TravelID,
      currency_code as CurrencyCode,
      @Semantics.amount.currencyCode: 'CurrencyCode'
      booking_fee as BookingFee,
      cast( 'EUR' as abap.cuky( 5 ) ) as Euro,
      cast( 'JPY' as abap.cuky( 5 ) ) as Yen,
      cast( 'KG' as abap.unit( 3 ) ) as Kilogram,
      @Semantics.amount.currencyCode: 'Euro'
      ${convert("EUR", ", client => $session.client, decimal_shift => 'X', decimal_shift_back => #cdsboolean.true, error_handling => 'SET_TO_NULL'")} as InEuro,
      @Semantics.amount.currencyCode: 'Yen'
      ${convert("JPY", ", exchange_rate_type => 'M', error_handling => 'SET_TO_NULL'")} as InYen,
      @Semantics.amount.currencyCode: 'Yen'
      ${convert("JPY", ", round => #cdsboolean.false, error_handling => 'SET_TO_NULL'")} as Truncated,
      @Semantics.amount.currencyCode: 'CurrencyCode'
      ${convert("GBP", ", error_handling => 'KEEP_UNCONVERTED'")} as Kept,
      @Semantics.quantity.unitOfMeasure: 'Kilogram'
      unit_conversion( quantity => cast( 2500 as abap.dec( 9, 0 ) ), source_unit => cast( 'G' as abap.unit( 3 ) ), target_unit => cast( 'KG' as abap.unit( 3 ) ) ) as Weight,
      @Semantics.quantity.unitOfMeasure: 'Kilogram'
      unit_conversion( quantity => cast( 1 as abap.dec( 9, 0 ) ), source_unit => cast( 'M' as abap.unit( 3 ) ), target_unit => cast( 'KG' as abap.unit( 3 ) ), error_handling => 'SET_TO_NULL' ) as Impossible,
      get_numeric_value( booking_fee ) as FeeNumber,
      bintohex( travel_uuid ) as UuidText,
      hextobin( bintohex( travel_uuid ) ) as UuidAgain,
      replace_regexpr( pcre => '([0-9])0+', value => travel_id, with => '\\\\1', result_length => 6 ) as ShortID,
      replace_regexpr( pcre => '\\\\\\\\d+?', value => travel_id, with => 'x', result_length => 3, occurrence => 1, case_sensitive => ' ', ungreedy => 'X' ) as Lengths,
      fltp_to_dec( cast( 1 as abap.fltp ) as abap.dec( 5, 2 ) ) as One
}
`;

const expose = (c: string): string => edit(lf(c), [["  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Conversions as Conversions;"]]);

let test: TestApp;

beforeAll(async () => {
  test = await writableApp(
    generatedVariant({
      "zrt_i_conversions.ddls.asddls": CONVERSIONS,
      "zrt_ui_travel.srvd.srvdsrv": expose,
    }),
  );
  // M: 1 USD = 0.90 EUR, then 0.95; 100 JPY = 0.625 EUR as an indirect quotation (160 JPY for 1 EUR)
  await test.pglite.exec(`INSERT INTO rapt_exchrate (kurst, fcurr, tcurr, gdatu, ukurs, ffact, tfact) VALUES
    ('M', 'USD', 'EUR', '2020-01-01', 0.90, 1, 1), ('M', 'USD', 'EUR', '2098-01-01', 0.95, 1, 1),
    ('M', 'JPY', 'EUR', '2020-01-01', -1.6, 100, 1), ('M', 'USD', 'JPY', '2020-01-01', 155.55, 1, 1)`);
  await test.pglite.exec("UPDATE zrt_travel SET booking_fee = 10.05, currency_code = 'USD', begin_date = '2027-01-01' WHERE travel_id = '00000002'");
  await test.pglite.exec("UPDATE zrt_travel SET booking_fee = 10.05, currency_code = 'EUR', begin_date = '2027-01-01' WHERE travel_id = '00000001'");
}, 180_000);

afterAll(async () => {
  await test?.close();
});

const row = async (id: string): Promise<Record<string, unknown>> => {
  const response = await test.app.inject({ method: "GET", url: `${SERVICE}Conversions?$filter=TravelID eq '${id}'`, headers: { accept: "application/json;IEEE754Compatible=true" } });
  expect(response.statusCode, response.body).toBe(200);
  return (JSON.parse(response.body) as { value: Array<Record<string, unknown>> }).value[0] as Record<string, unknown>;
};

describe("CURRENCY_CONVERSION (D232)", () => {
  it("takes the last rate valid at the date, and rounds to the decimals of the target currency", async () => {
    const usd = await row("00000002");
    // 10.05 × 0.90 = 9.045; 10.05 × 155.55 = 1563.2775
    expect(usd).toMatchObject({ InEuro: "9.05", InYen: "1563.00", Truncated: "1563.00" });
    await test.pglite.exec("UPDATE zrt_travel SET booking_fee = 10.09 WHERE travel_id = '00000002'");
    // 1569.4995: commercial rounding, or cut
    expect(await row("00000002")).toMatchObject({ InYen: "1569.00", Truncated: "1569.00" });
    await test.pglite.exec("UPDATE zrt_travel SET booking_fee = 10.10 WHERE travel_id = '00000002'");
    expect(await row("00000002")).toMatchObject({ InYen: "1571.00", Truncated: "1571.00" });
    await test.pglite.exec("UPDATE zrt_travel SET booking_fee = 10.13, begin_date = '2098-06-01' WHERE travel_id = '00000002'");
    // 1575.7215; 10.13 × 0.95 = 9.6235
    expect(await row("00000002")).toMatchObject({ InYen: "1576.00", Truncated: "1575.00", InEuro: "9.62" });
  });

  it("inverts the rate of the opposite direction, also an indirect quotation", async () => {
    // 1 EUR = 160 JPY
    expect(await row("00000001")).toMatchObject({ InEuro: "10.05", InYen: "1608.00" });
  });

  it("keeps the value, or gives null (initial, as in ABAP), without a rate", async () => {
    expect(await row("00000001")).toMatchObject({ Kept: "10.05" });
    await test.pglite.exec("UPDATE zrt_travel SET begin_date = '2019-06-01' WHERE travel_id = '00000001'");
    expect(await row("00000001")).toMatchObject({ InEuro: "10.05", InYen: "0.00" });
  });
});

describe("the other conversions (D232)", () => {
  it("converts units of one dimension, and values between their forms", async () => {
    const first = await row("00000002");
    // D238
    expect(first).toMatchObject({ ShortID: String(first["TravelID"]).replace(/([0-9])0+/g, "$1").slice(0, 6), Lengths: `x${String(first["TravelID"])}`.replace(/\d+/, "") });
    expect(first).toMatchObject({ Impossible: "0.00000000000000", UuidAgain: first["TravelUUID"], UuidText: String(first["TravelUUID"]).replace(/-/g, "").toUpperCase(), One: "1.00" });
    expect(Number(first["Weight"])).toBe(2.5);
    expect(Number(first["FeeNumber"])).toBe(10.13);
  });

  it("reports a wrong parameter at its line", () => {
    const codes = (expression: string): string[] => {
      const { dir, cleanup } = fixtureVariant({ "zrt_i_conversions.ddls.asddls": CONVERSIONS.replace("get_numeric_value( booking_fee )", expression), "zrt_ui_travel.srvd.srvdsrv": expose });
      try {
        return buildModel(loadProject(dir)).diagnostics.errors().map((d) => `${d.code} ${d.message}`);
      } finally {
        cleanup();
      }
    };
    expect(codes("unit_conversion( quantity => cast( 1 as abap.dec( 9, 0 ) ), source_unit => cast( 'G' as abap.unit( 3 ) ) )")).toEqual([expect.stringContaining("UNIT_CONVERSION without its parameter target_unit")]);
    expect(codes(convert("EUR", ", error_handling => 'NONE'"))).toEqual([expect.stringMatching(/^CDS022 .*error_handling is one of the literals 'FAIL_ON_ERROR'/)]);
    expect(codes("bintohex( travel_id )")).toEqual([expect.stringMatching(/^CDS022 .*BINTOHEX/)]);
  });
});
