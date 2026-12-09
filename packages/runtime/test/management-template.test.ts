/**
 * The application of `rapt new --template management` (D148), run: customers and products
 * numbered by number ranges, a sales order created as a draft with its items (item numbers,
 * prices of the products, amounts, total), checked and activated, confirmed, printed by the Adobe
 * Document Services of the destination ADS (a server of the test); the names of the customers of
 * the orders through the association path of the projection (D100).
 */

import { PGlite } from "@electric-sql/pglite";
import { generateApplication, loadProject, newFromTemplate, writeFiles } from "@open-rap/compiler";
import { PGliteDialect } from "kysely";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDatabase, PGLITE_PARSERS } from "../src/db/database.js";
import { applySeed } from "../src/db/seed.js";
import { RapRuntime } from "../src/rap/runtime.js";
import type { FastifyInstance } from "fastify";

const SERVICE = "/sap/opu/odata4/sap/zmg_ui_sales_o4/srvd/sap/zmg_ui_sales/0001/";
const NS = "com.sap.gateway.srvd.zmg_ui_sales.v0001";
const HEADERS = { "content-type": "application/json", accept: "application/json", "if-match": "*" };
const ORDER_1 = "4d470000-0000-4000-8000-000000000201";
const ADS_PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Pages /Count 1 >> endobj\n%%EOF\n", "latin1");

let app: FastifyInstance;
let pglite: PGlite;
let ads: Server;
let project: string;
const adsRequests: Array<Record<string, unknown>> = [];

beforeAll(async () => {
  ads = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      adsRequests.push(JSON.parse(body) as Record<string, unknown>);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ fileName: "PDFOut.pdf", fileContent: ADS_PDF.toString("base64") }));
    });
  });
  await new Promise<void>((resolve) => ads.listen(0, "127.0.0.1", resolve));
  process.env["DESTINATION_ADS_URL"] = `http://127.0.0.1:${(ads.address() as AddressInfo).port}`;

  project = mkdtempSync(path.join(tmpdir(), "rapt-management-"));
  const created = newFromTemplate(project, "management");
  if (created.error !== undefined) throw new Error(created.error);
  const result = await generateApplication(loadProject(project), { scaffold: false });
  if (result.model === undefined || result.diagnostics.hasErrors()) {
    throw new Error(`the template does not build: ${JSON.stringify(result.diagnostics.errors())}`);
  }
  const out = fileURLToPath(new URL(`./.generated/management-${process.pid}`, import.meta.url));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFiles(out, result.files);
  const file = (name: string): string => result.files.find((f) => f.path === name)?.content ?? "";
  pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  await pglite.exec("SET TIME ZONE 'UTC'");
  await pglite.exec(file("db/schema.sql"));
  const db = createDatabase(new PGliteDialect({ pglite }));
  await applySeed(db, result.model, out);
  const rap = await RapRuntime.load(result.model, path.join(out, "abap"));
  app = await createApp({ model: result.model, metadata: file("odata/metadata.xml"), db, rap });
  await app.ready();
}, 240_000);

afterAll(async () => {
  delete process.env["DESTINATION_ADS_URL"];
  await app?.close();
  await pglite?.close();
  await new Promise((resolve) => ads?.close(resolve));
  if (project !== undefined) rmSync(project, { recursive: true, force: true });
});

async function call(method: "GET" | "POST" | "PATCH", url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; messages: string[] }> {
  const response = await app.inject({ method, url: `${SERVICE}${url}`, headers: HEADERS, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  const header = response.headers["sap-messages"];
  return {
    status: response.statusCode,
    body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>),
    messages: (JSON.parse(String(header ?? "[]")) as Array<{ message: string }>).map((m) => m.message),
  };
}

describe("the management template (D148)", () => {
  it("serves the seed data, with the names of the customers of the orders", async () => {
    const orders = await call("GET", "SalesOrder?$filter=IsActiveEntity eq true&$select=SalesOrderID,CustomerName,StatusText,StatusCriticality,TotalAmount&$orderby=SalesOrderID");
    expect(orders.status, JSON.stringify(orders.body)).toBe(200);
    expect(orders.body["value"]).toEqual([
      expect.objectContaining({ SalesOrderID: "0000000001", CustomerName: "Bistro du Port", StatusText: "Confirmed", StatusCriticality: 3 }),
      expect.objectContaining({ SalesOrderID: "0000000002", CustomerName: "Hotel Lindenhof", StatusText: "New", StatusCriticality: 2 }),
    ]);
  });

  it("numbers the customers and products from their number range objects", async () => {
    const customer = await call("POST", "Customer", { Name: "Trattoria Roma", City: "Roma", Country: "IT" });
    expect(customer.status, JSON.stringify(customer.body)).toBe(201);
    expect(customer.body["CustomerID"]).toBe("0000001001");
    const product = await call("POST", "Product", { Name: "Grinder", UnitPrice: 120, CurrencyCode: "EUR", BaseUnit: "PC" });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    expect(product.body["ProductID"]).toBe("0000001001");
    const nameless = await call("POST", "Customer", { City: "Lyon" });
    expect(nameless.status).toBe(400);
  });

  it("creates a sales order as a draft with its items, prices and total, then activates it with its number", async () => {
    const draft = await call("POST", "SalesOrder", { CustomerID: "0000001001" });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    // the defaults: status new, today, euros
    expect(draft.body).toMatchObject({ Status: "N", CurrencyCode: "EUR", CustomerName: "Trattoria Roma" });
    expect(draft.body["OrderDate"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const key = `SalesOrder(SalesOrderUUID=${String(draft.body["SalesOrderUUID"])},IsActiveEntity=false)`;
    const first = await call("POST", `${key}/_Item`, { ProductID: "0000001001", Quantity: 2 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body).toMatchObject({ ItemNumber: "0010", ProductName: "Grinder", UnitPrice: 120, Amount: 240, QuantityUnit: "PC", CurrencyCode: "EUR" });
    const second = await call("POST", `${key}/_Item`, { ProductID: "0000000001", Quantity: 3 });
    expect(second.body).toMatchObject({ ItemNumber: "0020", ProductName: "Espresso beans", Amount: 74.7, QuantityUnit: "KG" });
    expect((await call("GET", `${key}?$select=TotalAmount`)).body["TotalAmount"]).toBe(314.7);

    const activated = await call("POST", `${key}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(activated.body).toMatchObject({ SalesOrderID: "0000001001", TotalAmount: 314.7, IsActiveEntity: true });

    const active = `SalesOrder(SalesOrderUUID=${String(draft.body["SalesOrderUUID"])},IsActiveEntity=true)`;
    const confirmed = await call("POST", `${active}/${NS}.confirmOrder`, {});
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body).toMatchObject({ Status: "C", StatusCriticality: 3 });
    expect(confirmed.messages).toEqual(["Sales order 0000001001 confirmed"]);
    // confirmed: it can no longer be confirmed
    expect((await call("POST", `${active}/${NS}.confirmOrder`, {})).status).toBeGreaterThanOrEqual(400);
  });

  it("checks the customer, the quantities and the items of a sales order", async () => {
    const draft = await call("POST", "SalesOrder", { CustomerID: "0000009999" });
    const key = `SalesOrder(SalesOrderUUID=${String(draft.body["SalesOrderUUID"])},IsActiveEntity=false)`;
    expect((await call("POST", `${key}/_Item`, { ProductID: "0000000002", Quantity: 0 })).status).toBe(201);
    const activation = await call("POST", `${key}/${NS}.Activate`, {});
    expect(activation.status).toBe(400);
    expect(JSON.stringify(activation.body)).toContain("Customer 0000009999 does not exist");
    expect(JSON.stringify(activation.body)).toContain("The quantity must be greater than zero");

    // an order without item is not confirmed
    const empty = await call("POST", "SalesOrder", { CustomerID: "0000000003" });
    const emptyKey = `SalesOrder(SalesOrderUUID=${String(empty.body["SalesOrderUUID"])},IsActiveEntity=false)`;
    const saved = await call("POST", `${emptyKey}/${NS}.Activate`, {});
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const refused = await call("POST", `SalesOrder(SalesOrderUUID=${String(empty.body["SalesOrderUUID"])},IsActiveEntity=true)/${NS}.confirmOrder`, {});
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("has no item: add one before confirming it");
  });

  it("prints a sales order with the Adobe Document Services and keeps the PDF in the order", async () => {
    const key = `SalesOrder(SalesOrderUUID=${ORDER_1},IsActiveEntity=true)`;
    const printed = await call("POST", `${key}/${NS}.printOrder`, {});
    expect(printed.status, JSON.stringify(printed.body)).toBe(200);
    expect(printed.messages).toEqual(["Sales order 0000000001 printed"]);
    expect(printed.body).toMatchObject({ DocumentMimeType: "application/pdf", DocumentName: "SalesOrder-0000000001.pdf" });
    // the layout and the data of the order, with its items and its customer
    const request = adsRequests.at(-1) ?? {};
    const xml = Buffer.from(String(request["xmlData"]), "base64").toString("utf8");
    expect(xml).toContain("<SalesOrderID>0000000001</SalesOrderID>");
    expect(xml).toContain("<Name>Bistro du Port</Name>");
    expect(xml).toContain("<ItemNumber>0020</ItemNumber>");
    expect(Buffer.from(String(request["xdpTemplate"]), "base64").toString("utf8")).toContain('<subform name="SalesOrder"');
    const document = await app.inject({ method: "GET", url: `${SERVICE}${key}/Document` });
    expect(document.statusCode).toBe(200);
    expect(document.headers["content-type"]).toContain("application/pdf");
    expect(document.rawPayload.equals(ADS_PDF)).toBe(true);
  });
});
