/**
 * ABAP range tables as SQL conditions (D119: the change documents of cl_chdo_read_tools are
 * filtered by the database): every option, the signs I and E, trailing blanks, patterns.
 */

import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { likePattern, rangeCondition, type RangeRow } from "../src/abap/ranges.js";
import { createDatabase, PGLITE_PARSERS, type Database } from "../src/db/database.js";

let pglite: PGlite;
let db: Database;

const VALUES = ["0000000001", "0000000002", "0000000010", "ALICE", "alice", "BOB", "A_B", "A%B", "AxB", "Z*1"];

beforeAll(async () => {
  pglite = await PGlite.create({ parsers: PGLITE_PARSERS });
  db = createDatabase(new PGliteDialect({ pglite }));
  await sql`CREATE TABLE ranges (v text NOT NULL)`.execute(db);
  for (const v of VALUES) {
    // stored with trailing blanks, as a CHAR field may be
    await sql`INSERT INTO ranges (v) VALUES (${`${v}  `})`.execute(db);
  }
});

afterAll(async () => {
  await db.destroy();
});

const row = (option: string, low: string, high = "", sign = "I"): RangeRow => ({ sign, option, low, high });

async function select(rows: RangeRow[]): Promise<string[]> {
  const result = await sql<{ v: string }>`SELECT rtrim(v) AS v FROM ranges WHERE ${rangeCondition(sql`v`, rows)} ORDER BY v COLLATE "C"`.execute(db);
  return result.rows.map((r) => r.v);
}

describe("ABAP range tables as SQL (D119)", () => {
  it("is met by every value when it is empty", async () => {
    expect(await select([])).toHaveLength(VALUES.length);
  });

  it("compares without trailing blanks, by characters", async () => {
    expect(await select([row("EQ", "BOB   ")])).toEqual(["BOB"]);
    expect(await select([row("", "ALICE")])).toEqual(["ALICE"]);
    expect(await select([row("BT", "0000000002", "0000000010")])).toEqual(["0000000002", "0000000010"]);
    expect(await select([row("NB", "0000000002", "Z*1")])).toEqual(["0000000001", "alice"]);
    expect(await select([row("GT", "BOB")])).toEqual(["Z*1", "alice"]);
    expect(await select([row("GE", "BOB")])).toEqual(["BOB", "Z*1", "alice"]);
    expect(await select([row("LT", "0000000002")])).toEqual(["0000000001"]);
    expect(await select([row("LE", "0000000002")])).toEqual(["0000000001", "0000000002"]);
    expect(await select([row("NE", "alice")])).not.toContain("alice");
  });

  it("reads the patterns of CP and NP, case-insensitive, with the escape character #", async () => {
    expect(await select([row("CP", "a*")])).toEqual(["A%B", "ALICE", "A_B", "AxB", "alice"]);
    expect(await select([row("CP", "A+B")])).toEqual(["A%B", "A_B", "AxB"]);
    // % and _ are no wildcards; #* is a star
    expect(await select([row("CP", "A_B")])).toEqual(["A_B"]);
    expect(await select([row("CP", "A%*")])).toEqual(["A%B"]);
    expect(await select([row("CP", "Z#*1")])).toEqual(["Z*1"]);
    expect(await select([row("NP", "0*")])).toEqual(["A%B", "ALICE", "A_B", "AxB", "BOB", "Z*1", "alice"]);
    expect(likePattern("a#+b*c+%_\\")).toBe("a+b%c_\\%\\_\\\\");
  });

  it("takes the rows of sign I, then removes those of sign E", async () => {
    expect(await select([row("CP", "0*"), row("EQ", "0000000002", "", "E")])).toEqual(["0000000001", "0000000010"]);
    expect(await select([row("EQ", "BOB"), row("EQ", "ALICE")])).toEqual(["ALICE", "BOB"]);
    // only exclusions: every other value
    expect(await select([row("CP", "*", "", "E")])).toEqual([]);
    expect(await select([row("CP", "a*", "", "E"), row("CP", "0*", "", "E")])).toEqual(["BOB", "Z*1"]);
  });
});
