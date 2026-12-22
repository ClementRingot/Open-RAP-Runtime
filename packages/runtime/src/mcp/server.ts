/**
 * The MCP server of the application (decision D47): the Model Context Protocol over HTTP
 * ("Streamable HTTP" transport, JSON responses) at `/mcp`. Each tool is an OData request run by the
 * service itself, as the user of the MCP request: authorizations, access controls, feature
 * control, validations and messages are those of the OData service.
 *
 * Authentication: a bearer token (OIDC), or the development user with AUTH_MODE=none. Browser
 * sessions (cookies) are not accepted: a web page could otherwise call the tools in the user's name.
 * In OIDC mode the server is an OAuth 2.0 protected resource (D113): its metadata (RFC 9728) name
 * the identity provider, and a 401 points to them, so that an MCP client (Claude, an IDE) finds
 * where to sign the user in.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { McpToolModel, McpToolsModel } from "@open-rap/model";
import { AuthenticationError, type Authenticator, type AuthOptions } from "../auth/auth.js";
import type { User } from "../auth/user.js";
import { withReader } from "../odata/access.js";
import type { ODataHandler, ODataRequest } from "../odata/handler.js";

export const MCP_PATH = "/mcp";

/** Versions of the protocol this server speaks, the newest first. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpOptions {
  tools: McpToolsModel;
  handler: ODataHandler;
  authenticator: Authenticator;
  /** D139: whether the business catalogs of the user give access to the service; default: they do. */
  allowed?: (user: User) => boolean;
  /** The user with their unique ABAP name (D114); default: the user as authenticated. */
  resolveUser?: (user: User) => Promise<User>;
}

/** The literals of the other types (numbers, dates, UUIDs, booleans): none has a delimiter of a path. */
const PLAIN_LITERAL = /^[\w.:+-]+$/;

/**
 * The literal of a key value in a key predicate or a function parameter, encoded for a path: a
 * value never ends its predicate, or the call would reach an operation that is not a tool (D197).
 */
function literal(name: string, edm: string, value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  const text = String(value);
  if (edm === "Edm.String") {
    return encodeURIComponent(`'${text.replace(/'/g, "''")}'`);
  }
  if (!PLAIN_LITERAL.test(text)) {
    throw new ToolInputError(`${name}: not a value of its type`);
  }
  return encodeURIComponent(text);
}

function keyPredicate(tool: McpToolModel, args: Record<string, unknown>): string {
  const keys = tool.call.keys;
  const missing = keys.filter((k) => args[k.name] === undefined || args[k.name] === "");
  if (missing.length > 0) {
    throw new ToolInputError(`missing key ${missing.map((k) => k.name).join(", ")}`);
  }
  if (keys.length === 1 && keys[0] !== undefined) {
    return `(${literal(keys[0].name, keys[0].edm, args[keys[0].name])})`;
  }
  return `(${keys.map((k) => `${k.name}=${literal(k.name, k.edm, args[k.name])}`).join(",")})`;
}

class ToolInputError extends Error {}

/** The fields of the arguments for the body of a create, an update or an action. */
function body(tool: McpToolModel, args: Record<string, unknown>): string {
  const result: Record<string, unknown> = {};
  for (const field of tool.call.fields ?? []) {
    if (args[field.name] !== undefined) {
      result[field.name] = args[field.name];
    }
  }
  return JSON.stringify(result);
}

/** The OData request of a tool call. */
export function odataRequest(tool: McpToolModel, args: Record<string, unknown>): ODataRequest {
  const set = tool.call.set;
  const json = { "content-type": "application/json", accept: "application/json", "if-match": "*" };
  switch (tool.call.kind) {
    case "list": {
      const query = new URLSearchParams();
      const top = typeof args["top"] === "number" ? Math.min(Math.max(1, Math.trunc(args["top"])), 1000) : 50;
      query.set("$top", String(top));
      query.set("$count", "true");
      if (typeof args["skip"] === "number" && args["skip"] > 0) query.set("$skip", String(Math.trunc(args["skip"])));
      if (typeof args["filter"] === "string" && args["filter"].trim() !== "") query.set("$filter", args["filter"]);
      if (typeof args["orderby"] === "string" && args["orderby"].trim() !== "") query.set("$orderby", args["orderby"]);
      if (typeof args["search"] === "string" && args["search"].trim() !== "") query.set("$search", args["search"]);
      if (Array.isArray(args["select"]) && args["select"].length > 0) query.set("$select", args["select"].map(String).join(","));
      return { method: "GET", path: set, query: query.toString().replace(/\+/g, "%20"), headers: { accept: "application/json" } };
    }
    case "get":
      return { method: "GET", path: `${set}${keyPredicate(tool, args)}`, query: "", headers: { accept: "application/json" } };
    case "create":
      return { method: "POST", path: set, query: "", headers: json, body: body(tool, args) };
    case "createChild":
      return { method: "POST", path: `${set}${keyPredicate(tool, args)}/${tool.call.navigation ?? ""}`, query: "", headers: json, body: body(tool, args) };
    case "update":
      return { method: "PATCH", path: `${set}${keyPredicate(tool, args)}`, query: "", headers: json, body: body(tool, args) };
    case "delete":
      return { method: "DELETE", path: `${set}${keyPredicate(tool, args)}`, query: "", headers: json };
    case "action": {
      const target = tool.call.collectionBound === true ? set : `${set}${keyPredicate(tool, args)}`;
      return { method: "POST", path: `${target}/${tool.call.operation ?? ""}`, query: "", headers: json, body: body(tool, args) };
    }
    case "function": {
      const target = tool.call.collectionBound === true ? set : `${set}${keyPredicate(tool, args)}`;
      const parameters = (tool.call.fields ?? []).filter((f) => args[f.name] !== undefined).map((f) => `${f.name}=${literal(f.name, f.edm, args[f.name])}`);
      return { method: "GET", path: `${target}/${tool.call.operation ?? ""}(${parameters.join(",")})`, query: "", headers: { accept: "application/json" } };
    }
  }
}

/** The text of an OData response for the agent: the JSON without the OData control information. */
function resultText(status: number, text: string | undefined): { text: string; error: boolean; structured?: unknown } {
  if (status === 204 || text === undefined || text === "") {
    return { text: status < 400 ? "Done." : `Failed (HTTP ${status}).`, error: status >= 400 };
  }
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    if (status >= 400) {
      const error = json["error"] as { message?: string; details?: Array<{ message?: string; target?: string }> } | undefined;
      const details = (error?.details ?? []).map((d) => `- ${d.message ?? ""}${d.target === undefined ? "" : ` (${d.target})`}`);
      return { text: [`Failed (HTTP ${status}): ${error?.message ?? text}`, ...details].join("\n"), error: true };
    }
    const clean = JSON.parse(JSON.stringify(json, (key, value: unknown) => (key.startsWith("@odata.") && key !== "@odata.count" ? undefined : key.startsWith("__") ? undefined : value))) as unknown;
    return { text: JSON.stringify(clean, null, 2), error: false, structured: clean };
  } catch {
    return { text, error: status >= 400 };
  }
}

/** The path of the protected resource metadata of the MCP server (RFC 9728, path inserted after the well-known prefix). */
export const MCP_RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;

/** The protected resource metadata of the MCP server (D113), in OIDC mode with a public URL. */
export function mcpResourceMetadata(auth: AuthOptions, serverName: string): Record<string, unknown> | undefined {
  if (auth.mode !== "oidc" || auth.publicUrl === undefined) {
    return undefined;
  }
  const base = auth.publicUrl.replace(/\/+$/, "");
  return {
    resource: `${base}${MCP_PATH}`,
    authorization_servers: [auth.issuer],
    bearer_methods_supported: ["header"],
    ...(auth.mcpScopes === undefined ? {} : { scopes_supported: auth.mcpScopes }),
    resource_name: serverName,
  };
}

/** Who calls a tool: the user of the MCP request and the header that authenticated it. */
export interface McpContext {
  user: User;
  /** The `Authorization` header of the request (a gateway forwards it, D163). */
  authorization: string | undefined;
}

/** A tool as `tools/list` gives it. */
export interface McpToolListing {
  name: string;
  title?: string;
  description?: string;
  inputSchema: unknown;
  annotations?: Record<string, unknown>;
}

/** What an MCP server serves: the application's own tools (D47), or those of the applications of a launchpad (D163). */
export interface McpBackend {
  /** The server, for `initialize`. */
  info(context: McpContext): Promise<{ name: string; version: string; instructions?: string }>;
  tools(context: McpContext): Promise<McpToolListing[]>;
  /** The result of `tools/call`; an unknown tool throws a {@link JsonRpcError}. */
  call(context: McpContext, name: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface McpServerOptions {
  /** The name of the protected resource (D113). */
  name: string;
  backend: McpBackend;
  authenticator: Authenticator;
  /** The user with their unique ABAP name (D114); default: the user as authenticated. */
  resolveUser?: (user: User) => Promise<User>;
}

export function registerMcp(app: FastifyInstance, options: McpOptions): void {
  const tools = new Map(options.tools.tools.map((t) => [t.name, t]));
  const allowed = options.allowed ?? ((): boolean => true);
  const backend: McpBackend = {
    info: async () => ({ name: options.tools.server.name, version: options.tools.server.version, ...(options.tools.server.instructions === undefined ? {} : { instructions: options.tools.server.instructions }) }),
    tools: async ({ user: who }) => (allowed(who) ? options.tools.tools : []).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, ...t.annotations } })),
    call: async ({ user: who }, name, args) => {
      const tool = tools.get(name);
      if (tool === undefined) {
        throw new JsonRpcError(-32602, `unknown tool ${name}`);
      }
      if (!allowed(who)) {
        return { content: [{ type: "text", text: "Failed (HTTP 403): no business catalog of the user gives access to the service" }], isError: true };
      }
      let request: ODataRequest;
      try {
        request = odataRequest(tool, args);
      } catch (error) {
        if (error instanceof ToolInputError) {
          return { content: [{ type: "text", text: error.message }], isError: true };
        }
        throw error;
      }
      const response = await withReader(who, () => options.handler.handle(request, { user: who, ieee754: false, language: "en" }));
      const result = resultText(response.status, Buffer.isBuffer(response.body) ? `(${response.body.length} bytes of ${response.headers["Content-Type"] ?? "content"})` : response.body);
      return {
        content: [{ type: "text", text: result.text }],
        ...(result.structured !== undefined && typeof result.structured === "object" && !Array.isArray(result.structured) ? { structuredContent: result.structured } : {}),
        isError: result.error,
      };
    },
  };
  registerMcpServer(app, { name: options.tools.server.name, backend, authenticator: options.authenticator, ...(options.resolveUser === undefined ? {} : { resolveUser: options.resolveUser }) });
}

/** The MCP endpoint at `/mcp`: the protocol, the authentication (bearer token only) and the metadata of D113. */
export function registerMcpServer(app: FastifyInstance, options: McpServerOptions): void {
  const { backend } = options;
  const metadata = mcpResourceMetadata(options.authenticator.options, options.name);
  // RFC 9728: the well-known prefix goes between the host and the path of the resource
  const resourceUrl = metadata === undefined ? undefined : new URL(String(metadata["resource"]));
  const metadataUrl = resourceUrl === undefined ? undefined : `${resourceUrl.origin}/.well-known/oauth-protected-resource${resourceUrl.pathname}`;
  /** The challenge of a refused request: the realm, and in OIDC mode where to find the authorization server. */
  const challenge = (status: number, withToken: boolean): string => {
    const parts = ['Bearer realm="open-rap-runtime"'];
    if (metadataUrl !== undefined) {
      parts.push(`resource_metadata="${metadataUrl}"`);
      // a token was given but refused (RFC 6750): expired, another issuer or audience, or without the required role
      if (status === 403) {
        parts.push('error="insufficient_scope"');
      } else if (withToken) {
        parts.push('error="invalid_token"');
      }
      if (metadata?.["scopes_supported"] !== undefined) {
        parts.push(`scope="${(metadata["scopes_supported"] as string[]).join(" ")}"`);
      }
    }
    return parts.join(", ");
  };
  if (metadata !== undefined) {
    // the metadata are public: an MCP client reads them before the user signs in
    const serveMetadata = async (_request: FastifyRequest, reply: FastifyReply) =>
      reply.header("Content-Type", "application/json").header("Cache-Control", "public, max-age=3600").header("Access-Control-Allow-Origin", "*").send(JSON.stringify(metadata));
    app.get(MCP_RESOURCE_METADATA_PATH, serveMetadata);
    // clients that do not insert the path of the resource look at the root
    app.get("/.well-known/oauth-protected-resource", serveMetadata);
  }

  const user = async (request: FastifyRequest): Promise<User> => {
    const found = await options.authenticator.fromAuthorization(request.headers.authorization);
    if (found === undefined) {
      throw new AuthenticationError("a bearer token is required");
    }
    return found;
  };

  const dispatch = async (context: McpContext, message: JsonRpcRequest): Promise<JsonRpcResponse | undefined> => {
    const id = message.id ?? null;
    try {
      let result: unknown;
      switch (message.method) {
        case "initialize": {
          const asked = typeof message.params?.["protocolVersion"] === "string" ? message.params["protocolVersion"] : undefined;
          const info = await backend.info(context);
          result = {
            protocolVersion: asked !== undefined && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: info.name, version: info.version },
            ...(info.instructions === undefined ? {} : { instructions: info.instructions }),
          };
          break;
        }
        case "ping":
          result = {};
          break;
        case "tools/list":
          result = { tools: await backend.tools(context) };
          break;
        case "tools/call": {
          const params = message.params ?? {};
          const args = (typeof params["arguments"] === "object" && params["arguments"] !== null ? params["arguments"] : {}) as Record<string, unknown>;
          result = await backend.call(context, String(params["name"] ?? ""), args);
          break;
        }
        default:
          if (message.method.startsWith("notifications/")) {
            return undefined;
          }
          throw new JsonRpcError(-32601, `method ${message.method} not found`);
      }
      return message.id === undefined ? undefined : { jsonrpc: "2.0", id, result };
    } catch (error) {
      if (!(error instanceof JsonRpcError)) {
        app.log.error({ err: error, method: message.method }, "MCP request failed");
      }
      const answer = error instanceof JsonRpcError ? { code: error.code, message: error.message } : { code: -32603, message: "internal error" };
      return message.id === undefined ? undefined : { jsonrpc: "2.0", id, error: answer };
    }
  };

  // before the body is read: a request without a valid token sends nothing to keep in memory
  const authenticate = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    try {
      request.user = await user(request);
    } catch (error) {
      const status = error instanceof AuthenticationError ? error.status : 401;
      return reply.status(status).header("WWW-Authenticate", challenge(status, request.headers.authorization !== undefined)).send({ jsonrpc: "2.0", id: null, error: { code: -32001, message: (error as Error).message } });
    }
  };
  app.post(MCP_PATH, { onRequest: authenticate }, async (request: FastifyRequest, reply: FastifyReply) => {
    let who = request.user as User;
    // the ABAP name of the user, unique (D114)
    if (options.resolveUser !== undefined) {
      who = await options.resolveUser(who);
    }
    let payload: unknown;
    try {
      const body = Buffer.isBuffer(request.body) ? request.body.toString("utf8") : request.body;
      payload = typeof body === "string" ? JSON.parse(body) : body;
    } catch {
      return reply.status(400).send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    const messages = (Array.isArray(payload) ? payload : [payload]) as JsonRpcRequest[];
    if (messages.some((m) => typeof m !== "object" || m === null || typeof m.method !== "string")) {
      return reply.status(400).send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } });
    }
    const context: McpContext = { user: who, authorization: request.headers.authorization };
    const responses = (await Promise.all(messages.map((m) => dispatch(context, m)))).filter((r): r is JsonRpcResponse => r !== undefined);
    if (responses.length === 0) {
      return reply.status(202).send();
    }
    return reply.header("Content-Type", "application/json").send(JSON.stringify(Array.isArray(payload) ? responses : responses[0]));
  });

  // no server-sent events: the responses come in the body of the POST
  app.get(MCP_PATH, async (_request, reply) => reply.status(405).header("Allow", "POST").send());
  app.delete(MCP_PATH, async (_request, reply) => reply.status(405).header("Allow", "POST").send());
}

/** An error of the JSON-RPC protocol, answered with its code. */
export class JsonRpcError extends Error {
  public constructor(
    public readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
