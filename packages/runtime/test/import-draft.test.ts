/**
 * Mass import (D144) into a draft BO (the draft variant of the reference BO): a row is created as
 * a draft, then activated (its validations run); a refused row leaves no draft; an update edits,
 * changes and activates; a child is created in the draft of its parent.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/command.js";
import { PGLITE_PARSERS } from "../src/db/database.js";
import { generatedVariant, SEED, T1, variantChanges } from "./helpers.js";

const work = mkdtempSync(path.join(tmpdir(), "rapt-import-draft-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("import into a draft BO (D144)", () => {
  it("activates the drafts of the rows and discards the refused ones", async () => {
    const fixture = await generatedVariant(variantChanges("draft"));
    const env = { PGLITE_DIR: path.join(work, "data") };
    const pglite = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    await pglite.exec(fixture.schema);
    await pglite.exec(SEED);
    await pglite.close();
    const out: string[] = [];
    const err: string[] = [];
    const options = { dir: fixture.dir, env, out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

    const csv = path.join(work, "travels.csv");
    writeFileSync(csv, ["TravelID,AgencyID,CustomerID,BeginDate,EndDate,CurrencyCode,Description", "00000060,070001,000010,2027-03-01,2027-03-08,EUR,Draft one", "00000061,070001,000010,2027-03-09,2027-03-01,EUR,Wrong dates"].join("\n"));
    expect(await runCommand(["import", "Travel", csv], options)).toBe(1);
    expect(out.at(-1)).toBe("import into Travel: 1 created, 1 failed (2 rows)");
    expect(err.join("\n")).toContain(`${csv}:3: End date must not be before begin date`);

    const changes = path.join(work, "changes.json");
    writeFileSync(changes, JSON.stringify([{ TravelUUID: T1, Description: "Changed in a draft" }]));
    expect(await runCommand(["import", "Travel", changes, "--update"], options), err.join("\n")).toBe(0);
    const bookings = path.join(work, "bookings.csv");
    writeFileSync(bookings, ["TravelUUID,BookingID,BookingDate,CarrierID,ConnectionID,FlightDate,FlightPrice,CurrencyCode", `${T1},0009,2026-01-12,AF,0012,2026-06-02,10,EUR`].join("\n"));
    expect(await runCommand(["import", "Booking", bookings], options), err.join("\n")).toBe(0);

    const check = await PGlite.create(env.PGLITE_DIR, { parsers: PGLITE_PARSERS });
    expect((await check.query<{ travel_id: string }>("SELECT travel_id FROM zrt_travel WHERE travel_id >= '00000060'")).rows.map((r) => r.travel_id)).toEqual(["00000060"]);
    expect((await check.query<{ description: string }>(`SELECT description FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows[0]?.description).toBe("Changed in a draft");
    expect((await check.query<{ n: number }>(`SELECT count(*)::int AS n FROM zrt_booking WHERE parent_uuid = '${T1}' AND booking_id = '0009'`)).rows[0]?.n).toBe(1);
    // no draft is left behind
    expect((await check.query<{ n: number }>("SELECT count(*)::int AS n FROM zrt_d_travel")).rows[0]?.n).toBe(0);
    await check.close();
  }, 240_000);
});
