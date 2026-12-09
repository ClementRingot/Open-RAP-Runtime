/**
 * KPI tiles of the launchpad (D147), in a browser: the aggregate of a measure (sum, max) and a
 * filtered count, read through the launchpad with the access controls of the user, formatted with
 * their unit, colored by their criticality.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { kpiState } from "@open-rap/model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLaunchpad } from "../src/launchpad/server.js";
import { chromium, type Browser } from "./browser.js";
import { generatedFixture, SERVICE, testLaunchpad, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

let t: TestApp;
let launchpad: FastifyInstance;
let browser: Browser;
let base: string;

const tile = (id: string): string => `#container-launchpad---home--tile-${id}`;
const apply = (text: string): string => `${SERVICE}Travel?$apply=${encodeURIComponent(text)}`;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedFixture();
  const dir = (await fixture).dir;
  t = await writableApp(fixture, { ui: { dir: path.join(dir, "ui"), resourcesFrom: RUNTIME_DIR }, auth: { mode: "none", user: "VICTOR", roles: ["travel_viewer"] } });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  const { config, uiDir } = testLaunchpad(dir, `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}/`);
  const kpis = {
    title: "KPIs",
    tiles: [
      { id: "revenue", title: "Revenue", app: "travel", target: "/apps/travel/ui/index.html", external: false, roles: [], kpi: { aggregation: "sum" as const, path: apply("filter(CurrencyCode eq 'EUR')/aggregate(TotalPrice with sum as Value)"), unit: "EUR", decimals: 2, criticality: { improvementDirection: "maximize" as const, toleranceRangeLowValue: 1000, deviationRangeLowValue: 500 } } },
      { id: "highest", title: "Highest", app: "travel", target: "/apps/travel/ui/index.html", external: false, roles: [], kpi: { aggregation: "max" as const, path: apply("aggregate(TotalPrice with max as Value)"), criticality: { improvementDirection: "maximize" as const, toleranceRangeLowValue: 2000, deviationRangeLowValue: 1000 } } },
      { id: "open", title: "Open", app: "travel", target: "/apps/travel/ui/index.html", external: false, roles: [], kpi: { aggregation: "count" as const, path: `${SERVICE}Travel/$count?$filter=${encodeURIComponent("OverallStatus eq 'O'")}`, criticality: { improvementDirection: "minimize" as const, toleranceRangeHighValue: 0, deviationRangeHighValue: 0 } } },
    ],
  };
  launchpad = await createLaunchpad({ config: { ...config, groups: [kpis, ...config.groups] }, auth: { mode: "none", user: "VICTOR", roles: ["travel_viewer"] }, ui: { dir: uiDir, resourcesFrom: RUNTIME_DIR } });
  await launchpad.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(launchpad.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await launchpad?.close();
  await t?.close();
});

describe("KPI criticality (D147)", () => {
  it("follows the criticality calculation of @UI.dataPoint", () => {
    const maximize = { improvementDirection: "maximize" as const, toleranceRangeLowValue: 100, deviationRangeLowValue: 50 };
    expect([kpiState(120, maximize), kpiState(100, maximize), kpiState(70, maximize), kpiState(49, maximize)]).toEqual(["Good", "Good", "Critical", "Error"]);
    const minimize = { improvementDirection: "minimize" as const, toleranceRangeHighValue: 10, deviationRangeHighValue: 20 };
    expect([kpiState(5, minimize), kpiState(15, minimize), kpiState(25, minimize)]).toEqual(["Good", "Critical", "Error"]);
    const target = { improvementDirection: "target" as const, deviationRangeLowValue: 0, toleranceRangeLowValue: 10, toleranceRangeHighValue: 20, deviationRangeHighValue: 30 };
    expect([kpiState(-1, target), kpiState(5, target), kpiState(15, target), kpiState(25, target), kpiState(31, target)]).toEqual(["Error", "Critical", "Good", "Critical", "Error"]);
    // a single value: positive or negative, no critical range
    expect([kpiState(10, { improvementDirection: "maximize", deviationRangeLowValue: 10 }), kpiState(9, { improvementDirection: "maximize", deviationRangeLowValue: 10 })]).toEqual(["Good", "Error"]);
  });
});

describe.skipIf(browserType === undefined)("KPI tiles of the launchpad (D147)", () => {
  it("show the aggregate of a measure with its unit, colored by its criticality", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, timezoneId: "UTC" });
    await page.goto(`${base}/`);
    await page.locator(tile("revenue")).waitFor({ timeout: 60_000 });
    const value = (id: string): string => `document.querySelector('${tile(id)} .sapMNCValue')`;
    // the EUR travels the viewer may read: 1,520.50 and 0.00
    await page.waitForFunction(`(${value("revenue")}?.textContent ?? '').indexOf('1,520.50') >= 0`, undefined, { timeout: 30_000 });
    expect(await page.locator(tile("revenue")).textContent()).toContain("EUR");
    await page.waitForFunction(`(${value("highest")}?.textContent ?? '').indexOf('1,520.5') >= 0`, undefined, { timeout: 30_000 });
    await page.waitForFunction(`/\\b1\\b/.test(${value("open")}?.textContent ?? '')`, undefined, { timeout: 30_000 });
    const colors = await page.evaluate(`["revenue", "highest", "open"].map(function (id) {
      return sap.ui.require("sap/ui/core/Element").getElementById("container-launchpad---home--tile-" + id).getTileContent()[0].getContent().getValueColor();
    })`);
    expect(colors).toEqual(["Good", "Critical", "Error"]);
  }, 120_000);
});
