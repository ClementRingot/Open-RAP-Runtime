/**
 * Launchpad notifications (D137): the ABAP code publishes notification types and notifications to
 * the notification service of SAP Build Work Zone with the HTTP client, through the destination
 * `SAP_Notifications`; without URL, the application serves it. `$notifications` lists those of the
 * user with the texts of their type in the language of the reader, marks them as read, dismisses
 * them and runs their actions as Work Zone does: POST to `<destination of the OriginId>/<NOTIF_SERVICEPATH>/ExecuteAction`.
 */

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LaunchpadModel } from "@open-rap/model";
import { fillTemplate, propertiesOf } from "../src/abap/notifications.js";
import { launchpadView } from "../src/launchpad/server.js";
import { generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";
import { notificationsVariant } from "./variants.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true", "if-match": "*" };

let app: TestApp;
let server: Server;
const executed: unknown[] = [];

beforeAll(async () => {
  // the application of the actions: the destination ZRT_TRAVEL_ACTIONS, at /notif
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      if (req.method !== "POST" || req.url !== "/notif/ExecuteAction") {
        res.writeHead(404).end();
        return;
      }
      const action = JSON.parse(body) as { NotificationId: string; ActionId: string };
      executed.push(action);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(action.ActionId === "Confirm" ? { Success: true, MessageText: "Travel confirmed", DeleteOnReturn: "true" } : { Success: false, MessageText: "The travel cannot fail" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env["DESTINATION_ZRT_TRAVEL_ACTIONS_URL"] = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env["DESTINATION_ZRT_TRAVEL_ACTIONS_NOTIF_SERVICEPATH"] = "/notif";
  app = await writableApp(generatedVariant(notificationsVariant()));
}, 180_000);

afterAll(async () => {
  delete process.env["DESTINATION_ZRT_TRAVEL_ACTIONS_URL"];
  delete process.env["DESTINATION_ZRT_TRAVEL_ACTIONS_NOTIF_SERVICEPATH"];
  await app?.rap?.idle();
  await app?.close();
  await new Promise((resolve) => server?.close(resolve));
});

interface Listed {
  value: Array<{ id: string; title: string; subtitle: string; priority: string; isRead: boolean; actor?: { name: string }; navigation?: { semanticObject: string; action: string; parameters: Record<string, string> }; actions: Array<{ key: string; nature: string; text: string }> }>;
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

describe("launchpad notifications (D137)", () => {
  it("are published by the ABAP code to the notification service of SAP Build Work Zone, served by the application", async () => {
    const { messages } = await accept("00000480");
    // the notification: 201; one of an unknown type: 400 and the error of the service
    expect(messages).toContain("201; 400");
    expect(messages).toContain("no notification type Unknown 1");
    const { rows: types } = await app.pglite.query<{ type_key: string }>("SELECT type_key FROM rapt_notification_type ORDER BY type_key");
    expect(types.map((t) => t.type_key)).toEqual(["TravelAccepted", "TravelReminder"]);
    // a notification of another user is not listed
    await app.pglite.query(`INSERT INTO rapt_notification (id, notification_id, type_key, type_version, recipient) VALUES (gen_random_uuid(), gen_random_uuid(), 'TravelReminder', '1', 'someone@example.com')`);
    const listed = await list();
    expect(listed.unread).toBe(2);
    const reminder = listed.value.find((n) => n.title.startsWith("Reminder"));
    // a placeholder without property stays as written
    expect(reminder).toMatchObject({ title: "Reminder for {travel_id}", subtitle: "Reminder", priority: "LOW", actions: [] });
    const travel = listed.value.find((n) => n.title.startsWith("Travel"));
    expect(travel).toMatchObject({
      title: "Travel 00000480 accepted",
      subtitle: "By 070001",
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

  it("are read in the language of the reader (a Mustache template, the properties of that language)", async () => {
    const listed = await list("fr-FR");
    const travel = listed.value.find((n) => n.title.startsWith("Voyage"));
    expect(travel?.title).toBe("Voyage No 00000480 accepté");
    expect(travel?.subtitle).toBe("Par 070001");
    expect(travel?.actions.map((a) => a.text)).toEqual(["Confirmer", "Échouer"]);
    // no French template: the English one
    expect(listed.value.some((n) => n.title === "Reminder for {travel_id}")).toBe(true);
  });

  it("are marked as read and dismissed", async () => {
    const reminder = (await list()).value.find((n) => n.title.startsWith("Reminder"));
    expect((await post({ operation: "read", id: reminder?.id })).status).toBe(204);
    const listed = await list();
    expect(listed.unread).toBe(1);
    expect(listed.value.find((n) => n.id === reminder?.id)?.isRead).toBe(true);
    expect((await post({ operation: "dismiss", id: reminder?.id })).status).toBe(204);
    expect((await post({ operation: "unknown" })).status).toBe(400);
    expect((await post({ operation: "dismiss" })).status).toBe(400);
  });

  it("run their actions at the destination of their origin, as SAP Build Work Zone does", async () => {
    const travel = (await list()).value.find((n) => n.title.startsWith("Travel"));
    const failed = await post({ operation: "action", id: travel?.id, action: "Fail" });
    expect(failed).toEqual({ status: 200, body: { success: false, message: "The travel cannot fail" } });
    expect((await list()).value.find((n) => n.id === travel?.id)?.isRead).toBe(false);
    const done = await post({ operation: "action", id: travel?.id, action: "Confirm" });
    expect(done).toEqual({ status: 200, body: { success: true, message: "Travel confirmed" } });
    expect(executed).toEqual([
      { NotificationId: expect.stringMatching(/^[0-9a-f-]{36}$/), ActionId: "Fail" },
      { NotificationId: expect.stringMatching(/^[0-9a-f-]{36}$/), ActionId: "Confirm" },
    ]);
    // deleted on return
    expect((await list()).value).toEqual([]);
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
    expect(rows).toEqual([{ recipient: "someone@example.com" }]);
  });
});

describe("the texts of launchpad notifications (D137)", () => {
  it("fill the placeholders with the properties of the language", () => {
    const properties = [
      { Key: "id", Value: "42", Type: "String" },
      { Key: "id", Language: "fr", Value: "No 42", Type: "String" },
      { Key: "who", Language: "de", Value: "Wer", Type: "String" },
    ];
    expect(fillTemplate("Travel {id} by {who} {other}", propertiesOf(properties, "en"))).toBe("Travel 42 by Wer {other}");
    expect(fillTemplate("Voyage {{ id }}", propertiesOf(properties, "fr"), true)).toBe("Voyage No 42");
    expect(fillTemplate("Voyage {id}", propertiesOf(properties, "fr"), true)).toBe("Voyage {id}");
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

describe("the administration of launchpad notifications (D138)", () => {
  const admin = async (method: "GET" | "POST", body?: object): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await app.app.inject({ method, url: `${SERVICE}$admin/notifications`, headers: { "content-type": "application/json", accept: "application/json" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
    return { status: response.statusCode, body: JSON.parse(response.body) as Record<string, unknown> };
  };

  it("lists the notification types and the notifications of every user, and deletes them", async () => {
    await accept("00000486");
    const { status, body } = await admin("GET");
    expect(status).toBe(200);
    const types = body["types"] as Array<{ id: string; key: string; languages: string; actions: string }>;
    expect(types.map((t) => t.key)).toContain("TravelAccepted");
    expect(types.find((t) => t.key === "TravelAccepted")).toMatchObject({ languages: "EN, FR", actions: "Confirm, Fail" });
    const notifications = body["value"] as Array<{ id: string; recipient: string }>;
    expect(notifications.length).toBeGreaterThan(0);
    const first = notifications[0] as { id: string };
    expect((await admin("POST", { operation: "delete", id: String(first.id) })).status).toBe(200);
    expect((await admin("POST", { operation: "delete", id: String(first.id) })).status).toBe(404);
    const type = types.find((t) => t.key === "TravelAccepted") as { id: string };
    expect((await admin("POST", { operation: "deleteType", id: String(type.id) })).status).toBe(200);
    expect(((await admin("GET")).body["types"] as Array<{ key: string }>).map((t) => t.key)).not.toContain("TravelAccepted");
  });
});
