/**
 * The generated OpenUI5 UI in a browser (Playwright, Chromium): List Report, Object Page, edit
 * and save, action under feature control, creation of a travel, creation and deletion of child
 * entities in edit mode, action parameters in a dialog, factory action; the preload bundles.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser, type Locator, type Page } from "./browser.js";
import { generatedFixture, SERVICE, T1, T2, T3, writableApp, type TestApp } from "./helpers.js";

/** A control of the generated application, by its id in the DOM without "#". */
const control = (suffix: string): string => `sap.ui.require("sap/ui/core/Element").getElementById("container-rapt---${suffix}")`;

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const SHOTS = process.env["RAPT_SCREENSHOTS"];
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8", accept: "application/json" };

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

async function odata(pathAndQuery: string): Promise<Record<string, unknown>> {
  const response = await t.app.inject({ method: "GET", url: `${SERVICE}${pathAndQuery}` });
  return JSON.parse(response.body) as Record<string, unknown>;
}

async function count(filter: string): Promise<number> {
  return ((await odata(`Travel?$filter=${encodeURIComponent(filter)}`))["value"] as unknown[]).length;
}

async function open(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/`);
  await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
  expect(errors).toEqual([]);
  return page;
}

describe.skipIf(browserType === undefined)("generated UI (OpenUI5)", () => {
  it("shows the List Report with the line items, sorted by the presentation variant", async () => {
    const page = await open();
    // the rows may come in several renderings: wait for all of them
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length >= 3`, undefined, { timeout: 30_000 });
    expect(await page.locator(ROWS).count()).toBe(3);
    // TravelID desc: the first row is the third travel
    expect(await page.locator(ROWS).first().textContent()).toContain("Jan 5, 2027");
    // D174: the standard view is "Standard", as in SAP Fiori elements, not the title of the page again
    expect(await page.locator(`${id("TravelList", "variants")} .sapMVarMngmtTitle`).first().textContent()).toBe("Standard");
    // D121: the version info that the theming of the core requests is served
    expect(await page.evaluate(`new Promise(function (r) { sap.ui.require(["sap/ui/VersionInfo"], function (V) { V.load().then(function (o) { r(o.version); }, function (e) { r(String(e)); }); }); })`)).toMatch(/^1\.\d+\.\d+$/);
    if (SHOTS !== undefined) await page.screenshot({ path: path.join(SHOTS, "list-report.png") });
  }, 120_000);

  it("shows an illustrated message when no row matches (D176)", async () => {
    const page = await open();
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length >= 3`, undefined, { timeout: 30_000 });
    await page.locator(`${id("TravelList", "search")} input`).fill("nothing matches this");
    await page.locator(`${id("TravelList", "search")} input`).press("Enter");
    const message = page.locator(id("TravelList", "noData"));
    await message.waitFor({ timeout: 30_000 });
    // (the title of an illustrated message may hold non-breaking spaces)
    expect(((await message.textContent()) ?? "").replace(/[\u00a0\u00ad\u200b]/g, " ")).toContain("No data found");
    expect(await page.locator(`${id("TravelList", "noData")} svg`).count()).toBe(1);
  }, 120_000);

  it("starts from the preload bundles of a UI5 build (D129)", async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const scripts: string[] = [];
    page.on("request", (request) => {
      const url = (request as { url(): string }).url();
      if (url.endsWith(".js")) scripts.push(new URL(url).pathname);
    });
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    expect(scripts).toContain("/resources/sap-ui-core.js");
    expect(scripts).toContain("/ui/Component-preload.js");
    expect(scripts.filter((s) => s.endsWith("/library-preload.js")).length).toBeGreaterThan(0);
    // the modules of OpenUI5 and of the application come with the bundles, not one by one (about 700 before)
    expect(scripts.filter((s) => !s.endsWith("-preload.js") && s !== "/resources/sap-ui-core.js")).toEqual([]);
  }, 120_000);

  it("filters the list with a selection field", async () => {
    const page = await open();
    await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).fill("070002");
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction("document.querySelectorAll('tr.sapMLIB.sapMListTblRow').length === 1", undefined, { timeout: 30_000 });
  }, 120_000);

  it("opens the Object Page, edits and saves", async () => {
    const page = await open();
    await page.locator(ROWS).first().click();
    await page.getByText("Ski holidays").first().waitFor({ timeout: 30_000 });
    await page.locator(id("TravelObject", "edit")).click();
    // D98: a mandatory field left empty is marked at once
    const agency = page.locator(`${id("TravelObject", "field_Travel_AgencyID")}-inner`);
    const before = String(await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("${id("TravelObject", "field_Travel_AgencyID").slice(1)}").getValue()`));
    await agency.fill("");
    await agency.press("Tab");
    const state = `sap.ui.require("sap/ui/core/Element").getElementById("${id("TravelObject", "field_Travel_AgencyID").slice(1)}").getValueState()`;
    await page.waitForFunction(`${state} === "Error"`, undefined, { timeout: 10_000 });
    await agency.fill(before);
    await agency.press("Tab");
    await page.waitForFunction(`${state} === "None"`, undefined, { timeout: 10_000 });
    const description = page.locator(`${id("TravelObject", "field_Travel_Description")}-inner`);
    await description.fill("Ski holidays in the Alps");
    await description.press("Tab");
    await page.locator(id("TravelObject", "save")).click();
    await page.getByText("Changes saved").first().waitFor({ timeout: 30_000 });
    expect((await odata(`Travel(${T3})`))["Description"]).toBe("Ski holidays in the Alps");
    if (SHOTS !== undefined) {
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(SHOTS, "object-page.png") });
    }
  }, 120_000);

  it("shows the compositions of the object in a table and opens their Object Page", async () => {
    const page = await open();
    await page.locator(ROWS).last().click();
    await page.getByText("Paris and Rome").first().waitFor({ timeout: 30_000 });
    await page.waitForFunction(`document.querySelectorAll('${id("TravelObject", "table_Booking")} tr.sapMLIB').length === 3`, undefined, { timeout: 30_000 });
    if (SHOTS !== undefined) {
      await page.waitForTimeout(1000); // the page transition of sap.m.App
      await page.screenshot({ path: path.join(SHOTS, "object-page-bookings.png") });
    }
    await page.locator(`${id("TravelObject", "table_Booking")} tr.sapMLIB`).first().click();
    await page.locator(id("BookingObject", "edit")).waitFor({ timeout: 30_000 });
    await page.waitForFunction(`(document.querySelector('${id("BookingObject", "text_field_Booking_FlightPrice")}') || {}).textContent?.includes("750.25")`, undefined, { timeout: 30_000 });
  }, 120_000);

  it("runs an action and disables it by instance feature control", async () => {
    const page = await open();
    await page.locator(ROWS).first().click();
    const accept = page.locator(id("TravelObject", "objectAction_acceptTravel"));
    await accept.waitFor({ timeout: 30_000 });
    await page.waitForFunction(`!document.querySelector('${id("TravelObject", "objectAction_acceptTravel")}').classList.contains('sapMBtnDisabled')`, undefined, { timeout: 30_000 });
    await accept.click();
    await page.getByText(/Travel 0*\d+ accepted/).first().waitFor({ timeout: 30_000 });
    expect((await odata(`Travel(${T3})`))["OverallStatus"]).toBe("A");
    await page.waitForFunction(`document.querySelector('${id("TravelObject", "objectAction_acceptTravel")}').classList.contains('sapMBtnDisabled')`, undefined, { timeout: 30_000 });
  }, 120_000);

  it("enables the actions of the list by the selected rows, and runs them on those that allow it (D175)", async () => {
    const page = await open();
    const accept = id("TravelList", "tableAction_acceptTravel");
    const disabled = (selector: string, value: boolean): string => `!!document.querySelector('${selector}') && document.querySelector('${selector}').classList.contains('sapMBtnDisabled') === ${value}`;
    await page.waitForFunction(`document.querySelectorAll('${ROWS}').length >= 3`, undefined, { timeout: 30_000 });
    await page.waitForFunction(disabled(accept, true), undefined, { timeout: 30_000 });
    // the first row (T3) is accepted: its instance feature control disables the action
    await page.locator(ROWS).first().locator(".sapMCb").click();
    await page.waitForFunction(disabled(id("TravelList", "delete"), false), undefined, { timeout: 30_000 });
    expect(await page.evaluate(disabled(accept, true))).toBe(true);
    // with an open travel too (several rows, as in SAP Fiori elements): enabled
    await page.locator(ROWS).nth(2).locator(".sapMCb").click();
    await page.waitForFunction(disabled(accept, false), undefined, { timeout: 30_000 });
    const selected = (await page.evaluate(`${control("TravelList--table")}.getSelectedContexts().map((c) => c.getProperty("OverallStatus"))`)) as string[];
    expect(selected).toEqual(["A", "O"]);
    await page.locator(accept).click();
    // the accepted travel is left out once the user agrees
    await page.getByText("The action can't be performed on 1 of the 2 selected objects").first().waitFor({ timeout: 30_000 });
    await page.locator(".sapMMessageBox button", { hasText: "OK" }).first().click();
    await page.getByText(/Travel 0*\d+ accepted/).first().waitFor({ timeout: 30_000 });
    expect((await odata(`Travel(${T1})`))["OverallStatus"]).toBe("A");
    await page.waitForFunction(disabled(accept, true), undefined, { timeout: 30_000 });
    // the confirmation of a deletion: Delete, not OK
    await page.locator(ROWS).first().locator(".sapMCb").click();
    await page.locator(id("TravelList", "delete")).click();
    const box = page.locator(".sapMMessageBox", { hasText: "Delete this object?" });
    await box.waitFor({ timeout: 30_000 });
    expect(await box.locator("button", { hasText: "Delete" }).count()).toBe(1);
    expect(await box.locator("button", { hasText: "OK" }).count()).toBe(0);
    await box.locator("button", { hasText: "Cancel" }).click();
    expect(await page.locator(ROWS).count()).toBe(3);
  }, 120_000);

  it("creates and deletes child entities in edit mode, saved together", async () => {
    const page = await open();
    await page.locator(ROWS, { hasText: "Jun 1, 2026" }).first().click();
    const table = id("TravelObject", "table_Booking");
    await page.waitForFunction(`document.querySelectorAll('${table} tr.sapMLIB').length === 3`, undefined, { timeout: 30_000 });
    // booking 0001 is the flight with AF (the table shows the digit sequences without leading zeros)
    const first = (await page.evaluate(`[...document.querySelectorAll('${table} tr.sapMLIB')].findIndex((row) => row.textContent.includes("AF"))`)) as number;
    expect(first).toBeGreaterThanOrEqual(0);
    await page.locator(id("TravelObject", "edit")).click();
    await page.locator(`${table}_create`).click();
    await page.waitForFunction(`document.querySelectorAll('${table} tr.sapMLIB').length === 4`, undefined, { timeout: 30_000 });
    // the new row comes first; its columns: BookingID, BookingDate, CarrierID, ConnectionID, FlightDate, FlightPrice, BookingStatus
    const cells = page.locator(`${table} tr.sapMLIB`).first().locator("input:not([type=radio])");
    const values: Array<[number, string]> = [[0, "0004"], [2, "LH"], [3, "0400"], [4, "Jun 3, 2026"], [5, "10.00"]];
    for (const [index, value] of values) {
      await cells.nth(index).fill(value);
      await cells.nth(index).press("Tab");
    }
    // booking 0001 is deleted: one place further down, below the new row
    await page.locator(`${table} tr.sapMLIB`).nth(first + 1).locator(".sapMRb").click();
    await page.locator(`${table}_delete`).click();
    await page.waitForFunction(`document.querySelectorAll('${table} tr.sapMLIB').length === 3`, undefined, { timeout: 30_000 });
    await page.locator(id("TravelObject", "save")).click();
    await page.getByText("Changes saved").first().waitFor({ timeout: 30_000 });
    const bookings = (await odata(`Travel(${T1})/_Booking?$orderby=BookingID&$select=BookingID,FlightDate,FlightPrice`))["value"] as Array<Record<string, unknown>>;
    expect(bookings.map((b) => b["BookingID"])).toEqual(["0002", "0003", "0004"]);
    expect(bookings[2]).toMatchObject({ FlightDate: "2026-06-03", FlightPrice: 10 });
  }, 120_000);

  it("asks for the parameters of an action in a dialog and shows its error message", async () => {
    const page = await open();
    await page.locator(ROWS, { hasText: "Jul 1, 2026" }).first().click();
    const action = page.locator(id("TravelObject", "objectAction_deductDiscount"));
    await action.waitFor({ timeout: 30_000 });
    const run = async (percent: string): Promise<void> => {
      await action.click();
      await page.locator(".sapMDialog input").first().fill(percent);
      await page.locator(".sapMDialog footer button, .sapMDialog .sapMDialogFooter button", { hasText: "Deduct Discount" }).first().click();
    };
    await run("150");
    await page.getByText("The discount must be between 1 and 100 %, not 150 %").first().waitFor({ timeout: 30_000 });
    await page.locator(".sapMMessageBox button", { hasText: "Close" }).first().click();
    await run("50");
    await page.getByText("Deduct Discount: done").first().waitFor({ timeout: 30_000 });
    expect((await odata(`Travel(${T2})`))["BookingFee"]).toBe(5);
  }, 120_000);

  it("runs a factory action and opens the new instance", async () => {
    const page = await open();
    await page.locator(ROWS, { hasText: "Jul 1, 2026" }).first().click();
    const copy = page.locator(id("TravelObject", "objectAction_copyTravel"));
    await copy.waitFor({ timeout: 30_000 });
    await copy.click();
    await page.getByText("Copy of Business trip to Berlin").first().waitFor({ timeout: 30_000 });
    const copies = (await odata("Travel?$filter=Description eq 'Copy of Business trip to Berlin'"))["value"] as Array<Record<string, unknown>>;
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ OverallStatus: "O", BookingFee: 5 });
  }, 120_000);

  it("creates a travel from the List Report", async () => {
    const page = await open();
    await page.locator(id("TravelList", "create")).click();
    const field = (section: string, property: string): Locator => page.locator(`${id("TravelObject", `field_${section}_${property}`)}-inner`);
    await field("Travel", "TravelID").waitFor({ timeout: 30_000 });
    // D176: the title of an object being created, before it has one
    await page.locator(id("TravelObject", "headerTitle"), { hasText: "New Object" }).first().waitFor({ timeout: 30_000 });
    // D175: the actions of the header are hidden while the object is created, not greyed out
    expect(await page.locator(id("TravelObject", "objectAction_acceptTravel")).count()).toBe(0);
    const values: Array<[string, string, string]> = [
      ["Travel", "TravelID", "42"],
      ["Travel", "AgencyID", "070001"],
      ["Travel", "CustomerID", "000042"],
      ["Travel", "Description", "Created in the browser"],
      ["Prices", "BookingFee", "12.50"],
      ["Prices", "CurrencyCode", "EUR"],
      ["Dates", "BeginDate", "Mar 1, 2027"],
      ["Dates", "EndDate", "Mar 9, 2027"],
    ];
    for (const [section, property, value] of values) {
      await field(section, property).fill(value);
      await field(section, property).press("Tab");
    }
    await page.locator(id("TravelObject", "save")).click();
    await page.getByText("Object created").first().waitFor({ timeout: 30_000 });
    const created = (await odata("Travel?$filter=TravelID eq '00000042'"))["value"] as Array<Record<string, unknown>>;
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ Description: "Created in the browser", BeginDate: "2027-03-01", EndDate: "2027-03-09", OverallStatus: "O", TotalPrice: 12.5 });
  }, 120_000);

  it("filters with conditions (range, several values), removes them and adapts the filters", async () => {
    const page = await open();
    const rows = `${id("TravelList", "table")} ${ROWS}`;
    // digit sequences without their leading zeros: a range of agencies, then a range of travel IDs
    await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).fill("70001...70002");
    await page.locator(`${id("TravelList", "filter_AgencyID")}-inner`).press("Enter");
    await page.locator(`${id("TravelList", "filter_TravelID")}-inner`).fill("1");
    await page.locator(`${id("TravelList", "filter_TravelID")}-inner`).press("Enter");
    await page.locator(`${id("TravelList", "filter_TravelID")}-inner`).fill("2");
    await page.locator(`${id("TravelList", "filter_TravelID")}-inner`).press("Enter");
    const agencies = "AgencyID ge '070001' and AgencyID le '070002'";
    const both = await count(`${agencies} and (TravelID eq '00000001' or TravelID eq '00000002')`);
    expect(both).toBeGreaterThanOrEqual(2);
    await page.waitForFunction(`document.querySelectorAll('${rows}').length === ${both}`, undefined, { timeout: 30_000 });
    // removing the token "=1" leaves one travel
    await page.locator(`${id("TravelList", "filter_TravelID")} .sapMToken .sapMTokenIcon`).first().click();
    await page.waitForFunction(`document.querySelectorAll('${id("TravelList", "filter_TravelID")} .sapMToken').length === 1`, undefined, { timeout: 30_000 });
    await page.locator(id("TravelList", "go")).click();
    const second = await count(`${agencies} and TravelID eq '00000002'`);
    await page.waitForFunction(`document.querySelectorAll('${rows}').length === ${second}`, undefined, { timeout: 30_000 });
    // the title follows the count of the binding, after the rows
    await page.waitForFunction(`document.querySelector('${id("TravelList", "tableTitle")}')?.textContent === 'Travels (${second})'`, undefined, { timeout: 30_000 });
    expect(await page.locator(id("TravelList", "adaptFilters")).textContent()).toBe("Adapt Filters (2)");
    // a wrong condition is refused, the list keeps its filter
    await page.locator(`${id("TravelList", "filter_CustomerID")}-inner`).fill(">abc");
    await page.locator(id("TravelList", "go")).click();
    await page.waitForFunction(`document.querySelector('${id("TravelList", "filter_CustomerID")}').classList.contains('sapMInputBaseErrorState') || !!document.querySelector('${id("TravelList", "filter_CustomerID")}-content.sapMInputBaseContentWrapperError')`, undefined, { timeout: 30_000 });
    await page.locator(`${id("TravelList", "filter_CustomerID")}-inner`).fill("");
    // no Clear button by default (D174): the conditions are removed one by one
    for (const filter of ["filter_AgencyID", "filter_TravelID"]) {
      await page.locator(`${id("TravelList", filter)} .sapMToken .sapMTokenIcon`).first().click();
      await page.waitForFunction(`document.querySelectorAll('${id("TravelList", filter)} .sapMToken').length === 0`, undefined, { timeout: 30_000 });
    }
    expect(await page.locator(id("TravelList", "clearFilters")).count()).toBe(0);
    await page.locator(id("TravelList", "go")).click();
    const all = ((await odata("Travel"))["value"] as unknown[]).length;
    await page.waitForFunction(`document.querySelectorAll('${rows}').length === ${all}`, undefined, { timeout: 30_000 });
    // "Adapt Filters": the begin date (a column) becomes a filter, a date range
    await page.locator(id("TravelList", "adaptFilters")).click();
    await page.locator(".sapMDialog li", { hasText: "Begin Date" }).first().locator(".sapMCb").click();
    // the confirmation button of the dialog ("Select")
    await page.locator(".sapMDialog footer button, .sapMDialog .sapMDialogFooter button").first().click();
    await page.locator(`${id("TravelList", "filter_BeginDate")}-inner`).waitFor({ timeout: 30_000 });
    await page.locator(`${id("TravelList", "filter_BeginDate")}-inner`).fill("Jun 1, 2026 - Jul 31, 2026");
    await page.locator(`${id("TravelList", "filter_BeginDate")}-inner`).press("Enter");
    await page.locator(id("TravelList", "go")).click();
    const expected = ((await odata("Travel?$filter=BeginDate ge 2026-06-01 and BeginDate le 2026-07-31"))["value"] as unknown[]).length;
    await page.waitForFunction(`document.querySelectorAll('${rows}').length === ${expected}`, undefined, { timeout: 30_000 });
    if (SHOTS !== undefined) await page.screenshot({ path: path.join(SHOTS, "list-report-filters.png") });
  }, 120_000);

  it("keeps the views (variants) of the user", async () => {
    const url = `${SERVICE}$variants?page=TravelList`;
    expect(JSON.parse((await t.app.inject({ method: "GET", url })).body)).toEqual({ items: [] });
    const views = { defaultKey: "v1", items: [{ key: "v1", title: "Agency 2", content: { filters: { AgencyID: ["=70002"] }, search: "", visible: ["TravelID", "AgencyID"], hidden: ["EndDate"], sort: [] } }] };
    expect((await t.app.inject({ method: "PUT", url, headers: { ...JSON_HEADERS }, payload: JSON.stringify(views) })).statusCode).toBe(204);
    expect((await t.app.inject({ method: "PUT", url, headers: { ...JSON_HEADERS }, payload: "{}" })).statusCode).toBe(400);
    // the default view of the user is applied when the List Report opens
    try {
      const page = await open();
      const rows = `${id("TravelList", "table")} ${ROWS}`;
      const expected = await count("AgencyID eq '070002'");
      await page.waitForFunction(`document.querySelectorAll('${rows}').length === ${expected} && [...document.querySelectorAll('${rows}')].every((r) => r.textContent.includes('70002'))`, undefined, { timeout: 30_000 });
      expect(await page.locator(id("TravelList", "variants")).textContent()).toContain("Agency 2");
      expect(await page.locator(id("TravelList", "TravelCol_EndDate")).count()).toBe(0);
    } finally {
      expect((await t.app.inject({ method: "PUT", url, headers: { ...JSON_HEADERS }, payload: JSON.stringify({ items: [] }) })).statusCode).toBe(204);
    }
  }, 120_000);

  it("shows in the List Report an object deleted from its Object Page", async () => {
    const created = await t.app.inject({
      method: "POST",
      url: `${SERVICE}Travel`,
      headers: { ...JSON_HEADERS },
      payload: JSON.stringify({ TravelID: "00000077", AgencyID: "070009", CustomerID: "000077", BeginDate: "2027-05-01", EndDate: "2027-05-02", BookingFee: 1, CurrencyCode: "EUR", Description: "To be deleted" }),
    });
    expect(created.statusCode).toBe(201);
    const page = await open();
    const rows = `${id("TravelList", "table")} ${ROWS}`;
    await page.locator(rows, { hasText: "70009" }).first().waitFor({ timeout: 30_000 });
    await page.locator(rows, { hasText: "70009" }).first().click();
    await page.getByText("To be deleted").first().waitFor({ timeout: 30_000 });
    await page.locator(id("TravelObject", "deleteObject")).click();
    await page.locator(".sapMMessageBox button", { hasText: "Delete" }).first().click();
    // back on the List Report: the row is gone
    await page.waitForFunction(`document.querySelectorAll('${rows}').length > 0 && ![...document.querySelectorAll('${rows}')].some((r) => r.textContent.includes('70009'))`, undefined, { timeout: 30_000 });
    // the breadcrumb of an Object Page leads back to the List Report
    await page.locator(rows).first().click();
    await page.locator(id("TravelObject", "crumbList")).click();
    await page.locator(id("TravelList", "go")).waitFor({ timeout: 30_000 });
  }, 120_000);
});
