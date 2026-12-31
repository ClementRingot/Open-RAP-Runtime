import * as abaplint from "@abaplint/core";
import { describe, expect, it } from "vitest";
import { Diagnostics, type Diagnostic } from "../src/diagnostics.js";
import { parseEml } from "../src/gen/abap/eml.js";
import { abapSources, generateAbap } from "../src/gen/abap/generate.js";
import { toks } from "../src/gen/abap/tokens.js";
import { loadProject } from "../src/input/project.js";
import { buildModel } from "../src/ir/builder.js";
import { FIXTURE_DIR, fixtureVariant, readFixture } from "./helpers.js";

const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";
const I = "zrap_dt_zrt_r_travel";

function generate(changes: Parameters<typeof fixtureVariant>[0] = {}): Promise<{ diagnostics: Diagnostic[]; output: Awaited<ReturnType<typeof generateAbap>>; rewritten: string }> {
  const variant = Object.keys(changes).length === 0 ? undefined : fixtureVariant(changes);
  const project = loadProject(variant?.dir ?? FIXTURE_DIR);
  try {
    const { model, diagnostics } = buildModel(project);
    if (model === undefined) {
      throw new Error("no model");
    }
    const rewritten = abapSources(project, model, new Diagnostics()).find((s) => s.fileName === ABP)?.content ?? "";
    return generateAbap(project, model, diagnostics).then((output) => ({ diagnostics: diagnostics.items, output, rewritten }));
  } finally {
    variant?.cleanup();
  }
}

/** The tokens of one ABAP statement, without its final period. */
function statementTokens(statement: string): ReturnType<typeof toks> {
  const source = `CLASS lcl DEFINITION. PUBLIC SECTION. METHODS m. ENDCLASS.\nCLASS lcl IMPLEMENTATION.\n  METHOD m.\n    ${statement}\n  ENDMETHOD.\nENDCLASS.`;
  const registry = new abaplint.Registry().addFile(new abaplint.MemoryFile("zrapt_probe.prog.abap", source));
  registry.parse();
  const file = (registry.getFirstObject() as abaplint.ABAPObject).getABAPFiles()[0] as abaplint.ABAPFile;
  const found = file.getStatements().find((s) => s.getStart().getRow() === 4);
  return toks(found?.getTokens() ?? []).slice(0, -1);
}

describe("EML parser", () => {
  it("reads the long form with several entities, operations and responses", () => {
    const eml = parseEml(
      statementTokens(
        "READ ENTITIES OF zrt_r_travel IN LOCAL MODE ENTITY Travel ALL FIELDS WITH CORRESPONDING #( keys ) RESULT DATA(travels) BY \\_Booking FIELDS ( BookingID ) WITH VALUE #( ( %tky = x ) ) RESULT DATA(bookings) LINK DATA(links) ENTITY Booking FROM lt_keys RESULT lt_result FAILED DATA(failed_read) REPORTED reported.",
      ),
    );
    expect(eml.kind).toBe("read");
    if (eml.kind !== "read") return;
    expect(eml.mode).toBe("local");
    expect(eml.bdef?.str).toBe("zrt_r_travel");
    expect(eml.groups.map((g) => [g.entity.str, g.operations.map((o) => o.kind)])).toEqual([
      ["Travel", ["read", "readBy"]],
      ["Booking", ["read"]],
    ]);
    expect(eml.failed?.tokens.map((t) => t.str).join("")).toBe("DATA(failed_read)");
    expect(eml.reported?.tokens.map((t) => t.str)).toEqual(["reported"]);
  });

  it("reads forms abaplint does not parse", () => {
    const eml = parseEml(statementTokens("MODIFY ENTITIES OF zrt_r_travel ENTITY Travel CREATE AUTO FILL CID SET FIELDS WITH VALUE #( ( TravelID = '1' ) ) CREATE BY \\_Booking SET FIELDS WITH lt_bookings MAPPED DATA(m)."));
    expect(eml.kind).toBe("modify");
    if (eml.kind !== "modify") return;
    expect(eml.groups[0]?.operations).toMatchObject([
      { kind: "create", autoFillCid: true, fields: { kind: "set" } },
      { kind: "createBy", autoFillCid: false, fields: { kind: "set" } },
    ]);
    expect(eml.mapped).toBeDefined();
  });

  it("reads the short forms, COMMIT and ROLLBACK", () => {
    const short = parseEml(statementTokens("MODIFY ENTITY IN LOCAL MODE zrt_r_travel UPDATE FIELDS ( Description ) WITH lt_update FAILED DATA(f)."));
    expect(short).toMatchObject({ kind: "modify", mode: "local", groups: [{ operations: [{ kind: "update", fields: { kind: "list" } }] }] });
    expect(parseEml(statementTokens("COMMIT ENTITIES RESPONSE OF zrt_r_travel FAILED DATA(cf) REPORTED DATA(cr)."))).toMatchObject({ kind: "commit", simulation: false, responses: [{ bdef: { str: "zrt_r_travel" } }] });
    expect(parseEml(statementTokens("ROLLBACK ENTITIES."))).toEqual({ kind: "rollback" });
  });

  it("keeps a component that looks like a keyword inside an operand", () => {
    const eml = parseEml(statementTokens("READ ENTITIES OF zrt_r_travel ENTITY Travel FROM ls_data-result RESULT DATA(r)."));
    if (eml.kind !== "read") throw new Error("read expected");
    const operation = eml.groups[0]?.operations[0];
    expect(operation?.kind === "read" ? operation.source.tokens.map((t) => t.str).join("") : "").toBe("ls_data-result");
  });

  it("reads CONVERT KEY and COMMIT ENTITIES BEGIN … END (D150)", () => {
    expect(parseEml(statementTokens("COMMIT ENTITIES BEGIN RESPONSE OF zrt_r_order FAILED DATA(f)."))).toMatchObject({ kind: "commit", begin: true, simulation: false, responses: [{ bdef: { str: "zrt_r_order" } }] });
    expect(parseEml(statementTokens("COMMIT ENTITIES END."))).toEqual({ kind: "commitEnd" });
    expect(parseEml(statementTokens("CONVERT KEY OF zrt_r_order FROM ls_mapped-%pid TO DATA(key)."))).toMatchObject({ kind: "convertKey", entity: { str: "zrt_r_order" }, temporary: false });
    const temporary = parseEml(statementTokens("CONVERT KEY OF zrt_r_order FROM TEMPORARY VALUE #( %pid = m-%pid %tmp = m-%key ) TO key."));
    expect(temporary).toMatchObject({ kind: "convertKey", temporary: true });
    expect(temporary.kind === "convertKey" ? temporary.to.tokens.map((t) => t.str) : []).toEqual(["key"]);
    expect(parseEml(statementTokens("CONVERT KEY OF (name) FROM pid TO key."))).toMatchObject({ kind: "convertKey", name: { tokens: [{ str: "name" }] } });
  });

  it("reads the dynamic forms (D239)", () => {
    expect(parseEml(statementTokens("MODIFY ENTITIES IN LOCAL MODE OPERATIONS lt_operations FAILED DATA(f)."))).toMatchObject({ kind: "operations", statement: "modify", mode: "local", operations: { tokens: [{ str: "lt_operations" }] } });
    expect(parseEml(statementTokens("READ ENTITIES OPERATIONS lt_operations."))).toMatchObject({ kind: "operations", statement: "read" });
    expect(parseEml(statementTokens("GET PERMISSIONS ONLY GLOBAL FEATURES OPERATIONS lt_permissions."))).toMatchObject({ kind: "operations", statement: "permissions", only: "GLOBAL FEATURES" });
    expect(parseEml(statementTokens("SET LOCKS lt_locks FAILED f."))).toMatchObject({ kind: "operations", statement: "locks" });
    expect(parseEml(statementTokens("COMMIT ENTITIES RESPONSES OF roots FAILED f."))).toMatchObject({ kind: "commit", dynamic: { roots: { tokens: [{ str: "roots" }] } } });
    expect(() => parseEml(statementTokens("READ ENTITIES OPERATIONS lt_operations MAPPED m."))).toThrow(/unexpected MAPPED|MAPPED/);
  });
});

describe("ABAP generation of the fixture", () => {
  it("rewrites, checks and transpiles the behavior pool", async () => {
    const { diagnostics, output } = await generate();
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(output?.entry).toBe("init.mjs");
    const paths = output?.modules.map((m) => m.path) ?? [];
    expect(paths).toEqual(expect.arrayContaining(["init.mjs", "zbp_rt_r_travel.clas.mjs", "zbp_rt_r_travel.clas.locals.mjs", `${I}.intf.mjs`, "zrap_eml.clas.mjs"]));
    const locals = output?.modules.find((m) => m.path === "zbp_rt_r_travel.clas.locals.mjs")?.content ?? "";
    expect(locals).toContain("abap.Classes['ZRAP_EML'].read_by_association(");
    expect(locals).toContain('abap.Classes[\'CLAS-ZBP_RT_R_TRAVEL-LHC_TRAVEL\']');
  });

  it("has no %assoc in the authorization types: a creation by association is authorized as an update (D85)", () => {
    const project = loadProject(FIXTURE_DIR);
    const { model } = buildModel(project);
    if (model === undefined) {
      throw new Error("no model");
    }
    const types = abapSources(project, model, new Diagnostics()).find((s) => s.fileName.startsWith(I))?.content ?? "";
    const structure = (name: string): string => {
      const start = types.indexOf(`BEGIN OF ${name}`);
      const end = types.indexOf(`END OF ${name}`, start);
      return start < 0 || end < 0 ? "" : types.slice(start, end);
    };
    for (const name of ["ts_e1_gauth_req", "ts_e1_iauth_req", "ts_e1_iauth_r"]) {
      expect(structure(name)).toContain("%update");
      expect(structure(name)).not.toContain("%assoc");
    }
    // the failed responses keep it
    expect(structure("ts_e1_failr")).toContain("%assoc");
  });

  it("gives the tables of the derived types the secondary keys of SAP (D241)", () => {
    const project = loadProject(FIXTURE_DIR);
    const { model } = buildModel(project);
    if (model === undefined) throw new Error("no model");
    const types = abapSources(project, model, new Diagnostics()).find((s) => s.fileName.startsWith(I))?.content ?? "";
    const keys = (table: string): string[] => [...(new RegExp(`\\b${table} TYPE STANDARD TABLE OF \\w+ WITH EMPTY KEY([^.,]*)`).exec(types)?.[1] ?? "").matchAll(/SORTED KEY (.+?) COMPONENTS (.+)/g)].map((m) => `${m[1]}: ${m[2]}`);
    expect(keys("tt_e1_keys")).toEqual(["entity: traveluuid", "id: traveluuid"]);
    expect(keys("tt_e1_cre")).toEqual(["cid: %cid", "entity: traveluuid", "id: traveluuid"]);
    expect(keys("tt_e1_b1_link")).toEqual(["entity: source-traveluuid", "id: source-traveluuid"]);
  });

  it("keeps the line numbers of the original sources", async () => {
    const { rewritten } = await generate();
    expect(rewritten.split("\n").length).toBe(readFixture(ABP).split("\n").length);
  });

  it("types the handler definitions with the derived types", async () => {
    const { rewritten } = await generate();
    expect(rewritten).toContain(`METHODS validateDates IMPORTING keys TYPE ${I}=>tt_e1_keys CHANGING failed TYPE ${I}=>ts_failed_late reported TYPE ${I}=>ts_reported_late`);
    expect(rewritten).toContain(`METHODS acceptTravel IMPORTING keys TYPE ${I}=>tt_e1_a1_imp CHANGING result TYPE ${I}=>tt_e1_a1_res mapped TYPE ${I}=>ts_mapped_early`);
    expect(rewritten).toContain(`METHODS get_global_authorizations IMPORTING requested_authorizations TYPE ${I}=>ts_e1_gauth_req CHANGING result TYPE ${I}=>ts_e1_gauth_res`);
    expect(rewritten).toContain(`METHODS calculateTotalPrice IMPORTING keys TYPE ${I}=>tt_e2_keys`);
  });

  it("lowers EML to the kernel, with explicit types and hoisted declarations", async () => {
    const { rewritten } = await generate();
    expect(rewritten).toContain(
      `DATA bookings TYPE ${I}=>tt_e1_b1_rres. zrap_eml=>begin( bdef = \`ZRT_R_TRAVEL\` local = abap_true ). zrap_eml=>read_by_association( EXPORTING bdef = \`ZRT_R_TRAVEL\` entity = \`ZRT_R_TRAVEL\` association = \`_BOOKING\` fields = \`TRAVELUUID FLIGHTPRICE CURRENCYCODE\` keys = CORRESPONDING ${I}=>tt_e1_b1_rimp( travels ) CHANGING result = bookings ). zrap_eml=>end( ).`,
    );
    expect(rewritten).toContain(`zrap_eml=>execute( bdef = \`ZRT_R_TRAVEL\` entity = \`ZRT_R_TRAVEL\` action = \`RECALCTOTALPRICE\` rows = CORRESPONDING ${I}=>tt_e1_a4_imp( keys ) ).`);
    expect(rewritten).toContain("zrap_eml=>end( CHANGING failed = failed ).");
  });

  it("accepts EML forms abaplint does not parse", async () => {
    const { diagnostics } = await generate({
      [ABP]: (c) =>
        c.replace(
          "    READ ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        ALL FIELDS WITH CORRESPONDING #( keys )\n      RESULT DATA(travels).",
          "    MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        CREATE BY \\_Booking AUTO FILL CID SET FIELDS WITH VALUE #( FOR k IN keys ( %tky = k-%tky %target = VALUE #( ( BookingID = '0001' ) ) ) )\n      MAPPED DATA(created).\n    READ ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        ALL FIELDS WITH CORRESPONDING #( keys )\n      RESULT DATA(travels).",
        ),
    });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("reports unknown EML names on the original position", async () => {
    const { diagnostics } = await generate({ [ABP]: (c) => c.replace("FIELDS ( BeginDate EndDate )", "FIELDS ( BeginDate EndDat )") });
    const line = readFixture(ABP).split("\n").findIndex((l) => l.includes("FIELDS ( BeginDate EndDate )")) + 1;
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: "ABP006", message: "Travel has no field EndDat", file: `src/${ABP}`, line }));
  });

  it("refuses CONVERT KEY of an entity without late numbering (D150)", async () => {
    const { diagnostics } = await generate({ [ABP]: (c) => c.replace("  METHOD get_instance_features.", "  METHOD get_instance_features.\n    CONVERT KEY OF zrt_r_travel FROM '00' TO DATA(final_key).") });
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: "ABP006", message: "CONVERT KEY OF zrt_r_travel: the entity has no late numbering", file: `src/${ABP}` }));
  });

  it("types feature control with the operations, actions and fields declared with features only", async () => {
    const withUpdate = (c: string): string => c.replace("%action-acceptTravel = COND #(", "%update = if_abap_behv=>fc-o-disabled\n                        %action-acceptTravel = COND #(");
    const undeclared = await generate({ [ABP]: withUpdate });
    expect(undeclared.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP004", file: `src/${ABP}`, message: expect.stringMatching(/%update/i) }));
    const declared = await generate({ [ABP]: withUpdate, "zrt_r_travel.bdef.asbdef": (c) => c.replace(/^(\s*)update\b[^;]*;/m, "$1update ( features : instance );") });
    expect(declared.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const deduct = await generate({ [ABP]: (c) => c.replace("%action-acceptTravel = COND #(", "%action-deductDiscount = if_abap_behv=>fc-o-disabled\n                        %action-acceptTravel = COND #(") });
    expect(deduct.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP004", message: expect.stringMatching(/deductDiscount/i) }));
  });

  it("reports typing errors of the rewritten code on the original line", async () => {
    const { diagnostics } = await generate({ [ABP]: (c) => c.replace("%element-EndDate = if_abap_behv=>mk-on ) TO reported-travel.\n      ENDIF.", "%element-EndDat = if_abap_behv=>mk-on ) TO reported-travel.\n      ENDIF.") });
    const error = diagnostics.find((d) => d.code === "ABP004");
    expect(error).toMatchObject({ file: `src/${ABP}` });
    expect(readFixture(ABP).split("\n")[(error?.line ?? 0) - 1]).toContain("%element-EndDate");
  });

  it("accepts EML on a projection (D227) and reports unsupported statements", async () => {
    const projection = await generate({ [ABP]: (c) => c.replace("MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        EXECUTE reCalcTotalPrice\n        FROM CORRESPONDING #( keys ).", "MODIFY ENTITIES OF zrt_c_travel\n      ENTITY Travel\n        EXECUTE acceptTravel\n        FROM CORRESPONDING #( keys ).") });
    expect(projection.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const renamed = await generate({
      [ABP]: (c) => c.replace("MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        EXECUTE reCalcTotalPrice\n        FROM CORRESPONDING #( keys ).", "MODIFY ENTITIES OF zrt_c_travel\n      ENTITY Travel\n        EXECUTE acceptTravel\n        FROM CORRESPONDING #( keys )."),
      "zrt_c_travel.ddls.asddls": (c) => c.replace("      CreatedBy,", "      CreatedBy as Author,"),
    });
    expect(renamed.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP007", message: expect.stringContaining("Author") }));
    const write = await generate({ [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", "    UPDATE zrt_travel SET description = 'x' WHERE travel_id = '1'.\n    DELETE travels WHERE OverallStatus IS NOT INITIAL.") });
    expect(write.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP007", message: expect.stringContaining("UPDATE on a database table is only possible in the saver class") }));
    const loop = await generate({ [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", "    SELECT travel_id FROM zrt_travel INTO @DATA(one_id).\n    ENDSELECT.\n    DELETE travels WHERE OverallStatus IS NOT INITIAL.") });
    expect(loop.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP007", message: expect.stringContaining("SELECT … ENDSELECT with a field list into an inline declaration is not supported") }));
    const package_ = await generate({ [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", "    DATA ids TYPE STANDARD TABLE OF zrt_travel-travel_id WITH EMPTY KEY.\n    SELECT travel_id FROM zrt_travel INTO TABLE @ids PACKAGE SIZE 10.\n    ENDSELECT.\n    DELETE travels WHERE OverallStatus IS NOT INITIAL.") });
    expect(package_.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP007", message: expect.stringContaining("PACKAGE SIZE") }));
  });

  it("accepts ABAP SQL reads of the tables and CDS entities of the project (D26)", async () => {
    const reads = [
      "    SELECT SINGLE travel_id FROM zrt_travel WHERE travel_uuid = @( VALUE sysuuid_x16( ) ) INTO @DATA(first_id).",
      "    SELECT FROM zrt_r_booking FIELDS BookingID, FlightPrice WHERE TravelUUID IS NOT NULL ORDER BY BookingID INTO TABLE @DATA(bookings_db).",
      "    DATA count_db TYPE int8.",
      "    SELECT COUNT(*) FROM zrt_c_travel INTO @count_db.",
      "    DATA ls_travel TYPE zrt_r_travel.",
      "    SELECT SINGLE @abap_true FROM zrt_travel WHERE travel_id = '00000001' INTO @DATA(exists).",
      "    SELECT SINGLE FROM zrt_travel AS t FIELDS MAX( t~travel_id ) AS max_id INTO @FINAL(max_id).",
      "    SELECT MIN( BeginDate ) FROM zrt_r_travel INTO @DATA(first_date).",
      "    IF exists = abap_true AND max_id > first_date. ENDIF.",
      "    SELECT SINGLE FROM zrt_travel FIELDS SUM( booking_fee ) INTO @DATA(fees).",
      "    SELECT AVG( booking_fee ) FROM zrt_travel INTO @DATA(average_fee).",
      "    SELECT COUNT( DISTINCT currency_code ) FROM zrt_travel INTO @DATA(currencies).",
      "    DATA one_id TYPE zrt_travel-travel_id.",
      "    SELECT travel_id FROM zrt_travel WHERE travel_id <> @one_id INTO @one_id.",
      "      DATA(found) = one_id.",
      "    ENDSELECT.",
      "    DATA rows TYPE STANDARD TABLE OF i WITH EMPTY KEY.",
      "    DATA offset TYPE int8.",
      "    LOOP AT rows INTO DATA(row) FROM offset + 1 TO lines( rows ).",
      "    ENDLOOP.",
      "    SELECT FROM zrt_r_travel AS t INNER JOIN zrt_r_booking AS b ON b~TravelUUID = t~TravelUUID FIELDS t~TravelID, b~BookingID",
      "      FOR ALL ENTRIES IN @keys WHERE t~TravelUUID = @keys-TravelUUID AND b~BookingID <> @ls_travel-TravelID INTO TABLE @DATA(joined).",
    ].join("\n");
    const { diagnostics, rewritten } = await generate({ [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", `${reads}\n    DELETE travels WHERE OverallStatus IS NOT INITIAL.`) });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // the targets abaplint does not type are declared; host components after an alias stay as written (transpiler 2.15)
    expect(rewritten).toContain("DATA exists TYPE abap_boolean. SELECT SINGLE @abap_true FROM zrt_travel WHERE travel_id = '00000001' INTO @exists.");
    expect(rewritten).toContain("DATA max_id TYPE zrt_travel-travel_id. SELECT SINGLE FROM zrt_travel AS t FIELDS MAX( t~travel_id ) AS max_id INTO @max_id.");
    expect(rewritten).toContain("WHERE t~TravelUUID = @keys-TravelUUID AND b~BookingID <> @ls_travel-TravelID INTO TABLE @DATA(joined).");
    // D102: aggregates typed, a SELECT loop with a field list read into a table, integer LOOP bounds
    expect(rewritten).toContain("DATA fees TYPE zrt_travel-booking_fee. SELECT SINGLE FROM zrt_travel FIELDS SUM( booking_fee ) INTO @fees.");
    expect(rewritten).toContain("DATA average_fee TYPE f. SELECT AVG( booking_fee ) FROM zrt_travel INTO @average_fee.");
    expect(rewritten).toContain("DATA currencies TYPE int8. SELECT COUNT( DISTINCT currency_code ) FROM zrt_travel INTO @currencies.");
    expect(rewritten).toContain("DATA lt_rapt_select_1 LIKE STANDARD TABLE OF one_id WITH EMPTY KEY. SELECT travel_id FROM zrt_travel WHERE travel_id <> @one_id INTO TABLE @lt_rapt_select_1. LOOP AT lt_rapt_select_1 INTO one_id.");
    expect(rewritten).toMatch(/DATA\(found\) = one_id\.\n\s*ENDLOOP\./);
    expect(rewritten).toContain("LOOP AT rows INTO DATA(row) FROM CONV i( offset + 1 ) TO CONV i( lines( rows ) ).");
  });

  it("transpiles a table with a UTCLONG column, typed CHAR 27 in its shadow table (D117)", async () => {
    // @abaplint/core 2.120.126 types a UTCLONG field of a table as utclong, which the database
    // schema of @abaplint/transpiler 2.14.41 rejects (the run of the transpiler throws)
    const { diagnostics, output } = await generate({
      "zrt_stamp.ddls.asddls": "@ClientHandling.type: #CLIENT_DEPENDENT\n@AbapCatalog.deliveryClass: #APPLICATION_DATA\n@AccessControl.authorizationCheck: #NOT_REQUIRED\n@EndUserText.label: 'Stamps'\ndefine table entity ZRT_STAMP\n{\n  key StampId : abap.char(4);\n      ChangedAt : abap.utcl;\n}\n",
      [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", "    SELECT SINGLE ChangedAt FROM zrt_stamp WHERE StampId = 'A' INTO @DATA(changed_at).\n    DELETE travels WHERE OverallStatus IS NOT INITIAL."),
    });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(output?.modules.length).toBeGreaterThan(0);
  });

  it("types the saver of an additional or unmanaged save and allows its ABAP SQL writes", async () => {
    const saver = [
      "CLASS lsc_zrt_r_travel DEFINITION INHERITING FROM cl_abap_behavior_saver.",
      "  PROTECTED SECTION.",
      "    METHODS save_modified REDEFINITION.",
      "    METHODS cleanup REDEFINITION.",
      "ENDCLASS.",
      "CLASS lsc_zrt_r_travel IMPLEMENTATION.",
      "  METHOD save_modified.",
      "    INSERT zrt_travel FROM TABLE @create-travel MAPPING FROM ENTITY.",
      "    UPDATE zrt_travel FROM TABLE @update-travel INDICATORS SET STRUCTURE %control MAPPING FROM ENTITY.",
      "    DELETE zrt_booking FROM TABLE @delete-booking MAPPING FROM ENTITY.",
      "    DATA ls_travel TYPE zrt_travel.",
      "    UPDATE zrt_travel SET description = @( zrap_eml=>sql_value( ls_travel-description ) ) WHERE travel_uuid = @ls_travel-travel_uuid.",
      "    INSERT zrt_travel FROM @ls_travel.",
      "    MODIFY zrt_travel FROM TABLE @( VALUE #( ( ls_travel ) ) ).",
      "    INSERT INTO zrt_travel VALUES @ls_travel.",
      "    DELETE zrt_travel FROM @ls_travel.",
      "    APPEND new_message_with_text( text = 'saved' ) TO reported-%other.",
      "  ENDMETHOD.",
      "  METHOD cleanup.",
      "  ENDMETHOD.",
      "ENDCLASS.",
    ].join("\n");
    const additional = (c: string): string => c.replace("managed implementation in class", "managed with additional save implementation in class");
    const { diagnostics, rewritten } = await generate({ "zrt_r_travel.bdef.asbdef": additional, [ABP]: (c) => `${c}\n${saver}\n` });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(rewritten).toContain("METHODS save_modified IMPORTING create TYPE zrap_dt_zrt_r_travel=>ts_request_change update TYPE zrap_dt_zrt_r_travel=>ts_request_change delete TYPE zrap_dt_zrt_r_travel=>ts_request_delete CHANGING reported TYPE zrap_dt_zrt_r_travel=>ts_reported_late.");
    expect(rewritten).toContain("zrap_eml=>sql_write( operation = `UPDATE` table = `ZRT_TRAVEL` rows = update-travel indicators = abap_true ).");
    // D102: the classic writes from a work area or a table are written by the kernel, exactly
    expect(rewritten).toContain("zrap_eml=>sql_write_table( operation = `INSERT` table = `ZRT_TRAVEL` row = ls_travel ).");
    expect(rewritten).toContain("zrap_eml=>sql_write_table( operation = `MODIFY` table = `ZRT_TRAVEL` rows = VALUE #( ( ls_travel ) ) ).");
    expect(rewritten).toContain("zrap_eml=>sql_write_table( operation = `DELETE` table = `ZRT_TRAVEL` row = ls_travel ).");
    expect(rewritten.match(/sql_write_table\( operation = `INSERT`/g)).toHaveLength(2);
    // D218: the value of a SET, exactly
    expect(rewritten).toContain("UPDATE zrt_travel SET description = @( zrap_eml=>sql_value( ls_travel-description ) ) WHERE travel_uuid = @ls_travel-travel_uuid.");
    // no saver, a saver without save option
    const missing = await generate({ "zrt_r_travel.bdef.asbdef": additional });
    expect(missing.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP002", message: expect.stringContaining("needs a saver class") }));
    const unused = await generate({ [ABP]: (c) => `${c}\n${saver}\n` });
    expect(unused.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP003", message: expect.stringContaining("is not called") }));
  });

  it("converts enumerated objects to the name of their constant where ABAP does (D102)", async () => {
    const types = "    TYPES: BEGIN OF ENUM ty_mode BASE TYPE c,\n             mode_read VALUE IS INITIAL,\n             mode_write VALUE 'W',\n           END OF ENUM ty_mode.\n";
    const code = [
      "    DATA mode TYPE ty_mode.",
      "    DATA copy TYPE ty_mode.",
      "    DATA text TYPE string.",
      "    mode = mode_write.",
      "    copy = mode.",
      "    text = mode.",
      "    text = |{ mode WIDTH = 12 }| && mode_read && CONV string( mode ) && CONV c( mode ).",
      "    IF mode = mode_read. ENDIF.",
      "    DELETE travels WHERE OverallStatus IS NOT INITIAL.",
    ].join("\n");
    const { diagnostics, rewritten } = await generate({ [ABP]: (c) => c.replace("CLASS lhc_travel DEFINITION INHERITING FROM cl_abap_behavior_handler.\n  PRIVATE SECTION.\n", `CLASS lhc_travel DEFINITION INHERITING FROM cl_abap_behavior_handler.\n  PRIVATE SECTION.\n${types}`).replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", code) });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const call = (operand: string): string => `zrap_eml=>enum_text( value = CONV c( ${operand} ) members = \`[["MODE_READ",""],["MODE_WRITE","W"]]\` )`;
    expect(rewritten).toContain("    mode = mode_write.\n    copy = mode.\n");
    expect(rewritten).toContain(`    text = ${call("mode")}.`);
    expect(rewritten).toContain(`    text = |{ ${call("mode")} WIDTH = 12 }| && ${call("mode_read")} && CONV string( ${call("mode")} ) && CONV c( ${call("mode")} ).`);
    expect(rewritten).toContain("    IF mode = mode_read. ENDIF.");
  });

  it("reports SELECT results that abaplint cannot type and unknown tables", async () => {
    const line = readFixture(ABP).split("\n").findIndex((l) => l === "    DELETE travels WHERE OverallStatus IS NOT INITIAL.") + 1;
    const untyped = await generate({ [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", "    SELECT SINGLE FROM zrt_travel FIELDS booking_fee * 2 AS fees INTO @DATA(fees). DELETE travels WHERE OverallStatus IS NOT INITIAL.") });
    expect(untyped.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP009", message: expect.stringContaining("inline declaration fees"), file: `src/${ABP}`, line }));
    const unknown = await generate({ [ABP]: (c) => c.replace("    DELETE travels WHERE OverallStatus IS NOT INITIAL.", "    SELECT SINGLE carrier_id FROM zrt_carrier INTO @DATA(carrier). DELETE travels WHERE OverallStatus IS NOT INITIAL.") });
    expect(unknown.diagnostics).toContainEqual(expect.objectContaining({ code: "ABP004", file: `src/${ABP}`, line }));
  });
});
