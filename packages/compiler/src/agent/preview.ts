/**
 * The application of a project for `rapt_request` of `rapt agent` (decision D153): the
 * development build of `rapt dev` (D38), in its own folder `.rapt/agent`, with its own embedded
 * PGlite database, on a free local port. An agent sends OData requests to it to test the behavior
 * of what it wrote (determinations, validations, actions, feature control), not only that it
 * compiles.
 *
 * It is built on the first request and rebuilt when a source changed since the last build; the
 * server runs in a child process, as in rapt dev (the transpiled ABAP sets global state). The
 * database keeps its data between requests: its tables are adjusted to a changed schema (D140),
 * reset only when they cannot be (D151), and emptied on demand.
 */

import { readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import type { Model } from "@open-rap/model";
import { countDiagnostics, type Diagnostic } from "../diagnostics.js";
import { DevSession, type DevEvent } from "../dev.js";

export interface PreviewOptions {
  service?: string;
  mode?: string;
  /** Folder of the runtime package (tests); default: the one next to rapt. */
  runtimeDir?: string;
  /** Environment of the application (default: process.env). */
  env?: Record<string, string | undefined>;
}

export interface PreviewRequest {
  method?: string;
  /** Relative to the service root (`Travel?$top=2`), or absolute from the host (`/ui/index.html`). */
  path: string;
  /** A JSON value (sent as application/json) or a string (sent as is, with the content-type given in headers). */
  body?: unknown;
  headers?: Record<string, string>;
}

export interface PreviewResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  /** The body was longer than the limit: cut. */
  truncated?: true;
}

/** Headers an agent needs from a response; the others (dates, caching) only take room. */
const KEPT_HEADERS = ["content-type", "location", "etag", "sap-messages", "odata-entityid", "preference-applied", "x-csrf-token"];
/** Longest body returned (characters). */
export const BODY_LIMIT = 20_000;
/** Lines of the server logs kept per request. */
const LOG_LIMIT = 50;

/** A free local port, given by the system. */
export async function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/**
 * The state of the sources: the path, size and modification time of each file the build reads
 * (not the dot folders, such as .rapt, nor node_modules).
 */
export function sourceFingerprint(root: string): string {
  const entries: string[] = [];
  const visit = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      if ((name.startsWith(".") && name !== ".abapgit.xml") || name === "node_modules") continue;
      const full = path.join(dir, name);
      const stat = statSync(full, { throwIfNoEntry: false });
      if (stat === undefined) continue;
      if (stat.isDirectory()) {
        visit(full);
      } else {
        entries.push(`${path.relative(root, full)}:${stat.size}:${stat.mtimeMs}`);
      }
    }
  };
  visit(root);
  return entries.join("\n");
}

export interface PreparedPreview {
  ok: boolean;
  /** Built (or rebuilt) for this call. */
  built: boolean;
  /** The diagnostics of a failed build (errors and warnings). */
  diagnostics?: Diagnostic[];
  counts?: ReturnType<typeof countDiagnostics>;
  error?: string;
}

export class AgentPreview {
  private session: DevSession | undefined;
  private fingerprint: string | undefined;
  private port: number | undefined;
  private logs: string[] = [];
  private lastError: string | undefined;
  private lastDiagnostics: Diagnostic[] = [];

  public constructor(
    public readonly root: string,
    public readonly options: PreviewOptions = {},
  ) {}

  public get outDir(): string {
    return path.join(this.root, ".rapt", "agent");
  }

  public get model(): Model | undefined {
    return this.session?.model;
  }

  /** Builds the application when there is none or a source changed; `reset` empties the database first. */
  public async prepare(reset = false): Promise<PreparedPreview> {
    if (reset) {
      await this.close();
      rmSync(path.join(this.outDir, "data"), { recursive: true, force: true });
    }
    const fingerprint = sourceFingerprint(this.root);
    if (this.session?.model !== undefined && fingerprint === this.fingerprint) {
      return { ok: true, built: false };
    }
    this.port ??= await freeLocalPort();
    this.session ??= new DevSession(this.root, {
      outDir: this.outDir,
      port: this.port,
      host: "127.0.0.1",
      // its own PGlite database, whatever the environment of the agent says
      env: { ...(this.options.env ?? process.env), DATABASE_URL: "", LOG_LEVEL: "warn", PORT: String(this.port) },
      events: (event) => this.event(event),
      ...(this.options.service === undefined ? {} : { service: this.options.service }),
      ...(this.options.mode === undefined ? {} : { mode: this.options.mode }),
      ...(this.options.runtimeDir === undefined ? {} : { runtimeDir: this.options.runtimeDir }),
    });
    this.lastError = undefined;
    this.lastDiagnostics = [];
    const result = await this.session.rebuild();
    this.fingerprint = fingerprint;
    if (!result.ok || this.session.model === undefined) {
      // a failed build: the previous server (if any) is not the sources any more
      await this.close();
      const diagnostics = this.lastDiagnostics.filter((d) => d.severity !== "info");
      return {
        ok: false,
        built: true,
        diagnostics,
        counts: countDiagnostics(this.lastDiagnostics),
        error: this.lastError ?? (diagnostics.some((d) => d.severity === "error") ? "the project does not build: fix the errors (rapt_check)" : "the application did not start (see logs)"),
      };
    }
    return { ok: true, built: true };
  }

  /** Sends one request to the application (built before by prepare). */
  public async request(request: PreviewRequest): Promise<PreviewResponse & { logs: string[] }> {
    const model = this.session?.model;
    if (model === undefined || this.port === undefined) {
      throw new Error("the application is not running");
    }
    const origin = `http://127.0.0.1:${this.port}`;
    const url = request.path.startsWith("/") ? `${origin}${request.path}` : `${origin}${model.service.path}${request.path.replace(/^\.\//, "")}`;
    const method = (request.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = { accept: "application/json", ...lowerCase(request.headers ?? {}) };
    let body: string | undefined;
    if (request.body !== undefined && request.body !== null) {
      if (typeof request.body === "string") {
        body = request.body;
      } else {
        body = JSON.stringify(request.body);
        headers["content-type"] ??= "application/json";
      }
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && headers["x-csrf-token"] === undefined) {
      // as a client of SAP Gateway: fetch a CSRF token (and its session cookie) first
      const head = await fetch(`${origin}${model.service.path}`, { headers: { "x-csrf-token": "fetch" }, signal: AbortSignal.timeout(30_000) });
      await head.arrayBuffer();
      const token = head.headers.get("x-csrf-token");
      if (token !== null) headers["x-csrf-token"] = token;
      const cookie = head.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      if (cookie !== "" && headers["cookie"] === undefined) headers["cookie"] = cookie;
    }
    this.logs = [];
    const response = await fetch(url, { method, headers, ...(body === undefined ? {} : { body }), redirect: "manual", signal: AbortSignal.timeout(60_000) });
    const text = method === "HEAD" ? "" : await response.text();
    // the logs the request wrote (a short dump of the ABAP, an exception of the runtime)
    await new Promise((resolve) => setTimeout(resolve, 20));
    const kept: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null && name !== "x-csrf-token") kept[name] = value;
    }
    const result: PreviewResponse & { logs: string[] } = { status: response.status, url: url.slice(origin.length), headers: kept, logs: this.logs.slice(-LOG_LIMIT) };
    if (text !== "") {
      const cut = text.length > BODY_LIMIT;
      const shown = cut ? text.slice(0, BODY_LIMIT) : text;
      let parsed: unknown = shown;
      if (!cut && /json/i.test(response.headers.get("content-type") ?? "")) {
        try {
          parsed = JSON.parse(text);
        } catch {
          // kept as text
        }
      }
      result.body = parsed;
      if (cut) result.truncated = true;
    }
    return result;
  }

  public async close(): Promise<void> {
    const session = this.session;
    this.session = undefined;
    this.fingerprint = undefined;
    await session?.close();
  }

  private event(event: DevEvent): void {
    switch (event.type) {
      case "diagnostics":
        this.lastDiagnostics = event.diagnostics;
        break;
      case "error":
        this.lastError = event.message;
        break;
      case "log":
        this.logs.push(event.line);
        if (this.logs.length > LOG_LIMIT * 4) this.logs.splice(0, this.logs.length - LOG_LIMIT);
        break;
      default:
        break;
    }
  }
}

function lowerCase(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([, v]) => typeof v === "string").map(([k, v]) => [k.toLowerCase(), v]));
}
