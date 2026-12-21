/**
 * Probes of the gaps of @abaplint/runtime that the rewrite pass works around (decision D180, the
 * entries `fails: "runtime"` of WORKAROUNDS in packages/compiler/src/gen/abap/bridges.ts). A probe
 * fails on purpose once the pinned runtime no longer has the gap: the workaround can then go
 * (docs/ABAPLINT_BRIDGES.md).
 */

import { ABAP } from "@abaplint/runtime";
import { describe, expect, it } from "vitest";

describe("@abaplint/runtime gaps the rewrite pass works around (D180)", () => {
  it("still has the gap loop-int8-bounds (D102)", async () => {
    const abap = new ABAP();
    // the runtime reads itself from the global scope, as in a transpiled application
    const global = globalThis as { abap?: unknown };
    const previous = global.abap;
    global.abap = abap;
    const rows = new abap.types.Table(new abap.types.Integer(), {
      withHeader: false,
      keyType: "EMPTY",
      primaryKey: { name: "primary_key", type: "STANDARD", isUnique: false, keyFields: [] },
      secondary: [],
    } as never);
    for (const n of [1, 2, 3]) {
      abap.statements.append({ source: abap.IntegerFactory.get(n), target: rows });
    }
    const offset = new abap.types.Integer8();
    offset.set(1);
    // LOOP AT rows INTO DATA(row) FROM offset + 1, as the transpiler writes it
    const seen: number[] = [];
    let gap = false;
    try {
      for await (const row of abap.statements.loop(rows, { from: abap.operators.add(offset as never, abap.IntegerFactory.get(1)) as never })) {
        seen.push(Number(row.get()));
      }
    } catch (error) {
      gap = /BigInt/.test(String(error));
    } finally {
      global.abap = previous;
    }
    expect(gap, `@abaplint/runtime now loops with an int8 bound (rows ${seen.join(",")}): remove loopBoundsAsIntegers (gen/abap/rewrite.ts), docs/ABAPLINT_BRIDGES.md`).toBe(true);
  });
});
