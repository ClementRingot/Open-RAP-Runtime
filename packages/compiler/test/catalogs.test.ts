/**
 * Business catalogs (D139): the IAM apps (services, authorizations), the business catalogs (IAM
 * apps) and the catalogs of the roles in rapt/authorizations.json, with their diagnostics; the
 * tiles of launchpad.json assigned to catalogs (by default, those of the IAM apps of the service of
 * their application); the launchpad view of a user by its catalogs.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { administeredAreas, serviceCatalogs, tileVisible, userCatalogs, withCatalogAuthorizations } from "@open-rap/model";
import { Diagnostics } from "../src/diagnostics.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { resolveLaunchpad } from "../src/launchpad/config.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const AUTHORIZATIONS = {
  apps: {
    ZRT_TRAVEL_MANAGE: { services: ["ZRT_UI_TRAVEL_O4"], authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["01", "02", "03"], ZAGENCY: ["*"] } }] },
    ZRT_TRAVEL_OTHER: { services: ["ZRT_UI_NOTHING_O4"], authorizations: [] },
  },
  catalogs: {
    ZRT_BC_TRAVEL: { apps: ["ZRT_TRAVEL_MANAGE"] },
    ZRT_BC_BROKEN: { apps: ["ZRT_NO_APP"] },
  },
  roles: {
    travel_manager: { catalogs: ["ZRT_BC_TRAVEL"] },
    job_admin: { catalogs: ["RAPT_BC_APPLICATION_JOBS"] },
    unknown: { catalogs: ["ZRT_BC_NOTHING"] },
  },
};

function build(authorizations: unknown) {
  const variant = fixtureVariant({ "../rapt/authorizations.json": JSON.stringify(authorizations) });
  cleanups.push(variant.cleanup);
  return { dir: variant.dir, ...buildModel(loadProject(variant.dir)) };
}

describe("business catalogs in rapt/authorizations.json (D139)", () => {
  it("give the roles the authorizations of the IAM apps of their catalogs", () => {
    const { model, diagnostics } = build(AUTHORIZATIONS);
    const codes = diagnostics.items.map((d) => `${d.severity} ${d.code}`);
    expect(codes).toContain("warning AUTH007"); // a service that is not the project's
    expect(codes).toContain("error AUTH006"); // a catalog with an unknown IAM app
    expect(codes).toContain("error AUTH005"); // a role with an unknown catalog
    expect(diagnostics.items.find((d) => d.code === "AUTH005")?.file).toBe("rapt/authorizations.json");
    const manager = model?.authorizations?.roles.find((r) => r.name === "travel_manager");
    expect(manager).toEqual({ name: "travel_manager", catalogs: ["ZRT_BC_TRAVEL"], authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["01", "02", "03"], ZAGENCY: ["*"] } }] });
    // a catalog of the administration apps is known
    expect(model?.authorizations?.roles.find((r) => r.name === "job_admin")?.catalogs).toEqual(["RAPT_BC_APPLICATION_JOBS"]);
  });

  it("are not required: the roles keep their own authorizations", () => {
    const { model, diagnostics } = build({ roles: { travel_viewer: { authorizations: [{ object: "ZAO_TRAVL", fields: { ACTVT: ["03"] } }] } } });
    expect(diagnostics.items.filter((d) => d.code.startsWith("AUTH"))).toEqual([]);
    expect(model?.authorizations?.apps).toBeUndefined();
  });

  it("are the access to a service, the tiles and the administration of a user", () => {
    const apps = [{ name: "A", services: ["ZRT_UI_TRAVEL_O4"], authorizations: [{ object: "O", fields: { F: ["1"] } }] }];
    const catalogs = [{ name: "BC_A", apps: ["A"] }];
    expect(withCatalogAuthorizations([{ name: "r", catalogs: ["BC_A"], authorizations: [{ object: "O", fields: { F: ["1"] } }] }], apps, catalogs)[0]?.authorizations).toHaveLength(1);
    expect(serviceCatalogs({ apps, catalogs }, ["ZRT_UI_TRAVEL_O4"])).toEqual(["BC_A"]);
    expect(serviceCatalogs({ apps, catalogs }, ["OTHER"])).toBeUndefined();
    expect(userCatalogs(["r", "x"], { r: ["BC_A"] }, "rapt_admin")).toEqual(["BC_A"]);
    expect(userCatalogs(["rapt_admin"], {}, "rapt_admin")).toContain("RAPT_BC_SENT_EMAILS");
    expect(tileVisible({ roles: [], catalogs: ["BC_A"] }, ["x"], [])).toBe(false);
    expect(tileVisible({ roles: [], catalogs: ["BC_A"] }, ["r"], ["BC_A"])).toBe(true);
    expect(tileVisible({ roles: [] }, ["x"], [])).toBe(true);
    expect(administeredAreas(["jobs", "logs"], ["job_admin"], { job_admin: ["RAPT_BC_APPLICATION_JOBS"] }, "rapt_admin")).toEqual(["jobs"]);
    expect(administeredAreas(["jobs", "logs"], ["rapt_admin"], {}, "rapt_admin")).toEqual(["jobs", "logs"]);
    expect(administeredAreas(["jobs", "logs"], ["*"], {}, "rapt_admin")).toEqual(["jobs", "logs"]);
  });

  it("assign the tiles of launchpad.json", () => {
    const { model } = build({ ...AUTHORIZATIONS, roles: { travel_manager: { catalogs: ["ZRT_BC_TRAVEL"] } }, catalogs: { ZRT_BC_TRAVEL: { apps: ["ZRT_TRAVEL_MANAGE"] } }, apps: { ZRT_TRAVEL_MANAGE: AUTHORIZATIONS.apps.ZRT_TRAVEL_MANAGE } });
    const work = mkdtempSync(path.join(tmpdir(), "rapt-catalogs-"));
    cleanups.push(() => rmSync(work, { recursive: true, force: true }));
    mkdirSync(path.join(work, "build", "model"), { recursive: true });
    writeFileSync(path.join(work, "build", "model", "model.json"), JSON.stringify(model));
    const file = path.join(work, "launchpad.json");
    writeFileSync(
      file,
      JSON.stringify({
        title: "Launchpad",
        apps: [{ id: "travel", build: "build", url: "http://localhost:8080" }],
        groups: [{ title: "Travels", tiles: [{ app: "travel", intent: "Travel-manage", catalogs: ["zrt_bc_travel"] }, { app: "travel", intent: "Travel-other", catalogs: ["ZRT_BC_NOTHING"] }, { app: "travel", intent: "Travel-display" }] }],
      }),
    );
    const diagnostics = new Diagnostics();
    const resolved = resolveLaunchpad(file, diagnostics);
    expect(diagnostics.items.map((d) => `${d.code} ${d.message}`)).toEqual(["LPD014 tile Travel-other: no business catalog ZRT_BC_NOTHING in the authorizations of the applications"]);
    expect(resolved?.model.groups[0]?.tiles[0]?.catalogs).toEqual(["ZRT_BC_TRAVEL"]);
    // a tile without catalogs: those of the IAM apps of the service of its application, as on SAP
    expect(resolved?.model.groups[0]?.tiles[2]?.catalogs).toEqual(["ZRT_BC_TRAVEL"]);
    expect(resolved?.model.apps[0]?.catalogs).toEqual({ travel_manager: ["ZRT_BC_TRAVEL"] });
  });
});
