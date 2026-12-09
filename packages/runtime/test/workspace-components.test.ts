/**
 * Software components of a workspace (decision D157, step 2): an application reads the released
 * views of another application of its workspace, on one database, each in a schema of its own.
 * The views of the consumer read `"rapt_component_core"."<view>"`, renamed at the start as the
 * schema of the component; the start checks the schema and the grants of the database user.
 */

import { PGlite } from "@electric-sql/pglite";
import { generateApplication, loadProject } from "@open-rap/compiler";
import type { Model } from "@open-rap/model";
import { PGliteDialect, sql } from "kysely";
import pg from "pg";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { componentReads, viewRecovery, withComponentSchemas } from "../src/db/component-schema.js";
import { applySchema, createDatabase, createPostgresDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import { FIXTURE_DIR, POSTGRES_AVAILABLE, postgresDatabase, SEED } from "./helpers.js";

const STOCKS = "/sap/opu/odata4/sap/zst_ui_stock_o4/srvd/sap/zst_ui_stock/0001/";

const xml = (type: string, body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_${type}" serializer_version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n${body}\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
const ddls = (name: string, label: string): string => xml("DDLS", `   <DDLS>\n    <DDLNAME>${name}</DDLNAME>\n    <DDLANGUAGE>E</DDLANGUAGE>\n    <DDTEXT>${label}</DDTEXT>\n    <SOURCE_TYPE>W</SOURCE_TYPE>\n   </DDLS>`);

/** The core application (the Travel fixture with a table entity of rates), releasing a view and the table entity. */
function writeCore(root: string): string {
  const core = path.join(root, "core");
  cpSync(FIXTURE_DIR, core, { recursive: true });
  writeFileSync(path.join(core, "src", "zrt_rate.ddls.asddls"), "@EndUserText.label: 'Exchange rates'\ndefine table entity ZRT_RATE {\n  key currency_code : abap.cuky;\n  rate : abap.dec(9,4);\n}\n");
  writeFileSync(path.join(core, "src", "zrt_rate.ddls.xml"), ddls("ZRT_RATE", "Exchange rates"));
  writeFileSync(path.join(core, "rapt", "config.json"), JSON.stringify({ released: ["ZRT_R_TRAVEL", "ZRT_RATE"] }));
  return core;
}

/** The stocks application: two views on the released objects of core, exposed in its service. */
function writeStocks(root: string): string {
  const stocks = path.join(root, "stocks");
  mkdirSync(path.join(stocks, "src"), { recursive: true });
  mkdirSync(path.join(stocks, "rapt"), { recursive: true });
  copyFileSync(path.join(FIXTURE_DIR, ".abapgit.xml"), path.join(stocks, ".abapgit.xml"));
  writeFileSync(path.join(stocks, "rapt", "config.json"), JSON.stringify({ components: [{ name: "core", source: "../core" }] }));
  writeFileSync(
    path.join(stocks, "src", "zst_i_travelstock.ddls.asddls"),
    "@AccessControl.authorizationCheck: #NOT_REQUIRED\n@EndUserText.label: 'Travels for the stocks'\ndefine view entity ZST_I_TravelStock\n  as select from ZRT_R_Travel as Travel\n    left outer join ZRT_RATE as Rate on Rate.currency_code = Travel.CurrencyCode\n{\n  key Travel.TravelUUID,\n      Travel.TravelID,\n      Travel.Description,\n      Travel.CurrencyCode,\n      Rate.rate as Rate\n}\n",
  );
  writeFileSync(path.join(stocks, "src", "zst_i_travelstock.ddls.xml"), ddls("ZST_I_TRAVELSTOCK", "Travels for the stocks"));
  writeFileSync(path.join(stocks, "src", "zst_ui_stock.srvd.srvdsrv"), "@EndUserText.label: 'Stock service'\ndefine service ZST_UI_STOCK {\n  expose ZST_I_TravelStock as TravelStock;\n}\n");
  writeFileSync(path.join(stocks, "src", "zst_ui_stock.srvd.xml"), xml("SRVD", "   <SRVD>\n    <NAME>ZST_UI_STOCK</NAME>\n    <TYPE>SRVD/SRV</TYPE>\n    <DESCRIPTION>Stock service</DESCRIPTION>\n    <LANGUAGE>EN</LANGUAGE>\n    <SOURCE_TYPE>S</SOURCE_TYPE>\n   </SRVD>"));
  writeFileSync(
    path.join(stocks, "src", "zst_ui_stock_o4.srvb.xml"),
    xml(
      "SRVB",
      "   <SRVB>\n    <METADATA>\n     <NAME>ZST_UI_STOCK_O4</NAME>\n     <TYPE>SRVB/SVB</TYPE>\n     <DESCRIPTION>Stock service binding</DESCRIPTION>\n     <LANGUAGE>EN</LANGUAGE>\n    </METADATA>\n    <CONTENT>\n     <BIND_TYPE>ODATA</BIND_TYPE>\n     <BIND_TYPE_VERSION>V4</BIND_TYPE_VERSION>\n     <SERVICES>\n      <item>\n       <SERVICE_NAME>ZST_UI_STOCK</SERVICE_NAME>\n       <SERVICE_CONTENT>\n        <item>\n         <SERVICE_VERSION>0001</SERVICE_VERSION>\n         <SRVD_REF>\n          <TYPE>SRVD/SRV</TYPE>\n          <NAME>ZST_UI_STOCK</NAME>\n         </SRVD_REF>\n        </item>\n       </SERVICE_CONTENT>\n      </item>\n     </SERVICES>\n    </CONTENT>\n   </SRVB>",
    ),
  );
  return stocks;
}

interface Built {
  model: Model;
  metadata: string;
  schema: string;
}

async function build(dir: string): Promise<Built> {
  const result = await generateApplication(loadProject(dir), { scaffold: false, transpile: false });
  if (result.model === undefined || result.diagnostics.hasErrors()) {
    throw new Error(`${dir} does not build: ${JSON.stringify(result.diagnostics.errors())}`);
  }
  const file = (name: string): string => result.files.find((f) => f.path === name)?.content ?? "";
  return { model: result.model, metadata: file("odata/metadata.xml"), schema: file("db/schema.sql") };
}

const RATES = `INSERT INTO zrt_rate (currency_code, rate) VALUES ('EUR', 1.0000), ('USD', 0.9200);`;

let workspace = "";
let core: Built;
let stocks: Built;

beforeAll(async () => {
  workspace = mkdtempSync(path.join(tmpdir(), "rapt-workspace-"));
  core = await build(writeCore(workspace));
  stocks = await build(writeStocks(workspace));
}, 120_000);

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("software components of a workspace on one database (D157, step 2)", () => {
  it("reads the released objects of the component in its placeholder schema", () => {
    expect([...componentReads(stocks.schema)].map(([c, r]) => [c, [...r].sort()])).toEqual([["core", ["zrt_r_travel", "zrt_rate"]]]);
    // never the tables nor the views of the component itself
    expect(stocks.schema).not.toMatch(/CREATE TABLE IF NOT EXISTS "zrt_/);
    expect(stocks.schema).toContain(`FROM "rapt_component_core"."zrt_r_travel"`);
    expect(withComponentSchemas(`SELECT 1 FROM "rapt_component_core"."zrt_r_travel"`, new Map([["core", "core"]]))).toBe(`SELECT 1 FROM "core"."zrt_r_travel"`);
    expect(stocks.model.entities.find((e) => e.name === "ZRT_R_Travel")).toMatchObject({ component: "core", root: false });
  });

  it("serves the views of the consumer on the views of the component, and says what is missing at the start", async () => {
    const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    try {
      await sql.raw("CREATE SCHEMA stocks").execute(db);
      await sql.raw("SET search_path TO stocks").execute(db);
      await expect(applySchema(db, stocks.schema)).rejects.toThrow("the database has no schema core (nor the view zrt_r_travel in public): start the component core first");
      await sql.raw("CREATE SCHEMA core").execute(db);
      await expect(applySchema(db, stocks.schema)).rejects.toThrow("the view core.zrt_r_travel of the component core does not exist");
      // the component starts in its schema
      await sql.raw("SET search_path TO core").execute(db);
      await applySchema(db, core.schema);
      await pglite.exec(SEED);
      await pglite.exec(RATES);
      // its schema in the search_path of the consumer: refused, the consumer drops its views by name
      await sql.raw("SET search_path TO stocks, core").execute(db);
      await expect(applySchema(db, stocks.schema)).rejects.toThrow("the schema core of the component core is in the search_path of the application (stocks, core)");
      await sql.raw("SET search_path TO stocks").execute(db);
      process.env["RAPT_COMPONENT_CORE_SCHEMA"] = "elsewhere";
      try {
        await expect(applySchema(db, stocks.schema)).rejects.toThrow("the schema elsewhere of the component core (RAPT_COMPONENT_CORE_SCHEMA) does not exist");
      } finally {
        delete process.env["RAPT_COMPONENT_CORE_SCHEMA"];
      }
      await applySchema(db, stocks.schema);
      // a second start of the consumer leaves the component as it is
      await applySchema(db, stocks.schema);
      const own = await sql<{ n: number }>`SELECT count(*)::int AS n FROM core.zrt_r_travel`.execute(db);
      expect(own.rows[0]?.n).toBeGreaterThan(1);

      const app = await createApp({ model: stocks.model, metadata: stocks.metadata, db });
      await app.ready();
      try {
        const response = await app.inject({ method: "GET", url: `${STOCKS}TravelStock?$select=TravelID,Description,CurrencyCode,Rate&$orderby=TravelID` });
        expect(response.statusCode).toBe(200);
        const rows = (JSON.parse(response.body) as { value: Array<Record<string, unknown>> }).value;
        expect(rows.slice(0, 2)).toMatchObject([
          { TravelID: "00000001", Description: "Paris and Rome", CurrencyCode: "EUR", Rate: 1 },
          { TravelID: "00000002", Description: "Business trip to Berlin", CurrencyCode: "USD", Rate: 0.92 },
        ]);
      } finally {
        await app.close();
      }
      // the ABAP SQL of the consumer reads the released view too, in its own ABAP SQL schema
      const abap = await sql<{ n: number }>`SELECT count(*)::int AS n FROM stocks_rapt_abap.zrt_r_travel`.execute(db);
      expect(abap.rows[0]?.n).toBe(own.rows[0]?.n);
    } finally {
      await db.destroy();
    }
  }, 60_000);

  it.skipIf(!POSTGRES_AVAILABLE)("says which grant the database user of the consumer is missing (PostgreSQL)", async () => {
    const database = await postgresDatabase("components");
    if (database === undefined) {
      return;
    }
    const role = `rapt_stocks_${process.pid}`;
    const admin = new pg.Client({ connectionString: database.url });
    await admin.connect();
    const owner = createPostgresDatabase(`${database.url}${database.url.includes("?") ? "&" : "?"}options=-c%20search_path%3Dcore`, { max: 1 });
    const url = new URL(database.url);
    url.username = role;
    url.password = "stocks";
    url.searchParams.set("options", "-c search_path=stocks");
    const consumer = createPostgresDatabase(url.toString(), { max: 1 });
    try {
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD 'stocks'`);
      await admin.query(`CREATE SCHEMA core; CREATE SCHEMA stocks AUTHORIZATION ${role}`);
      // its ABAP SQL schema (D155) is created by the application
      await admin.query(`GRANT CREATE ON DATABASE "${new URL(database.url).pathname.slice(1)}" TO ${role}`);
      await applySchema(owner, core.schema);
      await sql.raw(SEED).execute(owner);
      await sql.raw(RATES).execute(owner);
      const error = await applySchema(consumer, stocks.schema).then(
        () => undefined,
        (e: Error) => e.message,
      );
      expect(error).toBe(
        `components of the workspace (D157): the database user ${role} cannot read the components: run as their owner\n` +
          `  GRANT USAGE ON SCHEMA "core" TO "${role}";\n  GRANT SELECT ON "core"."zrt_r_travel" TO "${role}";\n  GRANT SELECT ON "core"."zrt_rate" TO "${role}";`,
      );
      await admin.query(`GRANT USAGE ON SCHEMA core TO ${role}`);
      await expect(applySchema(consumer, stocks.schema)).rejects.toThrow(/cannot read the components: run as their owner\n  GRANT SELECT ON "core"."zrt_r_travel"/);
      await admin.query(`GRANT SELECT ON ALL TABLES IN SCHEMA core TO ${role}`);
      await applySchema(consumer, stocks.schema);
      const rows = await sql<{ n: number }>`SELECT count(*)::int AS n FROM zst_i_travelstock`.execute(consumer);
      expect(rows.rows[0]?.n).toBeGreaterThan(1);
    } finally {
      await consumer.destroy();
      await owner.destroy();
      await admin.query(`DROP SCHEMA IF EXISTS stocks, stocks_rapt_abap CASCADE`).catch(() => undefined);
      await admin.query(`DROP OWNED BY ${role}`).catch(() => undefined);
      await admin.query(`DROP ROLE IF EXISTS ${role}`).catch(() => undefined);
      await admin.end();
      await database.close();
    }
  }, 120_000);

  it("creates its views again when the component starts again, and reads once more (step 3)", async () => {
    const pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = createDatabase(new PGliteDialect({ pglite }));
    try {
      await pglite.exec("CREATE SCHEMA core; CREATE SCHEMA stocks; SET search_path TO core");
      await applySchema(db, core.schema);
      await pglite.exec(SEED);
      await pglite.exec("SET search_path TO stocks");
      await applySchema(db, stocks.schema);
      const lines: string[] = [];
      let applied = 0;
      const recoverViews = viewRecovery(async () => {
        applied++;
        await applySchema(db, stocks.schema);
      }, (line) => lines.push(line));
      const app = await createApp({ model: stocks.model, metadata: stocks.metadata, db, recoverViews });
      await app.ready();
      try {
        const read = async (): Promise<number> => {
          const response = await app.inject({ method: "GET", url: `${STOCKS}TravelStock?$count=true&$top=1` });
          expect(response.statusCode).toBe(200);
          return (JSON.parse(response.body) as { "@odata.count": number })["@odata.count"];
        };
        const before = await read();
        // the component starts again: its views go, with those of the consumer on them
        await pglite.exec("SET search_path TO core");
        await applySchema(db, core.schema);
        await pglite.exec("SET search_path TO stocks");
        const missing = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_views WHERE schemaname = 'stocks' AND viewname = 'zrt_r_travel'`.execute(db);
        expect(missing.rows[0]?.n).toBe(0);
        // the next read creates them again and answers
        expect(await read()).toBe(before);
        expect(applied).toBe(1);
        expect(lines).toEqual(["schema: the views on the components are missing (a component started again): created again"]);
        // and the reads after it need nothing more
        expect(await read()).toBe(before);
        expect(applied).toBe(1);
      } finally {
        await app.close();
      }
    } finally {
      await db.destroy();
    }
  }, 60_000);
});
