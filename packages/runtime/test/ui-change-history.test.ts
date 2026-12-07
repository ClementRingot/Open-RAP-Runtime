/**
 * The change history of the object page (D146, enhanced mode), in a browser: the section of the
 * object page of a change documents master lists the items of its change documents, newest first,
 * and its refresh button reads them again.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Page } from "./browser.js";
import { changeDocumentsVariant } from "./change-documents-variant.js";
import { generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant({ ...changeDocumentsVariant(), "../rapt/config.json": JSON.stringify({ mode: "enhanced" }) });
  t = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await t?.close();
});

async function describeTravel(description: string): Promise<void> {
  const read = await t.app.inject({ method: "GET", url: `${SERVICE}Travel(${T1})`, headers: JSON_HEADERS });
  const etag = String((JSON.parse(read.body) as Record<string, unknown>)["@odata.etag"]);
  const changed = await t.app.inject({ method: "PATCH", url: `${SERVICE}Travel(${T1})`, headers: { ...JSON_HEADERS, "if-match": etag }, payload: JSON.stringify({ Description: description }) });
  expect(changed.statusCode, changed.body).toBe(200);
}

async function open(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, timezoneId: "UTC" });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/`);
  await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
  expect(errors).toEqual([]);
  return page;
}

describe.skipIf(browserType === undefined)("change history of the object page (D146)", () => {
  it("lists the changes of the instance, newest first, and reads them again on refresh", async () => {
    await describeTravel("Paris, Rome and Naples");
    const page = await open();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length === 3`, undefined, { timeout: 30_000 });
    await page.locator(ROWS, { hasText: "1,520.50" }).click();
    const history = `${id("TravelObject", "changeHistory")} ${ROWS}`;
    await page.waitForFunction(`document.querySelectorAll('${history}').length === 1`, undefined, { timeout: 30_000 });
    const first = (await page.locator(history).first().textContent()) ?? "";
    expect(first).toContain("DEVELOPER");
    expect(first).toContain("Description");
    expect(first).toContain("Paris and Rome");
    expect(first).toContain("Paris, Rome and Naples");
    expect(first).toContain("Changed");
    expect(await page.locator(id("TravelObject", "section_changeHistory")).count()).toBe(1);

    await describeTravel("Paris and Naples");
    await page.locator(id("TravelObject", "changeHistoryRefresh")).click();
    await page.waitForFunction(`document.querySelectorAll('${history}').length === 2`, undefined, { timeout: 30_000 });
    expect(await page.locator(history).first().textContent()).toContain("Paris and Naples");
  });
});
