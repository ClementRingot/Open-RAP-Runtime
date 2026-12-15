/**
 * The MCP server of the launchpad (decision D163): one `/mcp` for every application behind the
 * launchpad, so that an AI agent is configured once. The launchpad is a gateway: it asks the MCP
 * server of each application (`<application>/mcp`, D47) for its tools, gives them a name prefixed
 * with the id of the application (`travel_Travel_list`), and forwards each call to the application
 * with the token of the request. The application runs the tool as for its own MCP clients: its
 * authorizations, access controls, validations and messages; the launchpad adds none.
 *
 * An application without MCP server (no `rapt/mcp.json`, `MCP=off`) or not reachable has no tools;
 * the others are still served.
 */

import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import type { LaunchpadModel } from "@open-rap/model";
import type { Authenticator } from "../auth/auth.js";
import { JsonRpcError, MCP_PATH, registerMcpServer, type McpBackend, type McpContext, type McpToolListing } from "../mcp/server.js";
import { targetUrl } from "./proxy.js";

export interface LaunchpadMcpOptions {
  config: LaunchpadModel;
  /** Where the launchpad reaches each application (by id). */
  urls: Map<string, URL>;
  authenticator: Authenticator;
  /** Timeout of a request to an application (ms). */
  timeout: number;
  log: FastifyBaseLogger;
}

/** What the MCP server of an application answers: its instructions and its tools. */
interface AppTools {
  instructions?: string;
  tools: McpToolListing[];
}

interface JsonRpcAnswer {
  id?: unknown;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

/** The separator of the id of the application and the name of its tool: the ids have none (`^[a-z][a-z0-9-]*$`). */
const SEPARATOR = "_";

/** The name of the tool of an application in the MCP server of the launchpad. */
export function launchpadToolName(app: string, tool: string): string {
  return `${app}${SEPARATOR}${tool}`;
}

export function registerLaunchpadMcp(app: FastifyInstance, options: LaunchpadMcpOptions): void {
  const { config } = options;
  const apps = config.apps.filter((a) => options.urls.has(a.id));

  /** A JSON-RPC exchange with the MCP server of an application, as the user of the request. */
  const send = async (appId: string, context: McpContext, body: unknown): Promise<{ status: number; answer?: unknown }> => {
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    if (context.authorization !== undefined) {
      headers["authorization"] = context.authorization;
    }
    const response = await fetch(targetUrl(options.urls.get(appId) as URL, MCP_PATH), { method: "POST", headers, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(options.timeout) });
    const text = await response.text();
    try {
      return { status: response.status, answer: text === "" ? undefined : (JSON.parse(text) as unknown) };
    } catch {
      return { status: response.status };
    }
  };

  /** The tools of an application; none when it has no MCP server, refuses the user or does not answer. */
  const appTools = async (appId: string, context: McpContext): Promise<AppTools> => {
    try {
      const { status, answer } = await send(appId, context, [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "rapt-launchpad", version: "1.0.0" } } },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ]);
      if (status !== 200 || !Array.isArray(answer)) {
        // 404: an application without MCP server; 401, 403: not for this user
        if (status !== 404) {
          options.log.warn({ app: appId, status }, "the MCP server of the application did not list its tools");
        }
        return { tools: [] };
      }
      const byId = new Map((answer as JsonRpcAnswer[]).map((a) => [a.id, a]));
      const instructions = byId.get(1)?.result?.["instructions"];
      const tools = byId.get(2)?.result?.["tools"];
      return { ...(typeof instructions === "string" && instructions !== "" ? { instructions } : {}), tools: Array.isArray(tools) ? (tools as McpToolListing[]) : [] };
    } catch (error) {
      options.log.warn({ err: error, app: appId }, "the MCP server of the application is not reachable");
      return { tools: [] };
    }
  };

  const all = (context: McpContext): Promise<Array<{ app: (typeof apps)[number]; tools: AppTools }>> => Promise.all(apps.map(async (a) => ({ app: a, tools: await appTools(a.id, context) })));

  const backend: McpBackend = {
    info: async (context) => {
      const served = (await all(context)).filter((a) => a.tools.tools.length > 0);
      const lines = [
        `The tools of the applications of the launchpad ${config.title}. The name of each tool starts with the id of its application and ${SEPARATOR}; each application checks the authorizations of the user and validates each change.`,
        ...served.map((a) => `- ${a.app.id} (${a.app.title})${a.tools.instructions === undefined ? "" : `: ${a.tools.instructions}`}`),
      ];
      return { name: config.title, version: "1.0.0", instructions: lines.join("\n") };
    },
    tools: async (context) =>
      (await all(context)).flatMap(({ app: a, tools }) =>
        tools.tools.map((t) => {
          const title = `${a.title}: ${t.title ?? t.name}`;
          return { ...t, name: launchpadToolName(a.id, t.name), title, description: `${a.title}: ${t.description ?? t.title ?? t.name}`, annotations: { ...t.annotations, title } };
        }),
      ),
    call: async (context, name, args) => {
      const at = name.indexOf(SEPARATOR);
      const target = at < 0 ? undefined : apps.find((a) => a.id === name.slice(0, at));
      if (target === undefined) {
        throw new JsonRpcError(-32602, `unknown tool ${name}`);
      }
      let exchange: { status: number; answer?: unknown };
      try {
        exchange = await send(target.id, context, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: name.slice(at + 1), arguments: args } });
      } catch (error) {
        options.log.warn({ err: error, app: target.id }, "the MCP server of the application is not reachable");
        return { content: [{ type: "text", text: `The application ${target.id} is not reachable.` }], isError: true };
      }
      // an application without MCP server answers 404 with an error of its own
      const answer = exchange.status === 200 && (exchange.answer as { jsonrpc?: unknown } | undefined)?.jsonrpc === "2.0" ? (exchange.answer as JsonRpcAnswer) : undefined;
      if (answer?.error !== undefined) {
        throw new JsonRpcError(answer.error.code ?? -32603, answer.error.message?.replace(/^unknown tool .*/, `unknown tool ${name}`) ?? "error of the application");
      }
      if (answer?.result === undefined) {
        return { content: [{ type: "text", text: exchange.status === 404 ? `The application ${target.id} has no MCP server.` : `Failed (HTTP ${exchange.status}).` }], isError: true };
      }
      return answer.result;
    },
  };
  registerMcpServer(app, { name: config.title, backend, authenticator: options.authenticator });
}
