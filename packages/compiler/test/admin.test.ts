/**
 * The administration apps of the launchpad (D138): the areas of an application come from the
 * services of the framework its code uses; the launchpad UI (and that of rapt dev) holds the
 * administration app, in English and French, and the tiles of the Administration space.
 */

import { describe, expect, it } from "vitest";
import { adminAreas, isAdministrator } from "@open-rap/model";
import { generateLaunchpadUi } from "../src/gen/launchpad/index.js";
import { ADMIN_TEXTS } from "../src/gen/launchpad/admin.js";

describe("the administration apps of the launchpad (D138)", () => {
  it("manage the services of the framework an application uses", () => {
    expect(adminAreas(undefined)).toEqual([]);
    expect(adminAreas({ numberRanges: true } as never)).toEqual([]);
    expect(adminAreas({ jobs: true, applicationLog: true, mail: true, notifications: true, events: true })).toEqual(["jobs", "logs", "mails", "notifications", "events"]);
  });

  it("are for the administrators", () => {
    expect(isAdministrator(["rapt_admin"])).toBe(true);
    expect(isAdministrator(["*"])).toBe(true);
    expect(isAdministrator(["travel_manager"])).toBe(false);
    expect(isAdministrator(["it_admin"], "it_admin")).toBe(true);
  });

  it("are generated with the launchpad, translated", () => {
    const files = generateLaunchpadUi({ title: "Launchpad", apps: [], groups: [], claims: [], roles: [] });
    const file = (p: string): string => files.find((f) => f.path === p)?.content ?? "";
    expect(file("admin/index.html")).toContain(`data-sap-ui-resource-roots='{"rapt.admin": "./"}'`);
    expect(file("admin/view/Admin.view.xml")).toMatch(/<Table id="jobsTable"[\s\S]*<Table id="logsTable"[\s\S]*<Table id="mailsTable"[\s\S]*<Table id="notificationTypesTable"[\s\S]*<Table id="eventsTable"/);
    expect(file("admin/controller/Admin.controller.js")).toContain(`"x-csrf-token": "Fetch"`);
    expect(file("admin/i18n/i18n_fr.properties")).toContain("adminJobs=Jobs d'application");
    expect(Object.keys(ADMIN_TEXTS).every((key) => file("admin/i18n/i18n.properties").includes(`${key}=`))).toBe(true);
    // the tiles of the Administration space
    expect(file("controller/Launchpad.controller.js")).toContain("_addAdministration(oConfig.admin, oConfig.users, oConfig.configurations)");
    expect(file("i18n/i18n_fr.properties")).toContain("adminMails=E-mails envoy\\u00E9s");
  });
});
