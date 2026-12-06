/**
 * Intent-based navigation in the generated UI (D132), in a browser: the buttons and the links of
 * `#FOR_INTENT_BASED_NAVIGATION`, `#WITH_INTENT_BASED_NAVIGATION` and `@Consumption.semanticObject`
 * shown for the intents of the launchpad of the user only, and opening their application with the
 * properties of the context as parameters (renamed by the semantic object mapping).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Page } from "./browser.js";
import { generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const lf = (content: string): string => content.replace(/\r\n/g, "\n");

/** A button in the list report (with a selected row) and the header, two links. */
const annotations = (content: string): string =>
  lf(content)
    .replace(
      `  @UI: { lineItem:       [ { position: 10, importance: #HIGH } ],
         identification: [ { position: 10 } ],`,
      `  @UI: { lineItem:       [ { position: 10, importance: #HIGH },
                           { type: #FOR_INTENT_BASED_NAVIGATION, semanticObject: 'TravelPlanner', semanticObjectAction: 'display', label: 'Plan Travel',
                             requiresContext: true, semanticObjectBinding: [ { localElement: 'TravelID', element: 'Trip' } ] } ],
         identification: [ { position: 10 },
                           { type: #FOR_INTENT_BASED_NAVIGATION, semanticObject: 'TravelPlanner', semanticObjectAction: 'display', label: 'Plan Travel',
                             semanticObjectBinding: [ { localElement: 'TravelID', element: 'Trip' } ] } ],`,
    )
    .replace(
      `  @UI: { lineItem:       [ { position: 20, importance: #HIGH } ],`,
      `  @Consumption.semanticObject: 'Agency'
  @UI: { lineItem:       [ { position: 20, importance: #HIGH, type: #WITH_INTENT_BASED_NAVIGATION, semanticObjectAction: 'display' } ],`,
    )
    .replace(`  @UI: { lineItem:       [ { position: 30, importance: #MEDIUM } ],`, `  @Consumption.semanticObject: 'Customer'\n  @UI: { lineItem:       [ { position: 30, importance: #MEDIUM } ],`);

/** The launchpad of the user: the planner and a customer application, no agency one. */
const LAUNCHPAD = {
  title: "Launchpad",
  home: "/",
  logo: "",
  user: { id: "developer", name: "Developer", initials: "D" },
  groups: [
    {
      title: "Travel",
      tiles: [
        { id: "planner", title: "Planner", intent: "TravelPlanner-display", target: "/planner/index.html", external: false },
        { id: "customers", title: "Customers", intent: "Customer-manage", target: "/customers/index.html#/list", external: false },
      ],
    },
  ],
  spaces: [],
};

let t: TestApp;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant({ "zrt_c_travel.ddlx.asddlxs": annotations });
  t = await writableApp(fixture, {
    ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR },
    extend: (app) => {
      app.get("/launchpad/config", async () => LAUNCHPAD);
      for (const page of ["/planner/index.html", "/customers/index.html"]) {
        app.get(page, async (_request, reply) => reply.type("text/html").send("<html><body>target</body></html>"));
      }
    },
  });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await t?.close();
});

async function listReport(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e: unknown) => errors.push(String(e)));
  await page.goto(`${base}/`);
  await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
  expect(errors).toEqual([]);
  return page;
}

/** A control of the generated application, by its id in the DOM without "#". */
const control = (suffix: string): string => `sap.ui.require("sap/ui/core/Element").getElementById("container-rapt---${suffix}")`;
const has = (selector: string, css: string, on: boolean): string => `(document.querySelector('${selector}')?.classList.contains('${css}') ?? null) === ${on}`;
const parameters = (page: Page): Promise<unknown> => page.evaluate(`({ path: location.pathname, hash: location.hash, query: Object.fromEntries(new URLSearchParams(location.search)) })`);

describe.skipIf(browserType === undefined)("intent-based navigation in the generated UI (D132)", () => {
  it("opens the application of a button with the selected row, the mapped properties renamed", async () => {
    const page = await listReport();
    const button = id("TravelList", "tableIntent_TravelPlanner_display");
    await page.locator(button).waitFor({ timeout: 30_000 });
    // requiresContext: disabled without a selected row
    await page.waitForFunction(has(button, "sapMBtnDisabled", true), undefined, { timeout: 30_000 });
    await page.locator(ROWS).first().locator(".sapMRb").click();
    await page.waitForFunction(has(button, "sapMBtnDisabled", false), undefined, { timeout: 30_000 });
    const travelId = await page.evaluate(`${control("TravelList--table")}.getSelectedContexts()[0].getProperty("TravelID")`);
    await page.locator(button).click();
    await page.waitForFunction(`location.pathname === "/planner/index.html"`, undefined, { timeout: 30_000 });
    const target = (await parameters(page)) as { query: Record<string, string> };
    expect(target.query["Trip"]).toBe(travelId);
    expect(target.query).not.toHaveProperty("TravelID");
    expect(target.query).toHaveProperty("AgencyID");
    expect(target.query).not.toHaveProperty("IsActiveEntity");
  }, 120_000);

  it("enables the links of the intents of the launchpad only, and opens the first application of a semantic object", async () => {
    const page = await listReport();
    // no application for Agency-display: a link disabled, as a text
    await page.waitForFunction(`document.querySelectorAll('${ROWS} a.sapMLnk.sapMLnkDsbl').length > 0`, undefined, { timeout: 30_000 });
    const customer = page.locator(`${ROWS} a.sapMLnk:not(.sapMLnkDsbl)`).first();
    // (the link shows the number without its leading zeros)
    const shown = Number((await customer.textContent())?.trim());
    await customer.click();
    await page.waitForFunction(`location.pathname === "/customers/index.html"`, undefined, { timeout: 30_000 });
    const target = (await parameters(page)) as { hash: string; query: Record<string, string> };
    // the hash of the target after the parameters
    expect(target.hash).toBe("#/list");
    expect(target.query["CustomerID"]).toMatch(/^\d{6}$/);
    expect(Number(target.query["CustomerID"])).toBe(shown);
  }, 120_000);

  it("opens the application of a button of the object page with its instance", async () => {
    const page = await listReport();
    await page.locator(`${ROWS} td`).nth(4).click();
    const button = id("TravelObject", "objectIntent_TravelPlanner_display");
    await page.locator(button).waitFor({ timeout: 30_000 });
    await page.waitForFunction(has(button, "sapMBtnDisabled", false), undefined, { timeout: 30_000 });
    const travelId = await page.evaluate(`${control("TravelObject")}.getBindingContext().getProperty("TravelID")`);
    expect(travelId).toMatch(/^\d{8}$/);
    await page.locator(button).click();
    await page.waitForFunction(`location.pathname === "/planner/index.html"`, undefined, { timeout: 30_000 });
    expect(((await parameters(page)) as { query: Record<string, string> }).query["Trip"]).toBe(travelId);
  }, 120_000);
});
