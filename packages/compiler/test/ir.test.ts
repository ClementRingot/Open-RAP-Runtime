import { edmTypeOf, findEntity, findEntityBehavior, getAnnotation, type Model } from "@open-rap/model";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Diagnostics, formatDiagnostic, type Diagnostic } from "../src/diagnostics.js";
import { loadProject } from "../src/input/project.js";
import { generateSql } from "../src/gen/sql.js";
import { buildModel } from "../src/ir/builder.js";
import { Dictionary } from "../src/ir/dictionary.js";
import { CALCULATED_CHANGES, FIXTURE_DIR, fixtureVariant, lf } from "./helpers.js";

function fixtureModel(): Model {
  const { model, diagnostics } = buildModel(loadProject(FIXTURE_DIR));
  expect(diagnostics.items.map(formatDiagnostic)).toEqual([]);
  if (model === undefined) {
    throw new Error("no model");
  }
  return model;
}

describe("IR of the Travel fixture", () => {
  it("matches the reviewed snapshot", async () => {
    await expect(`${JSON.stringify(fixtureModel(), null, 2)}\n`).toMatchFileSnapshot("./__snapshots__/travel.model.json");
  });

  it("describes the service", () => {
    const { service } = fixtureModel();
    expect(service).toMatchObject({
      name: "ZRT_UI_TRAVEL",
      binding: "ZRT_UI_TRAVEL_O4",
      version: "0001",
      namespace: "com.sap.gateway.srvd.zrt_ui_travel.v0001",
      path: "/sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001/",
      entitySets: [
        { name: "Travel", entity: "ZRT_C_Travel" },
        { name: "Booking", entity: "ZRT_C_Booking" },
      ],
    });
  });

  it("resolves types through projection, view and table, dropping the client column", () => {
    const model = fixtureModel();
    const table = model.tables.find((t) => t.name === "zrt_travel");
    expect(table?.columns[0]).toMatchObject({ name: "client", client: true, key: true });
    const travel = findEntity(model, "ZRT_C_Travel");
    expect(travel?.fields.map((f) => f.name)).not.toContain("Client");
    const field = (name: string) => travel?.fields.find((f) => f.name === name);
    expect(field("TravelUUID")).toMatchObject({ key: true, baseField: "TravelUUID", type: { kind: "raw", length: 16, dataElement: "SYSUUID_X16" } });
    expect(field("BookingFee")).toMatchObject({ type: { kind: "curr", length: 16, decimals: 2 }, currencyCode: "CurrencyCode" });
    expect(field("LocalLastChangedAt")).toMatchObject({ type: { kind: "timestampl" }, semantics: "localInstanceLastChangedAt" });
    expect(field("CreatedBy")).toMatchObject({ type: { kind: "char", length: 12 }, semantics: "createdBy" });
    const base = findEntity(model, "ZRT_R_Travel");
    expect(base?.fields.find((f) => f.name === "TravelID")).toMatchObject({ column: "travel_id", type: { kind: "numc", length: 8 } });
  });

  it("merges annotations: propagated labels, projection annotations and metadata extension", () => {
    const travel = findEntity(fixtureModel(), "ZRT_C_Travel");
    const travelId = travel?.fields.find((f) => f.name === "TravelID");
    expect(getAnnotation(travelId?.annotations, "EndUserText.label")).toBe("Travel ID");
    expect(getAnnotation(travelId?.annotations, "Search.defaultSearchElement")).toBe(true);
    expect(getAnnotation(travelId?.annotations, "UI.lineItem")).toEqual([{ position: 10, importance: "#HIGH" }]);
    expect(getAnnotation(travel?.annotations, "UI.headerInfo.typeNamePlural")).toBe("Travels");
    expect(getAnnotation(travel?.annotations, "Metadata.layer")).toBeUndefined();
  });

  it("derives the ON condition of compositions from the to-parent association", () => {
    const model = fixtureModel();
    expect(findEntity(model, "ZRT_R_Travel")?.associations[0]).toMatchObject({ name: "_Booking", kind: "composition", on: [{ source: "TravelUUID", target: "TravelUUID" }] });
    expect(findEntity(model, "ZRT_C_Travel")?.associations[0]).toMatchObject({ target: "ZRT_C_Booking", baseAssociation: "_Booking", on: [{ source: "TravelUUID", target: "TravelUUID" }] });
  });

  it("links the BDEF elements to the handler methods of the behavior pool", () => {
    const model = fixtureModel();
    const travel = findEntityBehavior(model, "ZRT_R_Travel")?.entity;
    expect(travel?.validations[0]?.handler).toEqual({
      classKey: "CLAS-ZBP_RT_R_TRAVEL-LHC_TRAVEL",
      className: "LHC_TRAVEL",
      method: "validatedates",
      params: { keys: "keys", failed: "failed", reported: "reported" },
    });
    expect(travel?.actions.map((a) => [a.name, a.handler?.method, a.handler?.params.result])).toEqual([
      ["acceptTravel", "accepttravel", "result"],
      ["deductDiscount", "deductdiscount", "result"],
      ["copyTravel", "copytravel", undefined],
      ["reCalcTotalPrice", "recalctotalprice", undefined],
    ]);
    expect(travel?.globalAuthorizationHandler?.params).toMatchObject({ requested: "requested_authorizations", result: "result" });
    expect(travel?.instanceFeaturesHandler?.method).toBe("get_instance_features");
    const booking = findEntityBehavior(model, "ZRT_R_Booking")?.entity;
    expect(booking?.determinations[0]?.handler?.classKey).toBe("CLAS-ZBP_RT_R_TRAVEL-LHC_BOOKING");
    const projection = findEntityBehavior(model, "ZRT_C_Travel");
    expect(projection?.behavior.implementationType).toBe("projection");
    expect(projection?.entity.actions[0]).toMatchObject({ name: "acceptTravel", use: true });
  });
});

describe("IR diagnostics", () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => cleanup?.());

  function diagnosticsOf(changes: Parameters<typeof fixtureVariant>[0]): Diagnostic[] {
    const variant = fixtureVariant(changes);
    cleanup = variant.cleanup;
    return buildModel(loadProject(variant.dir)).diagnostics.items;
  }

  const bdef = "zrt_r_travel.bdef.asbdef";
  const abp = "zbp_rt_r_travel.clas.locals_imp.abap";

  it("reports unknown fields of the BDEF on their line", () => {
    const items = diagnosticsOf({ [bdef]: (c) => c.replace("field ( readonly ) OverallStatus,", "field ( readonly ) Unknown, OverallStatus,") });
    expect(items).toContainEqual({ severity: "error", code: "BDEF005", message: "field: ZRT_R_Travel has no element Unknown", file: "src/zrt_r_travel.bdef.asbdef", line: 16, column: 22 });
  });

  it("reads readonly : create and mandatory : update (D161), ignores an unknown characteristic with BDEF003", () => {
    const variant = fixtureVariant({
      [bdef]: (c) => c.replace("  field ( mandatory ) TravelID,", "  field ( readonly : create, mandatory : update ) Description;\n  field ( mandatory : later ) BookingFee;\n  field ( mandatory ) TravelID,"),
    });
    cleanup = variant.cleanup;
    const { model, diagnostics } = buildModel(loadProject(variant.dir));
    expect(diagnostics.items.map((d) => `${d.severity} ${d.code} ${d.message} ${d.line}:${d.column}`)).toEqual(["warning BDEF003 field characteristic mandatory:later is ignored 18:11"]);
    expect(findEntityBehavior(model as Model, "ZRT_R_Travel")?.entity.fieldCharacteristics["Description"]).toEqual(["readonlyCreate", "mandatoryUpdate"]);
  });

  it("reports BDEF elements without handler, and handlers without BDEF element", () => {
    const items = diagnosticsOf({ [bdef]: (c) => c.replace("validation validateDates on save", "validation checkDates on save") });
    expect(items.map((d) => `${d.severity} ${d.code} ${d.message}`)).toEqual([
      "error ABP002 no handler method FOR VALIDATE ON SAVE for Travel~checkDates",
      "warning ABP003 handler method LHC_TRAVEL->validatedates (validation) does not match the BDEF and is not called",
    ]);
  });

  it("needs the numbering handler of a creation by association for an early numbered child", () => {
    const items = diagnosticsOf({
      [bdef]: (c) =>
        c
          .replace("persistent table zrt_booking\nlock dependent by _Travel", "persistent table zrt_booking\nearly numbering\nlock dependent by _Travel")
          .replace("field ( numbering : managed, readonly ) BookingUUID;", "field ( readonly ) BookingUUID;"),
    });
    expect(items.map((d) => `${d.severity} ${d.code} ${d.message}`)).toEqual(["error ABP002 no handler method FOR NUMBERING for Travel\\_Booking"]);
  });

  it("needs a draft table for each entity of a draft BO (D54)", () => {
    const items = diagnosticsOf({ [bdef]: (c) => c.replace("strict ( 2 );", "strict ( 2 );\nwith draft;") });
    expect(items.map((d) => d.code)).toEqual(["BDEF028", "BDEF028"]);
  });

  it("needs total etag right after lock master (D85)", () => {
    const draft = (c: string): string =>
      c
        .replace("strict ( 2 );", "strict ( 2 );\nwith draft;")
        .replace("persistent table zrt_travel", "persistent table zrt_travel\ndraft table zrt_d_travel")
        .replace("persistent table zrt_booking", "persistent table zrt_booking\ndraft table zrt_d_booking");
    const apart = diagnosticsOf({ [bdef]: (c) => draft(c).replace("etag master LocalLastChangedAt\n{", "etag master LocalLastChangedAt\ntotal etag LastChangedAt\n{") });
    expect(apart.map((d) => `${d.code} ${d.message}`)).toContain("BDEF031 ZRT_R_Travel: total etag is an addition of lock master: write lock master total etag LastChangedAt");
    const after = diagnosticsOf({ [bdef]: (c) => draft(c).replace("lock master\n", "lock master total etag LastChangedAt\n") });
    expect(after.map((d) => d.code)).not.toContain("BDEF031");
  });

  it("checks the mapping against the CDS view and the table", () => {
    const items = diagnosticsOf({ [bdef]: (c) => c.replace("TravelID           = travel_id;", "TravelID           = agency_id;") });
    expect(items).toContainEqual(expect.objectContaining({ code: "BDEF008", message: "ZRT_R_Travel.TravelID: the BDEF maps it to agency_id, the CDS view selects travel_id" }));
  });

  it("reports unknown tables and data elements", () => {
    expect(diagnosticsOf({ [bdef]: (c) => c.replace("persistent table zrt_travel", "persistent table zrt_unknown") })).toContainEqual(
      expect.objectContaining({ code: "BDEF007", message: "unknown persistent table zrt_unknown", line: 5 }),
    );
    expect(diagnosticsOf({ "zrt_travel.tabl.xml": (c) => c.replace("<ROLLNAME>ABP_CREATION_USER</ROLLNAME>", "<ROLLNAME>ZUNKNOWN_DTEL</ROLLNAME>") })).toContainEqual(
      expect.objectContaining({ code: "DDIC001", message: "ZRT_TRAVEL-CREATED_BY: unknown data element ZUNKNOWN_DTEL (add its DTEL to the sources)", file: "src/zrt_travel.tabl.xml" }),
    );
  });

  it("reports exposed entities that do not exist", () => {
    const items = diagnosticsOf({ "zrt_ui_travel.srvd.srvdsrv": (c) => c.replace("expose ZRT_C_Booking as Booking;", "expose ZRT_C_Booking as Booking;\n  expose ZRT_C_Nothing as Nothing;") });
    expect(items).toContainEqual(expect.objectContaining({ code: "SRVD005", message: "exposed entity ZRT_C_Nothing not found in the sources", line: 5, column: 3 }));
  });

  it("ignores metadata extensions the entity does not allow", () => {
    const items = diagnosticsOf({ "zrt_c_booking.ddls.asddls": (c) => c.replace("@Metadata.allowExtensions: true\n", "") });
    expect(items).toContainEqual(expect.objectContaining({ severity: "warning", code: "CDS007", file: "src/zrt_c_booking.ddlx.asddlxs" }));
  });

  it("reports ABAP syntax errors of the behavior pool on the original line", () => {
    const items = diagnosticsOf({ [abp]: (c) => c.replace("CHECK travels IS NOT INITIAL.", "CHECK travels IS NOT INITIAL") });
    expect(items).toContainEqual(expect.objectContaining({ code: "ABP004", file: "src/zbp_rt_r_travel.clas.locals_imp.abap" }));
  });

  it("checks the projection against its base behavior", () => {
    const items = diagnosticsOf({ "zrt_c_travel.bdef.asbdef": (c) => c.replace("use action acceptTravel;", "use action acceptTravel;\n  use action reCalcTotalPrice;") });
    expect(items).toContainEqual(expect.objectContaining({ code: "BDEF023", message: "ZRT_C_Travel: use action reCalcTotalPrice, but ZRT_R_Travel has no public action reCalcTotalPrice" }));
  });
});

describe("calculated elements (D67)", () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => cleanup?.());

  function build(changes: Parameters<typeof fixtureVariant>[0]): { model: Model; diagnostics: Diagnostic[] } {
    const variant = fixtureVariant(changes);
    cleanup = variant.cleanup;
    const { model, diagnostics } = buildModel(loadProject(variant.dir));
    if (model === undefined) throw new Error(diagnostics.items.map(formatDiagnostic).join("\n"));
    return { model, diagnostics: diagnostics.items };
  }

  const view = "zrt_r_travel.ddls.asddls";
  const withElement = (line: string) => ({ [view]: (c: string) => lf(c).replace("      _Booking\n", `      ${line},\n      _Booking\n`) });

  it("resolves and types the expressions of a view and passes them through its projection", () => {
    const { model, diagnostics } = build(CALCULATED_CHANGES);
    expect(diagnostics.filter((d) => d.severity === "error").map(formatDiagnostic)).toEqual([]);
    const travel = findEntity(model, "ZRT_R_Travel");
    const field = (name: string) => travel?.fields.find((f) => f.name === name);
    expect(field("TotalWithFee")).toMatchObject({ type: { kind: "dec", length: 17, decimals: 2 }, currencyCode: "CurrencyCode", expression: { kind: "arithmetic", operator: "+" } });
    expect(field("TotalWithFee")?.column).toBeUndefined();
    expect(field("StatusText")?.type).toEqual({ kind: "char", length: 9 });
    expect(field("Label")?.type).toEqual({ kind: "char", length: 263 });
    expect(field("Duration")?.type).toEqual({ kind: "int4" });
    expect(field("Third")?.type).toEqual({ kind: "dec", length: 31, decimals: 2 });
    expect(field("IsExpensive")?.type).toMatchObject({ kind: "bool", dataElement: "ABAP_BOOLEAN" });
    expect(field("IsExpensive")?.expression).toMatchObject({
      kind: "cast",
      operand: { kind: "case", branches: [{ when: { kind: "and", right: { left: { kind: "element", name: "Duration" } } } }] },
    });
    const projection = findEntity(model, "ZRT_C_Travel");
    expect(projection?.fields.find((f) => f.name === "TotalWithFee")).toMatchObject({ baseField: "TotalWithFee", currencyCode: "CurrencyCode" });
    expect(projection?.fields.find((f) => f.name === "DoubleDuration")).toMatchObject({ type: { kind: "int4" }, expression: { kind: "arithmetic", left: { kind: "column", name: "Duration" } } });
    expect(projection?.fields.find((f) => f.name === "DescriptionUpper")?.type).toEqual({ kind: "char", length: 256 });
  });

  it("reports the CDS definitions it does not compile, used or not (D196)", () => {
    const { diagnostics, model } = build({
      "zrt_tf.ddls.asddls": "define table function ZRT_TF returns { key a : abap.char(3); } implemented by method zcl_x=>m;\n",
      "zrt_x.ddls.asddls": "extend view entity ZRT_Nothing with { description as Zz }\n",
      "zrt_ext.ddls.asddls": "define external entity ZRT_EXT { key a : abap.char(3); } with federated data provided at runtime;\n",
    });
    expect(diagnostics.filter((d) => d.code !== "ABP003").map((d) => `${d.severity} ${d.file}:${d.line} ${d.code} ${d.message}`).sort()).toEqual([
      "error src/zrt_tf.ddls.asddls:1 CDS002 ZRT_TF: table functions are not supported (AMDP runs SQLScript, the language of SAP HANA)",
      "error src/zrt_x.ddls.asddls:1 CDS003 extend view entity ZRT_Nothing: unknown view ZRT_Nothing (no DDLS in the sources)",
      'warning src/zrt_ext.ddls.asddls:1 CDS002 ZRT_EXT: "define external entity" is not supported: this source is ignored',
    ]);
    expect(findEntity(model, "ZRT_R_Travel")?.fields.length).toBeGreaterThan(5);
  });

  it("adds the elements of extend view entity to the view, with their positions (D226)", () => {
    const extend = (elements: string) =>
      build({
        "zrt_x.ddls.asddls": `extend view entity ZRT_R_Travel with\n  association [0..1] to ZRT_R_Booking as _First on $projection.TravelUUID = _First.TravelUUID\n{\n  @EndUserText.label: 'Shout'\n  upper( description ) as ZzShout,\n${elements}  _First\n}\n`,
        "zrt_y.ddls.asddls": "extend view entity ZRT_C_Travel with {\n  ZRT_R_Travel.ZzShout\n}\n",
      });
    const { diagnostics, model } = extend("");
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const names = findEntity(model, "ZRT_R_Travel")?.fields.map((f) => f.name) ?? [];
    expect(names[names.length - 1]).toBe("ZzShout");
    expect(findEntity(model, "ZRT_R_Travel")?.associations.map((a) => a.name)).toContain("_First");
    expect(findEntity(model, "ZRT_C_Travel")?.fields.find((f) => f.name === "ZzShout")).toMatchObject({ baseField: "ZzShout" });
    expect(extend("  nothing as ZzNothing,\n  travel_id as TravelID,\n").diagnostics.filter((d) => d.severity === "error").map((d) => `${d.file}:${d.line} ${d.code}`)).toEqual([
      "src/zrt_x.ddls.asddls:7 CDS002",
      "src/zrt_x.ddls.asddls:6 CDS004",
    ]);
  });

  it("keeps CDS002 for what is not supported, naming the construct", () => {
    const message = (line: string): string[] =>
      build(withElement(line))
        .diagnostics.filter((d) => d.severity === "error")
        .map((d) => `${d.code} ${d.message}`);
    // D103: user, client, system_language and system_date are supported
    expect(message("$session.user as CurrentUser")).toEqual([]);
    expect(message("$session.user_date as UserDate")).toEqual([]);
    expect(message("$session.bs_instance_id as Instance")).toEqual([
      "CDS002 ZRT_R_Travel.Instance: session variable $session.bs_instance_id is not supported (the built-in ones of CDS view entities only: user, client, system_language, system_date, user_timezone, user_date)",
    ]);
    // D100: a path through a to-many association has no single value
    expect(message("concat( _Booking.BookingID, 'x' ) as FirstBooking")).toEqual(["CDS002 ZRT_R_Travel.FirstBooking: _Booking.BookingID: _Booking is a to-many association: a path in the select list needs one value per instance"]);
    expect(message("_Booking.BookingID as FirstBooking")).toEqual(["CDS002 ZRT_R_Travel.FirstBooking: _Booking.BookingID: _Booking is a to-many association: a path in the select list needs one value per instance"]);
    // D105: an aggregate needs a GROUP BY listing the other elements
    expect(message("count( * ) as Bookings")).toEqual(["CDS022 ZRT_R_Travel: aggregate expressions need a GROUP BY clause listing the other elements"]);
    expect(message("hextobin( description ) as Position")).toEqual(["CDS002 ZRT_R_Travel.Position: the SQL function HEXTOBIN is not supported yet"]);
    // D220: on_error is a literal of the function
    expect(message("dats_add_months( begin_date, 1, 'MAYBE' ) as Position")).toEqual(["CDS022 ZRT_R_Travel.Position: DATS_ADD_MONTHS: the last argument on_error is one of the literals 'FAIL', 'NULL', 'INITIAL', 'UNCHANGED'"]);
    // D222: the constant of an enumerated type
    expect(message("ZRT_NOTHING.#OPEN as Position")).toEqual(["CDS004 ZRT_R_Travel.Position: ZRT_NOTHING.#OPEN: ZRT_NOTHING is no CDS enumerated type of the sources"]);
  });

  it("types an element reached through to-one associations (D100)", () => {
    const booking = (line: string) =>
      build({ "zrt_r_booking.ddls.asddls": (c: string) => lf(c).replace("      _Travel\n", `      ${line},\n      _Travel\n`) });
    const ok = booking("_Travel.TravelID as TravelNumber");
    expect(ok.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(findEntity(ok.model, "ZRT_R_Booking")?.fields.find((f) => f.name === "TravelNumber")).toMatchObject({
      type: { kind: "numc", length: 8 },
      expression: { kind: "path", from: "self", associations: ["_Travel"], element: "TravelID" },
    });
    expect(booking("_Travel.Nothing as X").diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toEqual(["CDS004"]);
  });

  it("builds the view a path reads even when the service does not expose it (D100)", () => {
    // an aggregate view reached only through a path of a calculated element: as on SAP, the path
    // reads it; it was left out of the model and the element compiled to NULL
    const { model, diagnostics } = build({
      "zrt_i_bookingcount.ddls.asddls": `define view entity ZRT_I_BookingCount as select from zrt_booking {\n  key parent_uuid as TravelUUID,\n  count(*) as Bookings\n}\ngroup by parent_uuid\n`,
      [view]: (c: string) =>
        lf(c)
          .replace("  composition [0..*] of ZRT_R_Booking as _Booking\n", "  composition [0..*] of ZRT_R_Booking as _Booking\n  association [0..1] to ZRT_I_BookingCount as _Count on $projection.TravelUUID = _Count.TravelUUID\n")
          .replace("      _Booking\n", "      _Count.Bookings as BookingCount,\n      _Booking,\n      _Count\n"),
    });
    expect(diagnostics.filter((d) => d.severity === "error").map(formatDiagnostic)).toEqual([]);
    expect(findEntity(model, "ZRT_I_BookingCount")?.sqlView).toBeDefined();
    const sql = generateSql(model);
    expect(sql.views).toContain(findEntity(model, "ZRT_I_BookingCount")?.sqlView);
    const travelView = sql.schema.slice(sql.schema.indexOf(`CREATE VIEW "${findEntity(model, "ZRT_R_Travel")?.sqlView}"`));
    expect(travelView.slice(0, travelView.indexOf(";"))).toContain(`(SELECT p0_0."Bookings" FROM "${findEntity(model, "ZRT_I_BookingCount")?.sqlView}" p0_0 WHERE`);
  });

  it("resolves the WHERE condition of a view entity (D101)", () => {
    const where = (condition: string) => build({ [view]: (c: string) => lf(c).replace(/\n}\s*$/, `\n}\nwhere ${condition}\n`) });
    const ok = where("overall_status <> 'X' and $projection.BookingFee >= 0");
    expect(ok.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    expect(findEntity(ok.model, "ZRT_R_Travel")?.where).toMatchObject({ kind: "and", left: { kind: "compare", operator: "<>", left: { kind: "column", name: "overall_status" } }, right: { left: { kind: "element", name: "BookingFee" } } });
    // D102: BETWEEN and IS INITIAL; no IN list in CDS view entities (as SAP)
    expect(findEntity(where("booking_fee between 1 and 2 or description is initial").model, "ZRT_R_Travel")?.where).toMatchObject({ kind: "or", left: { kind: "and" }, right: { kind: "isInitial", negated: false } });
    expect(where("overall_status in ( 'A' )").diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toContain("CDS001");
    expect(where("nothing = 'X'").diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`)).toEqual(["CDS004 ZRT_R_Travel: WHERE: zrt_travel has no element nothing"]);
  });

  it("models the joins of a view entity (D104)", () => {
    const joinView = (join: string) =>
      build({
        "zrt_i_join.ddls.asddls": `define view entity ZRT_I_Join as select from zrt_travel as t ${join} {\n  key b.booking_uuid as BookingUUID,\n  t.travel_id as TravelID,\n  booking_id as BookingID\n}\n`,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Join as Joined;"),
      });
    const ok = joinView("inner join zrt_booking as b on b.parent_uuid = t.travel_uuid");
    expect(ok.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const entity = findEntity(ok.model, "ZRT_I_Join");
    expect(entity?.joins).toMatchObject({ alias: "t", sources: [{ kind: "inner", alias: "b", table: "zrt_booking", on: { kind: "compare", left: { kind: "column", name: "parent_uuid", source: "b" }, right: { kind: "column", name: "travel_uuid" } } }] });
    // a column of the joined source, without its alias when no other source has it
    expect(entity?.fields.find((f) => f.name === "BookingID")?.expression).toMatchObject({ kind: "column", name: "booking_id", source: "b" });
    expect(entity?.fields.find((f) => f.name === "BookingUUID")).toMatchObject({ key: true });
    // D223: the other joins
    for (const [join, kind] of [["right outer join zrt_booking as b on b.parent_uuid = t.travel_uuid", "right"], ["cross join zrt_booking as b", "cross"]] as const) {
      const { model, diagnostics } = joinView(join);
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(findEntity(model, "ZRT_I_Join")?.joins?.sources[0]?.kind).toBe(kind);
    }
    expect(joinView("inner join zrt_nothing as b on b.x = t.travel_uuid").diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toContain("CDS003");
  });

  it("checks the aggregate expressions and their GROUP BY as SAP (D105)", () => {
    const stats = (elements: string, groupBy = "group by b.parent_uuid") =>
      build({
        "zrt_i_stats.ddls.asddls": `define view entity ZRT_I_Stats as select from zrt_booking as b {\n  key b.parent_uuid as TravelUUID,\n${elements}\n}\n${groupBy}\n`,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Stats as Stats;"),
      })
        .diagnostics.filter((d) => d.severity === "error")
        .map((d) => `${d.code} ${d.message}`);
    expect(stats("  count(*) as Bookings, max( flight_date ) as LastFlight")).toEqual([]);
    expect(stats("  count(*) as Bookings", "")).toEqual(["CDS022 ZRT_I_Stats: aggregate expressions need a GROUP BY clause listing the other elements"]);
    expect(stats("  booking_id as BookingID,\n  count(*) as Bookings")).toEqual(["CDS022 ZRT_I_Stats.BookingID: not aggregated, so listed in GROUP BY (booking_id)"]);
    expect(stats("  avg( flight_price ) as Average")).toEqual(["CDS022 ZRT_I_Stats.Average: AVG needs the type of its result: AVG( … AS abap.dec(…) )"]);
    expect(stats("  count( carrier_id ) as Carriers")).toEqual(["CDS022 ZRT_I_Stats.Carriers: COUNT counts COUNT(*) rows or COUNT( DISTINCT … ) values"]);
  });

  it("checks the branches of a UNION as SAP (D106)", () => {
    const union = (second: string, annotation = "@Metadata.ignorePropagatedAnnotations: true\n", kind = "union all") =>
      build({
        "zrt_i_union.ddls.asddls": `${annotation}define view entity ZRT_I_Union as select from zrt_travel {\n  key travel_uuid as Id,\n  travel_id as Number\n}\n${kind} select from zrt_booking {\n${second}\n}\n`,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Union as Unioned;"),
      });
    const errors = (r: ReturnType<typeof union>) => r.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`);
    const ok = union("  key booking_uuid as Id,\n  booking_id as Number");
    expect(errors(ok)).toEqual([]);
    expect(findEntity(ok.model, "ZRT_I_Union")?.union).toMatchObject([{ all: true, branch: { fields: [{ name: "Id", key: true }, { name: "Number" }] } }]);
    expect(errors(union("  key booking_uuid as Id,\n  booking_id as Number", ""))).toEqual(["CDS022 ZRT_I_Union: UNION: a union view needs the annotation @Metadata.ignorePropagatedAnnotations: true"]);
    expect(errors(union("  key booking_uuid as Id,\n  booking_id as Other"))).toEqual(["CDS022 ZRT_I_Union: UNION: branch 2: element 2 is Other, Number in the first SELECT"]);
    expect(errors(union("  booking_uuid as Id,\n  key booking_id as Number"))).toContain("CDS022 ZRT_I_Union: UNION: branch 2: the key elements differ from the first SELECT (Id)");
    expect(errors(union("  key booking_uuid as Id"))).toEqual(["CDS022 ZRT_I_Union: UNION: branch 2 has 1 elements, the first SELECT 2"]);
    expect(errors(union("  key booking_uuid as Id,\n  @EndUserText.label: 'X'\n  booking_id as Number"))).toEqual(["CDS022 ZRT_I_Union: UNION: branch 2: element annotations are allowed in the first SELECT only (Number)"]);
    expect(errors(union("  key booking_uuid as Id,\n  flight_price as Number"))).toEqual(["CDS022 ZRT_I_Union: UNION: branch 2: Number (curr) cannot be merged with numc"]);
  });

  it("takes any element of a view entity as a key element, and none a projection view calculates (D214)", () => {
    const view = (key: string) =>
      build({
        "zrt_i_calckey.ddls.asddls": `define view entity ZRT_I_CalcKey as select from zrt_travel {\n  key ${key} as Id,\n  travel_id as Number\n}\n`,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_CalcKey as CalcKey;"),
      });
    for (const key of ["cast( travel_id as abap.char(20) )", "concat( travel_id, 'x' )", "case when agency_id is initial then 'A' else 'B' end"]) {
      const { model, diagnostics } = view(key);
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(findEntity(model, "ZRT_I_CalcKey")?.fields[0]).toMatchObject({ name: "Id", key: true, expression: expect.anything() });
    }
    const projection = build({ "zrt_c_travel.ddls.asddls": (c) => lf(c).replace(/key TravelUUID,/, "key TravelUUID,\n  key concat( TravelID, 'x' ) as CalcKey,") });
    expect(projection.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`)).toContain("CDS022 ZRT_C_Travel.CalcKey: a calculated element of a projection view cannot be a key element");
    // a business object is saved with its key: a calculated one has no column
    const saved = build({ "zrt_r_travel.ddls.asddls": (c) => lf(c).replace(/key travel_uuid +as TravelUUID/, "key cast( travel_uuid as abap.raw(16) ) as TravelUUID") });
    expect(saved.diagnostics.filter((d) => d.severity === "error")).toEqual([
      expect.objectContaining({ code: "BDEF009", file: expect.stringContaining("zrt_r_travel.ddls.asddls"), line: 8, message: "ZRT_R_Travel.TravelUUID: a calculated key element has no column of zrt_travel: the business object cannot be saved with it" }),
    ]);
  });

  it("reads SELECT DISTINCT, and refuses EXCEPT and INTERSECT (D204)", () => {
    const view = (source: string) =>
      build({
        "zrt_i_distinct.ddls.asddls": source,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Distinct as Distincts;"),
      });
    const errors = (r: ReturnType<typeof view>) => r.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`);
    const elements = "{\n  key carrier_id as CarrierID\n}\n";
    const ok = view(`define view entity ZRT_I_Distinct as select distinct from zrt_booking ${elements}`);
    expect(errors(ok)).toEqual([]);
    expect(findEntity(ok.model, "ZRT_I_Distinct")?.distinct).toBe(true);
    expect(findEntity(view(`define view entity ZRT_I_Distinct as select from zrt_booking ${elements}`).model, "ZRT_I_Distinct")?.distinct).toBeUndefined();
    // each branch of a union has its own DISTINCT
    const ignore = "@Metadata.ignorePropagatedAnnotations: true\n";
    const union = findEntity(view(`${ignore}define view entity ZRT_I_Distinct as select distinct from zrt_booking ${elements}union all select from zrt_booking ${elements}`).model, "ZRT_I_Distinct");
    expect([union?.distinct, union?.union?.[0]?.branch.distinct]).toEqual([true, undefined]);
    // as on SAP: no STRING
    expect(errors(view("define view entity ZRT_I_Distinct as select distinct from zrt_booking {\n  key carrier_id as CarrierID,\n  cast( carrier_id as abap.string ) as Text\n}\n"))).toEqual(["CDS022 ZRT_I_Distinct.Text: SELECT DISTINCT does not take an element of type STRING or RAWSTRING"]);
    for (const operator of ["except", "intersect"]) {
      const refused = view(`${ignore}define view entity ZRT_I_Distinct as select from zrt_booking ${elements}${operator} select from zrt_booking ${elements}`);
      expect(errors(refused)).toEqual([`CDS002 ZRT_I_Distinct: ${operator.toUpperCase()} is not supported yet`]);
      expect(refused.diagnostics.find((d) => d.code === "CDS002")?.line).toBe(5);
    }
  });

  it("checks the CDS hierarchies as SAP (D108)", () => {
    const SOURCE = `define view entity ZRT_I_Bk as select from zrt_booking
  association of many to one ZRT_I_Bk as _Parent on $projection.ParentId = _Parent.Id
{
  key booking_uuid as Id,
  parent_uuid as ParentId,
  booking_id as Number,
  _Parent
}
`;
    const hierarchy = (additions: string, source = "ZRT_I_Bk", association = "_Parent") =>
      build({
        "zrt_i_bk.ddls.asddls": SOURCE,
        "zrt_i_bkhier.ddls.asddls": `define hierarchy ZRT_I_BkHier as parent child hierarchy(\n  source ${source}\n  child to parent association ${association}\n${additions}\n)\n{\n  Id,\n  ParentId,\n  $node.hierarchy_level as HierLevel\n}\n`,
      });
    const errors = (r: ReturnType<typeof hierarchy>) => r.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`);
    const ok = hierarchy("  start where ParentId is initial\n  siblings order by Number descending");
    expect(errors(ok)).toEqual([]);
    expect(findEntity(ok.model, "ZRT_I_BkHier")).toMatchObject({
      source: "ZRT_I_Bk",
      hierarchy: { association: "_Parent", parent: [{ child: "ParentId", node: "Id" }], siblings: [{ element: "Number", descending: true }], multipleParents: "notAllowed", orphans: "ignore", cycles: "error" },
      fields: [{ name: "Id" }, { name: "ParentId" }, { name: "HierLevel", type: { kind: "int4" }, expression: { kind: "node", attribute: "hierarchy_level" } }],
    });
    // the parent is a UUID: no implicit START WHERE
    expect(errors(hierarchy("  siblings order by Number"))).toEqual(["CDS022 ZRT_I_BkHier: START WHERE is needed: it is implicit only when the parent node is numeric"]);
    expect(errors(hierarchy("  start where ParentId is initial"))).toEqual(["CDS022 ZRT_I_BkHier: SIBLINGS ORDER BY is mandatory in a CDS hierarchy"]);
    expect(errors(hierarchy("  start where ParentId is initial\n  siblings order by Number", "zrt_booking"))).toEqual(["CDS022 ZRT_I_BkHier: the source of a hierarchy must be a CDS view entity, not zrt_booking"]);
    expect(errors(hierarchy("  start where ParentId is initial\n  siblings order by Number", "ZRT_I_Bk", "_Other"))).toEqual(["CDS004 ZRT_I_BkHier: ZRT_I_Bk exposes no association _Other: the hierarchy association must be in its select list"]);
    expect(errors(hierarchy("  start where ParentId is initial\n  siblings order by Number\n  cycles breakup"))).toEqual(["CDS022 ZRT_I_BkHier: CYCLES BREAKUP needs MULTIPLE PARENTS ALLOWED"]);
    expect(errors(hierarchy("  start where ParentId is initial\n  siblings order by Number\n  generate spantree"))).toEqual(["CDS002 ZRT_I_BkHier: GENERATE SPANTREE is not supported yet"]);
  });

  it("reads RAP change documents and checks them as SAP (D119)", () => {
    const chdo = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_CHDO" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <CHDO>
    <OBJECTS>
     <TCDOBS>
      <OBJECT>ZRT_TRAVEL_CD</OBJECT>
      <TABNAME>ZRT_TRAVEL</TABNAME>
     </TCDOBS>
    </OBJECTS>
   </CHDO>
  </asx:values>
 </asx:abap>
</abapGit>
`;
    const dtel = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_DTEL" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <DD04V>
    <ROLLNAME>ZRT_CD_DESCRIPTION</ROLLNAME>
    <DDTEXT>Description</DDTEXT>
    <SCRTEXT_M>Description</SCRTEXT_M>
    <DATATYPE>CHAR</DATATYPE>
    <LENG>000256</LENG>
    <LOGFLAG>X</LOGFLAG>
   </DD04V>
  </asx:values>
 </asx:abap>
</abapGit>
`;
    const changeDocuments = (travel: string, booking = "", options: { strict?: boolean; chdo?: string | null } = {}) =>
      build({
        "zrt_travel_cd.chdo.xml": options.chdo === undefined ? chdo : options.chdo,
        "zrt_cd_description.dtel.xml": dtel,
        "zrt_travel.tabl.xml": (c: string) =>
          lf(c).replace(
            "<FIELDNAME>DESCRIPTION</FIELDNAME>\n     <ADMINFIELD>0</ADMINFIELD>\n     <INTTYPE>C</INTTYPE>\n     <INTLEN>000512</INTLEN>\n     <DATATYPE>CHAR</DATATYPE>\n     <LENG>000256</LENG>\n     <MASK>  CHAR</MASK>",
            "<FIELDNAME>DESCRIPTION</FIELDNAME>\n     <ROLLNAME>ZRT_CD_DESCRIPTION</ROLLNAME>\n     <COMPTYPE>E</COMPTYPE>",
          ),
        "zrt_r_travel.bdef.asbdef": (c: string) => {
          const source = lf(c)
            .replace("etag master LocalLastChangedAt\n{\n  create;", `etag master LocalLastChangedAt\n${travel}{\n  create;`)
            .replace("authorization dependent by _Travel\netag master LocalLastChangedAt\n{", `authorization dependent by _Travel\netag master LocalLastChangedAt\n${booking.includes("{") ? booking : `${booking}{`}`);
          return options.strict === false ? source.replace("strict ( 2 );\n", "") : source;
        },
      });
    const errors = (r: ReturnType<typeof changeDocuments>) => r.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.line ?? 0}:${d.column ?? 0} ${d.message}`);
    const master = "changedocuments master utc ( ZRT_TRAVEL_CD )\n";

    const ok = changeDocuments(master, "changedocuments dependent by _Travel\n{\n  changedocuments ( update : none, delete : data );\n");
    expect(errors(ok)).toEqual([]);
    expect(findEntityBehavior(ok.model, "ZRT_R_Travel")?.entity.changeDocuments).toEqual({ kind: "master", object: "ZRT_TRAVEL_CD", utc: true, logging: { create: "key", update: "data", delete: "key" }, fields: ["Description"] });
    // a CDS simple type with @AbapCatalog.typeSpec.changeDocumentRelevant: true is relevant, as a data element with the flag
    const types = fixtureVariant({ "zrt_cd_status.drty.acds": "@AbapCatalog.typeSpec.changeDocumentRelevant: true\ndefine type zrt_cd_status : abap.char(1);\n", "zrt_cd_description.dtel.xml": dtel });
    const dictionary = new Dictionary(loadProject(types.dir), new Diagnostics());
    types.cleanup();
    expect([dictionary.dataElement("ZRT_CD_STATUS")?.changeDocument, dictionary.dataElement("ZRT_CD_DESCRIPTION")?.changeDocument, dictionary.dataElement("SYSUUID_X16")?.changeDocument]).toEqual([true, true, undefined]);
    expect(findEntityBehavior(ok.model, "ZRT_R_Booking")?.entity.changeDocuments).toEqual({ kind: "dependent", by: "_Travel", logging: { create: "key", update: "none", delete: "data" }, fields: [] });
    expect(ok.model.services).toMatchObject({ changeDocuments: true });

    // the change document object is in the sources, and readable
    expect(errors(changeDocuments(master.replace("ZRT_TRAVEL_CD", "ZRT_OTHER_CD")))).toEqual(["BDEF037 9:30 unknown change document object ZRT_OTHER_CD (add its abapGit file zrt_other_cd.chdo.xml to the sources)"]);
    expect(errors(changeDocuments(master, "", { chdo: "<abapGit><asx:abap><asx:values><TABL/></asx:values></asx:abap></abapGit>" }))).toEqual([
      "DDIC011 1:1 ZRT_TRAVEL_CD: the change document object (CHDO) could not be read",
      "BDEF037 9:30 unknown change document object ZRT_TRAVEL_CD (add its abapGit file zrt_travel_cd.chdo.xml to the sources)",
    ]);
    // the logging options (BDEF036)
    expect(errors(changeDocuments(master, "{\n  changedocuments ( create : data );\n"))).toEqual(["BDEF036 58:3 ZRT_R_Booking: logging options need changedocuments master or changedocuments dependent in the entity behavior characteristics"]);
    expect(errors(changeDocuments(master, "changedocuments dependent\n{\n  changedocuments ( update : key, create : data, create : none, copy : data );\n"))).toEqual([
      "BDEF036 59:21 ZRT_R_Booking: update : key is not possible, update logs none or data",
      "BDEF036 59:50 ZRT_R_Booking: the logging option of create is specified twice",
      "BDEF036 59:65 ZRT_R_Booking: unknown logging option copy (create, update, delete)",
    ]);
    // the structure of the change documents (BDEF035)
    expect(errors(changeDocuments("", "changedocuments dependent\n"))).toEqual(["BDEF035 56:1 ZRT_R_Booking: changedocuments dependent needs a change documents master entity in the BO"]);
    expect(errors(changeDocuments(master, "changedocuments master ( ZRT_TRAVEL_CD )\n"))).toEqual(["BDEF035 57:1 ZRT_R_Booking: a RAP BO has at most one change documents master entity (ZRT_R_Travel is one)"]);
    expect(errors(changeDocuments(master, "", { strict: false }))).toEqual(["BDEF035 8:1 change documents need BDEF strict mode (strict or strict ( 2 ))"]);
    expect(errors(changeDocuments("changedocuments master for persistent tables ( ZRT_TRAVEL_CD )\n"))).toEqual(["BDEF035 9:24 ZRT_R_Travel: changedocuments master for persistent tables is not available in ABAP Cloud"]);
  });

  it("carries the ALPHA conversion exit of a domain and warns on another exit (D150)", () => {
    const doma = (name: string, type: string, exit: string) =>
      `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n   <DD01V>\n    <DOMNAME>${name}</DOMNAME>\n    <DATATYPE>${type}</DATATYPE>\n    <LENG>000010</LENG>\n    <CONVEXIT>${exit}</CONVEXIT>\n   </DD01V>\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
    const dtel = (name: string, domain: string) =>
      `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n   <DD04V>\n    <ROLLNAME>${name}</ROLLNAME>\n    <DOMNAME>${domain}</DOMNAME>\n   </DD04V>\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
    const variant = fixtureVariant({
      "zrt_alpha.doma.xml": doma("ZRT_ALPHA", "CHAR", "ALPHA"),
      "zrt_matn1.doma.xml": doma("ZRT_MATN1", "CHAR", "MATN1"),
      "zrt_alphanum.doma.xml": doma("ZRT_ALPHANUM", "NUMC", "ALPHA"),
      "zrt_alpha_id.dtel.xml": dtel("ZRT_ALPHA_ID", "ZRT_ALPHA"),
      "zrt_matn1_id.dtel.xml": dtel("ZRT_MATN1_ID", "ZRT_MATN1"),
    });
    const diagnostics = new Diagnostics();
    const dictionary = new Dictionary(loadProject(variant.dir), diagnostics);
    variant.cleanup();
    expect(dictionary.dataElement("ZRT_ALPHA_ID")?.type).toEqual({ kind: "char", length: 10, dataElement: "ZRT_ALPHA_ID", conversionExit: "ALPHA" });
    expect(dictionary.dataElement("ZRT_MATN1_ID")?.type).toEqual({ kind: "char", length: 10, dataElement: "ZRT_MATN1_ID" });
    expect(diagnostics.items.map((d) => `${d.code} ${d.severity} ${path.basename(d.file ?? "")}:${d.line ?? 0} ${d.message}`).sort()).toEqual([
      "DDIC012 warning zrt_alphanum.doma.xml:9 domain ZRT_ALPHANUM: the conversion exit ALPHA is applied to a CHAR domain only; the values of type NUMC are exchanged as stored",
      "DDIC012 warning zrt_matn1.doma.xml:9 domain ZRT_MATN1: the conversion exit MATN1 is not applied (ALPHA only); the values are exchanged in their internal format",
    ]);
    expect(edmTypeOf({ kind: "char", length: 10, conversionExit: "ALPHA" })).toEqual({ type: "Edm.String", maxLength: 10, alpha: true });
  });

  it("checks late numbering as SAP (D109)", () => {
    const late = (bdef: (b: string) => string, saver = "    METHODS adjust_numbers REDEFINITION.") =>
      build({
        "zrt_lord.ddls.asddls": "@ClientHandling.type: #CLIENT_DEPENDENT\n@AbapCatalog.deliveryClass: #APPLICATION_DATA\ndefine table entity ZRT_LORD {\n  key OrderNo : abap.numc(8);\n  Description : abap.char(40);\n}\n",
        "zrt_litem.ddls.asddls": "@ClientHandling.type: #CLIENT_DEPENDENT\n@AbapCatalog.deliveryClass: #APPLICATION_DATA\ndefine table entity ZRT_LITEM {\n  key OrderNo : abap.numc(8);\n  key ItemNo : abap.numc(4);\n}\n",
        "zrt_r_lorder.ddls.asddls": "define root view entity ZRT_R_LOrder as select from ZRT_LORD composition [0..*] of ZRT_R_LItem as _Item {\n  key OrderNo,\n  Description,\n  _Item\n}\n",
        "zrt_r_litem.ddls.asddls": "define view entity ZRT_R_LItem as select from ZRT_LITEM association to parent ZRT_R_LOrder as _Order on $projection.OrderNo = _Order.OrderNo {\n  key OrderNo,\n  key ItemNo,\n  _Order\n}\n",
        "zrt_r_lorder.bdef.asbdef": bdef(`managed implementation in class zbp_rt_lorder unique;
strict ( 2 );
define behavior for ZRT_R_LOrder alias LOrder
persistent table zrt_lord
late numbering
lock master
authorization master ( global )
{
  create;
  field ( readonly ) OrderNo;
  association _Item { create; }
}
define behavior for ZRT_R_LItem alias LItem
persistent table zrt_litem
late numbering
lock dependent by _Order
authorization dependent by _Order
{
  field ( readonly ) OrderNo, ItemNo;
  association _Order;
}
`),
        "zbp_rt_lorder.clas.abap": "CLASS zbp_rt_lorder DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zrt_r_lorder.\nENDCLASS.\nCLASS zbp_rt_lorder IMPLEMENTATION.\nENDCLASS.\n",
        "zbp_rt_lorder.clas.locals_imp.abap": `CLASS lhc_lorder DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR LOrder RESULT result.
ENDCLASS.
CLASS lhc_lorder IMPLEMENTATION.
  METHOD get_global_authorizations.
  ENDMETHOD.
ENDCLASS.
CLASS lsc_zrt_r_lorder DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
${saver}
ENDCLASS.
CLASS lsc_zrt_r_lorder IMPLEMENTATION.
${saver === "" ? "" : "  METHOD adjust_numbers.\n  ENDMETHOD."}
ENDCLASS.
`,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_R_LOrder as LOrder;\n  expose ZRT_R_LItem as LItem;"),
      });
    const errors = (r: ReturnType<typeof late>) => r.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`);
    const ok = late((b) => b);
    expect(errors(ok)).toEqual([]);
    expect(ok.model.behaviors.find((b) => b.name === "ZRT_R_LORDER")).toMatchObject({ entities: [{ lateNumbering: { inPlace: false } }, { lateNumbering: { inPlace: false } }], saver: { adjustNumbers: { method: "adjust_numbers" } } });
    expect(errors(late((b) => b.replace("persistent table zrt_litem\nlate numbering\n", "persistent table zrt_litem\n")))).toEqual(["BDEF032 ZRT_R_LItem: the child of ZRT_R_LOrder, which has late numbering, needs late numbering too"]);
    expect(errors(late((b) => b, ""))).toEqual(["ABP002 saver class LSC_ZRT_R_LORDER must redefine adjust_numbers (late numbering)"]);
  });

  it("checks the parameters of view entities and their actual parameters (D107)", () => {
    const views = (byStatus: string, open: string) =>
      build({
        "zrt_i_bystatus.ddls.asddls": `define view entity ZRT_I_ByStatus\n  with parameters ${byStatus}\n  as select from zrt_travel { key travel_uuid as Id, overall_status as Status }\n  where overall_status = $parameters.p_status\n`,
        "zrt_i_open.ddls.asddls": `define view entity ZRT_I_Open as select from ${open} { key Id }\n`,
        "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_ByStatus as ByStatus;\n  expose ZRT_I_Open as Open;"),
      })
        .diagnostics.filter((d) => d.severity === "error")
        .map((d) => `${d.code} ${d.message}`);
    const ok = build({
      "zrt_i_bystatus.ddls.asddls": "define view entity ZRT_I_ByStatus\n  with parameters p_status : abap.char(1)\n  as select from zrt_travel { key travel_uuid as Id }\n  where overall_status = $parameters.p_status\n",
      "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_ByStatus as ByStatus;"),
    });
    expect(findEntity(ok.model, "ZRT_I_ByStatus")).toMatchObject({ parameters: [{ name: "p_status", type: { kind: "char", length: 1 } }], where: { right: { kind: "parameter", name: "p_status", setting: "rapt.p_zrt_i_bystatus__p_status" } } });
    expect(views("p_status : abap.char(1)", "ZRT_I_ByStatus( p_status: 'O' )")).toEqual([]);
    expect(views("p_status : abap.char(1)", "ZRT_I_ByStatus")).toEqual(["CDS022 ZRT_I_Open: the parameter p_status of ZRT_I_ByStatus is not given"]);
    expect(views("p_status : abap.char(1)", "ZRT_I_ByStatus( p_other: 'O' )")).toEqual(["CDS004 ZRT_I_Open: ZRT_I_ByStatus has no parameter p_other", "CDS022 ZRT_I_Open: the parameter p_status of ZRT_I_ByStatus is not given"]);
    expect(views("p_status : zunknown", "ZRT_I_ByStatus( p_status: 'O' )")[0]).toMatch(/^CDS014 ZRT_I_ByStatus: parameter p_status: unknown type zunknown/);
  });

  it("reports invalid expressions with CDS022", () => {
    const message = (line: string): string[] =>
      build(withElement(line))
        .diagnostics.filter((d) => d.severity === "error")
        .map((d) => `${d.code} ${d.message}`);
    expect(message("null as Nothing")).toEqual(["CDS022 ZRT_R_Travel.Nothing: the type of NULL cannot be inferred: use CAST( NULL AS type )"]);
    expect(message("description + 1 as Bad")).toEqual(["CDS022 ZRT_R_Travel.Bad: operator + needs numeric operands (char); use CAST or a function"]);
    expect(message("cast( description as zunknown_type ) as Bad")).toEqual([
      "CDS022 ZRT_R_Travel.Bad: unknown type zunknown_type in CAST (a built-in type abap.xxx or a data element of the sources)",
    ]);
    expect(message("$projection.B + 1 as A,\n      $projection.A + 1 as B")).toEqual([
      "CDS022 ZRT_R_Travel.B: circular reference through $projection.A",
      "CDS022 ZRT_R_Travel.A: $projection.B is not a valid element",
    ]);
  });
});

describe("copy action of an instance hierarchy (D118)", () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => cleanup?.());

  const NODE_FILES = {
    "zrt_node.ddls.asddls":
      "@ClientHandling.type: #CLIENT_DEPENDENT\n@AbapCatalog.deliveryClass: #APPLICATION_DATA\ndefine table entity ZRT_NODE {\n  key NodeId : abap.char(4);\n  ParentId : abap.char(4);\n  Seq : abap.int4;\n}\n",
    "zrt_i_node.ddls.asddls":
      "@OData.hierarchy.recursiveHierarchy: [{ entity.name: 'ZRT_I_NodeHier' }]\ndefine root view entity ZRT_I_Node as select from ZRT_NODE\n  association of many to one ZRT_I_Node as _Parent on $projection.ParentId = _Parent.NodeId\n{\n  key NodeId,\n  ParentId,\n  Seq,\n  _Parent\n}\n",
    "zrt_i_nodehier.ddls.asddls":
      "define hierarchy ZRT_I_NodeHier as parent child hierarchy(\n  source ZRT_I_Node\n  child to parent association _Parent\n  start where ParentId is initial\n  siblings order by Seq\n)\n{\n  key NodeId,\n  ParentId\n}\n",
    "zbp_rt_i_node.clas.abap": "CLASS zbp_rt_i_node DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zrt_i_node.\nENDCLASS.\n\nCLASS zbp_rt_i_node IMPLEMENTATION.\nENDCLASS.\n",
    "zbp_rt_i_node.clas.xml": "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<abapGit version=\"v1.0.0\" serializer=\"LCL_OBJECT_CLAS\" serializer_version=\"v1.0.0\">\n <asx:abap xmlns:asx=\"http://www.sap.com/abapxml\" version=\"1.0\">\n  <asx:values>\n   <VSEOCLASS>\n    <CLSNAME>ZBP_RT_I_NODE</CLSNAME>\n    <LANGU>E</LANGU>\n    <DESCRIPT>Nodes</DESCRIPT>\n    <STATE>1</STATE>\n    <CLSCCINCL>X</CLSCCINCL>\n    <FIXPT>X</FIXPT>\n    <UNICODE>X</UNICODE>\n    <ABSTRACT>X</ABSTRACT>\n   </VSEOCLASS>\n  </asx:values>\n </asx:abap>\n</abapGit>\n",
    "zrt_ui_travel.srvd.srvdsrv": (c: string) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Node as Node;"),
  };
  const HANDLER = `CLASS lhc_node DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_instance_features FOR INSTANCE FEATURES
      IMPORTING keys REQUEST requested_features FOR Node RESULT result.
    METHODS copyNode FOR MODIFY
      IMPORTING keys FOR ACTION Node~copyNode.
ENDCLASS.

CLASS lhc_node IMPLEMENTATION.
  METHOD get_instance_features.
  ENDMETHOD.
  METHOD copyNode.
    MODIFY ENTITIES OF zrt_i_node IN LOCAL MODE
      ENTITY Node
        CREATE FIELDS ( NodeId ParentId ) WITH VALUE #( FOR key IN keys ( %cid = key-%cid NodeId = |{ key-NodeId }C| ) )
      MAPPED DATA(created).
    mapped-node = created-node.
  ENDMETHOD.
ENDCLASS.
`;
  const bdef = (body: string): string =>
    `managed implementation in class zbp_rt_i_node unique;\nstrict ( 2 );\n\ndefine behavior for ZRT_I_Node alias Node\npersistent table zrt_node\nlock master\nauthorization master ( none )\n{\n  create;\n  update;\n  delete;\n${body}}\n`;
  const HIERARCHY = "  instance hierarchy ZRT_I_NodeHier\n  {\n    copy action ( features : instance ) copyNode;\n  }\n";

  function build(body: string, handler = HANDLER, more: Parameters<typeof fixtureVariant>[0] = {}): { model: Model | undefined; diagnostics: Diagnostic[] } {
    const variant = fixtureVariant({ ...NODE_FILES, "zrt_i_node.bdef.asbdef": bdef(body), "zbp_rt_i_node.clas.locals_imp.abap": handler, ...more });
    cleanup = variant.cleanup;
    const { model, diagnostics } = buildModel(loadProject(variant.dir));
    return { model, diagnostics: diagnostics.items };
  }
  const messages = (r: { diagnostics: Diagnostic[] }, severity = "error") => r.diagnostics.filter((d) => d.severity === severity).map((d) => `${d.code} ${d.message}`);

  it("is an instance-bound factory action of one instance, with its handler FOR MODIFY", () => {
    const ok = build(HIERARCHY);
    expect(messages(ok)).toEqual([]);
    const node = ok.model === undefined ? undefined : findEntityBehavior(ok.model, "ZRT_I_Node")?.entity;
    expect(node?.instanceHierarchy).toEqual({ hierarchy: "ZRT_I_NodeHier", copyAction: "copyNode" });
    expect(node?.actions).toEqual([
      expect.objectContaining({ name: "copyNode", kind: "action", static: false, factory: true, copy: true, features: "instance", factoryCardinality: { min: 1, max: 1 }, handler: expect.objectContaining({ method: "copynode" }) }),
    ]);
  });

  it("needs its handler in the behavior pool", () => {
    const missing = build(HIERARCHY, HANDLER.replace("    METHODS copyNode FOR MODIFY\n      IMPORTING keys FOR ACTION Node~copyNode.\n", "").replace(/  METHOD copyNode\.[\s\S]*?ENDMETHOD\.\n/, ""));
    expect(messages(missing)).toEqual(["ABP002 no handler method for action Node~copyNode"]);
  });

  it("is defined in an instance hierarchy only, once, and names a CDS hierarchy of the entity (BDEF033, BDEF034)", () => {
    const outside = build("  copy action copyNode;\n");
    expect(outside.diagnostics.filter((d) => d.code === "BDEF034")).toEqual([
      {
        severity: "error",
        code: "BDEF034",
        message: "copy action copyNode: a copy action is defined in an instance hierarchy (instance hierarchy CDSHierarchy { copy action copyNode; })",
        file: "src/zrt_i_node.bdef.asbdef",
        line: 12,
        column: 3,
      },
    ]);
    expect(messages(build("  instance hierarchy ZRT_I_NodeHier\n  {\n    copy action copyNode;\n    copy action copyAgain;\n  }\n"))).toEqual([
      "BDEF034 copy action copyAgain: an instance hierarchy has one copy action (copyNode)",
    ]);
    expect(messages(build("  instance hierarchy ZRT_I_Unknown\n  {\n    copy action copyNode;\n  }\n"))).toEqual(["BDEF033 instance hierarchy ZRT_I_Unknown: unknown CDS entity"]);
    expect(messages(build("  instance hierarchy ZRT_I_Node\n  {\n    copy action copyNode;\n  }\n"))).toEqual(["BDEF033 instance hierarchy ZRT_I_Node: ZRT_I_Node is not a CDS hierarchy"]);
    const other = build(HIERARCHY.replace("ZRT_I_NodeHier", "ZRT_I_OtherHier"), HANDLER, {
      "zrt_i_other.ddls.asddls": "define view entity ZRT_I_Other as select from ZRT_NODE\n  association of many to one ZRT_I_Other as _Parent on $projection.ParentId = _Parent.NodeId\n{\n  key NodeId,\n  ParentId,\n  Seq,\n  _Parent\n}\n",
      "zrt_i_otherhier.ddls.asddls": "define hierarchy ZRT_I_OtherHier as parent child hierarchy(\n  source ZRT_I_Other\n  child to parent association _Parent\n  start where ParentId is initial\n  siblings order by Seq\n)\n{\n  key NodeId\n}\n",
    });
    expect(other.diagnostics.filter((d) => d.code === "BDEF033")).toEqual([
      expect.objectContaining({ message: "instance hierarchy ZRT_I_OtherHier: the source of the hierarchy is ZRT_I_Other, not ZRT_I_Node", line: 12, column: 22 }),
    ]);
  });

  it("ignores the other statements of the instance hierarchy with a warning, and refuses it in a projection BDEF", () => {
    const reorder = build("  instance hierarchy ZRT_I_NodeHier\n  {\n    managed reorder action changeNextSibling;\n    field ( hierarchy-index ) Seq;\n    copy action ( lock : none ) copyNode external 'CopyNode';\n  }\n");
    expect(messages(reorder)).toEqual([]);
    expect(messages(reorder, "warning").filter((m) => m.startsWith("BDEF003"))).toEqual([
      "BDEF003 instance hierarchy: not supported yet and ignored: managed reorder action changeNextSibling;",
      "BDEF003 instance hierarchy: not supported yet and ignored: field ( hierarchy-index ) Seq;",
      "BDEF003 copy action copyNode: option lock : none is ignored",
      "BDEF003 copy action copyNode: external 'CopyNode' is ignored (the OData name is copyNode)",
    ]);
    const projection = build(HIERARCHY, HANDLER, { "zrt_c_travel.bdef.asbdef": (c: string) => c.replace("  use action copyTravel;", "  use action copyTravel;\n  instance hierarchy ZRT_I_NodeHier { }") });
    expect(messages(projection)).toEqual(["BDEF012 instance hierarchy belongs to the base BDEF: a projection BDEF reuses its hierarchy actions with use action"]);
  });
});
