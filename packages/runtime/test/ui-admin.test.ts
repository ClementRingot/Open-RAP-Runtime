/**
 * The administration apps of the launchpad in a browser (D138): an administrator (role
 * `rapt_admin`) has an Administration space with a tile per area of the applications; the tile of
 * the application logs opens the administration app on its tab, whose table lists the logs of the
 * application, and a log shows its messages.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLaunchpad } from "../src/launchpad/server.js";
import { chromium, type Browser } from "./browser.js";
import { generatedVariant, SERVICE, T1, testLaunchpad, writableApp, type TestApp } from "./helpers.js";
import { utilitiesVariant } from "./utilities/variant.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";

let t: TestApp;
let launchpad: FastifyInstance;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant(utilitiesVariant({}));
  const dir = (await fixture).dir;
  t = await writableApp(fixture, { ui: { dir: path.join(dir, "ui"), resourcesFrom: RUNTIME_DIR } });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  const written = await t.app.inject({ method: "POST", url: `${SERVICE}Travel(${T1})/${NS}.writeLog`, headers: { "content-type": "application/json", accept: "application/json" }, payload: "{}" });
  expect(written.statusCode, written.body).toBe(200);
  const { config, uiDir } = testLaunchpad(dir, `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}/`);
  expect(config.apps[0]?.admin).toEqual(["logs"]);
  launchpad = await createLaunchpad({ config, auth: { mode: "none", user: "ADA", roles: ["rapt_admin"] }, ui: { dir: uiDir, resourcesFrom: RUNTIME_DIR } });
  await launchpad.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(launchpad.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await launchpad?.close();
  await t?.close();
});

describe.skipIf(browserType === undefined)("the administration apps of the launchpad", () => {
  it("open the application logs from their tile, and show the messages of a log", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/`);
    const tabs = "#container-launchpad---home--spaces-head [role=tab]";
    await page.locator(tabs, { hasText: "Administration" }).first().waitFor({ timeout: 60_000 });
    await page.locator(tabs, { hasText: "Administration" }).first().click();
    const tile = "#container-launchpad---home--tile-admin-logs";
    await page.locator(tile).waitFor({ timeout: 30_000 });
    expect(await page.locator(".sapMGT").count()).toBe(1);
    expect(await page.locator(tile).textContent()).toContain("Application Logs");
    await page.locator(tile).click();
    await page.waitForURL(/\/ui\/admin\/index\.html#logs$/, { timeout: 30_000 });
    const rows = "#container-admin---main--logsTable tbody tr.sapMLIB";
    await page.locator(rows).first().waitFor({ timeout: 60_000 });
    expect(await page.locator(rows).count()).toBe(1);
    expect(await page.locator(rows).first().textContent()).toContain("ZRT_LOG");
    if (process.env["RAPT_SCREENSHOTS"] !== undefined) await page.screenshot({ path: path.join(process.env["RAPT_SCREENSHOTS"], "launchpad-admin-logs.png") });
    await page.locator(rows).first().click();
    const items = "#container-admin---main--logItems tbody tr.sapMLIB";
    await page.waitForFunction(`document.querySelectorAll('${items}').length === 3`, undefined, { timeout: 30_000 });
    // the exception: an error message
    expect(await page.locator(`${items} .sapMObjStatusError`).count()).toBe(1);
    expect(await page.locator(items).nth(2).locator(".sapMObjStatusError").count()).toBe(1);
  }, 180_000);
});
