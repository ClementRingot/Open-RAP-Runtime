/** GET PERMISSIONS and SET LOCKS (D233), by ABAP Unit tests on the travel business object. */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateApplication, loadProject } from "@open-rap/compiler";
import { fixtureVariant } from "../../compiler/test/helpers.js";
import { runUnitTests } from "../src/unit.js";
import { edit, generatedVariant, variantChanges, type GeneratedFixture } from "./helpers.js";

const CLASS = `CLASS zrt_cl_permissions DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS nothing.
ENDCLASS.
CLASS zrt_cl_permissions IMPLEMENTATION.
  METHOD nothing.
    RETURN.
  ENDMETHOD.
ENDCLASS.
`;
const XML = (variantChanges("unit")["zrt_cl_round3_unit.clas.xml"] as string).replace(/ZRT_CL_ROUND3_UNIT/g, "ZRT_CL_PERMISSIONS");

const TESTS = `CLASS ltc_permissions DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    DATA open TYPE sysuuid_x16.
    DATA accepted TYPE sysuuid_x16.
    METHODS setup.
    METHODS all_aspects FOR TESTING.
    METHODS only_clauses FOR TESTING.
    METHODS not_found FOR TESTING.
    METHODS child_and_long_form FOR TESTING.
    METHODS locks FOR TESTING.
ENDCLASS.
CLASS ltc_permissions IMPLEMENTATION.
  METHOD setup.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode ) WITH VALUE #(
          ( %cid = 'O' TravelID = '99999941' AgencyID = '070001' CustomerID = '000001' BeginDate = '20300105' EndDate = '20300109' CurrencyCode = 'EUR' )
          ( %cid = 'A' TravelID = '99999942' AgencyID = '070001' CustomerID = '000001' BeginDate = '20300105' EndDate = '20300109' CurrencyCode = 'EUR' ) )
        EXECUTE acceptTravel FROM VALUE #( ( %cid_ref = 'A' ) )
      MAPPED DATA(mapped) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    COMMIT ENTITIES.
    open = mapped-travel[ %cid = 'O' ]-TravelUUID.
    accepted = mapped-travel[ %cid = 'A' ]-TravelUUID.
  ENDMETHOD.

  METHOD all_aspects.
    DATA request TYPE STRUCTURE FOR PERMISSIONS REQUEST zrt_r_travel.
    request = VALUE #( %create = if_abap_behv=>mk-on %update = if_abap_behv=>mk-on %delete = if_abap_behv=>mk-on
                       %action-acceptTravel = if_abap_behv=>mk-on
                       %field-TravelID = if_abap_behv=>mk-on %field-TotalPrice = if_abap_behv=>mk-on
                       %field-Description = if_abap_behv=>mk-on %field-BookingFee = if_abap_behv=>mk-on ).
    GET PERMISSIONS ENTITY zrt_r_travel
      FROM VALUE #( ( TravelUUID = open ) ( TravelUUID = accepted ) ( TravelUUID = open ) )
      REQUEST request
      RESULT DATA(result)
      FAILED DATA(failed)
      REPORTED DATA(reported).
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_initial( failed ).
    " the class refuses the deletion to everybody
    cl_abap_unit_assert=>assert_equals( act = result-global-%delete exp = if_abap_behv=>perm-o-unauthorized ).
    cl_abap_unit_assert=>assert_equals( act = result-global-%update exp = if_abap_behv=>perm-o-enabled ).
    cl_abap_unit_assert=>assert_equals( act = result-global-%field-TravelID exp = if_abap_behv=>perm-f-mandatory ).
    cl_abap_unit_assert=>assert_equals( act = result-global-%field-TotalPrice exp = if_abap_behv=>perm-f-read_only ).
    cl_abap_unit_assert=>assert_equals( act = result-global-%field-Description exp = if_abap_behv=>perm-f-unrestricted ).
    " once per instance, though a key was given twice
    cl_abap_unit_assert=>assert_equals( act = lines( result-instances ) exp = 2 ).
    DATA(first) = result-instances[ TravelUUID = open ].
    DATA(second) = result-instances[ TravelUUID = accepted ].
    cl_abap_unit_assert=>assert_equals( act = first-%action-acceptTravel exp = if_abap_behv=>perm-o-enabled ).
    cl_abap_unit_assert=>assert_equals( act = second-%action-acceptTravel exp = if_abap_behv=>perm-o-disabled ).
    cl_abap_unit_assert=>assert_equals( act = first-%delete exp = if_abap_behv=>perm-o-unauthorized ).
    " mandatory concerns the creation, not an instance
    cl_abap_unit_assert=>assert_equals( act = first-%field-TravelID exp = if_abap_behv=>perm-f-unrestricted ).
    cl_abap_unit_assert=>assert_equals( act = first-%field-TotalPrice exp = if_abap_behv=>perm-f-read_only ).
    " instance feature control of a field: read-only for the accepted travel
    cl_abap_unit_assert=>assert_equals( act = first-%field-BookingFee exp = if_abap_behv=>perm-f-unrestricted ).
    cl_abap_unit_assert=>assert_equals( act = second-%field-BookingFee exp = if_abap_behv=>perm-f-read_only ).
  ENDMETHOD.

  METHOD only_clauses.
    GET PERMISSIONS ONLY GLOBAL AUTHORIZATION ENTITY zrt_r_travel
      REQUEST VALUE #( %delete = if_abap_behv=>mk-on %field-TotalPrice = if_abap_behv=>mk-on )
      RESULT DATA(global).
    cl_abap_unit_assert=>assert_equals( act = global-global-%delete exp = if_abap_behv=>perm-o-unauthorized ).
    cl_abap_unit_assert=>assert_initial( global-global-%field-TotalPrice ).
    cl_abap_unit_assert=>assert_initial( global-instances ).
    GET PERMISSIONS ONLY INSTANCE FEATURES ENTITY zrt_r_travel
      FROM VALUE #( ( TravelUUID = open ) ( TravelUUID = accepted ) )
      REQUEST VALUE #( %delete = if_abap_behv=>mk-on %action-acceptTravel = if_abap_behv=>mk-on )
      RESULT DATA(features).
    " the open travel has no restriction: it is not in the result
    cl_abap_unit_assert=>assert_equals( act = lines( features-instances ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = features-instances[ 1 ]-TravelUUID exp = accepted ).
    cl_abap_unit_assert=>assert_initial( features-instances[ 1 ]-%delete ).
  ENDMETHOD.

  METHOD not_found.
    GET PERMISSIONS ENTITY zrt_r_travel
      FROM VALUE #( ( TravelUUID = 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF' ) )
      REQUEST VALUE #( %update = if_abap_behv=>mk-on )
      RESULT DATA(result) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_subrc( exp = 4 ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-not_found ).
    cl_abap_unit_assert=>assert_initial( result-instances ).
  ENDMETHOD.

  METHOD child_and_long_form.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE BY \\_Booking FIELDS ( BookingID CarrierID ConnectionID FlightDate ) WITH VALUE #( ( TravelUUID = open
          %target = VALUE #( ( %cid = 'B' BookingID = '0007' CarrierID = 'LH' ConnectionID = '0400' FlightDate = '20300106' ) ) ) )
      MAPPED DATA(mapped) FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( failed ).
    GET PERMISSIONS OF zrt_r_travel
      ENTITY Travel
        FROM VALUE #( ( TravelUUID = open ) )
        REQUEST VALUE #( %assoc-_Booking = if_abap_behv=>mk-on %delete = if_abap_behv=>mk-on )
        RESULT DATA(travel)
      ENTITY Booking
        FROM VALUE #( ( BookingUUID = mapped-booking[ 1 ]-BookingUUID ) )
        REQUEST VALUE #( %field-TravelUUID = if_abap_behv=>mk-on )
        RESULT DATA(booking)
      FAILED failed.
    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_equals( act = travel-instances[ 1 ]-%assoc-_Booking exp = if_abap_behv=>perm-o-enabled ).
    cl_abap_unit_assert=>assert_equals( act = booking-instances[ 1 ]-%field-TravelUUID exp = if_abap_behv=>perm-f-read_only ).
  ENDMETHOD.

  METHOD locks.
    DATA keys TYPE TABLE FOR KEY OF zrt_r_travel.
    keys = VALUE #( ( TravelUUID = open ) ( TravelUUID = 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF' ) ).
    SET LOCKS ENTITY zrt_r_travel FROM keys FAILED DATA(failed) REPORTED DATA(reported).
    cl_abap_unit_assert=>assert_equals( act = lines( failed-travel ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-%fail-cause exp = if_abap_behv=>cause-not_found ).
    SET LOCKS OF zrt_r_travel ENTITY Travel FROM VALUE #( ( TravelUUID = open ) ( TravelUUID = accepted ) ) FAILED failed.
    cl_abap_unit_assert=>assert_initial( failed ).
  ENDMETHOD.
ENDCLASS.
`;

const lf = (content: string): string => content.replace(/\r\n/g, "\n");
let fixture: GeneratedFixture;

beforeAll(async () => {
  fixture = await generatedVariant(
    {
      "zrt_cl_permissions.clas.abap": CLASS,
      "zrt_cl_permissions.clas.xml": XML,
      "zrt_cl_permissions.clas.testclasses.abap": TESTS,
      "zrt_r_travel.bdef.asbdef": (c) => edit(lf(c), [["  field ( mandatory ) TravelID,", "  field ( features : instance ) BookingFee;\n  field ( mandatory ) TravelID,"]]),
      "zbp_rt_r_travel.clas.locals_imp.abap": (c) =>
        edit(lf(c), [
          ["      result-%delete = COND #( WHEN sy-subrc = 0 THEN if_abap_behv=>auth-allowed ELSE if_abap_behv=>auth-unauthorized ).", "      result-%delete = if_abap_behv=>auth-unauthorized."],
          ["                      ( %tky                 = travel-%tky\n", "                      ( %tky                 = travel-%tky\n                        %field-BookingFee    = COND #( WHEN travel-OverallStatus = travel_status-accepted\n                                                       THEN if_abap_behv=>fc-f-read_only\n                                                       ELSE if_abap_behv=>fc-f-unrestricted )\n"],
        ]),
    },
    { tests: true },
  );
}, 180_000);

afterAll(() => undefined);

describe("GET PERMISSIONS and SET LOCKS (D233)", () => {
  it("answer by the rules of the ABAP documentation", async () => {
    const { tests } = await runUnitTests({ dir: fixture.dir, env: {} });
    const own = tests.filter((t) => t.class === "LTC_PERMISSIONS");
    expect(own.filter((t) => t.status !== "passed").map((t) => ({ method: t.method, alerts: t.alerts }))).toEqual([]);
    expect(own).toHaveLength(5);
  });

  it("are checked when they are compiled", async () => {
    const codes = async (statement: string): Promise<string[]> => {
      const { dir, cleanup } = fixtureVariant({
        "zbp_rt_r_travel.clas.locals_imp.abap": (c) => lf(c).replace("  METHOD get_instance_features.\n", `  METHOD get_instance_features.\n    ${statement}\n`),
      });
      try {
        return (await generateApplication(loadProject(dir), {})).diagnostics.errors().map((d) => `${d.code} ${d.message}`);
      } finally {
        cleanup();
      }
    };
    expect(await codes("GET PERMISSIONS ENTITY zrt_r_travel REQUEST VALUE #( ) RESULT DATA(p).")).toEqual([expect.stringContaining("needs FROM keys")]);
    expect(await codes("GET PERMISSIONS ONLY GLOBAL ENTITY zrt_r_travel FROM keys REQUEST VALUE #( ) RESULT DATA(p).")).toEqual([expect.stringContaining("takes no FROM keys")]);
    expect(await codes("SET LOCKS lock_table.")).toEqual([expect.stringContaining("a dynamic lock table is not supported")]);
  });
});
