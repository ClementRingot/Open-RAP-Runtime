/**
 * An application with several root entity sets (D167): the intent of a tile opens the list report
 * of its semantic object, as SAP opens the application of that business object; the parameters
 * of the tile go to that page, and the object pages lead back to their own list report.
 */

import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newBusinessObject } from "../src/authoring/new.js";
import { Diagnostics } from "../src/diagnostics.js";
import { generateUi } from "../src/gen/ui/index.js";
import { buildUiLayout } from "../src/gen/ui/layout.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { resolveLaunchpad, type BuiltApp } from "../src/launchpad/config.js";
import { fixtureVariant } from "./helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The travel fixture whose service also exposes a second root entity set, Ticket. */
function twoRoots(): string {
  const v = fixtureVariant({
    "zrt_ui_travel.srvd.srvdsrv": (content) => content.replace("expose ZRT_C_Booking as Booking;", "expose ZRT_C_Booking as Booking;\n  expose ZHD_C_Ticket  as Ticket;"),
  });
  cleanups.push(v.cleanup);
  expect(newBusinessObject(v.dir, "Ticket", { prefix: "ZHD" }).error).toBeUndefined();
  // one service: the one of the travels
  for (const file of readdirSync(path.join(v.dir, "src")).filter((f) => /^zhd_ui_ticket/.test(f))) rmSync(path.join(v.dir, "src", file));
  return v.dir;
}

describe("the list report of the intent (D167)", () => {
  it("gives each page the list report it belongs to", () => {
    const { model } = buildModel(loadProject(twoRoots()));
    const layout = buildUiLayout(model!);
    expect(layout.start).toBe("Travel");
    const home = Object.fromEntries(layout.pages.map((p) => [p.set, p.home]));
    expect(home).toMatchObject({ Travel: "Travel", Booking: "Travel", Ticket: "Ticket" });
  });

  it("opens the list report of the semantic object of the tile, its parameters before the route", () => {
    const dir = twoRoots();
    const { model } = buildModel(loadProject(dir));
    const file = path.join(dir, "launchpad.json");
    const tiles = [
      { title: "Travels", app: "travel", intent: "Travel-manage" },
      { title: "Tickets", app: "travel", intent: "Ticket-manage" },
      { title: "Open tickets", app: "travel", intent: "Ticket-manageOpen", parameters: { Status: "O" } },
      { title: "Bookings", app: "travel", intent: "Booking-manage" },
    ];
    writeFileSync(file, JSON.stringify({ apps: [{ id: "travel", source: ".", url: "http://localhost:8081/" }], groups: [{ title: "Apps", tiles }] }));
    const diagnostics = new Diagnostics();
    const result = resolveLaunchpad(file, diagnostics, { built: new Map<string, BuiltApp>([["travel", { dir, model: model! }]]) });
    expect(result?.model.groups[0]?.tiles.map((t) => t.target)).toEqual([
      "/apps/travel/ui/index.html",
      "/apps/travel/ui/index.html#Ticket",
      "/apps/travel/ui/index.html?Status=O#Ticket",
      // no list report of its own: the application, as before
      "/apps/travel/ui/index.html",
    ]);
  });

  it("reads the parameters on the list report of the route, and leads back to the list of the page", () => {
    const { model } = buildModel(loadProject(twoRoots()));
    const files = generateUi(model!);
    const component = files.find((f) => f.path === "Component.js")?.content ?? "";
    expect(component).toContain(`if (sHash === "" || sHash === "#" || sHash === "#/" || aRoute) {`);
    expect(component).toContain(`return this._sStartupSet || this.getModel("layout").getProperty("/start");`);
    expect(component).toContain(`oUi.setProperty("/shell/title", oPage.typeNamePlural);`);
    const list = files.find((f) => f.path === "controller/List.controller.js")?.content ?? "";
    expect(list).toContain(`if (oComponent.startupSet() !== this._sSet) {`);
    const object = files.find((f) => f.path === "controller/Object.controller.js")?.content ?? "";
    expect(object).toContain(`return (oPage && oPage.home) || this.getOwnerComponent().getModel("layout").getProperty("/start");`);
    // the breadcrumbs of a ticket name the tickets, those of a booking the travels
    const ticket = files.find((f) => f.path === "view/TicketObject.view.xml")?.content ?? "";
    expect(ticket).toMatch(/<Link id="crumbList" text="[^"]*Ticket[^"]*" press="\.onNavList"\/>/);
    const booking = files.find((f) => f.path === "view/BookingObject.view.xml")?.content ?? "";
    expect(booking).toMatch(/<Link id="crumbList" text="Travels?" press="\.onNavList"\/>/);
    for (const f of files.filter((f) => f.path.endsWith(".js"))) expect(() => new Function("sap", f.content), f.path).not.toThrow();
  });
});
