/**
 * EML on a projection BDEF (D227), run on its base; the short syntax `( lock, … ) dependent by` of a
 * child entity (D228); the elements of `extend view entity` in the service (D226).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runUnitTests } from "../src/unit.js";
import { edit, generatedVariant, SERVICE, variantChanges, writableApp, type GeneratedFixture, type TestApp } from "./helpers.js";

const CLASS = `CLASS zrt_cl_projection DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_projection IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;

const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_PROJECTION");

const TESTS = `CLASS ltc_projection DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    METHODS create_read_action FOR TESTING.
    METHODS by_association FOR TESTING.
ENDCLASS.
CLASS ltc_projection IMPLEMENTATION.
  METHOD create_read_action.
    DATA travels TYPE TABLE FOR CREATE zrt_c_travel.
    travels = VALUE #( ( %cid = 'T1' TravelID = '99999931' AgencyID = '070001' CustomerID = '000001'
                         BeginDate = '20300105' EndDate = '20300109' CurrencyCode = 'EUR' Description = 'projection' ) ).
    MODIFY ENTITIES OF zrt_c_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode Description ) WITH travels
      MAPPED DATA(mapped) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    MODIFY ENTITIES OF zrt_c_travel
      ENTITY Travel
        EXECUTE acceptTravel FROM VALUE #( ( TravelUUID = mapped-travel[ 1 ]-TravelUUID ) )
      FAILED failed.
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    READ ENTITIES OF zrt_c_travel
      ENTITY Travel
        FIELDS ( Description OverallStatus ) WITH VALUE #( ( TravelUUID = mapped-travel[ 1 ]-TravelUUID ) )
      RESULT DATA(result).
    cl_abap_unit_assert=>assert_equals( act = |{ result[ 1 ]-Description }{ result[ 1 ]-OverallStatus }| exp = 'projectionA' ).
  ENDMETHOD.
  METHOD by_association.
    MODIFY ENTITIES OF zrt_c_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode ) WITH VALUE #( ( %cid = 'T1' TravelID = '99999932' AgencyID = '070001' CustomerID = '000001'
                         BeginDate = '20300105' EndDate = '20300109' CurrencyCode = 'EUR' ) )
        CREATE BY \\_Booking FIELDS ( BookingID CarrierID ConnectionID FlightDate ) WITH VALUE #( ( %cid_ref = 'T1' %target = VALUE #( ( %cid = 'B1' BookingID = '0007' CarrierID = 'LH' ConnectionID = '0400' FlightDate = '20300106' ) ) ) )
      MAPPED DATA(mapped) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    READ ENTITIES OF zrt_c_travel
      ENTITY Travel BY \\_Booking
        FIELDS ( BookingID ) WITH VALUE #( ( TravelUUID = mapped-travel[ 1 ]-TravelUUID ) )
      RESULT DATA(bookings).
    cl_abap_unit_assert=>assert_equals( act = lines( bookings ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = bookings[ 1 ]-BookingID exp = '0007' ).
  ENDMETHOD.
ENDCLASS.
`;

/** The lock and the authorization of the bookings in one statement. */
const DEPENDENT: Array<[string, string]> = [["lock dependent by _Travel\nauthorization dependent by _Travel\n", "( lock, authorization ) dependent by _Travel\n"]];

const lf = (content: string): string => content.replace(/\r\n/g, "\n");

let fixture: GeneratedFixture;
let test: TestApp;

beforeAll(async () => {
  fixture = await generatedVariant(
    {
      "zrt_cl_projection.clas.abap": CLASS,
      "zrt_cl_projection.clas.xml": XML,
      "zrt_cl_projection.clas.testclasses.abap": TESTS,
      "zrt_r_travel.bdef.asbdef": (c) => edit(lf(c), DEPENDENT),
      "zrt_x_travel.ddls.asddls": "extend view entity ZRT_R_Travel with\n{\n  upper( description ) as ZzShout\n}\n",
      "zrt_x_c_travel.ddls.asddls": "extend view entity ZRT_C_Travel with\n{\n  ZRT_R_Travel.ZzShout\n}\n",
    },
    { tests: true },
  );
  test = await writableApp(Promise.resolve(fixture));
}, 180_000);

afterAll(async () => {
  await test?.close();
});

describe("EML on a projection BDEF (D227)", () => {
  it("creates, reads and runs the actions of the base business object", async () => {
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    expect(tests.filter((t) => t.class === "LTC_PROJECTION" && t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(tests.filter((t) => t.class === "LTC_PROJECTION")).toHaveLength(2);
  });
});

describe("extend view entity (D226)", () => {
  it("adds its elements to the views of the service", async () => {
    const response = await test.app.inject({ method: "GET", url: `${SERVICE}Travel?$filter=TravelID eq '00000002'&$select=Description,ZzShout` });
    expect(response.statusCode, response.body).toBe(200);
    const [row] = (JSON.parse(response.body) as { value: Array<Record<string, string>> }).value;
    expect(row?.["ZzShout"]).toBe(row?.["Description"]?.toUpperCase());
  });
});
