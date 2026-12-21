/**
 * The controls of the filter bar as in SAP Fiori elements (D177), in the browser, on a variant of
 * the Travel fixture: the status has a fixed value list (`@ObjectModel.resultSet.sizeCategory: #XS`,
 * a drop-down list of several values), the begin date one range (`@Consumption.filter` interval
 * without multiple selections, semantic dates in a DynamicDateRange).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Page } from "./browser.js";
import { generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

const STATUS_VH = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travel status'
@ObjectModel.resultSet.sizeCategory: #XS
define view entity ZRT_I_StatusVH as select from zrt_travel
{
  key overall_status as OverallStatus
}
`;

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant({
    "zrt_i_statusvh.ddls.asddls": STATUS_VH,
    "zrt_c_travel.ddls.asddls": (c) =>
      c
        .replace("      BeginDate,", "      @Consumption.filter: { selectionType: #INTERVAL, multipleSelections: false }\n      BeginDate,")
        .replace("      OverallStatus,", "      @Consumption.valueHelpDefinition: [{ entity: { name: 'ZRT_I_StatusVH', element: 'OverallStatus' } }]\n      OverallStatus,"),
    "zrt_c_travel.ddlx.asddlxs": (c) => c.replace("fieldGroup: [ { qualifier: 'Dates', position: 10 } ] }\n  BeginDate;", "fieldGroup: [ { qualifier: 'Dates', position: 10 } ],\n         selectionField: [ { position: 35 } ] }\n  BeginDate;"),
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

async function listReport(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(`${base}/`);
  await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 3`, undefined, { timeout: 60_000 });
  return page;
}

/** The rows of the table (not the row of "no data"). */
const count = (n: number): string => `${control("TravelList--table")}.getItems().length === ${n}`;

const rows = (page: Page): Promise<string[]> => page.evaluate(`[...document.querySelectorAll('${ROWS}')].map((r) => r.textContent)`) as Promise<string[]>;

describe.skipIf(browserType === undefined)("controls of the filter bar (D177)", () => {
  it("filters a fixed value list with a drop-down list of several values", async () => {
    const page = await listReport();
    const status = id("TravelList", "filter_OverallStatus");
    expect(await page.locator(`${status}.sapMMultiComboBox`).count()).toBe(1);
    for (const value of ["A", "X"]) {
      // the list closes on a click: open it for each value
      if ((await page.locator(".sapMPopover li.sapMMultiComboBoxItem:visible").count()) === 0) await page.locator(`${status}-arrow`).click();
      await page.locator(".sapMPopover li.sapMMultiComboBoxItem:visible", { hasText: value }).first().click();
    }
    await page.locator(`${status}-inner`).press("Escape");
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction(count(2), undefined, { timeout: 30_000 });
    expect((await rows(page)).some((r) => r.includes("Jun 1, 2026"))).toBe(false);
    // a variant keeps the values as conditions "equal to"
    expect(await page.evaluate(`${control("TravelList")}.getController()._state().filters.OverallStatus`)).toEqual(["=A", "=X"]);
  }, 120_000);

  it("filters a date on one range with semantic dates, kept as such in a variant", async () => {
    const page = await listReport();
    const begin = "TravelList--filter_BeginDate";
    expect(await page.locator(`${id("TravelList", "filter_BeginDate")}.sapMDynamicDateRange`).count()).toBe(1);
    await page.evaluate(`(function () { var c = ${control(begin)}; var v = { operator: "DATERANGE", values: [new Date(2026, 5, 1), new Date(2026, 6, 31)] }; c.setValue(v); c.fireChange({ value: v, valid: true }); })()`);
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction(count(2), undefined, { timeout: 30_000 });
    expect((await rows(page)).some((r) => r.includes("Jan 5, 2027"))).toBe(false);
    // "Today" stays today in a variant: its operator is kept, not the day
    await page.evaluate(`(function () { var c = ${control(begin)}; var v = { operator: "TODAY", values: [] }; c.setValue(v); c.fireChange({ value: v, valid: true }); })()`);
    expect(await page.evaluate(`${control("TravelList")}.getController()._state().filters.BeginDate`)).toEqual(['@{"operator":"TODAY","values":[]}']);
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction(count(0), undefined, { timeout: 30_000 });
    // a variant applied again: the semantic value is back in the control
    await page.evaluate(`(function () { var o = ${control("TravelList")}.getController(); var s = o._state(); s.filters.BeginDate = ['@{"operator":"DATERANGE","values":[{"day":"2027-01-01"},{"day":"2027-01-31"}]}']; o._applyState(s); })()`);
    await page.waitForFunction(count(1), undefined, { timeout: 30_000 });
    expect((await rows(page))[0]).toContain("Jan 5, 2027");
  }, 120_000);
});
