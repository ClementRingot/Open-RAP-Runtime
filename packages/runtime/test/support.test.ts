/** The supported platforms and the deprecated settings (D192): what the start says, the lists against the CI and the README. */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { embeddedDatabase } from "../src/db/database.js";
import { NODE_VERSIONS, POSTGRESQL_VERSIONS, postgresqlVersion, supportNotes } from "../src/support.js";

const read = (file: string): string => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

describe("supported platforms (D192)", () => {
  it("says nothing on a tested platform, and names the others", () => {
    expect(supportNotes({}, { node: "v22.1.0", postgresql: 16 })).toEqual([]);
    expect(supportNotes({}, { node: "v23.1.0", postgresql: 13 })).toEqual([
      "support: Node.js 23 is not tested with this version of Open RAP Runtime (tested: 22, 24, 26)",
      "support: PostgreSQL 13 is not tested with this version of Open RAP Runtime (tested: 15, 16, 17, 18, 19)",
    ]);
  });

  it("names a deprecated variable that is set", () => {
    const deprecated = [{ name: "OLD_NAME", since: "1.2", instead: "set NEW_NAME" }];
    expect(supportNotes({ OLD_NAME: "x" }, { node: "v22.1.0" }, deprecated)).toEqual(["deprecated: OLD_NAME, since 1.2: set NEW_NAME. It goes in the next major version."]);
    expect(supportNotes({ NEW_NAME: "x" }, { node: "v22.1.0" }, deprecated)).toEqual([]);
  });

  it("the PostgreSQL inside PGlite is supported", async () => {
    const db = await embeddedDatabase();
    expect(POSTGRESQL_VERSIONS).toContain(await postgresqlVersion(db));
    await db.destroy();
  });

  it("the CI tests each version, and the README lists them", () => {
    const ci = read(".github/workflows/ci.yml");
    const tested = (key: string): number[] => [...new Set([...ci.matchAll(new RegExp(`\\b${key}: (\\d+)`, "g"))].map((m) => Number(m[1])))].sort();
    expect(tested("node")).toEqual([...NODE_VERSIONS]);
    expect(tested("postgresql")).toEqual([...POSTGRESQL_VERSIONS]);
    const readme = read("README.md");
    expect(readme).toContain(`Node.js ${NODE_VERSIONS.join(", ")}`);
    expect(readme).toContain(`PostgreSQL ${POSTGRESQL_VERSIONS.join(", ")}`);
  });
});
