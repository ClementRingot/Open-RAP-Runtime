/**
 * Mass import (D144): the readers of CSV, Excel and JSON files, the values of each type, and
 * `node server.mjs import` on the reference BO: created through the behavior (numbering,
 * determinations, validations), a row refused with its line and message, labels as headers, an
 * update, children created by their parent, an export of the UI imported back (D143).
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { buildODataService, type ODataProperty } from "@open-rap/model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/command.js";
import { importRecords, importValue, parseCsv, readImportFile, readXlsx, type ImportSend } from "../src/db/import.js";
import { PGLITE_PARSERS } from "../src/db/database.js";
import { exportWorkbook } from "../src/ui/export.js";
import { xlsx, zip } from "../src/ui/xlsx.js";
import { generatedFixture, SEED, T1, type GeneratedFixture } from "./helpers.js";

const folders: string[] = [];
function folder(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rapt-import-"));
  folders.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true });
});

const property = (name: string, type: string): ODataProperty => ({ name, field: name, edm: { type } as ODataProperty["edm"], nullable: true, key: false, computed: false, immutable: false, mandatory: false, dynamic: false });

describe("files of an import", () => {
  it("reads CSV as Excel writes it: quotes, line breaks, the separator of the header", () => {
    expect(parseCsv('﻿a,b,c\n1,"x, ""y""",3\r\n4,"two\nlines",6\n')).toEqual([
      { line: 1, cells: ["a", "b", "c"] },
      { line: 2, cells: ["1", 'x, "y"', "3"] },
      { line: 3, cells: ["4", "two\nlines", "6"] },
    ]);
    // a semicolon with a decimal comma (Excel in French or German); the line after a multi-line value
    expect(parseCsv('a;b\n"1\n2";1,5\n3;4')).toEqual([
      { line: 1, cells: ["a", "b"] },
      { line: 2, cells: ["1\n2", "1,5"] },
      { line: 4, cells: ["3", "4"] },
    ]);
    expect(() => parseCsv('a\n"open')).toThrow('line 2: a quote is not closed');
  });

  it("reads the first sheet of a workbook: shared and inline strings, numbers, booleans", () => {
    expect(readXlsx(xlsx([{ name: "S", rows: [["Name", "Price", "Ok"], ["Ann", { value: 12.5, format: "#,##0.00" }, true]] }]))).toEqual([
      { line: 1, cells: ["Name", "Price", "Ok"] },
      { line: 2, cells: ["Ann", 12.5, true] },
    ]);
    // shared strings and rich text, as Excel writes them
    const shared = zip([
      ["xl/workbook.xml", '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId3"/></sheets></workbook>'],
      ["xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Type="x" Target="worksheets/data.xml"/></Relationships>'],
      ["xl/sharedStrings.xml", '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Description</t></si><si><r><t xml:space="preserve">Paris </t></r><r><rPr><b/></rPr><t>&amp; Rome</t></r></si></sst>'],
      ["xl/worksheets/data.xml", '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="B1" t="s"><v>0</v></c></row><row r="3"><c r="B3" t="s"><v>1</v></c><c r="C3"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>'],
    ]);
    expect(readXlsx(shared)).toEqual([
      { line: 1, cells: [undefined, "Description"] },
      { line: 3, cells: [undefined, "Paris & Rome", 2] },
    ]);
  });

  it("reads the records of each format and refuses the others", () => {
    expect(readImportFile("t.csv", Buffer.from("A,B\n1,\n\n2,x\n"))).toEqual([
      { line: 2, values: { A: "1", B: "" } },
      { line: 4, values: { A: "2", B: "x" } },
    ]);
    expect(readImportFile("t.json", Buffer.from('{"value":[{"A":1}]}'))).toEqual([{ line: 1, values: { A: 1 } }]);
    expect(readImportFile("t.jsonl", Buffer.from('{"A":1}\n\n{"A":2}\n'))).toEqual([
      { line: 1, values: { A: 1 } },
      { line: 3, values: { A: 2 } },
    ]);
    expect(() => readImportFile("t.csv", Buffer.from("A,A\n1,2"))).toThrow("the column A is twice in the header");
    expect(() => readImportFile("t.csv", Buffer.from("A\n1,2"))).toThrow("line 2: a value in column 2, which has no header");
    expect(() => readImportFile("t.json", Buffer.from("[1]"))).toThrow("an array of objects");
    expect(() => readImportFile("t.xls", Buffer.from(""))).toThrow(".csv, .xlsx, .json or .jsonl");
  });
});

describe("values of an import", () => {
  it("converts the cells to the types of the properties", () => {
    expect(importValue(property("A", "Edm.Boolean"), "X")).toEqual({ value: true });
    expect(importValue(property("A", "Edm.Boolean"), "no")).toEqual({ value: false });
    expect(importValue(property("A", "Edm.Boolean"), "maybe")).toEqual({ error: 'A: "maybe" is not a value of type Edm.Boolean' });
    expect(importValue(property("A", "Edm.Int32"), "1 200")).toEqual({ value: 1200 });
    expect(importValue(property("A", "Edm.Decimal"), "1,520.50")).toEqual({ value: "1520.50" });
    expect(importValue(property("A", "Edm.Decimal"), "1.520,50")).toEqual({ value: "1520.50" });
    expect(importValue(property("A", "Edm.Decimal"), 12.5)).toEqual({ value: "12.5" });
    expect(importValue(property("A", "Edm.Date"), 46174)).toEqual({ value: "2026-06-01" });
    expect(importValue(property("A", "Edm.Date"), "20260601")).toEqual({ value: "2026-06-01" });
    expect(importValue(property("A", "Edm.Date"), "01/06/2026")).toHaveProperty("error");
    expect(importValue(property("A", "Edm.TimeOfDay"), 0.5)).toEqual({ value: "12:00:00" });
    expect(importValue(property("A", "Edm.DateTimeOffset"), "2026-01-10T08:00:00+01:00")).toEqual({ value: "2026-01-10T07:00:00Z" });
    // a local time: in the time zone of the import
    expect(importValue(property("A", "Edm.DateTimeOffset"), "2026-07-10 08:00", "Europe/Paris")).toEqual({ value: "2026-07-10T06:00:00Z" });
    expect(importValue(property("A", "Edm.DateTimeOffset"), 46174.5, "Europe/Paris")).toEqual({ value: "2026-06-01T10:00:00Z" });
    expect(importValue(property("A", "Edm.Guid"), "nope")).toHaveProperty("error");
    expect(importValue(property("A", "Edm.String"), 1)).toEqual({ value: "1" });
  });
});

describe("import through the service", () => {
  let fixture: GeneratedFixture;
  beforeAll(async () => {
    fixture = await generatedFixture();
  }, 180_000);

  it("reads back the texts of an export (D143) and names the unknown columns", async () => {
    const requests: Array<[string, string, unknown]> = [];
    const send: ImportSend = async (method, target, body) => {
      requests.push([method, target, body]);
      return { status: 201, body: "{}" };
    };
    const layout = { pages: [{ set: "Travel", list: { table: { set: "Travel", columns: [{ property: "AgencyID", label: "Agency", text: { property: "_Agency/Name", arrangement: "TextFirst" } }] } } }] };
    const service = buildODataService(fixture.model);
    const result = await importRecords(fixture.model, service, "travel", [{ line: 2, values: { Agency: "Sunshine Travel (070001)", "Total Price": "12", TravelID: "00000099" } }], send, { layout });
    expect(result).toMatchObject({ created: 1, failed: [] });
    expect(requests).toEqual([["POST", "Travel", { AgencyID: "070001", TravelID: "00000099" }]]);
    await expect(importRecords(fixture.model, service, "Travel", [{ line: 2, values: { Colour: "red" } }], send)).rejects.toThrow("unknown columns for Travel: Colour");
    await expect(importRecords(fixture.model, service, "Nothing", [], send)).rejects.toThrow("no entity set Nothing to import into");
  });

  it("creates, updates and reports the rows with node server.mjs import", async () => {
    const work = folder();
    const env = { PGLITE_DIR: path.join(work, "data") };
    const pglite = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    await pglite.exec(fixture.schema);
    await pglite.exec(SEED);
    await pglite.close();
    const out: string[] = [];
    const err: string[] = [];
    const options = { dir: fixture.dir, env, out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

    // labels or names as headers; the third row fails its validation (the end before the beginning)
    const csv = path.join(work, "travels.csv");
    writeFileSync(
      csv,
      [
        "Travel ID;Agency ID;CustomerID;Begin Date;End Date;BookingFee;CurrencyCode;Description;Status",
        "00000050;070001;000010;2027-03-01;2027-03-08;12,50;EUR;Imported one;X",
        "00000051;070002;000011;20270401;20270402;0;USD;Imported two;",
        "00000052;070001;000010;2027-05-10;2027-05-01;0;EUR;Wrong dates;",
      ].join("\n"),
    );
    expect(await runCommand(["import", "Travel", csv], options)).toBe(1);
    expect(out.at(-1)).toBe("import into Travel: 2 created, 1 failed (3 rows)");
    expect(err).toContain(`${csv}:4: End date must not be before begin date`);
    expect(err).toContain("import: columns not written (computed by the BO): Status");

    // an update by the key, a new booking of T1 (created by its travel)
    const changes = path.join(work, "changes.json");
    writeFileSync(changes, JSON.stringify([{ TravelUUID: T1, Description: "Changed by an import", TravelID: "00000001" }]));
    expect(await runCommand(["import", "Travel", changes, "--update"], options), err.join("\n")).toBe(0);
    expect(out.at(-1)).toBe("import into Travel: 0 created, 1 updated, 0 failed (1 rows)");
    const bookings = path.join(work, "bookings.xlsx");
    writeFileSync(bookings, xlsx([{ name: "Bookings", rows: [["TravelUUID", "BookingID", "BookingDate", "CarrierID", "ConnectionID", "FlightDate", "FlightPrice", "CurrencyCode"], [T1, "0004", { value: 46033, format: "m/d/yyyy" }, "AF", "0012", { value: 46180, format: "m/d/yyyy" }, 99.5, "EUR"], ["", "0005", "", "AF", "0012", "", "", ""]] }]));
    expect(await runCommand(["import", "Booking", bookings], options)).toBe(1);
    expect(out.at(-1)).toBe("import into Booking: 1 created, 1 failed (2 rows)");
    expect(err.at(-1)).toMatch(/bookings\.xlsx:3: the keys of the parent Travel \(TravelUUID\) are required/);
    expect(await runCommand(["import", "Travel", path.join(work, "missing.csv")], options)).toBe(1);
    expect(await runCommand(["import", "Travel"], options)).toBe(2);
    expect(await runCommand(["import", "Travel", csv, "--force"], options)).toBe(2);

    const check = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    const travels = (await check.query<Record<string, unknown>>("SELECT travel_id, overall_status, booking_fee, created_by, description, begin_date FROM zrt_travel WHERE travel_id >= '00000050' ORDER BY travel_id")).rows;
    // the managed numbering, the determination of the status (not the column of the file), the user of the import
    expect(travels.map((t) => [t["travel_id"], t["overall_status"], String(t["booking_fee"]), t["created_by"], t["description"]])).toEqual([
      ["00000050", "O", "12.50", "RAPT_IMPORT", "Imported one"],
      ["00000051", "O", "0.00", "RAPT_IMPORT", "Imported two"],
    ]);
    expect((await check.query<{ description: string }>(`SELECT description FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows[0]?.description).toBe("Changed by an import");
    const booking = (await check.query<Record<string, unknown>>("SELECT parent_uuid, booking_date, flight_price FROM zrt_booking WHERE booking_id = '0004'")).rows[0];
    expect([booking?.["parent_uuid"], String(booking?.["booking_date"] instanceof Date ? (booking["booking_date"] as Date).toISOString().slice(0, 10) : booking?.["booking_date"]), String(booking?.["flight_price"])]).toEqual([T1, "2026-01-11", "99.50"]);
    await check.close();
  }, 180_000);

  it("imports an export of the List Report (D143)", async () => {
    const work = folder();
    const env = { PGLITE_DIR: path.join(work, "data") };
    const pglite = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    await pglite.exec(fixture.schema);
    await pglite.close();
    const columns = [
      { label: "Travel ID", property: "TravelID", type: "string" as const },
      { label: "Agency ID", property: "AgencyID", type: "string" as const },
      { label: "Customer ID", property: "CustomerID", type: "string" as const },
      { label: "Begin Date", property: "BeginDate", type: "date" as const },
      { label: "End Date", property: "EndDate", type: "date" as const },
      { label: "Total Price", property: "TotalPrice", type: "number" as const, scale: 2, unit: "CurrencyCode" },
      { label: "Currency", property: "CurrencyCode", type: "string" as const },
    ];
    const file = path.join(work, "Travels.xlsx");
    writeFileSync(file, exportWorkbook({ url: "", title: "Travels", fileName: "Travels", columns, yes: "Yes", no: "No" }, [{ TravelID: "00000070", AgencyID: "070003", CustomerID: "000012", BeginDate: "2027-09-01", EndDate: "2027-09-05", TotalPrice: 10, CurrencyCode: "EUR" }]));
    const out: string[] = [];
    expect(await runCommand(["import", "Travel", file], { dir: fixture.dir, env, out: (l) => out.push(l), err: () => undefined })).toBe(0);
    expect(out.at(-1)).toBe("import into Travel: 1 created, 0 failed (1 rows)");
    const check = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    expect((await check.query<{ n: number }>("SELECT count(*)::int AS n FROM zrt_travel WHERE travel_id = '00000070' AND end_date = '2027-09-05'")).rows[0]?.n).toBe(1);
    await check.close();
  }, 180_000);
});
