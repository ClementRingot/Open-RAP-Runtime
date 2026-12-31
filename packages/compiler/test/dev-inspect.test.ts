/**
 * `rapt dev --inspect` and `rapt test --inspect` (decisions D219, D231): a debugger stops on a line of the ABAP file of the project
 * and shows the variables as ABAP. The test speaks the protocol of the Node.js debugger, as VS Code does.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DevSession, realPath, type DevEvent } from "../src/dev.js";
import { runTests } from "../src/test.js";
import { fixtureVariant, freePort } from "./helpers.js";

const SERVICE = "sap/opu/odata4/sap/zrt_ui_travel_o4/srvd/sap/zrt_ui_travel/0001";
const POOL = "src/zbp_rt_r_travel.clas.locals_imp.abap";

/** A debugger: requests with their answers, events by name. */
class Debugger {
  private id = 0;
  private readonly pending = new Map<number, (result: Record<string, unknown>) => void>();
  private readonly events = new Map<string, Array<Record<string, unknown>>>();
  private waiting: Array<{ method: string; resolve: (params: Record<string, unknown>) => void }> = [];

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown> };
      if (message.id !== undefined) {
        this.pending.get(message.id)?.(message.result ?? { error: message.error });
        return;
      }
      const waiting = this.waiting.find((w) => w.method === message.method);
      if (waiting !== undefined) {
        this.waiting = this.waiting.filter((w) => w !== waiting);
        waiting.resolve(message.params ?? {});
      } else {
        this.events.set(message.method ?? "", [...(this.events.get(message.method ?? "") ?? []), message.params ?? {}]);
      }
    });
  }

  public static async attach(port: number): Promise<Debugger> {
    const [target] = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ webSocketDebuggerUrl: string }>;
    const socket = new WebSocket(target?.webSocketDebuggerUrl ?? "");
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    });
    return new Debugger(socket);
  }

  public send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = ++this.id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => this.pending.set(id, resolve));
  }

  public next(method: string): Promise<Record<string, unknown>> {
    const event = this.events.get(method)?.shift();
    return event !== undefined ? Promise.resolve(event) : new Promise((resolve) => this.waiting.push({ method, resolve }));
  }

  public close(): void {
    this.socket.close();
  }
}

/** The generated module of a source of the project, and its line (from 0) for a line of that source (from 0). */
function generatedLine(abap: string, file: string, source: string, target: number): { module: string; line: number } {
  const module = readdirSync(abap).find((f) => f.endsWith(".mjs") && existsSync(path.join(abap, `${f}.map`)) && readFileSync(path.join(abap, `${f}.map`), "utf8").includes(source)) as string;
  const map = new SourceMap(JSON.parse(readFileSync(path.join(abap, `${module}.map`), "utf8")) as ConstructorParameters<typeof SourceMap>[0]);
  const line = readFileSync(path.join(abap, module), "utf8").split("\n").findIndex((text, n) => {
    const entry = map.findEntry(n, text.length) as { originalSource?: string; originalLine?: number };
    return entry.originalLine === target && entry.originalSource !== undefined && fileURLToPath(entry.originalSource) === file;
  });
  return { module, line };
}

describe("rapt dev --inspect", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      await cleanup();
    }
  });

  it("stops on a line of the ABAP file and shows the variables as ABAP", async () => {
    const variant = fixtureVariant({});
    cleanups.push(variant.cleanup);
    const events: DevEvent[] = [];
    const [port, inspect] = [await freePort(), await freePort()];
    const dev = new DevSession(variant.dir, { port, inspect, env: { ...process.env, DATABASE_URL: "", LOG_LEVEL: "error" }, events: (e) => events.push(e) });
    cleanups.push(() => dev.close());
    expect((await dev.rebuild()).ok).toBe(true);
    expect(events.at(-1)).toEqual({ type: "ready", url: `http://localhost:${port}/`, inspect });

    // the source map names the file of the project, not the rewritten one
    const file = path.join(realPath(variant.dir), POOL);
    const abap = path.join(dev.outDir, "abap");
    const lines = readFileSync(file, "utf8").split("\n");
    const method = lines.findIndex((l) => /METHOD setStatusOpen\./i.test(l));
    const target = lines.findIndex((l, n) => n > method && /MODIFY ENTITIES/i.test(l));
    const { module, line } = generatedLine(abap, file, "zbp_rt_r_travel.clas.locals_imp.abap", target);
    expect(line).toBeGreaterThan(0);

    const js = await Debugger.attach(inspect);
    cleanups.push(() => js.close());
    await js.send("Runtime.enable");
    await js.send("Debugger.enable");
    const { locations } = await js.send("Debugger.setBreakpointByUrl", { lineNumber: line, urlRegex: `.*${module.replace(/\./g, "\\.")}$` });
    expect(locations).toHaveLength(1);

    const base = `http://localhost:${port}/`;
    const head = await fetch(`${base}${SERVICE}/`, { headers: { "x-csrf-token": "fetch" } });
    const created = fetch(`${base}${SERVICE}/Travel`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": head.headers.get("x-csrf-token") ?? "", cookie: head.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") },
      body: JSON.stringify({ TravelID: "00000001", AgencyID: "070001", CustomerID: "000001", BeginDate: "2027-05-01", EndDate: "2027-05-08", BookingFee: "40.00", CurrencyCode: "EUR" }),
    });

    const paused = await js.next("Debugger.paused");
    const [frame] = paused["callFrames"] as Array<{ callFrameId: string; functionName: string }>;
    const evaluate = async (expression: string): Promise<unknown> =>
      ((await js.send("Debugger.evaluateOnCallFrame", { callFrameId: frame?.callFrameId, expression, returnByValue: true }))["result"] as { value?: unknown }).value;
    const text = (variable: string): Promise<unknown> => evaluate(`${variable}[Symbol.for("debug.description")]()`);
    expect(await text("travels")).toBe("Table [1]");
    expect(await evaluate(`Object.keys(travels[Symbol.for("debug.properties")]())`)).toEqual(["[1]"]);
    // READ ENTITIES … FIELDS ( OverallStatus ): the other fields are initial, as in RAP
    expect(await evaluate(`travels.array()[0][Symbol.for("debug.properties")]()["TRAVELID"][Symbol.for("debug.description")]()`)).toBe("'00000000'");
    expect(await evaluate(`travels.array()[0][Symbol.for("debug.description")]()`)).toMatch(/^\{ [A-Z%].* …? ?\}$/);
    await js.send("Debugger.resume");
    expect((await created).status).toBe(201);
    js.close();
  });
});

describe("rapt test --inspect", () => {
  it("waits for the debugger, which stops in a test class", async () => {
    const source = `CLASS ltc_debug DEFINITION FINAL FOR TESTING RISK LEVEL HARMLESS DURATION SHORT.
  PRIVATE SECTION.
    METHODS adds FOR TESTING.
ENDCLASS.

CLASS ltc_debug IMPLEMENTATION.
  METHOD adds.
    DATA(total) = 2.
    total = total + 40.
    cl_abap_unit_assert=>assert_equals( act = total exp = 42 ).
  ENDMETHOD.
ENDCLASS.
`;
    const name = "zbp_rt_r_travel.clas.testclasses.abap";
    const variant = fixtureVariant({ [name]: source });
    const inspect = await freePort();
    try {
      const running = runTests(variant.dir, { inspect, filter: "LTC_DEBUG", log: () => undefined });
      const js = await (async (): Promise<Debugger> => {
        for (const end = Date.now() + 60_000; ; ) {
          try {
            return await Debugger.attach(inspect);
          } catch (error) {
            if (Date.now() > end) throw error;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
      })();
      const target = source.split("\n").findIndex((l) => l.includes("assert_equals"));
      const { module, line } = generatedLine(path.join(realPath(variant.dir), ".rapt", "test", "abap"), path.join(realPath(variant.dir), "src", name), name, target);
      expect(line).toBeGreaterThan(0);
      await js.send("Runtime.enable");
      await js.send("Debugger.enable");
      await js.send("Debugger.setBreakpointByUrl", { lineNumber: line, urlRegex: `.*${module.replace(/\./g, "\\.")}$` });
      await js.send("Runtime.runIfWaitingForDebugger");
      const paused = await js.next("Debugger.paused");
      const [frame] = paused["callFrames"] as Array<{ callFrameId: string }>;
      const { result } = (await js.send("Debugger.evaluateOnCallFrame", { callFrameId: frame?.callFrameId, expression: `total[Symbol.for("debug.description")]()`, returnByValue: true })) as { result: { value?: unknown } };
      expect(result.value).toBe("42");
      await js.send("Debugger.resume");
      js.close();
      const { tests, error } = await running;
      expect(error).toBeUndefined();
      expect(tests).toMatchObject([{ class: "LTC_DEBUG", method: "ADDS", status: "passed" }]);
    } finally {
      variant.cleanup();
    }
  });
});
