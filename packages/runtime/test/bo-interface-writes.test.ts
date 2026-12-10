/**
 * Business object interfaces across software components (decision D160, step 3): the agency
 * writes the travels of core with EML on its released BO interface (MODIFY ENTITIES, actions), in
 * its own LUW: the authorizations, determinations, validations, locks and number ranges of core
 * apply in the save sequence of the agency, and one PostgreSQL transaction saves the note and the
 * travel, or neither.
 */

import { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { PGliteDialect, sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, type AppOptions } from "../src/app.js";
import { applySchema, createDatabase, createPostgresDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { interfaceWorkspace, NOTES, type InterfaceWorkspace } from "./bo-interface-files.js";
import { edit, POSTGRES_AVAILABLE, postgresDatabase, SEED, T1, T2 } from "./helpers.js";

const ISSUER = "https://idp.example.test/realms/rapt";

/** The determination of the agency: a discount on the travel of the note, or a shorter travel; "refused" when core refuses it. */
const WRITE_TRAVEL = `    " the travel of the note, in core: a discount, or a shorter travel
    LOOP AT instances INTO DATA(note).
      SELECT SINGLE TravelUUID FROM zrt_i_travel_tp WHERE TravelID = @note-NoteID INTO @DATA(travel_uuid).
      CHECK sy-subrc = 0.
      IF note-Description = 'discount'.
        MODIFY ENTITIES OF zrt_i_travel_tp
          ENTITY Travel
            EXECUTE deductDiscount FROM VALUE #( ( TravelUUID = travel_uuid %param-DiscountPercent = 10 ) )
          FAILED DATA(failed_core).
      ELSEIF note-Description = 'shorten'.
        MODIFY ENTITIES OF zrt_i_travel_tp
          ENTITY Travel
            UPDATE FIELDS ( EndDate ) WITH VALUE #( ( TravelUUID = travel_uuid EndDate = '20000101' ) )
          FAILED failed_core.
      ENDIF.
      IF failed_core-travel IS NOT INITIAL.
        MODIFY ENTITIES OF zag_r_note IN LOCAL MODE
          ENTITY Note
            UPDATE FIELDS ( Description )
            WITH VALUE #( ( %tky = note-%tky Description = 'refused' ) ).
      ENDIF.
    ENDLOOP.`;

/** The discount of core numbers itself with its number range object ZRT_DISC (its intervals, in its schema). */
const NUMBERED_DISCOUNT = (content: string): string =>
  edit(content, [
    [
      "    READ ENTITIES OF zrt_r_travel IN LOCAL MODE\n      ENTITY Travel\n        ALL FIELDS WITH CORRESPONDING #( travels_for_update )",
      `    TRY.
        cl_numberrange_runtime=>number_get( EXPORTING nr_range_nr = '01' object = 'ZRT_DISC' IMPORTING number = DATA(number) ).
        DATA(discount_number) = CONV i( number ).
        MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE
          ENTITY Travel
            UPDATE FIELDS ( Description )
            WITH VALUE #( FOR t IN travels_for_update ( %tky = t-%tky Description = |Discount { discount_number }| ) ).
      CATCH cx_number_ranges.
    ENDTRY.

    READ ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        ALL FIELDS WITH CORRESPONDING #( travels_for_update )`,
    ],
  ]);

let workspace: InterfaceWorkspace;
let pglite: PGlite;
let db: Database;
let app: Awaited<ReturnType<typeof createApp>>;
let auth: AppOptions["auth"];
let tokenOf: (user: string, roles: string[]) => Promise<string>;

async function start(database: Database): Promise<Awaited<ReturnType<typeof createApp>>> {
  const rap = await RapRuntime.load(workspace.agency.model, workspace.agency.abapDir);
  const started = await createApp({ model: workspace.agency.model, metadata: workspace.agency.metadata, db: database, rap, ...(auth === undefined ? {} : { auth }) });
  await started.ready();
  return started;
}

beforeAll(async () => {
  workspace = await interfaceWorkspace("interface-writes", WRITE_TRAVEL, {
    core: { "zbp_rt_r_travel.clas.locals_imp.abap": NUMBERED_DISCOUNT, "../rapt/number-ranges.json": JSON.stringify({ ZRT_DISC: { "01": { from: "1000", to: "9999" } } }) },
  });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  tokenOf = (user, roles) => new SignJWT({ preferred_username: user, realm_access: { roles } }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setIssuedAt().setExpirationTime("5m").sign(privateKey);
  auth = { mode: "oidc", issuer: ISSUER, jwks: createLocalJWKSet({ keys: [jwk] }) };
  pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  db = createDatabase(new PGliteDialect({ pglite }));
  await pglite.exec("SET TIME ZONE 'UTC'; CREATE SCHEMA core; CREATE SCHEMA agency; SET search_path TO core");
  await applySchema(db, workspace.coreSchema);
  await pglite.exec(SEED);
  await pglite.exec("SET search_path TO agency");
  await applySchema(db, workspace.agency.schema);
  app = await start(db);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.destroy();
  workspace?.remove();
});

const travel = async (database: Database, uuid: string): Promise<Record<string, unknown> | undefined> =>
  (await sql<Record<string, unknown>>`SELECT booking_fee::float AS fee, total_price::float AS total, end_date::text AS end_date, description FROM core.zrt_travel WHERE travel_uuid = ${uuid}`.execute(database)).rows[0];
const notes = async (database: Database): Promise<Array<Record<string, unknown>>> => (await sql<Record<string, unknown>>`SELECT note_id, description FROM agency.zag_note ORDER BY created_at`.execute(database)).rows;

async function post(target: Awaited<ReturnType<typeof createApp>>, token: string, payload: Record<string, unknown>): Promise<{ statusCode: number; body: string }> {
  return target.inject({ method: "POST", url: `${NOTES}Note`, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, payload });
}

describe("business object interfaces across components (D160, step 3): writes in one LUW", () => {
  it("runs an action of core from the agency: its determinations and its number range, saved with the note", async () => {
    const response = await post(app, await tokenOf("mona", ["travel_manager"]), { NoteID: "00000001", Description: "discount" });
    expect(response.statusCode, response.body).toBe(201);
    // 20.00 - 10 %, the determination of core (18.00 + 1500.50), the first number of ZRT_DISC in core
    expect(await travel(db, T1)).toMatchObject({ fee: 18, total: 1518.5, description: "Discount 1000" });
    expect((await sql<{ n: string }>`SELECT current_number::text AS n FROM core.rapt_number_range WHERE nr_object = 'ZRT_DISC'`.execute(db)).rows[0]?.n).toBe("1000");
    expect(await notes(db)).toEqual([{ note_id: "00000001", description: "discount" }]);
  });

  it("checks the authorizations of core with the business roles of the user (ZAO_TRAVL)", async () => {
    const before = await travel(db, T1);
    // a viewer of the travels may write notes, not change a travel of core
    const response = await post(app, await tokenOf("victor", ["travel_viewer"]), { NoteID: "00000001", Description: "discount" });
    expect(response.statusCode, response.body).toBe(201);
    expect(JSON.parse(response.body)).toMatchObject({ Description: "refused" });
    expect(await travel(db, T1)).toEqual(before);
  });

  it("refuses the save when a validation of core fails: neither the note nor the travel is saved", async () => {
    const before = await travel(db, T2);
    const count = (await notes(db)).length;
    const response = await post(app, await tokenOf("mona", ["travel_manager"]), { NoteID: "00000002", Description: "shorten" });
    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(400);
    expect(response.body).toContain("End date must not be before begin date");
    expect(await travel(db, T2)).toEqual(before);
    expect(await notes(db)).toHaveLength(count);
  });

  it.skipIf(!POSTGRES_AVAILABLE)("locks the travel core is changing, and asks for the grants to write the tables of core (PostgreSQL)", async () => {
    const database = await postgresDatabase("interface-writes");
    if (database === undefined) {
      return;
    }
    const role = `rapt_agency_${process.pid}`;
    const admin = new pg.Client({ connectionString: database.url });
    await admin.connect();
    const owner = createPostgresDatabase(`${database.url}${database.url.includes("?") ? "&" : "?"}options=-c%20search_path%3Dcore`, { max: 1 });
    const url = new URL(database.url);
    url.username = role;
    url.password = "agency";
    url.searchParams.set("options", "-c search_path=agency");
    const consumer = createPostgresDatabase(url.toString(), { max: 2 });
    let started: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD 'agency'`);
      await admin.query(`CREATE SCHEMA core; CREATE SCHEMA agency AUTHORIZATION ${role}`);
      await admin.query(`GRANT CREATE ON DATABASE "${new URL(database.url).pathname.slice(1)}" TO ${role}`);
      await applySchema(owner, workspace.coreSchema);
      await sql.raw(SEED).execute(owner);
      // reading is not enough: the agency writes the tables of the business object of core
      await admin.query(`GRANT USAGE ON SCHEMA core TO ${role}; GRANT SELECT ON ALL TABLES IN SCHEMA core TO ${role}`);
      const error = await applySchema(consumer, workspace.agency.schema).then(
        () => "",
        (e: Error) => e.message,
      );
      expect(error).toContain(`the database user ${role} cannot read and write the components: run as their owner`);
      expect(error).toContain(`GRANT SELECT, INSERT, UPDATE, DELETE ON "core"."zrt_travel" TO "${role}";`);
      expect(error).toContain(`GRANT SELECT, INSERT, UPDATE, DELETE ON "core"."rapt_number_range" TO "${role}";`);
      await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core TO ${role}`);
      await applySchema(consumer, workspace.agency.schema);
      started = await start(consumer);
      // core changes the travel 1 in a transaction of its own: the agency finds it locked
      const core = new pg.Client({ connectionString: database.url });
      await core.connect();
      try {
        await core.query(`BEGIN; SELECT 1 FROM core.zrt_travel WHERE travel_uuid = '${T1}' FOR UPDATE`);
        const response = await post(started, await tokenOf("mona", ["travel_manager"]), { NoteID: "00000001", Description: "discount" });
        expect(response.statusCode, response.body).toBe(201);
        expect(JSON.parse(response.body)).toMatchObject({ Description: "refused" });
        await core.query("ROLLBACK");
      } finally {
        await core.end();
      }
      const response = await post(started, await tokenOf("mona", ["travel_manager"]), { NoteID: "00000001", Description: "discount" });
      expect(JSON.parse(response.body)).toMatchObject({ Description: "discount" });
      expect(await travel(consumer, T1)).toMatchObject({ fee: 18, description: "Discount 1000" });
    } finally {
      await started?.close();
      await consumer.destroy();
      await owner.destroy();
      await admin.query(`DROP SCHEMA IF EXISTS agency, agency_rapt_abap CASCADE`).catch(() => undefined);
      await admin.query(`DROP OWNED BY ${role}`).catch(() => undefined);
      await admin.query(`DROP ROLE IF EXISTS ${role}`).catch(() => undefined);
      await admin.end();
      await database.close();
    }
  }, 120_000);
});
