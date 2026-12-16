/**
 * Business object interfaces (decision D160, step 1): the checks of the compiler. A BDEF
 * `interface;` is defined on views with provider contract transactional_interface, projecting the
 * elements of one business object under their names; EML on it is limited to what it uses.
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { newBusinessObject } from "../src/authoring/new.js";
import { generateApplication } from "../src/build.js";
import { loadProject } from "../src/input/project.js";

const TRAVEL = fileURLToPath(new URL("../../../fixtures/travel", import.meta.url));
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const TRAVEL_TP = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Travel (BO interface)'
define root view entity ZRT_I_Travel_TP
  provider contract transactional_interface
  as projection on ZRT_R_Travel
{
  key TravelUUID,
      TravelID,
      BookingFee,
      CurrencyCode,
      Description,
      LocalLastChangedAt,
      _Booking : redirected to composition child ZRT_I_Booking_TP
}
`;

const BOOKING_TP = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Booking (BO interface)'
define view entity ZRT_I_Booking_TP
  as projection on ZRT_R_Booking
{
  key BookingUUID,
      TravelUUID,
      BookingID,
      _Travel : redirected to parent ZRT_I_Travel_TP
}
`;

const BDEF = `interface;

define behavior for ZRT_I_Travel_TP alias Travel
{
  use update;
  use action deductDiscount;
  use association _Booking;
}

define behavior for ZRT_I_Booking_TP alias Booking
{
  use update;
  use association _Travel;
}
`;

/** The Travel fixture with its BO interface, and `abap` at the end of the method deductDiscount. */
async function build(abap: string, files: Record<string, string> = {}): Promise<Array<{ code: string; message: string; line: number | undefined }>> {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-interface-"));
  dirs.push(dir);
  cpSync(TRAVEL, dir, { recursive: true });
  const all: Record<string, string> = { "zrt_i_travel_tp.ddls.asddls": TRAVEL_TP, "zrt_i_booking_tp.ddls.asddls": BOOKING_TP, "zrt_i_travel_tp.bdef.asbdef": BDEF, ...files };
  for (const [file, content] of Object.entries(all)) {
    writeFileSync(path.join(dir, "src", file), content);
  }
  const pool = path.join(dir, "src", "zbp_rt_r_travel.clas.locals_imp.abap");
  const source = readFileSync(pool, "utf8");
  const end = source.indexOf("  ENDMETHOD.", source.indexOf("  METHOD deductDiscount."));
  writeFileSync(pool, `${source.slice(0, end)}${abap}\n${source.slice(end)}`);
  const result = await generateApplication(loadProject(dir), { transpile: false, scaffold: false });
  return result.diagnostics.errors().map((d) => ({ code: d.code, message: d.message, line: d.line }));
}

describe("business object interfaces (D160, step 1): checks", () => {
  it("builds EML on the interface: the fields, operations and actions it uses", async () => {
    expect(
      await build(`    READ ENTITIES OF zrt_i_travel_tp ENTITY Travel FIELDS ( BookingFee Description ) WITH CORRESPONDING #( keys ) RESULT DATA(via_interface).
    READ ENTITIES OF zrt_i_travel_tp ENTITY Travel BY \\_Booking FIELDS ( BookingID ) WITH CORRESPONDING #( keys ) RESULT DATA(bookings).
    MODIFY ENTITIES OF zrt_i_travel_tp ENTITY Travel UPDATE FIELDS ( Description ) WITH VALUE #( FOR k IN keys ( %tky = k-%tky Description = 'x' ) ).`),
    ).toEqual([]);
  });

  it("refuses what the interface does not use or expose, and the local mode", async () => {
    const errors = await build(`    MODIFY ENTITIES OF zrt_i_travel_tp ENTITY Travel DELETE FROM VALUE #( FOR k IN keys ( %tky = k-%tky ) ).`);
    expect(errors).toEqual([expect.objectContaining({ code: "ABP006", message: "Travel of the BO interface ZRT_I_TRAVEL_TP has no use delete" })]);
    expect(await build(`    READ ENTITIES OF zrt_i_travel_tp ENTITY Travel FIELDS ( AgencyID ) WITH CORRESPONDING #( keys ) RESULT DATA(hidden).`)).toEqual([
      expect.objectContaining({ code: "ABP006", message: "Travel has no field AgencyID" }),
    ]);
    expect(await build(`    MODIFY ENTITIES OF zrt_i_travel_tp ENTITY Travel EXECUTE acceptTravel FROM CORRESPONDING #( keys ).`)).toEqual([
      expect.objectContaining({ code: "ABP006", message: expect.stringContaining("acceptTravel") }),
    ]);
    expect(await build(`    READ ENTITIES OF zrt_i_travel_tp IN LOCAL MODE ENTITY Travel FIELDS ( BookingFee ) WITH CORRESPONDING #( keys ) RESULT DATA(local).`)).toEqual([
      expect.objectContaining({ code: "ABP006", message: expect.stringContaining("IN LOCAL MODE is not allowed on the BO interface ZRT_I_TRAVEL_TP") }),
    ]);
  });

  it("refuses an interface on a view that is not a transactional interface, or that renames an element", async () => {
    expect(await build("", { "zrt_i_travel_tp.ddls.asddls": TRAVEL_TP.replace("transactional_interface", "transactional_query") })).toEqual([
      expect.objectContaining({ code: "BDEF026", message: "ZRT_I_Travel_TP: a BO interface must be defined on a projection view with provider contract transactional_interface" }),
    ]);
    expect(await build("", { "zrt_i_travel_tp.ddls.asddls": TRAVEL_TP.replace("      Description,", "      Description as Purpose,") })).toEqual([
      expect.objectContaining({ code: "BDEF026", message: expect.stringContaining("ZRT_I_Travel_TP.Purpose: an element of a BO interface keeps the name of the element of ZRT_R_Travel it projects") }),
    ]);
    expect(await build("", { "zrt_i_travel_tp.bdef.asbdef": BDEF.replace("alias Travel", "alias Trip") })).toEqual([
      expect.objectContaining({ code: "BDEF026", message: expect.stringContaining("the alias Trip of a BO interface is the alias of its base entity (Travel") }),
    ]);
  });
});

/**
 * A workspace (D160, step 2): core, the Travel fixture with its BO interface (released with
 * `released`); agency, a BO whose determination runs `abap` on the interface of core.
 */
async function buildAgency(abap: string, released: string[], draft = false, numberRanges?: unknown, core_: { files?: Record<string, string>; deductDiscount?: string } = {}): Promise<Awaited<ReturnType<typeof generateApplication>>> {
  const root = mkdtempSync(path.join(tmpdir(), "rapt-interface-components-"));
  dirs.push(root);
  const core = path.join(root, "core");
  cpSync(TRAVEL, core, { recursive: true });
  for (const [file, content] of Object.entries({ "zrt_i_travel_tp.ddls.asddls": TRAVEL_TP, "zrt_i_booking_tp.ddls.asddls": BOOKING_TP, "zrt_i_travel_tp.bdef.asbdef": BDEF, ...core_.files })) {
    writeFileSync(path.join(core, "src", file), content);
  }
  if (core_.deductDiscount !== undefined) {
    const corePool = path.join(core, "src", "zbp_rt_r_travel.clas.locals_imp.abap");
    const coreSource = readFileSync(corePool, "utf8");
    const coreEnd = coreSource.indexOf("  ENDMETHOD.", coreSource.indexOf("  METHOD deductDiscount."));
    writeFileSync(corePool, `${coreSource.slice(0, coreEnd)}${core_.deductDiscount}\n${coreSource.slice(coreEnd)}`);
  }
  writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released }));
  if (numberRanges !== undefined) {
    writeFileSync(path.join(core, "rapt", "number-ranges.json"), JSON.stringify(numberRanges));
  }
  if (draft) {
    // the draft variant of the fixture (fixtures/variants.json)
    const variants = JSON.parse(readFileSync(path.join(TRAVEL, "..", "variants.json"), "utf8")) as Record<string, { files: Record<string, Array<[string, string]> | null> }>;
    for (const [file, replacements] of Object.entries(variants["draft"]?.files ?? {})) {
      const target = path.join(core, "src", file);
      let content = readFileSync(target, "utf8");
      for (const [from, to] of replacements ?? []) content = content.replace(from, to);
      writeFileSync(target, content);
    }
  }
  const agency = path.join(root, "agency");
  expect(newBusinessObject(agency, "Note", { prefix: "ZAG" }).error).toBeUndefined();
  mkdirSync(path.join(agency, "rapt"), { recursive: true });
  writeFileSync(path.join(agency, "rapt", "config.json"), JSON.stringify({ components: [{ name: "core", source: "../core" }] }));
  const pool = path.join(agency, "src", "zbp_ag_r_note.clas.locals_imp.abap");
  const source = readFileSync(pool, "utf8");
  const end = source.indexOf("  ENDMETHOD.", source.indexOf("  METHOD setStatus."));
  writeFileSync(pool, `${source.slice(0, end)}${abap}\n${source.slice(end)}`);
  return generateApplication(loadProject(agency), { transpile: false, scaffold: false });
}

const READ_TRAVEL = `    READ ENTITIES OF zrt_i_travel_tp ENTITY Travel FIELDS ( Description ) WITH VALUE #( ( TravelUUID = CONV #( '00000000000000000000000000000001' ) ) ) RESULT DATA(travels).`;

describe("business object interfaces across components (D160, step 2)", () => {
  it("runs the business object of the component behind its released interface, on its tables", async () => {
    const result = await buildAgency(READ_TRAVEL, ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"]);
    expect(result.diagnostics.errors()).toEqual([]);
    const model = result.model;
    expect(model?.behaviors.filter((b) => b.component !== undefined).map((b) => [b.name, b.implementationType])).toEqual([
      ["ZRT_I_TRAVEL_TP", "interface"],
      ["ZRT_R_TRAVEL", "managed"],
    ]);
    // the entities of the BO are those of the application, the tables those of the component
    expect(model?.entities.find((e) => e.name === "ZRT_R_Travel")?.component).toBeUndefined();
    expect(model?.tables.filter((t) => t.component === "core").map((t) => t.name)).toEqual(["zrt_booking", "zrt_travel"]);
    const schema = result.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    expect(schema).toContain(`-- the table zrt_travel of the business object of the component core (D160)\n-- D160 writes "rapt_component_core"."zrt_travel"\nCREATE VIEW "zrt_travel" AS SELECT`);
    expect(schema).toContain(`FROM "rapt_component_core"."zrt_travel";`);
    expect(schema).not.toMatch(/CREATE TABLE IF NOT EXISTS "zrt_/);
    // its foreign keys are those of the component
    expect(schema).not.toContain(`ALTER TABLE "zrt_booking"`);
    // step 3: the business roles of the component and its authorization objects, for its AUTHORITY-CHECK
    expect(model?.authorizations?.objects.map((o) => o.name)).toEqual(["ZAO_TRAVL"]);
    expect(model?.authorizations?.roles.find((r) => r.name === "travel_manager")?.authorizations).toEqual([expect.objectContaining({ object: "ZAO_TRAVL" })]);
    // the tables of the business object written by the application: their grants are checked at the start
    expect(schema).toContain(`-- D160 writes "rapt_component_core"."zrt_travel"\nCREATE VIEW "zrt_travel"`);
  });

  it("uses the number range objects of the component in its schema (step 3)", async () => {
    const result = await buildAgency(READ_TRAVEL, ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"], false, { ZRT_DISC: { "01": { from: "1000", to: "9999" } } });
    expect(result.diagnostics.errors()).toEqual([]);
    expect(result.model?.componentNumberRanges).toEqual({ ZRT_DISC: "core" });
    expect(result.model?.numberRanges).toBeUndefined();
    const schema = result.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    expect(schema).toContain(`CREATE VIEW "rapt_number_range@core" AS SELECT`);
    expect(schema).toContain(`FROM "rapt_component_core"."rapt_number_range";`);
  });

  it("builds the views the behavior pool of the component reads, released or not", async () => {
    // a view of the component, not released: its own code reads it, as on SAP
    const fee = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Booking fee of a travel'
define view entity ZRT_I_TravelFee
  as select from zrt_travel
{
  key travel_uuid as TravelUUID,
      booking_fee as BookingFee
}
`;
    const select = `    SELECT SINGLE BookingFee FROM zrt_i_travelfee WHERE TravelUUID = @( CONV sysuuid_x16( '00000000000000000000000000000001' ) ) INTO @DATA(fee).`;
    const result = await buildAgency(READ_TRAVEL, ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"], false, undefined, { files: { "zrt_i_travelfee.ddls.asddls": fee }, deductDiscount: select });
    expect(result.diagnostics.errors()).toEqual([]);
    const schema = result.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    expect(schema).toContain(`CREATE VIEW "zrt_i_travelfee" AS SELECT`);
    // the application itself still reads only what the component releases
    const own = await buildAgency(`${READ_TRAVEL}\n${select}`, ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"], false, undefined, { files: { "zrt_i_travelfee.ddls.asddls": fee } });
    expect(own.diagnostics.errors().map((d) => d.code)).toEqual(["CMP001"]);
  });

  it("refuses an interface the component does not release (CMP001)", async () => {
    const result = await buildAgency(READ_TRAVEL, []);
    expect(result.diagnostics.errors().map((d) => [d.code, d.message])).toEqual([
      ["CMP001", expect.stringContaining("ZRT_I_TRAVEL_TP of the component core is not released for use in other software components")],
    ]);
  });

  it("reads the draft tables of a draft business object in the schema of the component", async () => {
    const result = await buildAgency(READ_TRAVEL, ["ZRT_I_TRAVEL_TP", "ZRT_I_BOOKING_TP"], true);
    expect(result.diagnostics.errors()).toEqual([]);
    expect(result.model?.behaviors.find((b) => b.name === "ZRT_R_TRAVEL")?.draft).toBe(true);
    const schema = result.files.find((f) => f.path === "db/schema.sql")?.content ?? "";
    expect(schema).toContain(`-- the table zrt_d_travel of the business object of the component core (D160)\n-- D160 writes "rapt_component_core"."zrt_d_travel"\nCREATE VIEW "zrt_d_travel" AS SELECT`);
    expect(schema).toMatch(/"DraftEntityLastChangeDateTime"\nFROM "rapt_component_core"\."zrt_d_travel";/);
    expect(schema).not.toContain(`CREATE TABLE IF NOT EXISTS "zrt_d_travel"`);
    // the draft administration of the component (step 3)
    for (const table of ["rapt_draft_admin", "rapt_draft_user", "rapt_draft_message"]) {
      expect(schema).toContain(`CREATE VIEW "${table}@core" AS SELECT`);
    }
    expect(schema).not.toContain(`CREATE TABLE IF NOT EXISTS "rapt_draft_admin"`);
  });
});
