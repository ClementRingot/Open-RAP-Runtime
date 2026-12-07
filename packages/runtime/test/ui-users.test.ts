/**
 * Maintain Business Users in a browser (D142): a launchpad that is the identity provider shows the
 * tile to an administrator; the app lists the users, creates one (its temporary password shown
 * once) and locks it.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { FastifyInstance } from "fastify";
import { PGliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { IdentityProvider } from "../src/identity/provider.js";
import { IdentityStore } from "../src/identity/store.js";
import { createLaunchpad } from "../src/launchpad/server.js";
import { chromium, type Browser } from "./browser.js";
import { generatedFixture, testLaunchpad } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

let db: Database;
let store: IdentityStore;
let launchpad: FastifyInstance;
let browser: Browser;
let base: string;

beforeAll(async () => {
  if (browserType === undefined) return;
  db = createDatabase(new PGliteDialect({ pglite: await PGlite.create({ parsers: PGLITE_PARSERS }) }));
  store = new IdentityStore(db);
  await store.create("ada", "ada password 1", { name: "Ada", roles: ["rapt_admin"], mustChangePassword: false });
  await store.create("bob", "bob password 1", { name: "Bob", email: "bob@example.test", roles: ["travel_manager"] });
  const { config, uiDir } = testLaunchpad((await generatedFixture()).dir, "http://127.0.0.1:1/");
  const identity = new IdentityProvider({ store, publicUrl: "http://127.0.0.1/" });
  launchpad = await createLaunchpad({ config, auth: { mode: "none", user: "ada", roles: ["rapt_admin"] }, ui: { dir: uiDir, resourcesFrom: RUNTIME_DIR }, identity });
  await launchpad.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(launchpad.server.address() as { port: number }).port}`;
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await launchpad?.close();
  await db?.destroy();
});

describe.skipIf(browserType === undefined)("Maintain Business Users", () => {
  it("opens from its tile, creates a user with a temporary password, and locks it", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/`);
    const tabs = "#container-launchpad---home--spaces-head [role=tab]";
    await page.locator(tabs, { hasText: "Administration" }).first().waitFor({ timeout: 60_000 });
    await page.locator(tabs, { hasText: "Administration" }).first().click();
    const tile = "#container-launchpad---home--tile-admin-users";
    await page.locator(tile).waitFor({ timeout: 30_000 });
    expect(await page.locator(tile).textContent()).toContain("Maintain Business Users");
    await page.locator(tile).click();
    await page.waitForURL(/\/ui\/users\/index\.html$/, { timeout: 30_000 });

    const rows = "#container-users---main--usersTable tbody tr.sapMLIB";
    await page.waitForFunction(`document.querySelectorAll('${rows}').length === 2`, undefined, { timeout: 60_000 });
    expect(await page.locator(rows).nth(1).textContent()).toContain("travel_manager");
    // bob has a temporary password
    expect(await page.locator(rows).nth(1).textContent()).toContain("Temporary password");

    await page.locator("#container-users---main--createButton").click();
    await page.locator("#container-users---main--userId-inner").waitFor({ timeout: 30_000 });
    await page.locator("#container-users---main--userId-inner").fill("Cleo");
    await page.locator("#container-users---main--userName-inner").fill("Cleo Example");
    await page.locator("#container-users---main--userClaims").locator("textarea").fill("agency: 070001, 070002");
    await page.locator("#container-users---main--saveUser").click();
    await page.locator("#container-users---main--temporaryPassword-inner").waitFor({ timeout: 30_000 });
    const password = (await page.evaluate(`document.getElementById("container-users---main--temporaryPassword-inner").value`)) as string;
    expect(password).toMatch(/^[A-Za-z0-9]{16}$/);
    if (process.env["RAPT_SCREENSHOTS"] !== undefined) await page.screenshot({ path: path.join(process.env["RAPT_SCREENSHOTS"], "launchpad-users-password.png") });
    await page.locator("#container-users---main--closePassword").click();
    await page.waitForFunction(`document.querySelectorAll('${rows}').length === 3`, undefined, { timeout: 30_000 });
    const cleo = await store.get("cleo");
    expect(cleo).toMatchObject({ name: "Cleo Example", attributes: { agency: ["070001", "070002"] }, mustChangePassword: true });
    expect("user" in (await store.authenticate("cleo", password))).toBe(true);

    // lock cleo (third row, sorted by user name): its lock button
    await page.locator(rows).nth(2).locator("button").nth(2).click();
    await expect.poll(async () => (await store.get("cleo"))?.locked, { timeout: 30_000 }).toBe(true);
    await page.waitForFunction(`document.querySelectorAll('${rows}')[2].textContent.indexOf("Locked") >= 0`, undefined, { timeout: 30_000 });
  }, 180_000);
});
