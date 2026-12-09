/**
 * RAP business events (D134): `event` in the BDEF (BDEF002, BDEF012, BDEF021, BDEF038), TABLE FOR
 * EVENT, RAISE ENTITY EVENT and the RAP event handler classes in the rewrite pass (ABP006,
 * ABP013), the event bindings (EVTB001, EVTB002) and the table of the events.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Diagnostics } from "../src/diagnostics.js";
import { abapSources } from "../src/gen/abap/generate.js";
import { generateSql } from "../src/gen/sql.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { fixtureVariant, lf } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const EVENTS = "  event TravelCreated;\n  event DescriptionChanged parameter ZRT_A_Discount;";

const SAVER = `
CLASS lsc_zrt_r_travel DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS save_modified REDEFINITION.
ENDCLASS.

CLASS lsc_zrt_r_travel IMPLEMENTATION.
  METHOD save_modified.
    RAISE ENTITY EVENT zrt_r_travel~TravelCreated
      FROM VALUE #( FOR created IN create-travel ( %key-TravelUUID = created-TravelUUID ) ).
  ENDMETHOD.
ENDCLASS.
`;

const HANDLER_CLASS = `CLASS zcl_rt_travel_events DEFINITION PUBLIC ABSTRACT FINAL FOR EVENTS OF zrt_r_travel.
  PUBLIC SECTION.
ENDCLASS.

CLASS zcl_rt_travel_events IMPLEMENTATION.
ENDCLASS.
`;

const handlerLocals = (methods: string): string => `CLASS lcl_events DEFINITION INHERITING FROM cl_abap_behavior_event_handler.
  PRIVATE SECTION.
${methods}
ENDCLASS.

CLASS lcl_events IMPLEMENTATION.
  METHOD on_created.
    DATA(first) = created[ 1 ]-TravelUUID.
  ENDMETHOD.
  METHOD on_changed.
    DATA(discount) = changed[ 1 ]-%param-DiscountPercent.
  ENDMETHOD.
ENDCLASS.
`;

const binding = (entity: string, event: string): string =>
  JSON.stringify({ formatVersion: "1", header: { description: "b", originalLanguage: "en" }, producerNamespace: "z.rap", boName: "Travel", boOperation: "Created", events: [{ eventVersion: "0002", entityName: entity, entityEventName: event }] });

function project(changes: Parameters<typeof fixtureVariant>[0]) {
  const variant = fixtureVariant(changes);
  cleanups.push(variant.cleanup);
  const loaded = loadProject(variant.dir);
  return { loaded, ...buildModel(loaded) };
}

const bdef = (events: string) => (c: string): string =>
  lf(c)
    .replace("managed implementation in class zbp_rt_r_travel unique;", "managed with additional save implementation in class zbp_rt_r_travel unique;")
    .replace("  internal action reCalcTotalPrice;", `  internal action reCalcTotalPrice;\n${events}`);

const codes = (diagnostics: Diagnostics, prefix: RegExp): string[] => diagnostics.items.filter((i) => prefix.test(i.code)).map((i) => `${i.code} ${i.message}`);

describe("RAP business events (D134)", () => {
  it("are events of the entity, with an abstract entity as parameter", () => {
    const { model, diagnostics } = project({ "zrt_r_travel.bdef.asbdef": bdef(EVENTS), [ABP]: (c) => `${c.trimEnd()}\n${SAVER}` });
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    const travel = model?.behaviors.find((b) => b.name === "ZRT_R_TRAVEL")?.entities[0];
    expect(travel?.events?.map((e) => [e.name, e.parameter])).toEqual([["TravelCreated", undefined], ["DescriptionChanged", "ZRT_A_Discount"]]);
    expect(model?.services?.events).toBe(true);
    expect(generateSql(model!).schema).toContain(`CREATE TABLE IF NOT EXISTS "rapt_event"`);
  });

  it("are refused as SAP refuses them", () => {
    const { diagnostics } = project({
      "zrt_r_travel.bdef.asbdef": bdef(
        [
          "  event Twice;",
          "  event Twice;",
          "  event acceptTravel;",
          "  event Deep deep parameter ZRT_A_Discount;",
          "  event NotAbstract parameter ZRT_R_Booking;",
          "  event Unknown parameter ZRT_A_Nothing;",
        ].join("\n"),
      ),
      "zrt_c_travel.bdef.asbdef": (c) => lf(c).replace("  use action copyTravel;", "  use action copyTravel;\n  event Projected;"),
      [ABP]: (c) => `${c.trimEnd()}\n${SAVER.replace("RAISE ENTITY EVENT zrt_r_travel~TravelCreated\n      FROM VALUE #( FOR created IN create-travel ( %key-TravelUUID = created-TravelUUID ) ).", "")}`,
    });
    expect(codes(diagnostics, /^BDEF/)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^BDEF038 event Twice: an event or action of Travel has the same name$/),
        expect.stringMatching(/^BDEF038 event acceptTravel: /),
        expect.stringMatching(/^BDEF002 event Deep: a deep parameter .* is not supported/),
        expect.stringMatching(/^BDEF038 event NotAbstract: the parameter ZRT_R_Booking must be a CDS abstract entity$/),
        expect.stringMatching(/^BDEF021 event Unknown: unknown parameter entity ZRT_A_Nothing$/),
        expect.stringMatching(/^BDEF012 RAP business events cannot be reused in a projection BDEF$/),
      ]),
    );
    const located = diagnostics.items.find((i) => i.code === "BDEF002");
    expect(located?.file).toMatch(/zrt_r_travel\.bdef\.asbdef$/);
    expect(located?.line).toBeGreaterThan(1);
  });

  it("are typed TABLE FOR EVENT and raised through the kernel", () => {
    const { loaded, model } = project({
      "zrt_r_travel.bdef.asbdef": bdef(EVENTS),
      [ABP]: (c) => `${c.trimEnd()}\n${SAVER.replace("  METHOD save_modified.\n", "  METHOD save_modified.\n    DATA changes TYPE TABLE FOR EVENT zrt_r_travel~DescriptionChanged.\n")}`,
    });
    const diagnostics = new Diagnostics();
    const sources = abapSources(loaded, model!, diagnostics);
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    const pool = sources.find((s) => s.fileName === ABP)?.content ?? "";
    expect(pool).toContain("DATA changes TYPE zrap_dt_zrt_r_travel=>tt_e1_v2_evt.");
    expect(pool).toMatch(/zrap_eml=>raise_event\( bdef = `ZRT_R_TRAVEL` entity = `TRAVEL` event = `TRAVELCREATED` events = VALUE zrap_dt_zrt_r_travel=>tt_e1_v1_evt\( FOR created IN create-travel/);
    // the line numbers are kept
    expect(pool.split("\n").length).toBe((loaded.files.find((f) => f.fileName === ABP)?.content ?? "").split("\n").length);
    const types = sources.find((s) => s.fileName === "zrap_dt_zrt_r_travel.intf.abap")?.content ?? "";
    expect(types).toMatch(/BEGIN OF ts_e1_v2_par,\s+discountpercent TYPE \S+/);
    expect(types).toMatch(/BEGIN OF ts_e1_v2_evt\.\s+INCLUDE TYPE ts_e1_key AS %key\.\s+TYPES: %param TYPE ts_e1_v2_par/);
  });

  it("are consumed by RAP event handler classes, and bound to CloudEvents types", () => {
    const { loaded, model, diagnostics } = project({
      "zrt_r_travel.bdef.asbdef": bdef(EVENTS),
      [ABP]: (c) => `${c.trimEnd()}\n${SAVER}`,
      "zcl_rt_travel_events.clas.abap": HANDLER_CLASS,
      "zcl_rt_travel_events.clas.locals_imp.abap": handlerLocals(
        "    METHODS on_created FOR ENTITY EVENT created FOR Travel~TravelCreated.\n    METHODS on_changed FOR ENTITY EVENT IMPORTING changed FOR zrt_r_travel~DescriptionChanged.",
      ),
      "zrt_travel_created.evtb.json": binding("ZRT_R_TRAVEL", "TRAVELCREATED"),
    });
    expect(diagnostics.items.filter((i) => i.severity === "error")).toEqual([]);
    expect(model?.events?.handlers.map((h) => [h.classKey, h.method, h.entity, h.event, h.param])).toEqual([
      ["CLAS-ZCL_RT_TRAVEL_EVENTS-LCL_EVENTS", "on_created", "Travel", "TravelCreated", "created"],
      ["CLAS-ZCL_RT_TRAVEL_EVENTS-LCL_EVENTS", "on_changed", "Travel", "DescriptionChanged", "changed"],
    ]);
    expect(model?.events?.bindings).toEqual([{ name: "ZRT_TRAVEL_CREATED", type: "z.rap.Travel.Created.v2", bdef: "ZRT_R_TRAVEL", entity: "Travel", event: "TravelCreated" }]);
    const check = new Diagnostics();
    const sources = abapSources(loaded, model!, check);
    expect(check.items.filter((i) => i.severity === "error")).toEqual([]);
    const locals = sources.find((s) => s.fileName === "zcl_rt_travel_events.clas.locals_imp.abap")?.content ?? "";
    expect(locals).toContain("METHODS on_created IMPORTING created TYPE zrap_dt_zrt_r_travel=>tt_e1_v1_evt.");
    expect(sources.find((s) => s.fileName === "zcl_rt_travel_events.clas.abap")?.content).not.toMatch(/FOR EVENTS OF/i);
  });

  it("need a handler class FOR EVENTS OF, known events and bindings (ABP006, ABP013, EVTB001, EVTB002)", () => {
    const { diagnostics } = project({
      "zrt_r_travel.bdef.asbdef": bdef(EVENTS),
      [ABP]: (c) => `${c.trimEnd()}\n${SAVER}`,
      "zcl_rt_travel_events.clas.abap": HANDLER_CLASS,
      "zcl_rt_travel_events.clas.locals_imp.abap": handlerLocals(
        [
          "    METHODS on_created FOR ENTITY EVENT created FOR Travel~TravelCreated.",
          "    METHODS on_changed FOR ENTITY EVENT changed FOR Travel~TravelCreated.",
          "    METHODS on_other FOR ENTITY EVENT other FOR Travel~Nothing.",
        ].join("\n"),
      ),
      "zrt_travel_created.evtb.json": binding("ZRT_R_TRAVEL", "NOTHING"),
      "zrt_travel_broken.evtb.json": "{",
    });
    expect(codes(diagnostics, /^(ABP006|ABP013|EVTB)/)).toEqual(
      expect.arrayContaining([
        "ABP013 LCL_EVENTS->on_changed: the event Travel~TravelCreated is handled twice in the class ZCL_RT_TRAVEL_EVENTS",
        "ABP006 LCL_EVENTS->on_other: Travel has no event Nothing",
        "EVTB002 ZRT_TRAVEL_CREATED: Travel has no event NOTHING",
        expect.stringMatching(/^EVTB001 ZRT_TRAVEL_BROKEN: unreadable event binding/),
      ]),
    );
    const other = diagnostics.items.find((i) => i.code === "ABP006");
    expect(other?.file).toMatch(/zcl_rt_travel_events\.clas\.locals_imp\.abap$/);
    expect(other?.line).toBe(5);
  });
});
