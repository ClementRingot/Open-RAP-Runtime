/**
 * *Custom Business Configurations* in the launchpad (D168, step 2): the configurations of the
 * applications given to a user with RAPT_BC_BUSINESS_CONFIGURATIONS, those whose service the user
 * may call (the catalogs of its roles, D139), each with the route of its application.
 */

import { describe, expect, it } from "vitest";
import type { LaunchpadModel } from "@open-rap/model";
import { launchpadView } from "../src/launchpad/server.js";

const config: LaunchpadModel = {
  title: "Travel Agency",
  apps: [
    {
      id: "travel",
      title: "Travel",
      url: "http://travel:8080/",
      servicePaths: ["/sap/opu/odata4/travel/"],
      catalogs: { travel_config: ["ZRT_BC_TRAVEL_CONFIG"] },
      configurations: [
        { name: "ZRT_STATUS", title: "Travel Status Codes", description: "Travel status codes", group: "ZRT_TRAVEL", route: "StatusAll(SingletonID=1,IsActiveEntity=true)", catalogs: ["ZRT_BC_TRAVEL_CONFIG"] },
        { name: "ZRT_AGENCY", title: "Agencies", route: "Agency" },
      ],
    },
  ],
  groups: [],
  claims: [],
  roles: [],
};

const user = (roles: string[]) => ({ id: "alice", abapName: "ALICE", roles, authenticatedBy: "session" as const });
const names = (roles: string[], adminRole?: string): string[] | undefined =>
  launchpadView(config, user(roles), undefined, adminRole === undefined ? {} : { adminRole }).configurations?.items.map((i) => i.name);

describe("Custom Business Configurations (D168)", () => {
  it("lists the configurations of the applications, with their targets", () => {
    // the development user with every role
    expect(launchpadView(config, user(["*"]), undefined).configurations).toEqual({
      ui: "/ui/configurations/index.html",
      items: [
        { app: "travel", appTitle: "Travel", name: "ZRT_AGENCY", title: "Agencies", target: "/apps/travel/ui/index.html#Agency" },
        { app: "travel", appTitle: "Travel", name: "ZRT_STATUS", title: "Travel Status Codes", description: "Travel status codes", group: "ZRT_TRAVEL", target: "/apps/travel/ui/index.html#StatusAll(SingletonID=1,IsActiveEntity=true)" },
      ],
    });
  });

  it("lists only the configurations whose service the user may call", () => {
    // an administrator without the catalog of the service of the status codes cannot call it (D139)
    expect(names(["rapt_admin"])).toEqual(["ZRT_AGENCY"]);
    expect(names(["rapt_admin", "travel_config"])).toEqual(["ZRT_AGENCY", "ZRT_STATUS"]);
    const restricted: LaunchpadModel = { ...config, apps: [{ ...config.apps[0]!, catalogs: { travel_config: ["ZRT_BC_TRAVEL_CONFIG", "RAPT_BC_BUSINESS_CONFIGURATIONS"], other: ["RAPT_BC_BUSINESS_CONFIGURATIONS"] } }] };
    expect(launchpadView(restricted, user(["travel_config"]), undefined).configurations?.items.map((i) => i.name)).toEqual(["ZRT_AGENCY", "ZRT_STATUS"]);
    expect(launchpadView(restricted, user(["other"]), undefined).configurations?.items.map((i) => i.name)).toEqual(["ZRT_AGENCY"]);
  });

  it("is not given to the other users", () => {
    expect(names(["travel_config"])).toBeUndefined();
    expect(names(["rapt_admin"], "it_admin")).toBeUndefined();
  });
});
