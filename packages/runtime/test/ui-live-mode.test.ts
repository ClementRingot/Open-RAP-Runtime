/**
 * The live mode of the filter bar (D179): `ui.settings.<set>.listReport.liveMode` of
 * rapt/config.json, as `liveMode` in the manifest of SAP Fiori elements: no Go button, the
 * filters apply as they change.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser } from "./browser.js";
import { generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant({ "../rapt/config.json": JSON.stringify({ ui: { settings: { Travel: { listReport: { liveMode: true } } } } }) });
  t = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await t?.close();
});

describe.skipIf(browserType === undefined)("the live mode of the filter bar (D179)", () => {
  it("applies the filters as they change, without Go", async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length >= 2`, undefined, { timeout: 30_000 });
    const all = await page.locator(ROWS).count();
    expect(await page.locator(id("TravelList", "go")).count()).toBe(0);
    const agency = id("TravelList", "filter_AgencyID");
    await page.locator(`${agency}-inner`).fill("070002");
    await page.locator(`${agency}-inner`).press("Enter");
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 1`, undefined, { timeout: 30_000 });
    // the token removed: the list at once
    await page.locator(`${agency} .sapMToken .sapMTokenIcon`).first().click();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === ${all}`, undefined, { timeout: 30_000 });
  }, 120_000);
});
