/**
 * Export to spreadsheet (D143): the .xlsx writer (a ZIP of SpreadsheetML parts), the cells of the
 * column types, the URL of the rows, the paging and its limit, and `$export` of the service.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportCell, exportDisposition, exportTarget, parseExportRequest, readExportRows, type ExportColumn } from "../src/ui/export.js";
import { excelSerial, xlsx } from "../src/ui/xlsx.js";
import { fixtureApp, SERVICE, type TestApp } from "./helpers.js";
import { cells, unzip } from "./xlsx-reader.js";

const REQUEST = { yes: "Yes", no: "No" };

describe("xlsx writer", () => {
  it("writes a workbook: the parts, inline strings, numbers with their formats, a bold header", () => {
    const files = unzip(
      xlsx([
        { name: "Travels: 2026", rows: [["Name", "Price", "Date"], ["A & <B>", { value: 1520.5, format: '#,##0.00 "EUR"' }, { value: excelSerial(2026, 6, 1), format: "m/d/yyyy" }], ["Line\u0001", 3, true]] },
        { name: "Filters", header: false, rows: [["Agency", "070001"]] },
      ]),
    );
    expect(Object.keys(files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
    // a sheet name without the characters Excel refuses
    expect(files["xl/workbook.xml"]).toContain('<sheet name="Travels  2026" sheetId="1" r:id="rId1"/>');
    expect(files["xl/workbook.xml"]).toContain("_xlnm._FilterDatabase");
    const sheet = files["xl/worksheets/sheet1.xml"] as string;
    expect(cells(sheet)).toEqual([["Name", "Price", "Date"], ["A & <B>", "1520.5", String(excelSerial(2026, 6, 1))], ["Line", "3", "1"]]);
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr">');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<autoFilter ref="A1:C3"/>');
    // the custom format of the amount, the built-in date format (14)
    expect(files["xl/styles.xml"]).toContain('<numFmt numFmtId="164" formatCode="#,##0.00 &quot;EUR&quot;"/>');
    expect(files["xl/styles.xml"]).toContain('<xf numFmtId="14"');
    expect(sheet).toMatch(/<c r="C2" s="\d+"><v>/);
    // the sheet of the filters: no header
    expect(files["xl/worksheets/sheet2.xml"]).not.toContain("autoFilter");
    expect(files["xl/worksheets/sheet2.xml"]).not.toContain('s="1"');
  });

  it("counts the days as Excel does", () => {
    expect(excelSerial(1900, 3, 1)).toBe(61);
    expect(excelSerial(2026, 6, 1, 12)).toBe(46174.5);
  });
});

describe("cells of an export", () => {
  const column = (c: Partial<ExportColumn>): ExportColumn => ({ label: "x", property: "v", type: "string", ...c });

  it("writes each type: numbers with their decimals and unit, dates, times, booleans", () => {
    expect(exportCell(column({ type: "number", scale: 2, unit: "Currency" }), { v: "1520.5", Currency: "EUR" }, REQUEST)).toEqual({ value: 1520.5, format: '#,##0.00 "EUR"' });
    expect(exportCell(column({ type: "number", scale: 0 }), { v: 3 }, REQUEST)).toEqual({ value: 3, format: "#,##0" });
    expect(exportCell(column({ type: "date" }), { v: "2026-06-01" }, REQUEST)).toEqual({ value: excelSerial(2026, 6, 1), format: "m/d/yyyy" });
    expect(exportCell(column({ type: "time" }), { v: "12:30:00" }, REQUEST)).toEqual({ value: 0.5208333333333334, format: "h:mm:ss" });
    expect(exportCell(column({ type: "boolean" }), { v: false }, { yes: "Oui", no: "Non" })).toBe("Non");
    expect(exportCell(column({}), { v: null }, REQUEST)).toBeUndefined();
  });

  it("writes the instants in the time zone of the user", () => {
    const at = { v: "2026-01-10T08:00:00Z" };
    expect(exportCell(column({ type: "datetime" }), at, REQUEST)).toEqual({ value: excelSerial(2026, 1, 10, 8), format: "m/d/yyyy h:mm" });
    expect(exportCell(column({ type: "datetime" }), at, { ...REQUEST, timeZone: "Europe/Paris" })).toEqual({ value: excelSerial(2026, 1, 10, 9), format: "m/d/yyyy h:mm" });
  });

  it("writes the texts of the values: arrangements, enumerations, navigations", () => {
    const row = { v: "070001", _Agency: { Name: "Sunshine Travel" } };
    expect(exportCell(column({ text: "_Agency/Name", arrangement: "TextFirst" }), row, REQUEST)).toBe("Sunshine Travel (070001)");
    expect(exportCell(column({ text: "_Agency/Name", arrangement: "TextLast" }), row, REQUEST)).toBe("070001 (Sunshine Travel)");
    expect(exportCell(column({ text: "_Agency/Name", arrangement: "TextOnly" }), row, REQUEST)).toBe("Sunshine Travel");
    expect(exportCell(column({ text: "_Agency/Name", arrangement: "TextSeparate" }), row, REQUEST)).toBe("070001");
    expect(exportCell(column({ options: { O: "Open" } }), { v: "O" }, REQUEST)).toBe("Open");
  });
});

describe("export requests", () => {
  it("reads the request and refuses a wrong one", () => {
    expect(parseExportRequest("x")).toBe("the body is a JSON object");
    expect(parseExportRequest(JSON.stringify({ url: "Travel", columns: [] }))).toMatch(/columns/);
    expect(parseExportRequest(JSON.stringify({ url: "Travel", columns: [{ label: "a", property: "b", type: "picture" }] }))).toMatch(/type/);
    expect(parseExportRequest(JSON.stringify({ url: "Travel", columns: [{ label: "a", property: "b", type: "string" }], timeZone: "Mars/Olympus" }))).toBe("unknown time zone Mars/Olympus");
    const request = parseExportRequest(JSON.stringify({ url: "Travel", title: "Travels", fileName: "travels.xlsx", columns: [{ label: "a", property: "b", type: "string", arrangement: "Wrong" }] }));
    expect(request).toMatchObject({ title: "Travels", fileName: "travels", columns: [{ label: "a", property: "b", type: "string" }] });
  });

  it("keeps the query of the table, under the service, without its paging", () => {
    expect(exportTarget(`${SERVICE}Travel?$count=true&$filter=CurrencyCode%20eq%20'EUR'&$top=25&$skip=50&$orderby=TravelID`, SERVICE)).toEqual({ path: "Travel", query: "$filter=CurrencyCode%20eq%20%27EUR%27&$orderby=TravelID" });
    expect(exportTarget(`http://host${SERVICE}Travel(TravelUUID=1)/_Booking`, SERVICE)).toEqual({ path: "Travel(TravelUUID=1)/_Booking", query: "" });
    expect(exportTarget("/other/service/Travel", SERVICE)).toBeUndefined();
    expect(exportTarget(`${SERVICE}$export`, SERVICE)).toBeUndefined();
  });

  it("reads the rows page by page, up to the limit", async () => {
    const queries: string[] = [];
    const read = async (query: string): Promise<{ status: number; body: string }> => {
      queries.push(query);
      const skip = Number(/\$skip=(\d+)/.exec(query)?.[1]);
      return { status: 200, body: JSON.stringify({ value: Array.from({ length: Math.max(0, Math.min(5000, 7000 - skip)) }, (_v, i) => ({ i: skip + i })) }) };
    };
    const result = await readExportRows(read, "$filter=x");
    expect("rows" in result && result.rows.length).toBe(7000);
    expect(queries).toEqual(["$filter=x&$top=5000&$skip=0", "$filter=x&$top=5000&$skip=5000"]);
    const limited = await readExportRows(read, "", 6000);
    expect("error" in limited && limited.error.status).toBe(413);
  });

  it("names the file in UTF-8", () => {
    expect(exportDisposition("Voyages: été")).toBe(`attachment; filename="Voyages_ _t_.xlsx"; filename*=UTF-8''Voyages_%20%C3%A9t%C3%A9.xlsx`);
  });
});

describe("$export of the service", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await fixtureApp();
  });
  afterAll(async () => {
    await t.close();
  });

  const post = (body: unknown) => t.app.inject({ method: "POST", url: `${SERVICE}$export`, headers: { "content-type": "application/json" }, payload: JSON.stringify(body) });

  it("exports the rows of the query of a table with the columns", async () => {
    const response = await post({
      url: `${SERVICE}Travel?$count=true&$filter=CurrencyCode%20eq%20'EUR'&$orderby=TravelID%20desc&$select=TravelID,Description,TotalPrice,CurrencyCode,BeginDate,LastChangedAt`,
      title: "Travels",
      columns: [
        { label: "Travel", property: "TravelID", type: "string" },
        { label: "Description", property: "Description", type: "string" },
        { label: "Total Price", property: "TotalPrice", type: "number", scale: 2, unit: "CurrencyCode" },
        { label: "Starting Date", property: "BeginDate", type: "date" },
        { label: "Changed At", property: "LastChangedAt", type: "datetime" },
      ],
      timeZone: "Europe/Paris",
      filters: { title: "Filters", rows: [{ label: "Currency", value: "EUR" }] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(response.headers["content-disposition"]).toContain('filename="Travels.xlsx"');
    const files = unzip(response.rawPayload);
    expect(cells(files["xl/worksheets/sheet1.xml"] as string)).toEqual([
      ["Travel", "Description", "Total Price", "Starting Date", "Changed At"],
      ["00000003", "Ski holidays", "0", String(excelSerial(2027, 1, 5)), String(excelSerial(2026, 2, 1, 11))],
      ["00000001", "Paris and Rome", "1520.5", String(excelSerial(2026, 6, 1)), String(excelSerial(2026, 1, 10, 9))],
    ]);
    expect(files["xl/styles.xml"]).toContain('formatCode="#,##0.00 &quot;EUR&quot;"');
    expect(cells(files["xl/worksheets/sheet2.xml"] as string)).toEqual([["Currency", "EUR"]]);
  });

  it("exports the rows of a navigation (a child table)", async () => {
    const travel = JSON.parse((await t.app.inject({ method: "GET", url: `${SERVICE}Travel?$filter=TravelID%20eq%20'00000001'&$select=TravelUUID` })).body) as { value: Array<{ TravelUUID: string }> };
    const response = await post({ url: `${SERVICE}Travel(${travel.value[0]?.TravelUUID})/_Booking?$orderby=BookingID`, title: "Bookings", columns: [{ label: "Booking", property: "BookingID", type: "string" }] });
    expect(response.statusCode).toBe(200);
    expect(cells(unzip(response.rawPayload)["xl/worksheets/sheet1.xml"] as string)).toEqual([["Booking"], ["0001"], ["0002"], ["0003"]]);
  });

  it("refuses a wrong request and passes the errors of the query on", async () => {
    expect((await post({ url: "/elsewhere/Travel", columns: [{ label: "a", property: "a", type: "string" }] })).statusCode).toBe(400);
    expect((await post({ url: `${SERVICE}Travel`, columns: [] })).statusCode).toBe(400);
    // the answer of the query itself: an unknown entity set, a wrong filter
    const direct = await t.app.inject({ method: "GET", url: `${SERVICE}NoSuchSet` });
    const missing = await post({ url: `${SERVICE}NoSuchSet`, columns: [{ label: "a", property: "a", type: "string" }] });
    expect(direct.statusCode).toBeGreaterThanOrEqual(400);
    expect(missing.statusCode).toBe(direct.statusCode);
    expect(JSON.parse(missing.body)).toEqual(JSON.parse(direct.body));
    expect((await t.app.inject({ method: "GET", url: `${SERVICE}$export` })).statusCode).not.toBe(200);
  });
});
