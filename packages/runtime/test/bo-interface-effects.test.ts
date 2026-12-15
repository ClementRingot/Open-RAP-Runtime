/**
 * Business object interfaces across software components (decision D160, step 4): what the business
 * object of core does when the agency saves it goes where core would have it. Its change documents
 * are written in the tables of core, with its change numbers; its application jobs are scheduled in
 * the table of core, whose scheduler runs them; its RAP business events are raised in the LUW of
 * the agency, consumed after its commit, and published with the event bindings of core; its
 * e-mails, rendered with the templates of core, are sent after the commit of the agency.
 */

import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { componentWrites } from "../src/db/component-schema.js";
import { applySchema, createDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { INTERFACE_FILES, interfaceWorkspace, NOTES, type InterfaceWorkspace } from "./bo-interface-files.js";
import { SEED, T1 } from "./helpers.js";

/** The determination of the agency: the travel of the note changed, accepted and discounted, in core. */
const SAVE_TRAVEL = `    " the travel of the note, in core: its description, accepted, a discount
    LOOP AT instances INTO DATA(note).
      SELECT SINGLE TravelUUID FROM zrt_i_travel_tp WHERE TravelID = @note-NoteID INTO @DATA(travel_uuid).
      CHECK sy-subrc = 0.
      " its change history, read by core in its change documents: the number of changes, after the description
      READ ENTITIES OF zrt_i_travel_tp
        ENTITY Travel
          EXECUTE changeDocs FROM VALUE #( ( TravelUUID = travel_uuid ) )
        RESULT DATA(history).
      DELETE history WHERE %param-TableName = 'HEADER' OR %param-TableName = 'LATER'.
      DATA(description) = COND string( WHEN history IS INITIAL THEN note-Description ELSE |{ note-Description } ({ lines( history ) } changes)| ).
      MODIFY ENTITIES OF zrt_i_travel_tp
        ENTITY Travel
          UPDATE FIELDS ( Description ) WITH VALUE #( ( TravelUUID = travel_uuid Description = description ) )
        FAILED DATA(failed_update).
      MODIFY ENTITIES OF zrt_i_travel_tp
        ENTITY Travel
          EXECUTE acceptTravel FROM VALUE #( ( TravelUUID = travel_uuid ) )
        FAILED DATA(failed_accept).
      MODIFY ENTITIES OF zrt_i_travel_tp
        ENTITY Travel
          EXECUTE deductDiscount FROM VALUE #( ( TravelUUID = travel_uuid %param-DiscountPercent = 10 ) )
        FAILED DATA(failed_discount).
      IF failed_update IS NOT INITIAL OR failed_accept IS NOT INITIAL OR failed_discount IS NOT INITIAL.
        MODIFY ENTITIES OF zag_r_note IN LOCAL MODE
          ENTITY Note
            UPDATE FIELDS ( Description )
            WITH VALUE #( ( %tky = note-%tky Description = 'refused' ) ).
      ENDIF.
    ENDLOOP.`;

let workspace: InterfaceWorkspace;

beforeAll(async () => {
  workspace = await interfaceWorkspace("bo-interface-effects", SAVE_TRAVEL, {
    variants: ["events", "jobs", "mail", "changedocs"],
    core: { "zrt_i_travel_tp.bdef.asbdef": (INTERFACE_FILES["zrt_i_travel_tp.bdef.asbdef"] as string).replace("  use action deductDiscount;", "  use action deductDiscount;\n  use action acceptTravel;\n  use function changeDocs;") },
  });
}, 300_000);

afterAll(() => workspace?.remove());

describe("BO interfaces across components, what core does on save (D160, step 4)", () => {
  it("reads the objects core saves with: its event bindings, job templates, e-mail templates; never its own", () => {
    const { model, schema } = workspace.agency;
    expect(model.events?.bindings.map((b) => [b.type, b.bdef, b.event])).toEqual([["z.rap.Travel.Created.v1", "ZRT_R_TRAVEL", "TravelCreated"]]);
    expect(model.jobs?.templates.map((t) => [t.name, t.component]).sort()).toEqual([
      ["ZRT_TRAVEL_JOB_T", "core"],
      ["ZRT_TRAVEL_LEGACY_T", "core"],
    ]);
    expect(model.mailTemplates?.map((t) => t.name)).toEqual(["ZRT_TRAVEL_ACCEPTED"]);
    // the jobs and the change documents of core in its tables: none of the agency
    expect(model.services?.jobs).not.toBe(true);
    expect(model.services?.changeDocuments).not.toBe(true);
    expect(schema).not.toContain(`CREATE TABLE IF NOT EXISTS "rapt_application_job"`);
    expect(schema).not.toContain(`CREATE TABLE IF NOT EXISTS "rapt_change_document"`);
    expect([...(componentWrites(schema).get("core") ?? [])].filter((r) => r.startsWith("rapt_")).sort()).toEqual([
      "rapt_application_job",
      "rapt_change_document",
      "rapt_change_document_item",
      "rapt_change_number_seq",
    ]);
  });

  it("writes the change documents and schedules the jobs of core in its tables, raises its events and sends its e-mails after the commit", async () => {
    const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    try {
      await pglite.exec("SET TIME ZONE 'UTC'; CREATE SCHEMA core; CREATE SCHEMA agency; SET search_path TO core");
      await applySchema(db, workspace.coreSchema);
      await pglite.exec(SEED);
      await pglite.exec("SET search_path TO agency");
      await applySchema(db, workspace.agency.schema);
      const rap = await RapRuntime.load(workspace.agency.model, workspace.agency.abapDir);
      const app = await createApp({ model: workspace.agency.model, metadata: workspace.agency.metadata, db, rap });
      await app.ready();
      try {
        const response = await app.inject({ method: "POST", url: `${NOTES}Note`, headers: { "content-type": "application/json" }, payload: { NoteID: "00000001", Description: "Seen by the agency" } });
        expect(response.statusCode, response.body).toBe(201);
        expect(response.json()).toMatchObject({ Description: "Seen by the agency" });
        // the work after the commit of the agency: its consumers of the events, its e-mails
        for (let i = 0; i < 100; i++) {
          const pending = await sql<{ n: number }>`SELECT count(*)::int AS n FROM agency.rapt_event WHERE state = 'NEW'`.execute(db);
          if (pending.rows[0]?.n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      } finally {
        await app.close();
      }
      // the change document of core, in its tables, with a change number of its sequence
      const documents = await sql<{ objectclas: string; changenr: string; fname: string; value_new: string }>`SELECT h.objectclas, h.changenr, i.fname, i.value_new
        FROM core.rapt_change_document h JOIN core.rapt_change_document_item i USING (objectclas, objectid, changenr) WHERE i.fname = 'DESCRIPTION'`.execute(db);
      expect(documents.rows).toEqual([{ objectclas: "ZRT_TRAVEL_CD", changenr: "0000000001", fname: "DESCRIPTION", value_new: "Seen by the agency" }]);
      // the jobs of core, scheduled in its table for its scheduler
      const jobs = await sql<{ template_name: string; status: string }>`SELECT template_name, status FROM core.rapt_application_job ORDER BY template_name`.execute(db);
      expect(jobs.rows).toEqual([
        { template_name: "ZRT_TRAVEL_JOB_T", status: "S" },
        { template_name: "ZRT_TRAVEL_LEGACY_T", status: "S" },
      ]);
      // the agency has none of these tables
      const own = await sql<{ name: string | null }>`SELECT to_regclass('agency.rapt_application_job')::text AS name UNION ALL SELECT to_regclass('agency.rapt_change_document')::text`.execute(db);
      expect(own.rows.map((r) => r.name)).toEqual([null, null]);
      // the event of core, raised in the LUW of the agency and consumed after its commit
      const events = await sql<{ bdef: string; event: string; state: string }>`SELECT bdef, event, state FROM agency.rapt_event ORDER BY created_at`.execute(db);
      expect(events.rows.map((e) => [e.bdef, e.event])).toContainEqual(["ZRT_R_TRAVEL", "DescriptionChanged"]);
      expect(events.rows.every((e) => e.state !== "NEW")).toBe(true);
      // the e-mail of core, rendered with its template, queued by the agency
      const mails = await sql<{ recipients: string; subject: string }>`SELECT recipients, subject FROM agency.rapt_mail`.execute(db);
      expect(mails.rows).toHaveLength(1);
      expect(mails.rows[0]?.recipients).toContain("customer@example.com");
      const travel = await sql<{ description: string }>`SELECT description FROM core.zrt_travel WHERE travel_uuid = ${T1}`.execute(db);
      expect(travel.rows[0]?.description).toBe("Seen by the agency");
    } finally {
      await db.destroy();
    }
  }, 120_000);

  it("reads the change documents of core with its code, run by the agency: cl_chdo_read_tools in the tables of core", async () => {
    // the change document objects of core, whose documents are in its tables
    expect(workspace.agency.model.componentChangeDocuments).toEqual({ ZRT_TRAVEL_CD: "core" });
    const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    try {
      await pglite.exec("SET TIME ZONE 'UTC'; CREATE SCHEMA core; CREATE SCHEMA agency; SET search_path TO core");
      await applySchema(db, workspace.coreSchema);
      await pglite.exec(SEED);
      await pglite.exec("SET search_path TO agency");
      await applySchema(db, workspace.agency.schema);
      const rap = await RapRuntime.load(workspace.agency.model, workspace.agency.abapDir);
      const app = await createApp({ model: workspace.agency.model, metadata: workspace.agency.metadata, db, rap });
      await app.ready();
      try {
        const post = (description: string) => app.inject({ method: "POST", url: `${NOTES}Note`, headers: { "content-type": "application/json" }, payload: { NoteID: "00000001", Description: description } });
        // the first LUW: no history yet
        const first = await post("Seen by the agency");
        expect(first.statusCode, first.body).toBe(201);
        await pglite.exec("DELETE FROM agency.zag_note");
        // the second LUW reads the history the first one wrote, with the function of core
        const second = await post("Seen again");
        expect(second.statusCode, second.body).toBe(201);
        for (let i = 0; i < 100; i++) {
          const pending = await sql<{ n: number }>`SELECT count(*)::int AS n FROM agency.rapt_event WHERE state = 'NEW'`.execute(db);
          if (pending.rows[0]?.n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      } finally {
        await app.close();
      }
      const travel = await sql<{ description: string }>`SELECT description FROM core.zrt_travel WHERE travel_uuid = ${T1}`.execute(db);
      expect(travel.rows[0]?.description).toMatch(/^Seen again \([1-9][0-9]* changes\)$/);
    } finally {
      await db.destroy();
    }
  }, 120_000);
});
