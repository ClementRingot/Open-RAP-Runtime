/**
 * The time zone of the user (D131): from the `zoneinfo` claim or `USER_TIME_ZONE`, in sy-zonlo,
 * sy-datlo, cl_abap_context_info, xco_cp=>sy, CONVERT TIME STAMP (with the rules of the SAP time
 * zones), $session.user_timezone and user_date, and the dates and times of the generated UI.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Authenticator } from "../src/auth/auth.js";
import { authFromEnvironment } from "../src/auth/environment.js";
import { localDateTime } from "../src/abap/bridge.js";
import { abapGlobal } from "../src/abap/convert.js";
import { chromium, ROWS, type Browser } from "./browser.js";
import { edit, fixtureApp, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const lf = (content: string): string => content.replace(/\r\n/g, "\n");
const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

/** What the ABAP code sees of the time zones, written into the description of a new travel. */
const SET_STATUS_OPEN = `  METHOD setStatusOpen.
    READ ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        FIELDS ( OverallStatus ) WITH CORRESPONDING #( keys )
      RESULT DATA(travels).

    DELETE travels WHERE OverallStatus IS NOT INITIAL.
    CHECK travels IS NOT INITIAL.

    DATA zone TYPE string.
    TRY.
        zone = cl_abap_context_info=>get_user_time_zone( ).
      CATCH cx_abap_context_info_error.
        zone = \`?\`.
    ENDTRY.
    DATA summer TYPE timestamp VALUE '20260701120000'.
    DATA winter TYPE timestamp VALUE '20260115120000'.
    DATA d1 TYPE d.
    DATA t1 TYPE t.
    DATA d2 TYPE d.
    DATA t2 TYPE t.
    CONVERT TIME STAMP summer TIME ZONE 'EST' INTO DATE d1 TIME t1.
    CONVERT TIME STAMP winter TIME ZONE sy-zonlo INTO DATE d2 TIME t2.
    DATA(local) = xco_cp=>sy->date( )->as( xco_cp_time=>format->abap )->value.
    DATA(utc) = xco_cp=>sy->date( xco_cp_time=>time_zone->utc )->as( xco_cp_time=>format->abap )->value.
    DATA(text) = |{ zone } { sy-zonlo } { t1 } { t2 } { local } { sy-datlo } { utc } { sy-datum }|.

    MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        UPDATE FIELDS ( OverallStatus Description )
        WITH VALUE #( FOR travel IN travels
                      ( %tky          = travel-%tky
                        OverallStatus = travel_status-open
                        Description   = text ) ).
  ENDMETHOD.`;

const variant = generatedVariant({
  [ABP]: (c) => edit(lf(c), [[lf(c).slice(lf(c).indexOf("  METHOD setStatusOpen."), lf(c).indexOf("ENDMETHOD.", lf(c).indexOf("  METHOD setStatusOpen.")) + "ENDMETHOD.".length), SET_STATUS_OPEN]]),
  "zrt_r_travel.ddls.asddls": (c) =>
    lf(c).replace("      _Booking\n", ["      $session.user_timezone as TimeZone,", "      $session.user_date as UserDate,", "      $session.system_date as SystemDate,", "      _Booking", ""].join("\n")),
  "zrt_c_travel.ddls.asddls": (c) => lf(c).replace("      _Booking : redirected", "      TimeZone,\n      UserDate,\n      SystemDate,\n      _Booking : redirected"),
});

let tokyo: TestApp;

beforeAll(async () => {
  const fixture = await variant;
  // Japan: UTC+9 the whole year (one ABAP runtime per process: one application)
  tokyo = await writableApp(Promise.resolve(fixture), { auth: { mode: "none", user: "KENJI", timeZone: "JAPAN" }, ui: { dir: path.join(fixture.dir, "ui"), resourcesFrom: RUNTIME_DIR } });
}, 180_000);

afterAll(async () => {
  await tokyo?.close();
});

const dats = (date: Date, zone: string): string => localDateTime(date, zone).date;
const iso = (digits: string): string => `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;

describe("the time zone of the user (D131)", () => {
  it("is the zoneinfo claim of the identity provider, else USER_TIME_ZONE, as a SAP key", () => {
    const oidc = new Authenticator({ mode: "oidc", issuer: "https://idp.example", timeZone: "EST" });
    expect(oidc.userFromClaims({ preferred_username: "bob", zoneinfo: "Europe/Paris" }, "bearer").timeZone).toBe("CET");
    // another IANA time zone: the SAP one with the same rules
    expect(oidc.userFromClaims({ preferred_username: "bob", zoneinfo: "Europe/Berlin" }, "bearer").timeZone).toBe("CET");
    expect(oidc.userFromClaims({ preferred_username: "bob" }, "bearer").timeZone).toBe("EST");
    expect(oidc.userFromClaims({ preferred_username: "bob", zoneinfo: "Mars/Olympus" }, "bearer").timeZone).toBe("EST");
    expect(new Authenticator({ mode: "oidc", issuer: "https://idp.example" }).userFromClaims({ preferred_username: "bob" }, "bearer").timeZone).toBeUndefined();

    expect(authFromEnvironment({ USER_TIME_ZONE: "Europe/Paris" }, "http://localhost/", [])).toMatchObject({ mode: "none", timeZone: "CET" });
    expect(authFromEnvironment({ USER_TIME_ZONE: "pst" }, "http://localhost/", [])).toMatchObject({ timeZone: "PST" });
    expect(authFromEnvironment({}, "http://localhost/", [])).not.toHaveProperty("timeZone");
    expect(() => authFromEnvironment({ USER_TIME_ZONE: "Mars/Olympus" }, "http://localhost/", [])).toThrow(/USER_TIME_ZONE=Mars\/Olympus: unknown time zone/);
  });

  it("is the one of the ABAP code: sy-zonlo, sy-datlo, cl_abap_context_info, xco_cp=>sy, CONVERT TIME STAMP", async () => {
    const before = new Date();
    const response = await tokyo.app.inject({
      method: "POST",
      url: `${SERVICE}Travel`,
      headers: JSON_HEADERS,
      payload: JSON.stringify({ TravelID: "00000300", AgencyID: "070001", CustomerID: "000042", BeginDate: "2027-03-01", EndDate: "2027-03-10", BookingFee: "5.00", CurrencyCode: "EUR" }),
    });
    expect(response.statusCode, response.body).toBe(201);
    const [zone, zonlo, t1, t2, local, datlo, utc, datum] = String((JSON.parse(response.body) as Record<string, unknown>)["Description"]).split(" ");
    expect([zone, zonlo]).toEqual(["JAPAN", "JAPAN"]);
    // the SAP EST follows the daylight saving time of New York (the IANA EST does not)
    expect(t1).toBe("080000");
    // noon UTC in January: 21:00 in Tokyo
    expect(t2).toBe("210000");
    // the date of the user, the date of the system (UTC)
    expect([dats(before, "JAPAN"), dats(new Date(), "JAPAN")]).toContain(local);
    expect(datlo).toBe(local);
    expect([dats(before, "UTC"), dats(new Date(), "UTC")]).toContain(utc);
    expect(datum).toBe(utc);
  });

  it("is sy-datlo after GET TIME, and GET TIME STAMP changes no system field", () => {
    const field = (value: string): { get: () => string; set: (v: unknown) => void; value: string } => {
      const f = { value, get: () => f.value, set: (v: unknown) => { f.value = String(v); } };
      return f;
    };
    const fields = { datum: field("19990101"), uzeit: field("000000"), datlo: field("19990101"), timlo: field("000000"), zonlo: field("JAPAN ") };
    const sy = { get: () => fields };
    const statements = abapGlobal().statements as { getTime: (options: unknown) => void };
    statements.getTime({ sy, stamp: field("0") });
    expect([fields.datum.value, fields.uzeit.value, fields.datlo.value, fields.timlo.value]).toEqual(["19990101", "000000", "19990101", "000000"]);
    const before = new Date();
    statements.getTime({ sy });
    expect([dats(before, "UTC"), dats(new Date(), "UTC")]).toContain(fields.datum.value);
    expect([dats(before, "JAPAN"), dats(new Date(), "JAPAN")]).toContain(fields.datlo.value);
    // Japan is nine hours ahead of UTC
    const hours = (time: string): number => Number(time.slice(0, 2));
    expect((hours(fields.timlo.value) - hours(fields.uzeit.value) + 24) % 24).toBe(9);
  });

  it("is $session.user_timezone, and user_date the date of the user", async () => {
    const read = await tokyo.app.inject({ method: "GET", url: `${SERVICE}Travel?$select=TimeZone,UserDate,SystemDate&$top=1`, headers: { accept: "application/json" } });
    expect(read.statusCode, read.body).toBe(200);
    const row = ((JSON.parse(read.body) as { value: Array<Record<string, unknown>> }).value)[0];
    expect(row?.["TimeZone"]).toBe("JAPAN");
    expect([iso(dats(new Date(Date.now() - 60_000), "JAPAN")), iso(dats(new Date(), "JAPAN"))]).toContain(row?.["UserDate"]);
    expect([iso(dats(new Date(Date.now() - 60_000), "UTC")), iso(dats(new Date(), "UTC"))]).toContain(row?.["SystemDate"]);
  });

  it("is given to the UI with the permissions (IANA)", async () => {
    const response = await tokyo.app.inject({ method: "GET", url: `${SERVICE}$permissions`, headers: { accept: "application/json" } });
    expect(JSON.parse(response.body)).toMatchObject({ $user: "KENJI", $timeZone: "Asia/Tokyo" });
    // without a time zone of the user: none, the UI keeps the one of the browser
    const other = await fixtureApp();
    const utc = await other.app.inject({ method: "GET", url: `${SERVICE}$permissions`, headers: { accept: "application/json" } });
    await other.close();
    expect(JSON.parse(utc.body)).toMatchObject({ $user: "DEVELOPER" });
    expect(JSON.parse(utc.body)).not.toHaveProperty("$timeZone");
  });
});

const browserType = chromium();

describe.skipIf(browserType === undefined)("the time zone of the user in the generated UI (D131)", () => {
  let browser: Browser | undefined;
  afterAll(async () => {
    await browser?.close();
  });

  it("shows the dates and times in the time zone of the user", async () => {
    await tokyo.app.listen({ port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(tokyo.app.server.address() as { port: number }).port}`;
    browser = await browserType!.launch();
    // a browser in another time zone than the user
    const page = await browser.newPage({ timezoneId: "America/Los_Angeles" });
    const errors: string[] = [];
    page.on("pageerror", (e: unknown) => errors.push(String(e)));
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    expect(errors).toEqual([]);
    expect(await page.evaluate(`sap.ui.require("sap/base/i18n/Localization").getTimezone()`)).toBe("Asia/Tokyo");
  }, 120_000);
});
