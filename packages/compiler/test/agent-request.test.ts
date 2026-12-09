/** rapt_request of rapt agent (D153): OData requests to the application built from the sources. */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { AgentPreview, sourceFingerprint } from "../src/agent/preview.js";
import { AgentServer } from "../src/agent/server.js";
import { fixtureVariant } from "./helpers.js";

type Result = { isError?: boolean; content?: Array<{ text: string }>; structuredContent?: Record<string, unknown> };

const TRAVEL = { TravelID: "00000001", AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", BookingFee: "40.00", CurrencyCode: "EUR" };

describe("rapt_request", () => {
  const variant = fixtureVariant({});
  const server = new AgentServer(variant.dir, { env: { ...process.env, LOG_LEVEL: "error" } });
  afterAll(async () => {
    await server.close();
    variant.cleanup();
  });

  const request = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const reply = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "rapt_request", arguments: args } })) as { result: Result };
    expect(reply.result.isError, reply.result.content?.[0]?.text).toBe(false);
    return reply.result.structuredContent ?? {};
  };

  it("builds the application on the first request, then runs the behavior of the sources", async () => {
    const first = await request({ path: "Travel/$count" });
    expect(first).toMatchObject({ ok: true, rebuilt: true, status: 200, body: "0" });
    expect(existsSync(path.join(variant.dir, ".rapt", "agent", "model", "model.json"))).toBe(true);

    // a create sends the CSRF token itself; the determination setStatusOpen runs
    const created = await request({ method: "POST", path: "Travel", body: TRAVEL });
    expect(created).toMatchObject({ rebuilt: false, status: 201, body: { TravelID: "00000001", OverallStatus: "O" } });
    expect((created["headers"] as Record<string, string>)["location"]).toMatch(/Travel\(/);
    const key = ((created["body"] as Record<string, string>)["TravelUUID"]) ?? "";

    // an action (acceptTravel), then a read with $select
    const accepted = await request({ method: "POST", path: `Travel(${key})/com.sap.gateway.srvd.zrt_ui_travel.v0001.acceptTravel`, body: {} });
    expect(accepted["status"]).toBe(200);
    expect(await request({ path: `Travel(${key})?$select=OverallStatus` })).toMatchObject({ body: { OverallStatus: "A" } });

    // a validation: an error message of the behavior pool, with its status
    const invalid = await request({ method: "POST", path: "Travel", body: { ...TRAVEL, TravelID: "00000002", EndDate: "2027-04-01" } });
    expect(invalid["status"]).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(invalid["body"])).toContain("error");

    // absolute from the host
    expect(await request({ path: "/ui/index.html" })).toMatchObject({ status: 200, headers: { "content-type": expect.stringContaining("text/html") } });
  }, 180_000);

  it("rebuilds after a change of the sources, keeps the data, resets it on demand", async () => {
    const pool = path.join(variant.dir, "src", "zbp_rt_r_travel.clas.locals_imp.abap");
    writeFileSync(pool, readFileSync(pool, "utf8").replace("VALUE 'O'", "VALUE 'N'"));
    const created = await request({ method: "POST", path: "Travel", body: { ...TRAVEL, TravelID: "00000003" } });
    expect(created).toMatchObject({ rebuilt: true, status: 201, body: { OverallStatus: "N" } });
    expect(await request({ path: "Travel/$count" })).toMatchObject({ rebuilt: false, body: "2" });
    expect(await request({ path: "Travel/$count", reset: true })).toMatchObject({ rebuilt: true, body: "0" });
  }, 180_000);

  it("returns the diagnostics when the sources do not build", async () => {
    const bdef = path.join(variant.dir, "src", "zrt_r_travel.bdef.asbdef");
    const source = readFileSync(bdef, "utf8");
    writeFileSync(bdef, source.replace("lock master", "lock mastr"));
    try {
      const failed = await request({ path: "Travel" });
      expect(failed).toMatchObject({ ok: false, error: expect.stringContaining("does not build") });
      expect((failed["diagnostics"] as Array<{ code: string; file: string }>)[0]).toMatchObject({ code: expect.stringMatching(/^BDEF/), file: "src/zrt_r_travel.bdef.asbdef" });
    } finally {
      writeFileSync(bdef, source);
    }
    expect(await request({ path: "Travel/$count" })).toMatchObject({ ok: true, rebuilt: true, status: 200 });
  }, 180_000);

  it("stops the application of another mode before building in the same folder", async () => {
    const previews = (server as unknown as { previews: Map<string, AgentPreview> }).previews;
    const [old] = [...previews.values()];
    expect(old).toBeDefined();
    let stopped = false;
    const close = old!.close.bind(old);
    old!.close = async () => {
      await close();
      stopped = true;
    };
    const started: boolean[] = [];
    const prepare = vi.spyOn(AgentPreview.prototype, "prepare").mockImplementation(async function (this: AgentPreview, reset?: boolean) {
      started.push(stopped);
      prepare.mockRestore();
      return this.prepare(reset);
    });
    // the same database: the data of the other mode is still there
    expect(await request({ path: "Travel/$count", mode: "enhanced" })).toMatchObject({ ok: true, rebuilt: true, status: 200, body: "0" });
    expect(started).toEqual([true]);
    expect([...previews.values()]).toHaveLength(1);
  }, 180_000);

  it("refuses a request without path", async () => {
    const reply = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "rapt_request", arguments: {} } })) as { result: Result };
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content?.[0]?.text).toContain("path is required");
  });

  it("fingerprints the sources, not the build folders", () => {
    const before = sourceFingerprint(variant.dir);
    writeFileSync(path.join(variant.dir, ".rapt", "agent", "touched"), "x");
    expect(sourceFingerprint(variant.dir)).toBe(before);
    expect(before).toContain(".abapgit.xml");
    expect(before).toContain(path.join("src", "zrt_r_travel.bdef.asbdef"));
  });
});
