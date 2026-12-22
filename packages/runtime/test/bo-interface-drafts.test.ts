/**
 * Business object interfaces across software components (decision D160, step 3): drafts. Core is
 * a draft business object; its drafts are its own, for the agency too: a travel a user of core
 * edits in a draft is locked for the agency, and a draft the agency creates with EML on the
 * interface (`%is_draft`) is written in the draft tables and the draft administration of core.
 */

import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { applySchema, createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { interfaceWorkspace, NOTES, type InterfaceWorkspace } from "./bo-interface-files.js";
import { edit, SEED, T1 } from "./helpers.js";

/** The determination of the agency: a discount on the travel of the note, or a new draft travel in core. */
const DRAFTS = `    LOOP AT instances INTO DATA(note).
      IF note-Description = 'draft'.
        MODIFY ENTITIES OF zrt_i_travel_tp
          ENTITY Travel
            CREATE FIELDS ( TravelID BeginDate EndDate CurrencyCode Description )
            WITH VALUE #( ( %cid = 'NEW' %is_draft = if_abap_behv=>mk-on TravelID = note-NoteID BeginDate = '20270101' EndDate = '20270105'
                            CurrencyCode = 'EUR' Description = 'Draft of the agency' ) )
          FAILED DATA(failed_create).
        CONTINUE.
      ENDIF.
      SELECT SINGLE TravelUUID FROM zrt_i_travel_tp WHERE TravelID = @note-NoteID INTO @DATA(travel_uuid).
      CHECK sy-subrc = 0.
      MODIFY ENTITIES OF zrt_i_travel_tp
        ENTITY Travel
          EXECUTE deductDiscount FROM VALUE #( ( TravelUUID = travel_uuid %param-DiscountPercent = 10 ) )
        FAILED DATA(failed_core).
      IF failed_core-travel IS NOT INITIAL.
        MODIFY ENTITIES OF zag_r_note IN LOCAL MODE
          ENTITY Note
            UPDATE FIELDS ( Description )
            WITH VALUE #( ( %tky = note-%tky Description = 'locked' ) ).
      ENDIF.
    ENDLOOP.`;

let workspace: InterfaceWorkspace;
let pglite: PGlite;
let db: Database;
let app: Awaited<ReturnType<typeof createApp>>;

beforeAll(async () => {
  workspace = await interfaceWorkspace("interface-drafts", DRAFTS, {
    draft: true,
    core: {
      // the interface of a draft BO uses its drafts, and the creation of travels
      "zrt_i_travel_tp.bdef.asbdef": (content) => edit(content, [["interface;", "interface;\nuse draft;"], ["  use update;\n  use action deductDiscount;", "  use create;\n  use update;\n  use action deductDiscount;"]]),
    },
  });
  pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  db = createDatabase(new PGliteDialect({ pglite }));
  await pglite.exec("SET TIME ZONE 'UTC'; CREATE SCHEMA core; CREATE SCHEMA agency; SET search_path TO core");
  await applySchema(db, workspace.coreSchema);
  await pglite.exec(SEED);
  await pglite.exec("SET search_path TO agency");
  await applySchema(db, workspace.agency.schema);
  const rap = await RapRuntime.load(workspace.agency.model, workspace.agency.abapDir);
  app = await createApp({ model: workspace.agency.model, metadata: workspace.agency.metadata, db, rap });
  await app.ready();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.destroy();
  workspace?.remove();
});

const post = async (payload: Record<string, unknown>): Promise<{ statusCode: number; body: string; json: () => unknown }> => app.inject({ method: "POST", url: `${NOTES}Note`, headers: { "content-type": "application/json" }, payload });

describe("business object interfaces across components (D160, step 3): drafts of the component", () => {
  it("reads the draft administration of core through views of the agency", () => {
    expect(workspace.agency.schema).toContain(`CREATE VIEW "rapt_draft_admin@core" AS SELECT`);
    expect(workspace.agency.schema).toContain(`-- D160 writes "rapt_component_core"."rapt_draft_admin"`);
  });

  it("finds locked a travel a user of core edits in a draft", async () => {
    const draft = "d0000000-0000-4000-8000-000000000001";
    await pglite.exec(`INSERT INTO core.rapt_draft_admin ("DraftUUID", "CreatedByUser", "InProcessByUser", "RootEntity") VALUES ('${draft}', 'ALICE', 'ALICE', 'ZRT_R_Travel');
      INSERT INTO core.zrt_d_travel ("TravelUUID", "TravelID", "DraftUUID", "HasActiveEntity") VALUES ('${T1}', '00000001', '${draft}', true)`);
    try {
      const response = await post({ NoteID: "00000001", Description: "discount" });
      expect(response.statusCode, response.body).toBe(201);
      expect(response.json()).toMatchObject({ Description: "locked" });
      expect((await sql<{ fee: number }>`SELECT booking_fee::float AS fee FROM core.zrt_travel WHERE travel_uuid = ${T1}`.execute(db)).rows[0]?.fee).toBe(20);
      // D188: 15 minutes after its last change, the draft no longer locks the travel
      await pglite.exec(`UPDATE core.rapt_draft_admin SET "LastChangeDateTime" = now() - interval '16 minutes'`);
      const later = await post({ NoteID: "00000001", Description: "discount later" });
      expect(later.statusCode, later.body).toBe(201);
      expect(later.json()).toMatchObject({ Description: "discount later" });
      expect((await sql<{ fee: number }>`SELECT booking_fee::float AS fee FROM core.zrt_travel WHERE travel_uuid = ${T1}`.execute(db)).rows[0]?.fee).toBe(18);
    } finally {
      await pglite.exec(`DELETE FROM core.zrt_d_travel; DELETE FROM core.rapt_draft_admin`);
    }
  });

  it("creates a draft of core: in its draft table and its draft administration", async () => {
    const response = await post({ NoteID: "00000077", Description: "draft" });
    expect(response.statusCode, response.body).toBe(201);
    const drafts = await sql<{ id: string; description: string; draft: string }>`SELECT "TravelID" AS id, "Description" AS description, "DraftUUID"::text AS draft FROM core.zrt_d_travel`.execute(db);
    expect(drafts.rows).toEqual([{ id: "00000077", description: "Draft of the agency", draft: expect.any(String) }]);
    const admin = await sql<{ root: string; user: string }>`SELECT "RootEntity" AS root, "InProcessByUser" AS user FROM core.rapt_draft_admin WHERE "DraftUUID" = ${drafts.rows[0]?.draft}`.execute(db);
    expect(admin.rows).toHaveLength(1);
    // nothing in the draft administration of the agency, which has no draft of its own
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'agency' AND tablename = 'rapt_draft_admin'`.execute(db)).rows[0]?.n).toBe(0);
  });
});
