/**
 * D210: a drop-down list in edit mode (a value help with fixed values) shows the values as the
 * field shows them in display mode, following its text arrangement, on a variant of the Travel
 * fixture: the agency is a code with a name.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id, ROWS, type Browser } from "./browser.js";
import { generatedVariant, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

// Region is the first text column: the text element of the value says which one describes it
const AGENCY_VH = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Agency'
@ObjectModel.resultSet.sizeCategory: #XS
define view entity ZRT_I_AgencyVH as select distinct from zrt_travel
{
      @ObjectModel.text.element: ['AgencyName']
  key agency_id as AgencyID,
      cast( 'Europe' as abap.char(10) ) as Region,
      @Semantics.text: true
      cast( concat_with_space( 'Agency', agency_id, 1 ) as abap.char(40) ) as AgencyName
}
`;

const HELP = "@Consumption.valueHelpDefinition: [{ entity: { name: 'ZRT_I_AgencyVH', element: 'AgencyID' } }]";

/** The Travel fixture whose agency has a fixed value list, and a text with this arrangement ("": no text). */
const variant = (arrangement: string) =>
  generatedVariant({
    "zrt_i_agencyvh.ddls.asddls": AGENCY_VH,
    "zrt_r_travel.ddls.asddls": (c) =>
      c
        .replace("composition [0..*] of ZRT_R_Booking as _Booking", "composition [0..*] of ZRT_R_Booking as _Booking\n  association [0..1] to ZRT_I_AgencyVH as _Agency on _Agency.AgencyID = $projection.AgencyID")
        .replace(/_Booking\s*\}/, "_Booking,\n      _Agency\n}"),
    "zrt_c_travel.ddls.asddls": (c) =>
      c.replace(
        "      AgencyID,",
        arrangement === ""
          ? `      ${HELP}\n      AgencyID,`
          : `      ${HELP}\n      @ObjectModel.text.element: ['AgencyName']\n      @UI.textArrangement: ${arrangement}\n      AgencyID,\n      _Agency.AgencyName as AgencyName,`,
      ),
  });

/** The drop-down list of the agency in the object page. */
async function dropDown(arrangement: string): Promise<string> {
  const view = readFileSync(path.join((await variant(arrangement)).dir, "ui/view/TravelObject.view.xml"), "utf8");
  return /selectedKey="\{AgencyID\}"[\s\S]*?<\/ComboBox>/.exec(view)?.[0] ?? "";
}

describe("items of a drop-down list (D210)", () => {
  it("follow the text arrangement of the field", async () => {
    const item = async (arrangement: string): Promise<string | undefined> => /<core:ListItem [^>]*>/.exec(await dropDown(arrangement))?.[0];
    expect(await item("")).toBe('<core:ListItem key="{AgencyID}" text="{AgencyID}" additionalText="{AgencyName}"/>');
    expect(await item("#TEXT_SEPARATE")).toBe('<core:ListItem key="{AgencyID}" text="{AgencyID}" additionalText="{AgencyName}"/>');
    expect(await item("#TEXT_ONLY")).toBe('<core:ListItem key="{AgencyID}" text="{= ${AgencyName} ? ${AgencyName} : ${AgencyID} }"/>');
    expect(await item("#TEXT_FIRST")).toContain("${AgencyName} + ' (' + ${AgencyID} + ')'");
    expect(await item("#TEXT_LAST")).toContain("${AgencyID} + ' (' + ${AgencyName} + ')'");
  }, 120_000);
});

describe.skipIf(browserType === undefined)("a drop-down list in edit mode (D210)", () => {
  let t: TestApp;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    if (browserType === undefined) return;
    const fixture = variant("#TEXT_ONLY");
    t = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR } });
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
    browser = await browserType.launch();
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await t?.close();
  });

  it("shows the names, saves the code and refuses a text that is not in the list", async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(`${base}/`);
    await page.locator(ROWS, { hasText: "Agency 070001" }).first().waitFor({ timeout: 60_000 });
    await page.locator(ROWS, { hasText: "Agency 070001" }).first().click();
    const edit = page.locator(id("TravelObject", "edit"));
    await edit.waitFor({ timeout: 30_000 });
    await edit.click();
    const field = id("TravelObject", "field_Travel_AgencyID");
    const input = page.locator(`${field}-inner`);
    const shown = (): Promise<unknown> => page.evaluate(`document.querySelector(${JSON.stringify(`${field}-inner`)}).value`);
    await input.waitFor({ timeout: 30_000 });
    await expect.poll(shown, { timeout: 30_000 }).toBe("Agency 070001");

    // a text that is none of the values
    await input.fill("Nowhere");
    await input.press("Tab");
    await expect.poll(() => page.locator(`${field}.sapMInputBaseError, ${field} .sapMInputBaseContentWrapperError`).count()).toBeGreaterThan(0);

    await page.locator(`${field}-arrow`).click();
    const items = await page.locator(".sapMPopover li:visible").allTextContents();
    expect(items).toEqual(["Agency 070001", "Agency 070002", "Agency 070003"]);
    await page.locator(".sapMPopover li:visible", { hasText: "Agency 070002" }).first().click();
    await expect.poll(shown).toBe("Agency 070002");
    await expect.poll(() => page.locator(`${field} .sapMInputBaseContentWrapperError`).count()).toBe(0);
    await page.locator(id("TravelObject", "save")).click();
    await expect
      .poll(async () => ((await (await fetch(`${base}/sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001/Travel?$filter=AgencyID eq '070001'&$count=true`)).json()) as { "@odata.count"?: number })["@odata.count"], { timeout: 30_000 })
      .toBe(0);
  }, 120_000);
});
