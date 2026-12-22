/** rapt agent (D64): the MCP server of rapt for AI coding agents, over stdio. */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { AgentServer, csdlOfEntity, selectDiagnostics } from "../src/agent/server.js";
import type { Diagnostic } from "../src/diagnostics.js";
import { FIXTURE_DIR, fixtureVariant } from "./helpers.js";

type Reply = { result?: { tools?: Array<{ name: string }>; structuredContent?: Record<string, unknown>; isError?: boolean; content?: Array<{ text: string }>; instructions?: string }; error?: { message: string } };

const call = async (server: AgentServer, name: string, args: Record<string, unknown> = {}): Promise<Reply["result"]> =>
  ((await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as Reply).result;

describe("rapt agent", () => {
  const workspace = mkdtempSync(path.join(tmpdir(), "rapt-agent-"));
  afterAll(() => rmSync(workspace, { recursive: true, force: true }));

  it("speaks MCP: initialize with instructions, the list of the tools", async () => {
    const server = new AgentServer(workspace);
    const init = (await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })) as Reply & { result: { protocolVersion: string } };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.instructions).toContain("rapt_check");
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    const list = (await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as Reply;
    expect(list.result?.tools?.map((t) => t.name)).toEqual([
      "rapt_projects",
      "rapt_check",
      "rapt_metadata",
      "rapt_conformance",
      "rapt_request",
      "rapt_test",
      "rapt_object_types",
      "rapt_generate",
      "rapt_new_business_object",
      "rapt_new_from_template",
      "rapt_floorplan",
      "rapt_freestyle",
      "rapt_ui5lint",
      "rapt_abapgit",
      "rapt_docs_search",
      "rapt_docs_read",
    ]);
  });

  it("runs the ABAP Unit tests: the totals, and what did not pass with its place (D195)", async () => {
    const unit = path.join(path.dirname(FIXTURE_DIR), "variants", "unit");
    const names = ["zrt_cl_round3_unit.clas.abap", "zrt_cl_round3_unit.clas.testclasses.abap", "zrt_cl_round3_unit.clas.xml"];
    const project = fixtureVariant(Object.fromEntries(names.map((n) => [n, readFileSync(path.join(unit, n), "utf8")])));
    try {
      const server = new AgentServer(project.dir);
      const passed = await call(server, "rapt_test", { filter: ["ltc_inheriting"] });
      expect(passed?.structuredContent).toEqual({ project: ".", ok: true, totals: { passed: 3, failed: 0, error: 0, skipped: 0 }, failures: [] });
      const failed = (await call(server, "rapt_test", { filter: ["ltc_outcomes"], limit: 1 }))?.structuredContent as { ok: boolean; omitted: number; failures: Array<{ test: string; file: string; alerts: Array<{ message: string; line: number }> }> };
      expect(failed.ok).toBe(false);
      expect(failed.failures).toHaveLength(1);
      expect(failed.omitted).toBeGreaterThan(0);
      expect(failed.failures[0]?.test).toMatch(/^ZRT_CL_ROUND3_UNIT=>LTC_OUTCOMES->/);
      expect(failed.failures[0]?.file).toBe("src/zrt_cl_round3_unit.clas.testclasses.abap");
      expect(failed.failures[0]?.alerts[0]?.line).toBeGreaterThan(0);
      expect((await call(server, "rapt_test", { filter: ["nothing"] }))?.structuredContent).toMatchObject({ ok: false, error: "no test matches the filter" });
      writeFileSync(path.join(project.dir, "src", names[1] as string), "CLASS ltc_wrong DEFINITION FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.\n  PRIVATE SECTION.\n    METHODS wrong FOR TESTING.\nENDCLASS.\nCLASS ltc_wrong IMPLEMENTATION.\n  METHOD wrong.\n    nowhere( ).\n  ENDMETHOD.\nENDCLASS.\n");
      expect((await call(server, "rapt_test"))?.structuredContent).toMatchObject({ ok: false, diagnostics: [{ code: "ABP004", file: "src/zrt_cl_round3_unit.clas.testclasses.abap", line: 7 }] });
    } finally {
      project.cleanup();
    }
  }, 60_000);

  it("creates an application from a template (D148)", async () => {
    const server = new AgentServer(workspace);
    const created = await call(server, "rapt_new_from_template", { project: "sales", template: "management", prefix: "ZSA", launchpad: false });
    expect(created?.isError).toBe(false);
    expect(created?.structuredContent).toMatchObject({ project: "sales", written: expect.arrayContaining(["src/zsa_r_salesorder.bdef.asbdef"]) });
    expect((await call(server, "rapt_new_from_template", { project: "other", template: "crm" }))?.isError).toBe(true);
    rmSync(path.join(workspace, "sales"), { recursive: true, force: true });
  });

  it("creates a business object, checks it, adds an object, sets the floorplan", async () => {
    const server = new AgentServer(workspace);
    expect((await call(server, "rapt_check"))?.isError).toBe(true); // no project yet
    const created = await call(server, "rapt_new_business_object", { project: "shop", entity: "Order", prefix: "ZSH" });
    expect(created?.isError).toBe(false);
    expect(existsSync(path.join(workspace, "shop", ".abapgit.xml"))).toBe(true);
    expect(created?.structuredContent).toMatchObject({ launchpad: { file: "launchpad.json", added: true } });
    expect((await call(server, "rapt_projects"))?.structuredContent).toMatchObject({ projects: ["shop"] });

    const check = await call(server, "rapt_check");
    expect(check?.structuredContent).toMatchObject({ project: "shop", ok: true, counts: { error: 0 } });

    const generated = await call(server, "rapt_generate", { kind: "dataelement", name: "ZSH_ORDER_NO", type: "abap.numc(8)" });
    expect(generated?.structuredContent).toMatchObject({ written: ["src/zsh_order_no.dtel.xml"] });
    expect((await call(server, "rapt_generate", { kind: "nope", name: "X" }))?.isError).toBe(true);

    const plans = await call(server, "rapt_floorplan");
    expect(plans?.structuredContent).toMatchObject({ sets: [{ set: "Order", floorplan: "listReport", chosen: false }] });
    expect((await call(server, "rapt_floorplan", { entitySet: "Order", floorplan: "worklist" }))?.structuredContent).toMatchObject({ file: "rapt/config.json", floorplan: "worklist", launchpad: { added: false } });
    // a freestyle application (D125), and its tile next to the one of the application
    expect((await call(server, "rapt_freestyle", { name: "orders" }))?.structuredContent).toMatchObject({ ok: true, name: "orders", id: "orders", launchpad: { added: true, tile: { webapp: "orders" } } });
    // the UI5 linter of the user on it (D130): without one, how to install it; with one, no finding
    const lint = (await call(server, "rapt_ui5lint"))?.structuredContent as { ok: boolean; linter: boolean; diagnostics: Array<{ code: string }> };
    expect(lint).toMatchObject({ project: "shop", ok: true });
    if (!lint.linter) expect(lint.diagnostics.map((d) => d.code)).toEqual(["UI5L002"]);
    expect((await call(server, "rapt_abapgit", { check: true }))?.structuredContent).toMatchObject({ written: [] });
  }, 120_000);

  it("creates a Web API, which has no floorplan and stays out of the launchpad (D76)", async () => {
    const own = mkdtempSync(path.join(tmpdir(), "rapt-agent-webapi-"));
    try {
      await webApi(own);
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  }, 120_000);

  async function webApi(workspace: string): Promise<void> {
    const server = new AgentServer(workspace);
    // a UI business object first: the launchpad of the workspace
    expect((await call(server, "rapt_new_business_object", { project: "shop", entity: "Order", prefix: "ZSH" }))?.isError).toBe(false);
    const created = await call(server, "rapt_new_business_object", { project: "partners", entity: "Partner", prefix: "ZPA", bindingType: "webapi" });
    expect(created?.isError).toBe(false);
    expect(created?.structuredContent).toMatchObject({ project: "partners", written: expect.arrayContaining(["src/zpa_api_partner_o4.srvb.xml"]) });
    expect((created?.structuredContent as { launchpad?: unknown }).launchpad).toBeUndefined();
    // the launchpad of the workspace lists the UI application only
    expect(readFileSync(path.join(workspace, "launchpad.json"), "utf8")).toContain('"shop"');
    expect(readFileSync(path.join(workspace, "launchpad.json"), "utf8")).not.toContain("partners");
    expect((await call(server, "rapt_floorplan", { project: "partners" }))?.structuredContent).toMatchObject({ sets: [], webApi: true });
  }

  it("refuses paths outside the workspace and reports the errors of a project", async () => {
    const server = new AgentServer(workspace);
    expect((await call(server, "rapt_check", { project: "../elsewhere" }))?.content?.[0]?.text).toContain("outside the workspace");
    const fixtures = new AgentServer(path.dirname(FIXTURE_DIR));
    expect((await call(fixtures, "rapt_check"))?.content?.[0]?.text).toContain("several RAP projects");
    expect((await call(fixtures, "rapt_check", { project: "travel" }))?.structuredContent).toMatchObject({ ok: true });
  }, 120_000);

  it("lists the errors first, from a severity, at most a limit (D153)", () => {
    const d = (severity: Diagnostic["severity"], code: string): Diagnostic => ({ severity, code, message: code });
    const items = [d("info", "I1"), d("warning", "W1"), d("error", "E1"), d("warning", "W2"), d("error", "E2")];
    expect(selectDiagnostics(items, "warning", 50).shown.map((x) => x.code)).toEqual(["E1", "E2", "W1", "W2"]);
    expect(selectDiagnostics(items, "warning", 50).omitted).toBe(1);
    expect(selectDiagnostics(items, "info", 3)).toEqual({ shown: [d("error", "E1"), d("error", "E2"), d("warning", "W1")], omitted: 2 });
    expect(selectDiagnostics(items, "error", 50).shown.map((x) => x.code)).toEqual(["E1", "E2"]);
  });

  it("filters the diagnostics of rapt_check, the counts stay complete (D153)", async () => {
    // a warning: CDS007, metadata extension without @Metadata.allowExtensions
    const variant = fixtureVariant({ "zrt_c_booking.ddls.asddls": (c) => c.replace("@Metadata.allowExtensions: true\n", "") });
    try {
      const server = new AgentServer(variant.dir);
      const all = (await call(server, "rapt_check"))?.structuredContent as { ok: boolean; counts: { warning: number }; diagnostics: Diagnostic[]; omitted?: number };
      expect(all.ok).toBe(true);
      expect(all.counts.warning).toBeGreaterThan(0);
      expect(all.diagnostics.map((x) => x.code)).toContain("CDS007");
      const errors = (await call(server, "rapt_check", { severity: "error" }))?.structuredContent as typeof all;
      expect(errors.diagnostics).toEqual([]);
      expect(errors.counts).toEqual(all.counts);
      expect(errors.omitted).toBe(all.counts.warning + (all.counts as unknown as { info: number }).info);
      const one = (await call(server, "rapt_check", { severity: "info", limit: 1 }))?.structuredContent as typeof all;
      expect(one.diagnostics).toHaveLength(1);
    } finally {
      variant.cleanup();
    }
  }, 120_000);

  it("shows the $metadata and the model, of one entity or whole (D153)", async () => {
    const server = new AgentServer(FIXTURE_DIR);
    const travel = (await call(server, "rapt_metadata", { entity: "Travel" }))?.structuredContent as { entitySet: string; metadata: string; servicePath: string };
    expect(travel.entitySet).toBe("Travel");
    expect(travel.servicePath).toBe("/sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001/");
    expect(travel.metadata).toContain('<EntityType Name="TravelType">');
    expect(travel.metadata).toContain('<EntitySet Name="Travel"');
    expect(travel.metadata).toContain('<Action Name="acceptTravel"');
    expect(travel.metadata).not.toContain('<EntityType Name="BookingType">');
    // the CDS entity of the entity set gives the same
    expect(((await call(server, "rapt_metadata", { entity: "zrt_c_travel" }))?.structuredContent as { metadata: string }).metadata).toBe(travel.metadata);
    const whole = (await call(server, "rapt_metadata"))?.structuredContent as { metadata: string };
    expect(whole.metadata.length).toBeGreaterThan(travel.metadata.length * 5);

    const ir = (await call(server, "rapt_metadata", { format: "ir", entity: "ZRT_R_Travel" }))?.structuredContent as { entity: { name: string }; behaviors: Array<{ bdef: string }> };
    expect(ir.entity.name).toBe("ZRT_R_Travel");
    expect(ir.behaviors.map((b) => b.bdef)).toEqual(["ZRT_R_TRAVEL"]);
    const model = (await call(server, "rapt_metadata", { format: "ir" }))?.structuredContent as { model: Record<string, unknown> };
    expect(model.model["service"]).toMatchObject({ name: "ZRT_UI_TRAVEL" });
    expect(model.model["abap"]).toBeUndefined();

    expect((await call(server, "rapt_metadata", { entity: "Nothing" }))?.content?.[0]?.text).toContain("entity sets: Travel, Booking");
    // an entity the service does not expose: no $metadata, its model only
    expect((await call(server, "rapt_metadata", { entity: "ZRT_R_Travel" }))?.content?.[0]?.text).toContain("not exposed");
  }, 120_000);

  it("compares the $metadata with the one of SAP (D153)", async () => {
    const variant = fixtureVariant({});
    try {
      const server = new AgentServer(variant.dir);
      const whole = (await call(server, "rapt_metadata"))?.structuredContent as { metadata: string };
      // "SAP" has a longer TravelID
      writeFileSync(path.join(variant.dir, "sap-metadata.xml"), whole.metadata.replace('<Property Name="TravelID" Type="Edm.String" MaxLength="8"', '<Property Name="TravelID" Type="Edm.String" MaxLength="10"'));
      const result = (await call(server, "rapt_conformance", { sap: "sap-metadata.xml" }))?.structuredContent as { same: number; differences: Array<{ target: string; sap: string; ours: string }> };
      expect(result.same).toBeGreaterThan(100);
      expect(result.differences).toEqual([expect.objectContaining({ target: "self.TravelType/TravelID", sap: expect.stringContaining("MaxLength=10"), ours: expect.stringContaining("MaxLength=8") })]);
      expect((await call(server, "rapt_conformance", { sap: "../elsewhere.xml" }))?.content?.[0]?.text).toContain("outside the workspace");
      expect((await call(server, "rapt_conformance", { sap: "missing.xml" }))?.content?.[0]?.text).toContain("no such file");
    } finally {
      variant.cleanup();
    }
  }, 120_000);

  it("finds the parts of a CSDL document about one entity type", () => {
    const xml =
      '<EntityType Name="AType"><Key/></EntityType><EntityType Name="ATypeX"/><EntityContainer><EntitySet Name="A" EntityType="ns.AType"><NavigationPropertyBinding Path="b" Target="B"/></EntitySet><EntitySet Name="B" EntityType="ns.BType"/></EntityContainer>' +
      '<Action Name="go" IsBound="true"><Parameter Name="_it" Type="ns.AType" Nullable="false"/></Action><Action Name="all" IsBound="true"><Parameter Name="_it" Type="Collection(ns.AType)"/></Action><Action Name="other" IsBound="true"><Parameter Name="_it" Type="ns.BType"/></Action>';
    const parts = csdlOfEntity(xml, "AType");
    expect(parts).toHaveLength(4);
    expect(parts.join("")).not.toContain("ATypeX");
    expect(parts.join("")).not.toContain('Name="other"');
  });

  it("answers the protocol errors of JSON-RPC (D153)", async () => {
    const server = new AgentServer(workspace);
    const reply = async (message: Record<string, unknown>): Promise<{ id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } } | undefined> =>
      (await server.handle(message as Parameters<AgentServer["handle"]>[0])) as never;
    // a version the server does not speak: the newest one it does
    expect((await reply({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }))?.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false } } });
    expect((await reply({ jsonrpc: "2.0", id: 2, method: "ping" }))?.result).toEqual({});
    expect((await reply({ jsonrpc: "2.0", id: 3, method: "resources/list" }))?.error?.code).toBe(-32601);
    expect((await reply({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "nope" } }))?.error?.code).toBe(-32602);
    // a notification gets no answer, even an unknown one
    expect(await reply({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } })).toBeUndefined();
    // the id of the request comes back as given, a string too
    expect((await reply({ jsonrpc: "2.0", id: "a-1", method: "ping" }))?.id).toBe("a-1");
    // the tools have an input schema, a title, and the read-only ones say so
    const tools = ((await reply({ jsonrpc: "2.0", id: 5, method: "tools/list" }))?.result as { tools: Array<{ name: string; inputSchema: { type: string }; annotations: { title: string; readOnlyHint?: boolean } }> }).tools;
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.annotations.title).not.toBe("");
    }
    expect(tools.filter((t) => t.annotations.readOnlyHint === true).map((t) => t.name)).toEqual(["rapt_projects", "rapt_check", "rapt_metadata", "rapt_conformance", "rapt_test", "rapt_object_types", "rapt_docs_search", "rapt_docs_read"]);
  });

  it("searches and reads the documentation of Open RAP Runtime", async () => {
    const server = new AgentServer(workspace);
    const search = (await call(server, "rapt_docs_search", { query: "collaborative draft" }))?.structuredContent as { results: Array<{ page: string; section: string }> };
    expect(search.results.length).toBeGreaterThan(0);
    expect(search.results.map((r) => r.page)).toContain("decisions");
    const pages = (await call(server, "rapt_docs_read"))?.structuredContent as { pages: Array<{ page: string }> };
    expect(pages.pages.map((p) => p.page)).toEqual(expect.arrayContaining(["guide", "diagnostics", "known_gaps"]));
    const section = (await call(server, "rapt_docs_read", { page: "guide", section: "4. standard and enhanced modes" }))?.structuredContent as { markdown: string };
    expect(section.markdown).toContain("rapt/config.json");
    expect(section.markdown).not.toContain("## 5.");
    expect((await call(server, "rapt_docs_read", { page: "nope" }))?.isError).toBe(true);
  });

  it("serves over stdio (rapt agent of the built CLI)", async () => {
    const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
    const child = spawn(process.execPath, [cli, "agent", workspace], { stdio: ["pipe", "pipe", "pipe"] });
    const lines: string[] = [];
    let buffer = "";
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      lines.push(...parts.filter((l) => l !== ""));
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "rapt_projects", arguments: {} } })}\n`);
    // a line that is not JSON, then a batch (D153)
    child.stdin.write("{not json\n");
    child.stdin.write(`${JSON.stringify([{ jsonrpc: "2.0", id: 3, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 4, method: "ping" }])}\n`);
    child.stdin.end();
    await new Promise((resolve) => child.on("close", resolve));
    const parsed = lines.map((l) => JSON.parse(l) as unknown);
    const replies = parsed.slice(0, 2) as Array<{ id: number; result: { serverInfo?: { name: string }; structuredContent?: unknown } }>;
    expect(replies.map((r) => r.id)).toEqual([1, 2]);
    expect(parsed[2]).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    expect(parsed[3]).toEqual([
      { jsonrpc: "2.0", id: 3, result: {} },
      { jsonrpc: "2.0", id: 4, result: {} },
    ]);
    expect(parsed).toHaveLength(4);
    expect(replies[0]?.result.serverInfo?.name).toBe("rapt");
    expect(replies[1]?.result.structuredContent).toMatchObject({ projects: ["shop"] });
  }, 60_000);
});
