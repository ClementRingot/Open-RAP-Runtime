/**
 * The Testing view of the extension (D195) with the CLI of the repository and a small double of
 * the VS Code API: the tree of the tests, a run of a selection, the errors and the cancellation.
 */

import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaptDiagnostic } from "../src/rapt.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));

/** The items of the API: iterated as [id, item]. */
class Items {
  private readonly map = new Map<string, Item>();
  public get size(): number {
    return this.map.size;
  }
  public get(id: string): Item | undefined {
    return this.map.get(id);
  }
  public add(item: Item): void {
    this.map.set(item.id, item);
  }
  public delete(id: string): void {
    this.map.delete(id);
  }
  public replace(items: Item[]): void {
    this.map.clear();
    items.forEach((i) => this.add(i));
  }
  public [Symbol.iterator](): Iterator<[string, Item]> {
    return this.map[Symbol.iterator]();
  }
}
interface Item {
  id: string;
  label: string;
  uri?: { fsPath: string };
  range?: { line: number };
  children: Items;
}
interface Message {
  message: string;
  expectedOutput?: string;
  actualOutput?: string;
  location?: { uri: { fsPath: string }; at: { line: number } };
}
type Handler = (request: { include?: Item[]; exclude?: Item[] }, token: { onCancellationRequested: (listener: () => void) => { dispose: () => void } }) => Promise<void>;

const api = vi.hoisted(() => ({ roots: [] as string[], items: undefined as unknown, run: undefined as unknown, debug: undefined as unknown, coverage: undefined as unknown, covered: [] as Array<{ uri: { fsPath: string }; statementCoverage: { covered: number; total: number } }>, debugged: [] as Array<{ port: number }>, resolve: undefined as unknown, results: [] as Array<{ status: string; id: string; messages: unknown[] }>, output: "", ended: 0 }));

vi.mock("vscode", () => {
  class TestMessage {
    public location?: unknown;
    public expectedOutput?: string;
    public actualOutput?: string;
    public constructor(public message: string) {}
    public static diff(message: string, expected: string, actual: string): TestMessage {
      return Object.assign(new TestMessage(message), { expectedOutput: expected, actualOutput: actual });
    }
  }
  const record = (status: string) => (item: { id: string }, messages?: unknown): void => void api.results.push({ status, id: item.id, messages: status === "passed" ? [] : [messages].flat() });
  return {
    TestMessage,
    TestRunProfileKind: { Run: 1, Debug: 2, Coverage: 3 },
    TestCoverageCount: class {
      public constructor(public covered: number, public total: number) {}
    },
    FileCoverage: class {
      public constructor(public uri: unknown, public statementCoverage: unknown) {}
    },
    DeclarationCoverage: class {
      public constructor(public name: string, public executed: boolean, public location: unknown) {}
    },
    StatementCoverage: class {
      public constructor(public executed: number, public location: unknown) {}
    },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    Position: class {
      public constructor(public line: number) {}
    },
    Range: class {
      public constructor(public line: number) {}
    },
    Location: class {
      public constructor(public uri: unknown, public at: unknown) {}
    },
    debug: {
      // VS Code: attaches once the port answers, and lets the program go
      startDebugging: async (_folder: unknown, configuration: { port: number }) => {
        api.debugged.push(configuration);
        for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 200))) {
          const targets = (await fetch(`http://127.0.0.1:${configuration.port}/json/list`).then((r) => r.json()).catch(() => undefined)) as Array<{ webSocketDebuggerUrl: string }> | undefined;
          if (targets?.[0] === undefined) continue;
          const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
          socket.addEventListener("open", () => socket.send(JSON.stringify({ id: 1, method: "Runtime.runIfWaitingForDebugger" })));
          socket.addEventListener("message", () => socket.close());
          return true;
        }
        return false;
      },
    },
    workspace: { getWorkspaceFolder: () => undefined, findFiles: () => Promise.resolve(api.roots.map((r) => ({ fsPath: path.join(r, ".abapgit.xml") }))) },
    tests: {
      createTestController: () => {
        api.items = new Items();
        return {
          items: api.items,
          createTestItem: (id: string, label: string, uri?: unknown) => ({ id, label, uri, children: new Items() }),
          createRunProfile: (_label: string, kind: number, handler: unknown) => {
            if (kind === 1) api.run = handler;
            if (kind === 2) api.debug = handler;
            const profile = { handler } as { handler: unknown; loadDetailedCoverage?: unknown };
            if (kind === 3) api.coverage = profile;
            return profile;
          },
          createTestRun: () => ({ started: () => undefined, passed: record("passed"), failed: record("failed"), errored: record("errored"), skipped: record("skipped"), appendOutput: (text: string) => (api.output += text), addCoverage: (file: never) => void api.covered.push(file), end: () => api.ended++ }),
          dispose: () => undefined,
        };
      },
    },
  };
});

const { UnitTests } = await import("../src/tests.js");

const TESTS = "zrt_cl_round3_unit.clas.testclasses.abap";
const never = { onCancellationRequested: () => ({ dispose: () => undefined }) };

describe("the ABAP Unit tests in the Testing view (D195)", () => {
  let root: string;
  let view: InstanceType<typeof UnitTests>;
  let published: RaptDiagnostic[];
  const file = (name: string): string => path.join(root, "src", name);
  const items = (): Items => api.items as Items;
  const at = (...ids: string[]): Item => {
    let list = items();
    let item: Item | undefined;
    for (const id of [root, ...ids]) {
      item = list.get(id);
      if (item === undefined) throw new Error(`no item ${id}: ${[...list].map(([i]) => i).join(", ")}`);
      list = item.children;
    }
    return item as Item;
  };
  const run = (request: Parameters<Handler>[0], token: Parameters<Handler>[1] = never): Promise<void> => (api.run as Handler)(request, token);

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "rapt-vscode-tests-")));
    cpSync(path.join(REPO, "fixtures", "travel"), root, { recursive: true, filter: (from) => !from.includes(".rapt") });
    for (const name of [TESTS, "zrt_cl_round3_unit.clas.abap", "zrt_cl_round3_unit.clas.xml"]) {
      cpSync(path.join(REPO, "fixtures", "variants", "unit", name), file(name));
    }
    Object.assign(api, { roots: [root], results: [], output: "", ended: 0 });
    published = [];
    view = new UnitTests({ cli: () => ({ command: process.execPath, args: [path.join(REPO, "packages", "compiler", "dist", "cli.js")] }), publish: (_root, list) => (published = list), log: (text) => (api.output += text), debugPort: () => 19_000 + (process.pid % 10_000) });
    await view.discover();
  });
  afterEach(() => {
    view.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  it("shows the class, its test classes and their methods at their lines", () => {
    const object = at("ZRT_CL_ROUND3_UNIT");
    expect([...object.children].map(([, c]) => c.label)).toEqual(["LTC_INHERITING", "LTC_ASSERTIONS", "LTC_OUTCOMES", "LTC_SETUP_FAILS", "LTC_ISOLATION", "LTC_QUIT_CLASS"]);
    const own = at("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING->OWN");
    const lines = readFileSync(file(TESTS), "utf8").split(/\r?\n/);
    expect(own.uri?.fsPath).toBe(file(TESTS));
    expect(lines[own.range?.line ?? 0]).toMatch(/^\s*METHOD own\./i);
  });

  it("runs a selection and shows each failure at its line, with the values", async () => {
    const outcomes = at("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ROUND3_UNIT=>LTC_OUTCOMES");
    const own = at("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING->OWN");
    const excluded = [...outcomes.children][0]?.[1] as Item;
    await run({ include: [outcomes, own], exclude: [excluded] });
    expect(api.ended).toBe(1);
    expect(api.results.map((r) => r.id).sort()).toEqual([own.id, ...[...outcomes.children].map(([id]) => id).filter((id) => id !== excluded.id)].sort());
    const result = (method: string): { status: string; messages: Message[] } | undefined => api.results.find((r) => r.id.endsWith(`->${method}`)) as never;
    expect(result("OWN")?.status).toBe("passed");
    const raised = result("RAISES");
    expect(raised?.status).toBe("errored");
    expect(raised?.messages[0]?.location?.uri.fsPath).toBe(file("zrt_cl_round3_unit.clas.abap"));
    const compared = api.results.flatMap((r) => (r.status === "failed" ? (r.messages as Message[]) : [])).find((m) => m.expectedOutput !== undefined);
    expect(compared?.actualOutput).toBeDefined();
    expect(compared?.location?.uri.fsPath).toBe(file(TESTS));
  });

  it("debugs a selection: the tests wait for the debugger of VS Code (D231)", async () => {
    const own = at("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING->OWN");
    await (api.debug as Handler)({ include: [own] }, never);
    expect(api.debugged).toMatchObject([{ type: "node", request: "attach", continueOnAttach: true }]);
    expect(api.results).toMatchObject([{ status: "passed", id: own.id }]);
  });

  it("shows the ABAP statements a selection runs (D237)", async () => {
    const profile = api.coverage as { handler: Handler; loadDetailedCoverage: (run: unknown, file: unknown) => Promise<Array<{ executed: number | boolean; location: { line: number }; name?: string }>> };
    const own = at("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING->OWN");
    await profile.handler({ include: [own] }, never);
    expect(api.results).toMatchObject([{ status: "passed", id: own.id }]);
    const pool = api.covered.find((c) => c.uri.fsPath === file("zbp_rt_r_travel.clas.locals_imp.abap"));
    expect(pool?.statementCoverage.total).toBeGreaterThan(50);
    const details = await profile.loadDetailedCoverage(undefined, pool);
    const line = readFileSync(file("zbp_rt_r_travel.clas.locals_imp.abap"), "utf8").split("\n").findIndex((l) => /METHOD copyTravel\./i.test(l));
    expect(details).toContainEqual({ name: "LHC_TRAVEL->COPYTRAVEL", executed: false, location: { line } });
  });

  it("keeps the tests of a class that does not compile, and says why they do not run", async () => {
    const before = [...at("ZRT_CL_ROUND3_UNIT").children].length;
    writeFileSync(file(TESTS), readFileSync(file(TESTS), "utf8").replace(/ {2}METHOD own\./, "  METHOD own.\n    IF 1 = 1."));
    await view.discover();
    expect([...at("ZRT_CL_ROUND3_UNIT").children]).toHaveLength(before);
    expect(published).toMatchObject([{ code: "ABP004", file: `src/${TESTS}` }]);
    const own = at("ZRT_CL_ROUND3_UNIT", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING", "ZRT_CL_ROUND3_UNIT=>LTC_INHERITING->OWN");
    await run({ include: [own] });
    expect(api.results).toMatchObject([{ status: "errored", id: own.id }]);
    expect((api.results[0]?.messages[0] as Message).message).toContain("The project does not compile");
  });

  it("reads the tests again after a change, and forgets a project without tests", async () => {
    rmSync(file(TESTS));
    view.changed(root, file(TESTS));
    await vi.waitFor(() => expect(items().size).toBe(0), { timeout: 15_000, interval: 100 });
  });

  it("stops the tests with the run", async () => {
    let cancel: () => void = () => undefined;
    const running = run({}, { onCancellationRequested: (listener) => ((cancel = listener), { dispose: () => undefined }) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    cancel();
    await running;
    expect(api.results).toEqual([]);
    expect(api.ended).toBe(1);
  });
});
