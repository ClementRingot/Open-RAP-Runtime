/**
 * Launchpad notifications (D137): an action creates notifications with
 * /iwngw/cl_notification_api for its user; `$notifications` lists those of the user with the texts
 * of the provider class in the language of the reader (parameters of that language, or of the
 * provider), marks them as read, dismisses them and runs their actions (handle_action: the changes
 * are saved, the notification is deleted when the provider asks for it; a failed action changes
 * nothing). An unknown provider is /iwngw/cx_notification_api.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LaunchpadModel } from "@open-rap/model";
import { bundleOf, fillTemplate } from "../src/abap/notifications.js";
import { launchpadView } from "../src/launchpad/server.js";
import { generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";
import { notificationsVariant } from "./variants.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

let app: TestApp;

beforeAll(async () => {
  app = await writableApp(generatedVariant(notificationsVariant()));
}, 180_000);

afterAll(async () => {
  await app?.rap?.idle();
  await app?.close();
});

interface Listed {
  value: Array<{ id: string; title: string; description: string; priority: string; isRead: boolean; actor?: { name: string }; navigation?: { semanticObject: string; action: string; parameters: Record<string, string> }; actions: Array<{ key: string; nature: string; text: string }> }>;
  unread: number;
}

async function accept(id: string): Promise<{ uuid: string; messages: string }> {
  const created = await app.app.inject({
    method: "POST",
    url: `${SERVICE}Travel`,
    headers: JSON_HEADERS,
    payload: JSON.stringify({ TravelID: id, AgencyID: "070001", CustomerID: "000042", BeginDate: "2027-03-01", EndDate: "2027-03-10", BookingFee: "5.00", CurrencyCode: "EUR", Description: "Before" }),
  });
  expect(created.statusCode, created.body).toBe(201);
  const uuid = String((JSON.parse(created.body) as Record<string, unknown>)["TravelUUID"]);
  const accepted = await app.app.inject({ method: "POST", url: `${SERVICE}Travel(${uuid})/${NS}.acceptTravel`, headers: JSON_HEADERS, payload: "{}" });
  expect(accepted.statusCode, accepted.body).toBe(200);
  return { uuid, messages: String(accepted.headers["sap-messages"] ?? "") };
}

async function list(language = "en"): Promise<Listed> {
  const response = await app.app.inject({ method: "GET", url: `${SERVICE}$notifications`, headers: { accept: "application/json", "accept-language": language } });
  expect(response.statusCode, response.body).toBe(200);
  return JSON.parse(response.body) as Listed;
}

async function post(body: object): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.app.inject({ method: "POST", url: `${SERVICE}$notifications`, headers: { "content-type": "application/json", accept: "application/json" }, payload: JSON.stringify(body) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

async function description(uuid: string): Promise<unknown> {
  const read = await app.app.inject({ method: "GET", url: `${SERVICE}Travel(${uuid})?$select=Description`, headers: JSON_HEADERS });
  return (JSON.parse(read.body) as Record<string, unknown>)["Description"];
}

describe("launchpad notifications (D137)", () => {
  let uuid = "";

  it("are created by /iwngw/cl_notification_api for their recipients, with the texts of the provider", async () => {
    const accepted = await accept("00000480");
    uuid = accepted.uuid;
    expect(accepted.messages).toMatch(/the notification provider ZRT_NOTHING is not registered/);
    // a notification of another user is not listed
    await app.pglite.query(`INSERT INTO rapt_notification (id, provider_id, notification_id, type_key, recipient) VALUES (gen_random_uuid(), 'ZRT_TRAVEL', '01', 'TravelReminder', 'SOMEONE')`);
    const listed = await list();
    expect(listed.unread).toBe(2);
    const reminder = listed.value.find((n) => n.title.startsWith("Reminder"));
    // created without parameters: those of get_notification_parameters
    expect(reminder?.title).toBe("Reminder for the provider");
    expect(reminder?.actions).toEqual([]);
    const travel = listed.value.find((n) => n.title.startsWith("Travel"));
    expect(travel).toMatchObject({
      title: "Travel 00000480 accepted",
      description: "By 070001",
      priority: "HIGH",
      isRead: false,
      actor: { name: "Agency" },
      navigation: { semanticObject: "Travel", action: "manage", parameters: { TravelID: "00000480" } },
      actions: [
        { key: "Confirm", nature: "POSITIVE", text: "Confirm" },
        { key: "Fail", nature: "NEGATIVE", text: "Fail" },
      ],
    });
  });

  it("are read in the language of the reader", async () => {
    const listed = await list("fr");
    const travel = listed.value.find((n) => n.title.startsWith("Voyage"));
    expect(travel?.title).toBe("Voyage No 00000480 accepté");
    expect(travel?.actions.map((a) => a.text)).toEqual(["Confirmer", "Échouer"]);
  });

  it("are marked as read and dismissed", async () => {
    const reminder = (await list()).value.find((n) => n.title.startsWith("Reminder"));
    expect((await post({ operation: "read", id: reminder?.id })).status).toBe(204);
    const listed = await list();
    expect(listed.unread).toBe(1);
    expect(listed.value.find((n) => n.id === reminder?.id)?.isRead).toBe(true);
    expect((await post({ operation: "unknown" })).status).toBe(400);
    expect((await post({ operation: "dismiss" })).status).toBe(400);
  });

  it("run the actions of their provider: a failed one changes nothing", async () => {
    const travel = (await list()).value.find((n) => n.title.startsWith("Travel"));
    const failed = await post({ operation: "action", id: travel?.id, action: "Fail" });
    expect(failed).toEqual({ status: 200, body: { success: false, message: "The travel cannot fail" } });
    expect(await description(uuid)).toBe("Before");
    const done = await post({ operation: "action", id: travel?.id, action: "Confirm" });
    expect(done).toEqual({ status: 200, body: { success: true, message: "Travel confirmed" } });
    expect(await description(uuid)).toBe("Confirmed");
    // deleted on return, and the reminder by delete_notifications
    const listed = await list();
    expect(listed.value).toEqual([]);
    expect(listed.unread).toBe(0);
    expect((await post({ operation: "action", id: travel?.id, action: "Confirm" })).status).toBe(404);
  });

  it("are dismissed by their recipient only", async () => {
    await accept("00000481");
    const listed = await list();
    expect(listed.value).toHaveLength(2);
    for (const n of listed.value) {
      expect((await post({ operation: "dismiss", id: n.id })).status).toBe(204);
    }
    expect((await post({ operation: "dismiss", id: listed.value[0]?.id })).status).toBe(404);
    expect((await list()).value).toEqual([]);
    const { rows } = await app.pglite.query<{ recipient: string }>("SELECT recipient FROM rapt_notification");
    expect(rows).toEqual([{ recipient: "SOMEONE" }]);
  });
});

describe("the texts of launchpad notifications (D137)", () => {
  it("fill the placeholders with the parameters of the language", () => {
    const parameters = [{ name: "id", value: "42", type: "Edm.String", sensitive: false }];
    expect(fillTemplate("Travel {id} by {who}", parameters)).toBe("Travel 42 by {who}");
    const bundles = [
      { language: "", parameters: [{ name: "x", value: "any", type: "", sensitive: false }] },
      { language: "F", parameters },
    ];
    expect(bundleOf(bundles, "F")).toBe(parameters);
    expect(bundleOf(bundles, "D")?.[0]?.value).toBe("any");
    expect(bundleOf([], "E")).toBeUndefined();
  });

  it("are read by the launchpad from the applications of the user that have notifications", () => {
    const tile = (app: string, roles: string[]) => ({ id: app, title: app, app, target: `/apps/${app}/ui/index.html`, external: false, roles });
    const config: LaunchpadModel = {
      title: "Launchpad",
      apps: [
        { id: "travel", title: "Travel", url: "http://travel/", servicePaths: ["/sap/opu/odata4/travel/"], notifications: true },
        { id: "admin", title: "Admin", url: "http://admin/", servicePaths: ["/sap/opu/odata4/admin/"], notifications: true },
        { id: "plain", title: "Plain", url: "http://plain/", servicePaths: ["/sap/opu/odata4/plain/"] },
      ],
      groups: [{ title: "Apps", tiles: [tile("travel", []), tile("admin", ["admin"]), tile("plain", [])] }],
    } as LaunchpadModel;
    const view = launchpadView(config, { id: "alice", roles: [] } as never, undefined);
    expect(view.notifications).toEqual(["/sap/opu/odata4/travel/$notifications"]);
  });
});
