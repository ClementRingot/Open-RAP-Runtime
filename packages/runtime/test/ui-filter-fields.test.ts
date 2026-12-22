/**
 * The filter fields that are neither selection fields nor columns (D203), in the browser, on a
 * variant of the Travel fixture: *Adapt Filters* offers every simple property that is not hidden, a
 * parameter of the intent brings its field into the filter bar, and one that is no filter field is
 * reported in the log of UI5. The currency has a fixed value list, read once its field is shown.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, type Browser, type Page } from "./browser.js";
import { generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

const CURRENCY_VH = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travel currency'
@ObjectModel.resultSet.sizeCategory: #XS
define view entity ZRT_I_CurrencyVH as select from zrt_travel
{
  key currency_code as CurrencyCode
}
group by currency_code
`;

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant({
    "zrt_i_currencyvh.ddls.asddls": CURRENCY_VH,
    "zrt_c_travel.ddls.asddls": (c) => c.replace("      CurrencyCode,", "      @Consumption.valueHelpDefinition: [{ entity: { name: 'ZRT_I_CurrencyVH', element: 'CurrencyCode' } }]\n      CurrencyCode,"),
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

/** A control of the generated application, by its id in the DOM without "#". */
const control = (suffix: string): string => `sap.ui.require("sap/ui/core/Element").getElementById("container-rapt---${suffix}")`;

/** The list report opened with parameters; the requests and the warnings of the page. */
async function open(query: string, rows: number): Promise<{ page: Page; requests: string[]; warnings: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const requests: string[] = [];
  const warnings: string[] = [];
  page.on("request", (r) => requests.push((r as { postData(): string | null }).postData() ?? ""));
  page.on("console", (m) => {
    const message = m as { type(): string; text(): string };
    if (message.type() === "warning") warnings.push(message.text());
  });
  await page.goto(`${base}/ui/index.html${query}`);
  // the items of the table: the row of "no data", shown before the first read, is none of them
  await page.waitForFunction(`(function () { var t = window.sap && sap.ui && sap.ui.require && sap.ui.require("sap/ui/core/Element") && ${control("TravelList--table")}; return !!t && t.getItems().length === ${rows}; })()`, undefined, { timeout: 60_000 });
  return { page, requests, warnings };
}

const shown = (page: Page, property: string): Promise<boolean> =>
  (page.evaluate(`${control(`TravelList--filterItem_${property}`)}.getVisible()`) as Promise<boolean>);

describe.skipIf(browserType === undefined)("filter fields that are no column (D203)", () => {
  it("brings the field of a parameter into the filter bar", async () => {
    const { page, warnings } = await open("?Description=Ski%20holidays", 1);
    expect(await shown(page, "Description")).toBe(true);
    expect(await shown(page, "BookingFee")).toBe(false);
    expect(await page.evaluate(`${control("TravelList")}.getController()._state().filters`)).toEqual({ Description: ["=Ski holidays"] });
    expect(warnings.filter((w) => w.includes("of the intent"))).toEqual([]);
  }, 120_000);

  it("reports a parameter that is no filter field, and applies the others", async () => {
    const { page, warnings } = await open("?sap-ui-log-level=WARNING&Unknown=1&LocalLastChangedAt=2026-01-01T00:00:00Z&IsActiveEntity=true&OverallStatus=A", 1);
    await expect.poll(() => warnings.filter((w) => w.includes("of the intent")).length).toBe(2);
    expect(warnings.some((w) => w.includes("The parameter Unknown of the intent is no filter field of Travel"))).toBe(true);
    expect(warnings.some((w) => w.includes("The parameter LocalLastChangedAt of the intent"))).toBe(true);
  }, 120_000);

  it("offers the other properties in Adapt Filters, and reads a fixed value list once shown", async () => {
    const { page, requests } = await open("", 3);
    const lists = (): string[] => requests.filter((r) => r.includes("CurrencyVH"));
    expect(await shown(page, "CurrencyCode")).toBe(false);
    expect(lists()).toEqual([]);
    await page.locator(id("TravelList", "adaptFilters")).click();
    const dialog = page.locator(".sapMDialog:visible");
    await dialog.locator("li", { hasText: "CurrencyCode" }).first().waitFor();
    const offered = (await page.evaluate(`[...document.querySelectorAll('.sapMDialog li.sapMSLI .sapMSLIDescription, .sapMDialog li.sapMSLI .sapMSLITitle')].map((e) => e.textContent)`)) as string[];
    expect(offered).toEqual(expect.arrayContaining(["BookingFee", "CurrencyCode", "Description", "CreatedBy"]));
    expect(offered).not.toContain("TravelUUID");
    expect(offered).not.toContain("LocalLastChangedAt");
    await dialog.locator("li", { hasText: "CurrencyCode" }).first().locator(".sapMCb").click();
    await page.locator(".sapMDialog footer button, .sapMDialog .sapMDialogFooter button").first().click();
    await page.locator(id("TravelList", "filter_CurrencyCode")).waitFor();
    await page.waitForFunction(`${control("TravelList--filter_CurrencyCode")}.getItems().length > 0`, undefined, { timeout: 15_000 });
    expect(lists().length).toBeGreaterThan(0);
    // a mandatory filter cannot be taken out of the filter bar
    await page.evaluate(`(function () { var o = ${control("TravelList")}.getController(); o._field("BookingFee").filter = { mandatory: true }; var s = o._state(); s.visible = []; o._applyState(s); })()`);
    await page.locator(id("TravelList", "filterItem_BookingFee")).waitFor();
    expect(await shown(page, "CurrencyCode")).toBe(false);
  }, 120_000);

  it("applies a parameter to a fixed value list not shown before", async () => {
    const { page } = await open("?CurrencyCode=EUR", 2);
    await page.waitForFunction(`${control("TravelList--filter_CurrencyCode")}.getSelectedItems().length === 1`, undefined, { timeout: 15_000 });
    expect(await page.evaluate(`${control("TravelList")}.getController()._state().filters`)).toEqual({ CurrencyCode: ["=EUR"] });
  }, 120_000);
});
