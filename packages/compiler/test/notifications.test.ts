/**
 * Launchpad notifications (D137): a project whose code calls the destination SAP_Notifications
 * (the notification service of SAP Build Work Zone) gets the tables of the service the application
 * serves, an optional destination in .env.example and the bell of the shell bar.
 */

import { afterEach, describe, expect, it } from "vitest";
import { destinationLines, findDestinations } from "../src/gen/app/index.js";
import { generateSql } from "../src/gen/sql.js";
import { generateUi } from "../src/gen/ui/index.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const PUBLISHER = `CLASS zcl_rt_notif DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    CLASS-METHODS publish IMPORTING body TYPE string RAISING cx_http_dest_provider_error cx_web_http_client_error.
ENDCLASS.

CLASS zcl_rt_notif IMPLEMENTATION.
  METHOD publish.
    DATA(client) = cl_web_http_client_manager=>create_by_http_destination(
                     cl_http_destination_provider=>create_by_cloud_destination( i_name       = 'SAP_Notifications'
                                                                                i_authn_mode = if_a4c_cp_service=>service_specific ) ).
    client->get_http_request( )->set_uri_path( '/Notification.svc/Notifications' ).
    client->get_http_request( )->set_text( body ).
    client->execute( if_web_http_client=>post ).
  ENDMETHOD.
ENDCLASS.
`;

function project(changes: Parameters<typeof fixtureVariant>[0]) {
  const variant = fixtureVariant(changes);
  cleanups.push(variant.cleanup);
  const loaded = loadProject(variant.dir);
  return { loaded, ...buildModel(loaded) };
}

describe("launchpad notifications (D137)", () => {
  it("are served by the application when the code calls the destination SAP_Notifications", () => {
    const { loaded, model, diagnostics } = project({ "zcl_rt_notif.clas.abap": PUBLISHER });
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    expect(model?.services?.notifications).toBe(true);
    const schema = generateSql(model!).schema;
    expect(schema).toContain(`CREATE TABLE IF NOT EXISTS "rapt_notification_type"`);
    expect(schema).toContain(`CREATE TABLE IF NOT EXISTS "rapt_notification"`);
    // the destination is optional: commented in .env.example
    const destinations = findDestinations(loaded.files.filter((f) => f.extension.endsWith("abap")));
    expect(destinations).toContain("SAP_Notifications");
    expect(destinationLines(destinations)).toMatch(/^# DESTINATION_SAP_NOTIFICATIONS_URL=$/m);
    // the bell of the shell bar in the generated UI
    const ui = generateUi(model!);
    expect(ui.find((f) => f.path === "controller/notifications.js")?.content).toMatch(/NotificationListItem/);
    expect(ui.find((f) => f.path === "controller/App.controller.js")?.content).toMatch(/notifications\.attach/);
  });

  it("are not served without the destination", () => {
    const { model } = project({});
    expect(model?.services?.notifications).toBeUndefined();
    expect(generateSql(model!).schema).not.toContain("rapt_notification");
  });
});
