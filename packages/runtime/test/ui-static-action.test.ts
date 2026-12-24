/**
 * A static action in the generated List Report (browser): it applies to no row, so its button is
 * enabled and runs it without a selected row, also in an empty list (D175).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Page } from "./browser.js";
import { edit, generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const BUTTON = id("TravelList", "tableAction_createSample");

const DEFINITION = `
    METHODS createSample FOR MODIFY
      IMPORTING keys FOR ACTION Travel~createSample.
ENDCLASS.`;

const IMPLEMENTATION = `
  METHOD createSample.
    MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate BookingFee CurrencyCode Description )
        WITH VALUE #( FOR key IN keys
                      ( %cid         = key-%cid
                        TravelID     = '00009999'
                        AgencyID     = '070001'
                        CustomerID   = '000001'
                        BeginDate    = '20270101'
                        EndDate      = '20270108'
                        BookingFee   = '10.00'
                        CurrencyCode = 'EUR'
                        Description  = 'Sample travel' ) )
      MAPPED DATA(created).
    mapped-travel = created-travel.
  ENDMETHOD.
ENDCLASS.

CLASS lhc_booking DEFINITION`;

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant({
    "zrt_r_travel.bdef.asbdef": (c) => edit(c, [["  factory action copyTravel [1];", "  factory action copyTravel [1];\n  static action createSample;"]]),
    "zrt_c_travel.bdef.asbdef": (c) => edit(c, [["  use action copyTravel;", "  use action copyTravel;\n  use action createSample;"]]),
    "zrt_c_travel.ddlx.asddlxs": (c) =>
      edit(c, [["@UI: { lineItem:       [ { position: 70, importance: #HIGH },", "@UI: { lineItem:       [ { position: 70, importance: #HIGH },\n                           { type: #FOR_ACTION, dataAction: 'createSample', label: 'Create Sample' },"]]),
    "zbp_rt_r_travel.clas.locals_imp.abap": (c) => {
      const first = c.indexOf("ENDCLASS.");
      return edit(`${c.slice(0, first)}${DEFINITION.trimStart()}${c.slice(first + "ENDCLASS.".length)}`, [["ENDCLASS.\n\nCLASS lhc_booking DEFINITION", IMPLEMENTATION.trimStart()]]);
    },
  });
  t = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await t?.close();
});

async function open(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(`${base}/`);
  await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
  return page;
}

describe.skipIf(browserType === undefined)("a static action in the List Report", () => {
  it("runs without a selected row, and shows its result in the list", async () => {
    const page = await open();
    expect(await page.locator(ROWS, { hasText: "9999" }).count()).toBe(0);
    expect(await page.locator(BUTTON).isEnabled()).toBe(true);
    await page.locator(BUTTON).click();
    await page.getByText("Create Sample: done").first().waitFor({ timeout: 15_000 });
    await page.locator(ROWS, { hasText: "9999" }).first().waitFor({ timeout: 30_000 });
  }, 120_000);
});
