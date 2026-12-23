/**
 * A number drawn by a determination in a draft (D208): the simulation of the logic on the draft is
 * rolled back, the draw is kept, so that no other draft, nor another instance of the server, gets
 * the same number.
 *
 * On PGlite, and on a real PostgreSQL for the draws of two instances at the same time (needs
 * RAPT_E2E_DATABASE_URL or a PostgreSQL installation the test can start; skipped otherwise).
 */

import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drawNumbers } from "../src/abap/number-ranges.js";
import { createApp } from "../src/app.js";
import { applySchema, createPostgresDatabase, type Database } from "../src/db/database.js";
import { RapRuntime } from "../src/rap/runtime.js";
import { DRAFT_CHANGES, edit, generatedVariant, POSTGRES_AVAILABLE, postgresDatabase, SEED, SERVICE, writableApp, type GeneratedFixture, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const INTERVAL = { table: "rapt_number_range", object: "ZRT_TRAVEL", subobject: "", nr: "01", toyear: "" };

/** The determination on modify of the creation gives the travel a number, in its description. */
const variant = (to: string): Promise<GeneratedFixture> =>
  generatedVariant({
    ...DRAFT_CHANGES,
    "../rapt/number-ranges.json": JSON.stringify({ ZRT_TRAVEL: { "01": { from: "500", to } } }),
    "zbp_rt_r_travel.clas.locals_imp.abap": (c) =>
      edit(c, [
        [
          "  METHOD setStatusOpen.\n",
          `  METHOD setStatusOpen.
    DATA text TYPE string.
    " called again at the activation: a travel that has its number keeps it
    READ ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        FIELDS ( Description ) WITH CORRESPONDING #( keys )
      RESULT DATA(unnumbered).
    DELETE unnumbered WHERE Description IS NOT INITIAL.
    TRY.
        IF unnumbered IS NOT INITIAL.
          cl_numberrange_runtime=>number_get( EXPORTING nr_range_nr = '01' object = 'ZRT_TRAVEL' IMPORTING number = DATA(drawn) ).
        ENDIF.
        text = |{ drawn }|.
      CATCH cx_number_ranges.
        text = 'No number left'.
    ENDTRY.
    MODIFY ENTITIES OF zrt_r_travel IN LOCAL MODE
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( FOR k IN unnumbered ( %tky = k-%tky Description = text ) ).

`,
        ],
      ]),
  });

type Server = Pick<TestApp, "app">;
let travelId = 400;

async function call(server: Server, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await server.app.inject({ method, url: `${SERVICE}${path}`, headers: { "content-type": "application/json", accept: "application/json", "if-match": "*" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

async function newDraft(server: Server): Promise<Record<string, unknown>> {
  const created = await call(server, "POST", "Travel", { TravelID: String(++travelId).padStart(8, "0"), AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", CurrencyCode: "EUR" });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return created.body;
}

const numberOf = (draft: Record<string, unknown>): string => String(draft["Description"]).replace(/^0+/, "");

describe("numbers drawn in a draft (D208)", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await writableApp(variant("502"));
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it("gives each open draft its own number, kept at the activation", async () => {
    const first = await newDraft(t);
    const second = await newDraft(t);
    expect([first, second].map(numberOf)).toEqual(["500", "501"]);
    for (const draft of [first, second]) {
      const activated = await call(t, "POST", `Travel(TravelUUID=${String(draft["TravelUUID"])},IsActiveEntity=false)/${NS}.Activate`, {});
      expect(activated.status, JSON.stringify(activated.body)).toBe(201);
      expect(activated.body).toMatchObject({ IsActiveEntity: true, Description: draft["Description"] });
    }
  });

  it("reaches the end of the interval", async () => {
    expect([await newDraft(t), await newDraft(t)].map(numberOf)).toEqual(["502", "No number left"]);
  });

  it("holds no lock after the request", async () => {
    const { rows } = await sql<{ locks: number }>`SELECT count(*)::int AS locks FROM pg_locks WHERE locktype = 'advisory'`.execute(t.db);
    expect(rows[0]?.locks).toBe(0);
  });
});

describe.skipIf(!POSTGRES_AVAILABLE)("numbers drawn by two instances of the server (D208)", () => {
  let close: (() => Promise<void>) | undefined;
  let db: Database;
  let other: Database;
  let server: Server;

  beforeAll(async () => {
    const database = await postgresDatabase("number_draws");
    if (database === undefined) {
      throw new Error("no PostgreSQL");
    }
    close = database.close;
    const fixture = await variant("999999");
    db = createPostgresDatabase(database.url, { max: 4 });
    other = createPostgresDatabase(database.url, { max: 4 });
    await applySchema(db, fixture.schema);
    await sql.raw(SEED).execute(db);
    const app = await createApp({ model: fixture.model, metadata: fixture.metadata, db, rap: await RapRuntime.load(fixture.model, fixture.abapDir) });
    await app.ready();
    server = { app };
  }, 180_000);

  afterAll(async () => {
    await server?.app.close();
    await other?.destroy();
    await db?.destroy();
    await close?.();
  });

  it("never gives a number twice", async () => {
    // the other instance draws all along, in transactions of its own
    const drawnByOther: string[] = [];
    let running = true;
    const loops = [1, 2, 3].map(async () => {
      while (running) {
        await other.transaction().execute(async (trx) => {
          const draw = await drawNumbers(trx as never, INTERVAL, 1);
          drawnByOther.push(String(draw?.last));
        });
      }
    });
    const drafts: string[] = [];
    try {
      for (let i = 0; i < 40; i++) {
        drafts.push(numberOf(await newDraft(server)));
      }
    } finally {
      running = false;
      await Promise.all(loops);
    }
    const all = [...drafts, ...drawnByOther];
    expect(drawnByOther.length).toBeGreaterThan(40);
    expect(all.filter((n, i) => all.indexOf(n) !== i)).toEqual([]);
    // nothing is lost either: the interval is at the last number given
    const { rows } = await sql<{ n: string }>`SELECT current_number::text AS n FROM rapt_number_range WHERE nr_object = 'ZRT_TRAVEL'`.execute(db);
    expect(Math.max(...all.map(Number))).toBe(Number(rows[0]?.n));
  });
});
