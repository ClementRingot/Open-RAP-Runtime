/**
 * D202: the instance feature control of a creation by association in a draft. The handler is asked
 * on the draft: __CreateByAssociationControl follows the children of the draft, a creation it
 * disables is refused in the draft (not only at the activation), and the activation applies what
 * the draft accepted. In the browser, Create of the child table is enabled accordingly.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, type Browser } from "./browser.js";
import { DRAFT_CHANGES, edit, generatedVariant, SERVICE, T1, variantChanges, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

type Result = { status: number; body: Record<string, unknown> };
type Changes = Record<string, string | ((content: string) => string)>;

async function call(t: TestApp, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<Result> {
  const response = await t.app.inject({ method, url: `${SERVICE}${url}`, headers: HEADERS, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}
const message = (r: Result): unknown => (r.body["error"] as Record<string, unknown> | undefined)?.["message"];
const creation = async (t: TestApp, url: string): Promise<unknown> => (await call(t, "GET", `${url}?$select=__CreateByAssociationControl`)).body["__CreateByAssociationControl"];

/** The configuration of the variant bcconfig, limited to one code. */
function oneRow(): Changes {
  const changes: Changes = variantChanges("bcconfig");
  const file = "zbp_rt_i_status_s.clas.locals_imp.abap";
  const replace = (c: string): string =>
    edit(c, [
      [
        "    SELECT SINGLE @abap_true FROM zrt_status WHERE status_code = 'Z' INTO @DATA(frozen).\n",
        "    READ ENTITIES OF zrt_i_status_s IN LOCAL MODE\n      ENTITY StatusAll BY \\_Status FIELDS ( StatusCode ) WITH CORRESPONDING #( keys )\n      RESULT DATA(codes).\n",
      ],
      ["WHEN frozen = abap_true THEN", "WHEN lines( codes ) > 0 THEN"],
      ["%action-Edit   = enabled", "%action-Edit   = if_abap_behv=>fc-o-enabled"],
    ]);
  const before = changes[file] as string | ((content: string) => string);
  changes[file] = typeof before === "string" ? replace(before) : (c: string) => replace(before(c));
  return changes;
}

describe("a business configuration of one row (D202)", () => {
  const browserType = chromium();
  const active = "StatusAll(SingletonID=1,IsActiveEntity=true)";
  const draft = "StatusAll(SingletonID=1,IsActiveEntity=false)";
  let t: TestApp;
  let browser: Browser | undefined;
  let base: string;

  beforeAll(async () => {
    const fixture = await generatedVariant(oneRow());
    t = await writableApp(Promise.resolve(fixture), { ui: { dir: path.join(fixture.dir, "ui"), resourcesFrom: RUNTIME_DIR } });
    if (browserType === undefined) return;
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
    browser = await browserType.launch();
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await t?.close();
  });

  it("refuses the second row in the draft, from the rows of the draft", async () => {
    expect((await call(t, "POST", `${active}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    expect(await creation(t, draft)).toEqual({ _Status: true });
    const first = await call(t, "POST", `${draft}/_Status`, { StatusCode: "A", Description: "Accepted" });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    // the draft has a row, the active instance none yet
    expect(await creation(t, draft)).toEqual({ _Status: false });
    expect(await creation(t, active)).toEqual({ _Status: true });
    const second = await call(t, "POST", `${draft}/_Status`, { StatusCode: "B", Description: "Second" });
    expect(second.status, JSON.stringify(second.body)).toBe(409);
    expect(message(second)).toBe("The creation of _Status is not possible for StatusAll(SingletonID=1,IsActiveEntity=false)");
    const rows = (await call(t, "GET", `${draft}/_Status`)).body["value"] as unknown[];
    expect(rows).toHaveLength(1);
    const activated = await call(t, "POST", `${draft}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(await creation(t, active)).toEqual({ _Status: false });
  });

  it("allows another row once the draft has deleted the first", async () => {
    expect((await call(t, "POST", `${active}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    expect(await creation(t, draft)).toEqual({ _Status: false });
    expect((await call(t, "DELETE", "Status(StatusCode='A',IsActiveEntity=false)")).status).toBe(204);
    expect(await creation(t, draft)).toEqual({ _Status: true });
    expect((await call(t, "POST", `${draft}/_Status`, { StatusCode: "B", Description: "Other" })).status).toBe(201);
    const activated = await call(t, "POST", `${draft}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect((await t.pglite.query("SELECT status_code FROM zrt_status")).rows).toEqual([{ status_code: "B" }]);
  });

  it.skipIf(browserType === undefined)("enables Create of the table from the rows of the draft", async () => {
    const page = await (browser as Browser).newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(`${base}/#/StatusAll(SingletonID=1,IsActiveEntity=true)`);
    const table = "table_ZRT_I_Status";
    await page.locator(id("StatusAllObject", "edit")).waitFor({ timeout: 60_000 });
    await page.locator(id("StatusAllObject", "edit")).click();
    const create = page.locator(id("StatusAllObject", `${table}_create`));
    await create.waitFor({ timeout: 10_000 });
    await expect.poll(() => create.isEnabled(), { timeout: 10_000 }).toBe(false);
    // the row deleted in the draft: Create without leaving the page
    await page.locator(`${id("StatusAllObject", table)} .sapMRb`).first().click();
    await page.locator(id("StatusAllObject", `${table}_delete`)).click();
    await expect.poll(() => create.isEnabled(), { timeout: 10_000 }).toBe(true);
    await create.click();
    const dialog = page.locator(".sapMDialog");
    await dialog.locator("input").first().waitFor({ timeout: 10_000 });
    await dialog.locator("input").first().fill("C");
    await dialog.locator("input").first().press("Tab");
    await dialog.locator("button", { hasText: "Create" }).first().click();
    await expect.poll(() => create.isEnabled(), { timeout: 10_000 }).toBe(false);
    await page.locator(id("StatusAllObject", "save")).click();
    await expect.poll(async () => (await t.pglite.query("SELECT status_code FROM zrt_status")).rows, { timeout: 10_000 }).toEqual([{ status_code: "C" }]);
  }, 120_000);
});

describe("a creation that an action of the draft forbids (D202)", () => {
  const active = `Travel(TravelUUID=${T1},IsActiveEntity=true)`;
  const draft = `Travel(TravelUUID=${T1},IsActiveEntity=false)`;
  const booking = { BookingID: "0009", CarrierID: "LH", ConnectionID: "0400", FlightDate: "2026-07-01", FlightPrice: "100.00", CurrencyCode: "EUR" };
  let t: TestApp;

  beforeAll(async () => {
    // the variant of round 3 (fixtures/variants.json): an accepted travel takes no more bookings
    const changes: Changes = { ...DRAFT_CHANGES };
    for (const [file, change] of Object.entries(variantChanges("featuresdraft"))) {
      const before = changes[file];
      changes[file] = typeof before === "function" && typeof change === "function" ? (c: string) => change(before(c)) : change;
    }
    t = await writableApp(generatedVariant(changes));
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it("activates the booking added before the travel was accepted in the draft, refuses one after", async () => {
    expect((await call(t, "POST", `${active}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    expect(await creation(t, draft)).toEqual({ _Booking: true });
    const added = await call(t, "POST", `${draft}/_Booking`, booking);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect((await call(t, "POST", `${draft}/${NS}.acceptTravel`, {})).status).toBe(200);
    expect(await creation(t, draft)).toEqual({ _Booking: false });
    const refused = await call(t, "POST", `${draft}/_Booking`, { ...booking, BookingID: "0010" });
    expect(refused.status).toBe(409);
    expect(message(refused)).toBe(`The creation of _Booking is not possible for ${draft}`);
    const activated = await call(t, "POST", `${draft}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect((await call(t, "GET", `${active}/_Booking?$filter=BookingID eq '0009'`)).body["value"]).toHaveLength(1);
  });

  it("creates a new draft with its bookings", async () => {
    const created = await call(t, "POST", "Travel", { IsActiveEntity: false, TravelID: "00000077", AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-03-01", EndDate: "2027-03-09", CurrencyCode: "EUR", _Booking: [booking] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const uuid = String(created.body["TravelUUID"]);
    const activated = await call(t, "POST", `Travel(TravelUUID=${uuid},IsActiveEntity=false)/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect((await call(t, "GET", `Travel(TravelUUID=${uuid},IsActiveEntity=true)/_Booking`)).body["value"]).toHaveLength(1);
  });
});
