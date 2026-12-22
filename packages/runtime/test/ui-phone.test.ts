/**
 * The list report on a phone (D178): as in SAP Fiori elements, the filter bar keeps the search
 * and a button *Filters (n)*; the filter fields are in a dialog it opens, with *Go*, and with
 * *Clear* when `showClearButton` asks for it (D201).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser } from "./browser.js";
import { generatedFixture, generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedFixture();
  t = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await t?.close();
});

const visible = (selector: string): string => `(document.querySelector('${selector}')?.offsetParent ?? null) !== null`;

describe.skipIf(browserType === undefined)("the list report on a phone (D178)", () => {
  it("keeps the search and a Filters button in the filter bar, the fields in a dialog", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, userAgent: IPHONE, isMobile: true, hasTouch: true });
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length >= 2`, undefined, { timeout: 30_000 });
    const button = id("TravelList", "adaptFilters");
    await page.waitForFunction(`document.querySelector('${button}')?.textContent === 'Filters'`, undefined, { timeout: 30_000 });
    // the filter fields are not in the bar, nor Go: the search is
    expect(await page.evaluate(`!!document.querySelector('${id("TravelList", "filterBar")} ${id("TravelList", "filter_AgencyID")}')`)).toBe(false);
    expect(await page.evaluate(visible(id("TravelList", "go")))).toBe(false);
    expect(await page.evaluate(visible(id("TravelList", "search")))).toBe(true);
    if (process.env["RAPT_SCREENSHOTS"] !== undefined) await page.screenshot({ path: path.join(process.env["RAPT_SCREENSHOTS"], "phone-filter-bar.png") });
    // the dialog of the filters; no Clear by default, as in the filter bar (D174)
    await page.locator(button).click();
    await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).waitFor({ timeout: 10_000 });
    if (process.env["RAPT_SCREENSHOTS"] !== undefined) {
      await page.waitForTimeout(1_000);
      await page.screenshot({ path: path.join(process.env["RAPT_SCREENSHOTS"], "phone-filter-dialog.png") });
    }
    expect(await page.evaluate(`!!document.querySelector('${id("TravelList", "filterDialog")} ${id("TravelList", "filter_AgencyID")}')`)).toBe(true);
    expect(await page.locator(id("TravelList", "filterDialogClear")).count()).toBe(0);
    // the input of a phone opens a dialog of its own to type in: the value is given to the control
    await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("${id("TravelList", "filter_AgencyID").slice(1)}").setValue("070002")`);
    await page.locator(id("TravelList", "filterDialogGo")).click();
    await page.waitForFunction(`!(${visible(id("TravelList", "filterDialog"))})`, undefined, { timeout: 10_000 });
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 1`, undefined, { timeout: 30_000 });
    // the number of the filters with a value on the button
    expect(await page.locator(button).textContent()).toBe("Filters (1)");
    // the fields to show, from the dialog
    await page.locator(button).click();
    await page.locator(id("TravelList", "filterDialogAdapt")).click();
    await page.locator(".sapMSelectDialog").waitFor({ timeout: 10_000 });
  }, 120_000);

  it("clears the filters from the dialog with showClearButton (D201)", async () => {
    const fixture = generatedVariant({ "../rapt/config.json": JSON.stringify({ ui: { settings: { Travel: { listReport: { showClearButton: true } } } } }) });
    const clear = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
    try {
      await clear.app.listen({ port: 0, host: "127.0.0.1" });
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, userAgent: IPHONE, isMobile: true, hasTouch: true });
      await page.goto(`http://127.0.0.1:${(clear.app.server.address() as { port: number }).port}/`);
      await page.waitForFunction(`document.querySelectorAll('${ROWS}').length >= 2`, undefined, { timeout: 60_000 });
      const all = await page.locator(ROWS).count();
      const button = id("TravelList", "adaptFilters");
      await page.locator(button).click();
      await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).waitFor({ timeout: 10_000 });
      await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("${id("TravelList", "filter_AgencyID").slice(1)}").setValue("070002")`);
      await page.locator(id("TravelList", "filterDialogGo")).click();
      await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 1`, undefined, { timeout: 30_000 });
      expect(await page.locator(button).textContent()).toBe("Filters (1)");
      await page.locator(button).click();
      await page.locator(id("TravelList", "filterDialogClear")).click();
      if (process.env["RAPT_SCREENSHOTS"] !== undefined) {
        await page.waitForTimeout(1_000);
        await page.screenshot({ path: path.join(process.env["RAPT_SCREENSHOTS"], "phone-filter-clear.png") });
      }
      // the dialog stays open for another filter
      expect(await page.evaluate(visible(id("TravelList", "filterDialogGo")))).toBe(true);
      await page.locator(id("TravelList", "filterDialogGo")).click();
      await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === ${all}`, undefined, { timeout: 30_000 });
      expect(await page.locator(button).textContent()).toBe("Filters");
    } finally {
      await clear.close();
    }
  }, 120_000);

  it("keeps the filter bar of a desktop", async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    expect(await page.evaluate(`!!document.querySelector('${id("TravelList", "filterBar")} ${id("TravelList", "filter_AgencyID")}')`)).toBe(true);
    expect(await page.locator(id("TravelList", "adaptFilters")).textContent()).toBe("Adapt Filters");
  }, 120_000);
});
