/**
 * The bell of the shell bar in a browser (D137): the launchpad shows the number of the
 * notifications of the user not read; its popover lists them with the texts of the provider and
 * their actions; a notification closed is dismissed; one pressed is read and opens the application
 * of its intent with its parameters, whose shell bar has the bell too.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLaunchpad } from "../src/launchpad/server.js";
import { chromium, type Browser } from "./browser.js";
import { generatedVariant, testLaunchpad, writableApp, type TestApp } from "./helpers.js";
import { notificationsVariant } from "./variants.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));
const AUTH = { mode: "none" as const, user: "VICTOR", roles: ["travel_viewer"] };

let t: TestApp;
let launchpad: FastifyInstance;
let browser: Browser;
let base: string;

const TYPE = `INSERT INTO rapt_notification_type (id, type_key, type_version, templates, actions) VALUES (gen_random_uuid(), 'TravelAccepted', '1',
  '[{"Language":"en","TemplatePublic":"A travel","TemplateSensitive":"Travel {travel_id} accepted","TemplateGrouped":"Travels","Subtitle":"By {agency}"}]',
  '[{"ActionId":"Confirm","ActionText":"Confirm","GroupActionText":"Confirm all","Nature":"POSITIVE"},{"ActionId":"Fail","ActionText":"Fail","GroupActionText":"Fail all","Nature":"NEGATIVE"}]')`;

const notification = (id: string, travelId: string, minutes: number): string =>
  `INSERT INTO rapt_notification (id, notification_id, origin_id, type_key, type_version, priority, recipient, actor_display_text, properties, navigation_target_object, navigation_target_action, target_parameters, created_at)
   VALUES ('${id}', gen_random_uuid(), 'ZRT_TRAVEL_ACTIONS', 'TravelAccepted', '1', 'High', 'victor',  'Agency',
     '[{"Key":"travel_id","Value":"${travelId}","Type":"String"},{"Key":"agency","Value":"070001","Type":"String"}]',
     'Travel', 'manage', '[{"Key":"TravelID","Value":"${travelId}"}]', now() - interval '${minutes} minutes')`;

beforeAll(async () => {
  if (browserType === undefined) return;
  const fixture = generatedVariant(notificationsVariant());
  const dir = (await fixture).dir;
  t = await writableApp(fixture, { ui: { dir: path.join(dir, "ui"), resourcesFrom: RUNTIME_DIR }, auth: AUTH });
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  const { config, uiDir } = testLaunchpad(dir, `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}/`);
  expect(config.apps[0]?.notifications).toBe(true);
  launchpad = await createLaunchpad({ config, auth: AUTH, ui: { dir: uiDir, resourcesFrom: RUNTIME_DIR } });
  await launchpad.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(launchpad.server.address() as { port: number }).port}`;
  await t.pglite.query(TYPE);
  await t.pglite.query(notification("11111111-1111-4111-8111-111111111111", "00000001", 1));
  await t.pglite.query(notification("22222222-2222-4222-8222-222222222222", "00000002", 2));
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await launchpad?.close();
  await t?.close();
});

/** Presses the bell of a shell bar (its button with the icon sap-icon://bell). */
const pressBell = (shellBar: string): string => `(function () {
  var oShellBar = sap.ui.require("sap/ui/core/Element").getElementById("${shellBar}");
  var oBell = oShellBar.findAggregatedObjects(true, function (o) { return o.getIcon && o.getIcon() === "sap-icon://bell"; })[0];
  oBell.firePress();
})()`;

describe.skipIf(browserType === undefined)("the bell of the notifications in a browser", () => {
  it("lists the notifications of the user in the launchpad, dismisses one and opens the application of another", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/`);
    const shellBar = "container-launchpad---home--shellBar";
    await page.waitForFunction(`sap.ui.require("sap/ui/core/Element")?.getElementById("${shellBar}")?.getNotificationsNumber() === "2"`, undefined, { timeout: 60_000 });
    await page.evaluate(pressBell(shellBar));
    await page.locator("#notificationList .sapMNLI").nth(1).waitFor({ timeout: 30_000 });
    // the most recent first, with the texts and the actions of the provider
    const titles = await page.locator("#notificationList .sapMNLI .sapMNLITitleText").allTextContents();
    expect(titles).toEqual(["Travel 00000001 accepted", "Travel 00000002 accepted"]);
    // the actions of the provider, as buttons of the item (in its overflow menu)
    expect(await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("notificationList").getItems()[0].getButtons().map(function (b) { return b.getText() + ":" + b.getType(); })`)).toEqual(["Confirm:Accept", "Fail:Reject"]);
    // closed: dismissed
    await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("notificationList").getItems()[1].fireClose()`);
    await page.waitForFunction(`sap.ui.require("sap/ui/core/Element").getElementById("notificationList").getItems().length === 1`, undefined, { timeout: 30_000 });
    expect((await t.pglite.query("SELECT id FROM rapt_notification")).rows).toHaveLength(1);
    // pressed: read, then the application of its intent with its parameters
    await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("notificationList").getItems()[0].firePress()`);
    await page.waitForURL(/\/apps\/travel\/ui\/index\.html\?TravelID=00000001/, { timeout: 30_000 });
    expect((await t.pglite.query<{ is_read: boolean }>("SELECT is_read FROM rapt_notification")).rows).toEqual([{ is_read: true }]);
    // the shell bar of the application behind the launchpad has the bell too: nothing left to read
    const appShellBar = "container-rapt---appView--shellBar";
    await page.waitForFunction(`sap.ui.require("sap/ui/core/Element")?.getElementById("${appShellBar}")?.getShowNotifications() === true`, undefined, { timeout: 60_000 });
    expect(await page.evaluate(`sap.ui.require("sap/ui/core/Element").getElementById("${appShellBar}").getNotificationsNumber()`)).toBe("");
  }, 180_000);
});
