/**
 * The app Maintain Business Users of the launchpad (D142) on a phone: the columns with a fixed
 * width move into the row (pop-in), so the user column keeps the width of its name.
 */
import { describe, expect, it } from "vitest";
import { USERS_VIEW } from "../src/gen/launchpad/users.js";

/** The <Column> elements of the table of the users: their attributes. */
function columns(): Array<Record<string, string>> {
  return [...USERS_VIEW.matchAll(/<Column(\s[^>]*)?>/g)].map((match) =>
    Object.fromEntries([...(match[1] ?? "").matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1] as string, a[2] as string])),
  );
}

describe("Maintain Business Users on a phone", () => {
  it("keeps on a phone only the user and the actions, in the fixed widths a phone has room for", () => {
    const all = columns();
    expect(all[0]?.["width"]).toBeUndefined();
    const onPhone = all.filter((c) => c["demandPopin"] !== "true" && c["minScreenWidth"] === undefined);
    // the user and the actions
    expect(onPhone).toHaveLength(2);
    // a phone 320 pixels wide (20rem): at least half of it for the user
    const fixed = onPhone.reduce((sum, c) => sum + (c["width"] === undefined ? 0 : Number.parseFloat(c["width"])), 0);
    expect(fixed).toBeLessThanOrEqual(10);
    // the other columns move into the row on a phone
    for (const column of all.filter((c) => !onPhone.includes(c))) {
      expect(column["demandPopin"]).toBe("true");
    }
  });
});
