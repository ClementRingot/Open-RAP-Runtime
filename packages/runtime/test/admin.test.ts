/**
 * The administration of the applications (D138): `<service path>$admin/<area>`, for the users with
 * the role of the administrators (`rapt_admin`, `ADMIN_ROLE`): the areas of an application are the
 * services of the framework its code uses; here the application logs (cl_bali_log) of the
 * utilities variant. The launchpad gives the administration apps to the administrators only. The
 * other areas are tested with their services: jobs.test.ts, mail-templates.test.ts,
 * notifications.test.ts and events.test.ts.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Kysely } from "kysely";
import type { LaunchpadModel } from "@open-rap/model";
import { Administration } from "../src/admin.js";
import { launchpadView } from "../src/launchpad/server.js";
import { generatedVariant, SERVICE, T1, writableApp, type TestApp } from "./helpers.js";
import { utilitiesVariant } from "./utilities/variant.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

let app: TestApp;

beforeAll(async () => {
  app = await writableApp(generatedVariant(utilitiesVariant({ ZRT_TRAVEL: { "01": { from: "1000", to: "1002" } } })));
}, 180_000);
afterAll(async () => app?.close());

async function admin(path: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.app.inject({ method: "GET", url: `${SERVICE}$admin${path}`, headers: { accept: "application/json" } });
  return { status: response.statusCode, body: JSON.parse(response.body) as Record<string, unknown> };
}

describe("the administration of an application (D138)", () => {
  it("has the areas of the services its code uses", async () => {
    expect(await admin("")).toEqual({ status: 200, body: { areas: ["logs"] } });
    expect((await admin("/jobs")).status).toBe(404);
  });

  it("lists the application logs, with their number of messages and highest severity, and their messages", async () => {
    const written = await app.app.inject({ method: "POST", url: `${SERVICE}Travel(${T1})/${NS}.writeLog`, headers: JSON_HEADERS, payload: "{}" });
    expect(written.statusCode, written.body).toBe(200);
    const logs = (await admin("/logs")).body["value"] as Array<Record<string, unknown>>;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ object: "ZRT_LOG", subobject: "ACTIONS", items: 3, severity: "E" });
    const items = await admin(`/logs/${String(logs[0]?.["handle"])}`);
    expect(items.status).toBe(200);
    expect((items.body["value"] as Array<{ severity: string }>).map((i) => i.severity)).toEqual(["I", "W", "E"]);
    expect((await admin("/logs/NOTHING")).status).toBe(404);
    // a malformed path or body: 400, never 500
    expect((await admin("/logs/%E0%A4%A")).status).toBe(400);
    const nothing = await app.app.inject({ method: "POST", url: `${SERVICE}$admin/logs`, headers: JSON_HEADERS, payload: "null" });
    expect(nothing.statusCode).toBeLessThan(500);
  });

  it("is for the administrators only", async () => {
    const administration = new Administration(app.db as unknown as Kysely<unknown>, app.rap, "rapt_admin");
    const user = (roles: string[]) => ({ id: "u", abapName: "U", roles, authenticatedBy: "bearer" as const });
    expect((await administration.handle(user(["travel_manager"]), "en", "GET", "/logs", {})).status).toBe(403);
    expect((await administration.handle(user(["rapt_admin"]), "en", "GET", "/logs", {})).status).toBe(200);
    expect((await administration.handle(user(["rapt_admin"]), "en", "POST", "/logs", {})).status).toBe(405);
  });
});

describe("the administration apps of the launchpad (D138)", () => {
  const config = {
    title: "Launchpad",
    apps: [
      { id: "travel", title: "Travel", url: "http://travel/", servicePaths: ["/sap/opu/odata4/travel/"], admin: ["jobs", "mails"] },
      { id: "plain", title: "Plain", url: "http://plain/", servicePaths: ["/sap/opu/odata4/plain/"] },
    ],
    groups: [],
    claims: [],
    roles: [],
  } as LaunchpadModel;
  const user = (roles: string[]) => ({ id: "alice", abapName: "ALICE", roles, authenticatedBy: "session" as const });

  it("are given to the administrators, with every application that has something to administer", () => {
    expect(launchpadView(config, user(["rapt_admin"]), undefined).admin).toEqual({
      ui: "/ui/admin/index.html",
      apps: [{ id: "travel", title: "Travel", source: "/sap/opu/odata4/travel/$admin", areas: ["jobs", "mails"] }],
    });
    expect(launchpadView(config, user(["*"]), undefined).admin).toBeDefined();
  });

  it("are given by the business catalogs of the roles of the user (D139): an area each, and the tiles of its catalogs", () => {
    const tile = { id: "jobs-report", title: "Job report", target: "/apps/travel/ui/index.html", external: false, roles: [], catalogs: ["RAPT_BC_APPLICATION_JOBS"] };
    const withCatalogs = { ...config, apps: [{ ...config.apps[0]!, catalogs: { job_admin: ["RAPT_BC_APPLICATION_JOBS"] } }, config.apps[1]!], groups: [{ title: "Reports", tiles: [tile] }] } as LaunchpadModel;
    const view = launchpadView(withCatalogs, user(["job_admin"]), undefined);
    expect(view.admin?.apps).toEqual([{ id: "travel", title: "Travel", source: "/sap/opu/odata4/travel/$admin", areas: ["jobs"] }]);
    expect(view.groups.flatMap((g) => g.tiles.map((t) => t.id))).toEqual(["jobs-report"]);
    // the tiles do not give their catalogs to the browser
    expect(view.groups[0]?.tiles[0]).not.toHaveProperty("catalogs");
    expect(launchpadView(withCatalogs, user(["travel_manager"]), undefined).groups).toEqual([]);
  });

  it("are not given to the other users", () => {
    expect(launchpadView(config, user(["travel_manager"]), undefined).admin).toBeUndefined();
    expect(launchpadView(config, user(["rapt_admin"]), undefined, { adminRole: "it_admin" }).admin).toBeUndefined();
    expect(launchpadView(config, user(["it_admin"]), undefined, { adminRole: "it_admin", adminUi: "/home/admin/index.html" }).admin?.ui).toBe("/home/admin/index.html");
  });
});
