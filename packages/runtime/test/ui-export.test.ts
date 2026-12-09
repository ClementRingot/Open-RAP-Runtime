/**
 * Export to spreadsheet in the generated UI (D143), in a browser: the Export button of the List
 * Report (the rows of the filters, the visible columns), "Export As..." with a file name and the
 * filter settings, the export of a child table of the Object Page.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Page } from "./browser.js";
import { generatedFixture, writableApp, type TestApp } from "./helpers.js";
import { cells, unzip } from "./xlsx-reader.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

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

async function open(url = "/"): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, timezoneId: "UTC" });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}${url}`);
  await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
  expect(errors).toEqual([]);
  return page;
}

/** The sheets of the file downloaded by an action. */
async function download(page: Page, action: () => Promise<void>): Promise<{ name: string; sheets: string[][][] }> {
  const pending = page.waitForEvent("download", { timeout: 30_000 });
  await action();
  const file = await pending;
  const files = unzip(await readFile((await file.path()) as string));
  const sheets = Object.keys(files)
    .filter((f) => f.startsWith("xl/worksheets/"))
    .sort()
    .map((f) => cells(files[f] as string));
  return { name: file.suggestedFilename(), sheets };
}

describe.skipIf(browserType === undefined)("export to spreadsheet (D143)", () => {
  it("exports the rows of the filters of the List Report with its visible columns", async () => {
    const page = await open();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 3`, undefined, { timeout: 30_000 });
    await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).fill("070001");
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 1`, undefined, { timeout: 30_000 });
    const { name, sheets } = await download(page, () => page.locator(`${id("TravelList", "export")}-internalSplitBtn-textButton`).click());
    expect(name).toBe("Travels.xlsx");
    const [header, ...rows] = sheets[0] as string[][];
    expect(header).toContain("Travel ID");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("00000001");
    expect(sheets).toHaveLength(1);
    await page.getByText("The export is finished.").waitFor({ timeout: 10_000 });
  });

  it("asks for the file name and the filter settings (Export As...)", async () => {
    const page = await open();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 3`, undefined, { timeout: 30_000 });
    await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).fill("070002");
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 1`, undefined, { timeout: 30_000 });
    await page.locator(`${id("TravelList", "export")}-internalSplitBtn-arrowButton`).click();
    await page.locator(id("TravelList", "exportMenuExportAs")).click();
    await page.locator("#exportFileName-inner").fill("Dollar travels");
    await page.locator("#exportIncludeFilters").click();
    const { name, sheets } = await download(page, () => page.locator("#exportConfirm").click());
    expect(name).toBe("Dollar travels.xlsx");
    expect(sheets[0]).toHaveLength(2);
    expect(sheets[0]?.[1]).toContain("00000002");
    expect(sheets[1]?.some((r) => r[1]?.includes("070002"))).toBe(true);
  });

  it("exports a child table of the Object Page", async () => {
    const page = await open();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 3`, undefined, { timeout: 30_000 });
    await page.locator(ROWS, { hasText: "1,520.50" }).click();
    // the three bookings of the travel 00000001
    await page.waitForFunction(`document.querySelectorAll('${id("TravelObject", "table_Booking")} ${ROWS}').length === 3`, undefined, { timeout: 30_000 });
    const { name, sheets } = await download(page, () => page.locator(`${id("TravelObject", "table_Booking_export")}-internalSplitBtn-textButton`).click());
    expect(name).toBe("Bookings.xlsx");
    expect(sheets[0]).toHaveLength(4);
    expect(sheets[0]?.slice(1).map((r) => r[0])).toEqual(["0001", "0002", "0003"]);
  });
});
