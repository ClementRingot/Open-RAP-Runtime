/**
 * Business object interfaces across software components (decision D158, step 2): the core
 * application releases the BO interface of its travels (C1); the agency application reads them
 * with EML on the interface (READ ENTITIES) and ABAP SQL on its view. The agency runs the business
 * object of core itself, on the tables of core: views of its schema on the tables of the schema
 * of core, on one database.
 */

import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { componentReads } from "../src/db/component-schema.js";
import { applySchema, createDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { interfaceWorkspace, NOTES, type InterfaceWorkspace } from "./bo-interface-files.js";
import { SEED, T1 } from "./helpers.js";

const READ_TRAVEL = `    " the travel of the note, in core: its key by ABAP SQL on the interface view, its data by EML
    LOOP AT instances INTO DATA(note).
      SELECT SINGLE TravelUUID FROM zrt_i_travel_tp WHERE TravelID = @note-NoteID INTO @DATA(travel_uuid).
      CHECK sy-subrc = 0.
      READ ENTITIES OF zrt_i_travel_tp
        ENTITY Travel
          FIELDS ( Description ) WITH VALUE #( ( TravelUUID = travel_uuid ) )
        RESULT DATA(travels).
      CHECK travels IS NOT INITIAL.
      MODIFY ENTITIES OF zag_r_note IN LOCAL MODE
        ENTITY Note
          UPDATE FIELDS ( Description )
          WITH VALUE #( ( %tky = note-%tky Description = travels[ 1 ]-Description ) ).
    ENDLOOP.`;

let workspace: InterfaceWorkspace;
let coreSchema = "";
let agency: InterfaceWorkspace["agency"];

beforeAll(async () => {
  workspace = await interfaceWorkspace("interfaces", READ_TRAVEL);
  ({ coreSchema, agency } = workspace);
}, 180_000);

afterAll(() => {
  workspace.remove();
});

describe("business object interfaces across components (D158, step 2)", () => {
  it("runs the business object of the component on its tables, never its own copy of them", () => {
    expect(agency.model.behaviors.map((b) => [b.name, b.implementationType, b.component])).toEqual([
      ["ZAG_C_NOTE", "projection", undefined],
      ["ZAG_R_NOTE", "managed", undefined],
      ["ZRT_I_TRAVEL_TP", "interface", "core"],
      ["ZRT_R_TRAVEL", "managed", "core"],
    ]);
    expect(agency.model.tables.filter((t) => t.component !== undefined).map((t) => t.name)).toEqual(["zrt_booking", "zrt_travel"]);
    // views of the agency on the tables of core, never tables of its own
    expect(agency.schema).not.toMatch(/CREATE TABLE IF NOT EXISTS "zrt_/);
    expect(agency.schema).toContain(`CREATE VIEW "zrt_travel" AS SELECT`);
    expect([...componentReads(agency.schema)].map(([c, r]) => [c, [...r].sort()])).toEqual([["core", ["zrt_booking", "zrt_travel"]]]);
    // the interface is never exposed by the agency
    expect(agency.metadata).not.toContain("ZRT_I_Travel_TP");
  });

  it("reads the travels of core with EML on the released interface, in its own LUW", async () => {
    const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    try {
      await pglite.exec("SET TIME ZONE 'UTC'; CREATE SCHEMA core; CREATE SCHEMA agency; SET search_path TO core");
      await applySchema(db, coreSchema);
      await pglite.exec(SEED);
      await pglite.exec("SET search_path TO agency");
      await applySchema(db, agency.schema);
      const rap = await RapRuntime.load(agency.model, agency.abapDir);
      const app = await createApp({ model: agency.model, metadata: agency.metadata, db, rap });
      await app.ready();
      try {
        const response = await app.inject({ method: "POST", url: `${NOTES}Note`, headers: { "content-type": "application/json" }, payload: { NoteID: "00000001", Description: "to fill" } });
        expect(response.statusCode, response.body).toBe(201);
        // the determination of the agency read the travel 00000001 of core: its description
        expect(response.json()).toMatchObject({ NoteID: "00000001", Description: "Paris and Rome", Status: "N" });
        // a note on no travel keeps its description
        const other = await app.inject({ method: "POST", url: `${NOTES}Note`, headers: { "content-type": "application/json" }, payload: { NoteID: "00000099", Description: "no travel" } });
        expect(other.json()).toMatchObject({ Description: "no travel" });
      } finally {
        await app.close();
      }
      // the agency wrote its notes in its schema, and nothing in core
      const notes = await sql<{ n: number }>`SELECT count(*)::int AS n FROM agency.zag_note`.execute(db);
      expect(notes.rows[0]?.n).toBe(2);
      const travel = await sql<{ description: string }>`SELECT description FROM core.zrt_travel WHERE travel_uuid = ${T1}`.execute(db);
      expect(travel.rows[0]?.description).toBe("Paris and Rome");
    } finally {
      await db.destroy();
    }
  }, 60_000);
});
