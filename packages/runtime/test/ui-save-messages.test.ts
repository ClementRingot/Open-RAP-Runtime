/**
 * The messages of a save or an action that succeeds (D211), in the browser: a warning of a
 * validation in a dialog after the save of a draft, the only success message of an action in the
 * toast, the warning of an action in a dialog.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Page } from "./browser.js";
import { DRAFT_CHANGES, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const POOL = "zbp_rt_r_travel.clas.locals_imp.abap";
const WARNING = "The travel ends on the day it begins";

const oneDayWarning = (c: string): string => {
  const anchor = "text     = 'End date must not be before begin date' )\n                        %element-EndDate = if_abap_behv=>mk-on ) TO reported-travel.\n";
  if (!c.includes(anchor)) throw new Error("validateDates of the fixture changed");
  return c.replace(
    anchor,
    `${anchor}      ELSEIF travel-EndDate = travel-BeginDate.
        APPEND VALUE #( %tky             = travel-%tky
                        %msg             = new_message_with_text(
                                             severity = if_abap_behv_message=>severity-warning
                                             text     = '${WARNING}' )
                        %element-EndDate = if_abap_behv=>mk-on ) TO reported-travel.
`,
  );
};

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const before = DRAFT_CHANGES[POOL];
  const fixture = generatedVariant({
    ...DRAFT_CHANGES,
    [POOL]: (c: string) => oneDayWarning(before?.(c) ?? c),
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

const field = (property: string): string => `${id("TravelObject", `field_Dates_${property}`)}-inner`;

async function openTravel(agency: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(`${base}/`);
  const row = page.locator(ROWS, { hasText: agency }).first();
  await row.waitFor({ timeout: 60_000 });
  await row.click();
  await page.locator(id("TravelObject", "edit")).waitFor({ timeout: 30_000 });
  return page;
}

describe.skipIf(browserType === undefined)("messages of a save and of an action (D211)", () => {
  it("shows the warning of a validation once the draft is saved", async () => {
    const page = await openTravel("70002");
    await page.locator(id("TravelObject", "edit")).click();
    for (const property of ["BeginDate", "EndDate"]) {
      await page.locator(field(property)).waitFor({ timeout: 30_000 });
      await page.locator(field(property)).fill("Mar 9, 2027");
      await page.locator(field(property)).press("Tab");
    }
    await page.locator(id("TravelObject", "save")).click();
    const dialog = page.locator(".sapMMessageBoxWarning", { hasText: WARNING });
    await dialog.waitFor({ timeout: 30_000 });
    // the save is done: the page of the active instance is behind the dialog
    await page.waitForFunction("location.hash.includes('IsActiveEntity=true')", undefined, { timeout: 30_000 });
    expect(await dialog.count()).toBe(1);
    const saved = JSON.parse((await t.app.inject({ method: "GET", url: `${SERVICE}Travel?$filter=EndDate eq 2027-03-09` })).body) as { value: Array<Record<string, unknown>> };
    expect(saved.value).toEqual([expect.objectContaining({ IsActiveEntity: true, BeginDate: "2027-03-09" })]);
  }, 120_000);

  it("shows the only success message of an action in the toast, without a dialog", async () => {
    const page = await openTravel("70001");
    await page.locator(id("TravelObject", "objectAction_acceptTravel")).click();
    const toast = page.locator(".sapMMessageToast");
    await toast.waitFor({ timeout: 30_000 });
    expect(await toast.textContent()).toMatch(/accepted/i);
    expect(await page.locator(".sapMMessageBox").count()).toBe(0);
  }, 120_000);
});
