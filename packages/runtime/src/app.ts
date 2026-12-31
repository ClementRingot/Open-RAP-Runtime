/** The Fastify application of a generated service. */

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import type { McpToolsModel, Model } from "@open-rap/model";
import { adminAreas, BUSINESS_USERS_CATALOG, DEFAULT_ADMIN_ROLE, ianaTimeZone } from "@open-rap/model";
import type { IdentityProvider } from "./identity/provider.js";
import { registerMcp } from "./mcp/server.js";
import { AuthenticationError, Authenticator, type AuthOptions } from "./auth/auth.js";
import { DevOAuthServer, type DevOAuthClient } from "./auth/dev-oauth.js";
import { OidcSessions } from "./auth/session.js";
import type { User } from "./auth/user.js";
import type { Database } from "./db/database.js";
import { Authorizations } from "./auth/authorizations.js";
import { AccessControls, withReader } from "./odata/access.js";
import { CsrfTokens } from "./odata/csrf.js";
import { errorResponse, isIeee754, ODataHandler, type HandlerContext, type ODataRequest, type ODataResponse, type WriteHandler } from "./odata/handler.js";
import { CustomQueries } from "./odata/custom.js";
import { ReadEngine } from "./odata/read.js";
import { ServiceRuntime } from "./odata/service.js";
import { ODataError } from "./odata/errors.js";
import { RapWriteHandler } from "./odata/write.js";
import { keyOfJson, readChangeHistory } from "./rap/change-history.js";
import type { RapRuntime } from "./rap/runtime.js";
import { registerUi, type UiOptions } from "./ui/plugin.js";
import { UiVariants, VariantError } from "./ui/variants.js";
import { exportDisposition, exportTarget, exportWorkbook, parseExportRequest, readExportRows } from "./ui/export.js";
import { BUSINESS_USER_TABLE, BusinessUsers } from "./auth/business-users.js";
import { AbapUsers } from "./auth/abap-users.js";
import type { Kysely } from "kysely";
import { startJobScheduler } from "./abap/jobs.js";
import { startOutbox } from "./abap/outbox.js";
import { startDraftCleanup } from "./rap/old-drafts.js";
import { Notifications } from "./abap/notifications.js";
import { Administration } from "./admin.js";
import { belowRoot, registerSecurity } from "./security.js";
import { CommunicationUsers } from "./auth/communication-users.js";
import { registerHttpServices } from "./http-services.js";

export interface AppOptions {
  model: Model;
  /** The generated $metadata document. */
  metadata: string;
  db: Database;
  /** D159: creates the views of the application on its components again (after `42P01`). */
  recoverViews?: () => Promise<void>;
  auth?: AuthOptions;
  /** D138: the role of the administrators (default `rapt_admin`; `ADMIN_ROLE` of startApp). */
  adminRole?: string;
  /** Secret of the CSRF tokens (default: random per process). */
  csrfSecret?: string;
  /** D135: the scheduler of the application jobs (default true; false for a command, D144). */
  jobs?: boolean;
  /** D230: the work left after a commit by an application that stopped, and its retries (default true; false for a command). */
  outbox?: boolean;
  logger?: FastifyServerOptions["logger"];
  /** Factory of the write handler, given the service and the reads (default: the managed RAP runtime of `rap`). */
  writes?: (service: ServiceRuntime, read: ReadEngine, db: Database) => WriteHandler;
  /** The managed RAP runtime (transpiled behavior pools): writes, actions and feature control. */
  rap?: RapRuntime;
  /** The authorizations of the users (D34); default: those of the RAP runtime, or of the model. */
  authorizations?: Authorizations;
  /** The generated UI (`ui/` folder) and the OpenUI5 resources. */
  ui?: UiOptions;
  /** The MCP tools of the service (D47), served at /mcp. */
  mcp?: McpToolsModel;
  /**
   * Development mode only: the development OAuth 2.0 authorization server under /oauth (D60), its
   * tokens accepted as bearer tokens; `true` for the default clients.
   */
  devOAuth?: boolean | DevOAuthClient[];
  /** D142: the built-in identity provider under /identity (`IDENTITY=on`). */
  identity?: IdentityProvider;
  /**
   * D158: the Web API bindings of the service, served beside it with their own model and
   * `$metadata`, on the same RAP runtime and database (`apis/<binding>/` of the build).
   */
  apis?: Array<{ model: Model; metadata: string }>;
  /** D212: the communication users of the HTTP services (default: none). */
  communicationUsers?: CommunicationUsers;
  /** Extra plugins (UI, login routes), registered after the service. */
  extend?: (app: FastifyInstance, services: AppServices) => Promise<void> | void;
}

export interface AppServices {
  service: ServiceRuntime;
  handler: ODataHandler;
  authenticator: Authenticator;
  csrf: CsrfTokens;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: User;
  }
}

/** Fastify keeps headers lower case; multi-valued ones are joined. */
function headersOf(request: FastifyRequest): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return headers;
}

function send(reply: FastifyReply, response: ODataResponse): FastifyReply {
  reply.status(response.status);
  for (const [name, value] of Object.entries(response.headers)) {
    reply.header(name, value);
  }
  // a Buffer keeps the Content-Type as written (Fastify rewrites JSON media types of strings)
  return reply.send(Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body ?? "", "utf8"));
}

export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 20 * 1024 * 1024, return503OnClosing: true });
  registerSecurity(app, { ownFrames: options.auth?.mode === "oidc" });
  const service = new ServiceRuntime(options.model);
  const authorizations = options.authorizations ?? options.rap?.authorizations ?? new Authorizations(options.model.authorizations);
  // the access controls (DCL) of the reads, for the user of each request (D35)
  const read = new ReadEngine(service, () => options.db, new AccessControls(options.model.accessControls, authorizations), options.recoverViews);
  if (options.rap !== undefined && options.model.entities.some((e) => e.kind === "custom")) {
    read.queries = new CustomQueries(service, () => options.db, options.rap);
  }
  const writes = options.writes?.(service, read, options.db) ?? (options.rap === undefined ? undefined : new RapWriteHandler(service, read, options.db as unknown as Kysely<unknown>, options.rap));
  const handler = new ODataHandler(service, read, options.metadata, writes);
  // D135: the scheduler of the application jobs, from the start of the application to its stop
  if (options.rap !== undefined && options.db !== undefined && options.model.services?.jobs === true && options.jobs !== false) {
    const rap = options.rap;
    const db = options.db as unknown as Kysely<unknown>;
    let stop: () => void = () => undefined;
    app.addHook("onReady", async () => {
      stop = startJobScheduler(rap, db);
    });
    app.addHook("onClose", async () => stop());
  }
  // D230: the background processes, events and e-mails an application that stopped left behind
  if (options.rap !== undefined && options.db !== undefined && options.outbox !== false) {
    const rap = options.rap;
    const db = options.db as unknown as Kysely<unknown>;
    let stop: () => Promise<void> = async () => undefined;
    app.addHook("onReady", async () => {
      stop = startOutbox(rap, db);
    });
    app.addHook("onClose", async () => stop());
  }
  // D200: the drafts not changed for 28 days are discarded, at the start and once a day
  if (options.rap !== undefined && options.db !== undefined) {
    const db = options.db as unknown as Kysely<unknown>;
    let stop: () => Promise<void> = async () => undefined;
    app.addHook("onReady", async () => {
      stop = startDraftCleanup(options.model, db);
    });
    app.addHook("onClose", async () => stop());
  }
  // D137: the launchpad notifications of the users, read and acted on by the bell of the shell bar
  const notifications = options.db !== undefined && options.model.services?.notifications === true ? new Notifications(options.db as unknown as Kysely<unknown>) : undefined;
  // D138: the administration of the application, for the administration apps of the launchpad
  const administration = options.db !== undefined && adminAreas(options.model.services).length > 0 ? new Administration(options.db as unknown as Kysely<unknown>, options.rap, options.adminRole ?? DEFAULT_ADMIN_ROLE, authorizations) : undefined;
  const servicePath = options.model.service.path;
  handler.setServicePath(servicePath);
  // D158: the Web API bindings served beside the service, each with its service, reads and writes
  const apis = (options.apis ?? []).map((api) => {
    const apiService = new ServiceRuntime(api.model);
    const apiRead = new ReadEngine(apiService, () => options.db, new AccessControls(api.model.accessControls, authorizations), options.recoverViews);
    if (options.rap !== undefined && api.model.entities.some((e) => e.kind === "custom")) {
      apiRead.queries = new CustomQueries(apiService, () => options.db, options.rap);
    }
    const apiWrites = options.writes?.(apiService, apiRead, options.db) ?? (options.rap === undefined ? undefined : new RapWriteHandler(apiService, apiRead, options.db as unknown as Kysely<unknown>, options.rap));
    const apiHandler = new ODataHandler(apiService, apiRead, api.metadata, apiWrites);
    apiHandler.setServicePath(api.model.service.path);
    return { model: api.model, path: api.model.service.path, handler: apiHandler };
  });
  // by the route, not by the text of the URL: the router also accepts a path written with escapes
  const serviceRoutes = new Set([servicePath, ...apis.map((api) => api.path)].flatMap((p) => [p.replace(/\/$/, ""), `${p.replace(/\/$/, "")}/*`]));
  const uiRoutes = new Set(["/", "/ui", "/ui/*"]);
  const authenticator = new Authenticator(options.auth ?? { mode: "none" });
  if (options.devOAuth !== undefined && options.devOAuth !== false && (options.auth === undefined || options.auth.mode === "none")) {
    const server = await DevOAuthServer.create(Array.isArray(options.devOAuth) ? options.devOAuth : undefined);
    server.register(app);
    authenticator.devOAuth = server;
  }
  const csrf = new CsrfTokens(options.csrfSecret);
  const auth = options.auth;
  const variants = new UiVariants(() => options.db);
  // I_BusinessUserBasic (D44): the users who used the application
  const businessUsers = options.model.tables.some((t) => t.name === BUSINESS_USER_TABLE) ? new BusinessUsers(() => options.db) : undefined;
  const abapUsers = new AbapUsers(() => options.db);
  const sessions = auth?.mode === "oidc" && auth.session !== undefined ? new OidcSessions(authenticator, { ...auth, session: auth.session }) : undefined;
  // D142: the identity provider; its users are administered with the catalog RAPT_BC_BUSINESS_USERS
  if (options.identity !== undefined) {
    const adminRole = options.adminRole ?? DEFAULT_ADMIN_ROLE;
    options.identity.options.administrator ??= async (request) => {
      const user = (request.headers.authorization === undefined ? sessions?.user(request) : undefined) ?? (await authenticator.fromAuthorization(request.headers.authorization));
      return user !== undefined && (authorizations.isUnrestricted(user) || authorizations.catalogsOf(user, adminRole).includes(BUSINESS_USERS_CATALOG.name)) ? user : undefined;
    };
    options.identity.register(app);
  }

  // bodies are read as text: the OData layer parses JSON (decimals as strings) and multipart
  app.removeAllContentTypeParsers();
  // D133: but the bytes of a PUT that is not JSON (the content of a stream property)
  app.addContentTypeParser("*", { parseAs: "buffer" }, (request, body, done) => {
    // D212: and the bytes of a request to an HTTP service
    if (request.routeOptions.config?.rawBody === true) {
      return done(null, body);
    }
    const type = String(request.headers["content-type"] ?? "").toLowerCase();
    done(null, request.method === "PUT" && type !== "" && !type.startsWith("application/json") ? body : (body as Buffer).toString("utf8"));
  });

  app.decorateRequest("user", undefined);

  app.addHook("onRequest", async (request, reply) => {
    const route = request.routeOptions.url ?? "";
    if (sessions !== undefined && (uiRoutes.has(route) || request.url === "/" || request.url.startsWith("/ui")) && request.headers.authorization === undefined) {
      // the UI needs a session: log in first
      let user: User | undefined;
      try {
        user = sessions.user(request);
      } catch (error) {
        // a session without the role the application requires (opened by a launchpad, D37)
        return reply.status(error instanceof AuthenticationError ? error.status : 401).type("text/plain").send((error as Error).message);
      }
      if (user === undefined) {
        return reply.redirect(sessions.loginUrl(request.url === "/" ? "/ui/index.html" : request.url));
      }
      return;
    }
    if (!serviceRoutes.has(route)) {
      return;
    }
    let user: User | undefined;
    try {
      user = request.user ?? (request.headers.authorization === undefined ? sessions?.user(request) : undefined) ?? (await authenticator.fromAuthorization(request.headers.authorization));
      if (user === undefined) {
        throw new AuthenticationError("authentication required");
      }
    } catch (error) {
      const status = error instanceof AuthenticationError ? error.status : 401;
      const odata = new ODataError(status, status === 403 ? "FORBIDDEN" : "UNAUTHORIZED", (error as Error).message, undefined, [], status === 401 ? { "WWW-Authenticate": 'Bearer realm="open-rap-runtime"' } : {});
      await send(reply, errorResponse(odata, false));
      return;
    }
    // the ABAP name of the user, unique (D114): sy-uname, CreatedBy, aspect user
    request.user = await abapUsers.resolve(user);
    businessUsers?.record(request.user);
  });

  const serve = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
    const user = request.user as User;
    const headers = headersOf(request);
    const relative = belowRoot(request.url, servicePath);
    const question = relative.indexOf("?");
    const odataRequest: ODataRequest = {
      method: request.method,
      path: question < 0 ? relative : relative.slice(0, question),
      query: question < 0 ? "" : relative.slice(question + 1),
      headers,
    };
    if (typeof request.body === "string") {
      odataRequest.body = request.body;
    } else if (Buffer.isBuffer(request.body)) {
      odataRequest.data = request.body;
    }
    const ieee754 = isIeee754(headers);
    const extra: Record<string, string> = {};
    if ((headers["x-csrf-token"] ?? "").toLowerCase() === "fetch") {
      extra["X-CSRF-Token"] = csrf.token(user, user.session);
    }
    if (csrf.required(user, request.method) && !csrf.valid(user, headers["x-csrf-token"], user.session)) {
      const failure = errorResponse(new ODataError(403, "CSRF_TOKEN_REQUIRED", "CSRF token validation failed", undefined, [], { "X-CSRF-Token": "Required" }), ieee754);
      return send(reply, failure);
    }
    const ctx: HandlerContext = { user, ieee754, language: (headers["accept-language"] ?? "en").split(",")[0]?.trim() ?? "en" };
    // D139: a service an IAM app lists, for the users with a business catalog of that IAM app
    // (the administration, $admin, checks the catalogs of the administration apps)
    if (odataRequest.path !== "$admin" && !odataRequest.path.startsWith("$admin/") && !authorizations.serviceAllowed(user, [options.model.service.binding, options.model.service.name])) {
      return send(reply, errorResponse(new ODataError(403, "FORBIDDEN", `no business catalog of the user gives access to the service ${options.model.service.binding || options.model.service.name}`), ieee754));
    }
    if (request.method === "HEAD") {
      return send(reply, { status: 200, headers: { "OData-Version": "4.0", ...extra } });
    }
    if (odataRequest.path === "$permissions" && request.method === "GET") {
      // the operations of the entity sets the user may perform (creation), for the UI (D36)
      // D131: the time zone of the user (IANA), when it has one, for the dates and times of the UI
      const timeZone = user.timeZone === undefined ? undefined : ianaTimeZone(user.timeZone);
      const permissions = { ...(writes instanceof RapWriteHandler ? await withReader(user, () => writes.permissions(ctx)) : {}), $user: user.abapName, ...(timeZone === undefined ? {} : { $timeZone: timeZone }) };
      return send(reply, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra }, body: JSON.stringify(permissions) });
    }
    if (odataRequest.path === "$variants" && (request.method === "GET" || request.method === "PUT")) {
      // the views of the list reports of the user (filters, columns, sort order)
      const page = new URLSearchParams(odataRequest.query).get("page") ?? "";
      const json = { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra };
      if (page === "" || page.length > 200) {
        return send(reply, { status: 400, headers: json, body: JSON.stringify({ error: "the page parameter is required" }) });
      }
      try {
        if (request.method === "GET") {
          return send(reply, { status: 200, headers: json, body: JSON.stringify(await variants.read(user.id, page)) });
        }
        await variants.write(user.id, page, odataRequest.body ?? "");
        return send(reply, { status: 204, headers: extra });
      } catch (error) {
        if (error instanceof VariantError) {
          return send(reply, { status: 400, headers: json, body: JSON.stringify({ error: error.message }) });
        }
        throw error;
      }
    }
    if ((odataRequest.path === "$admin" || odataRequest.path.startsWith("$admin/")) && administration !== undefined && (request.method === "GET" || request.method === "POST")) {
      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = request.method === "POST" ? JSON.parse(odataRequest.body ?? "{}") : {};
        body = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      } catch {
        // an empty operation: 400
      }
      const answer = await administration.handle(user, ctx.language, request.method, odataRequest.path.slice("$admin".length), body);
      return send(reply, { status: answer.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra }, body: JSON.stringify(answer.body ?? {}) });
    }
    if (odataRequest.path === "$notifications" && notifications !== undefined && (request.method === "GET" || request.method === "POST")) {
      const json = { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra };
      if (request.method === "GET") {
        return send(reply, { status: 200, headers: json, body: JSON.stringify(await notifications.list(user, ctx.language)) });
      }
      let body: { operation?: unknown; id?: unknown; action?: unknown };
      try {
        body = (JSON.parse(odataRequest.body ?? "{}") as typeof body | null) ?? {};
      } catch {
        body = {};
      }
      const id = typeof body.id === "string" && body.id !== "" ? body.id : undefined;
      const bad = (message: string): FastifyReply => send(reply, { status: 400, headers: json, body: JSON.stringify({ error: message }) });
      switch (body.operation) {
        case "read":
          await notifications.markRead(user, id);
          return send(reply, { status: 204, headers: extra });
        case "dismiss":
          if (id === undefined) return bad("the id of the notification is required");
          return send(reply, (await notifications.dismiss(user, id)) ? { status: 204, headers: extra } : { status: 404, headers: json, body: JSON.stringify({ error: `no notification ${id}` }) });
        case "action": {
          if (id === undefined || typeof body.action !== "string" || body.action === "") return bad("the id of the notification and the action are required");
          const result = await notifications.action(user, id, body.action);
          return send(reply, { status: result.status, headers: json, body: JSON.stringify({ success: result.success, message: result.message }) });
        }
        default:
          return bad('the operation is "read", "dismiss" or "action"');
      }
    }
    if (odataRequest.path.startsWith("$changes/") && request.method === "GET" && options.model.mode === "enhanced" && options.model.ui?.changeHistory !== false && writes instanceof RapWriteHandler && options.db !== undefined) {
      // D146: the change history of the object page, the change documents of an instance the user may read
      const json = { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra };
      const target = odataRequest.path.slice("$changes/".length);
      const set = /^([A-Za-z_][A-Za-z0-9_]*)\(.*\)$/.exec(target)?.[1];
      const info = set === undefined ? undefined : writes.sets.get(set);
      if (info === undefined || info.bo.behavior.changeDocuments?.kind !== "master") {
        return send(reply, errorResponse(new ODataError(404, "NOT_FOUND", `${target} has no change documents`), ieee754));
      }
      const select = info.info.type.keys.join(",");
      const instance = await withReader(user, () => handler.handle({ method: "GET", path: target, query: `$select=${encodeURIComponent(select)}`, headers: { ...headers, accept: "application/json" } }, { ...ctx, ieee754: false }), ctx.language);
      if (instance.status !== 200) {
        return send(reply, { ...instance, headers: { ...instance.headers, ...extra } });
      }
      const body = JSON.parse(Buffer.isBuffer(instance.body) ? instance.body.toString("utf8") : String(instance.body ?? "{}")) as Record<string, unknown>;
      const baseKey = writes.baseKey(info, keyOfJson(info, body));
      const documents = await readChangeHistory(options.db as unknown as Kysely<unknown>, info, baseKey, (entity) => writes.setOfBase(entity), (entity) => writes.rap.bo.find(entity));
      return send(reply, { status: 200, headers: json, body: JSON.stringify({ value: documents ?? [] }) });
    }
    if (odataRequest.path === "$export" && request.method === "POST") {
      // D143: export to spreadsheet, the rows of a table of the UI with its query and the rights of the user
      const json = { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra };
      const parsed = parseExportRequest(odataRequest.body);
      const target = typeof parsed === "string" ? undefined : exportTarget(parsed.url, servicePath);
      if (typeof parsed === "string" || target === undefined) {
        return send(reply, errorResponse(new ODataError(400, "BAD_REQUEST", typeof parsed === "string" ? parsed : "url is a collection of the service"), ieee754));
      }
      const read = await readExportRows((query) => withReader(user, () => handler.handle({ method: "GET", path: target.path, query, headers: { ...headers, accept: "application/json" } }, { ...ctx, ieee754: false }), ctx.language), target.query);
      if ("error" in read) {
        return send(reply, { status: read.error.status, headers: json, ...(read.error.body === undefined ? {} : { body: read.error.body }) });
      }
      return send(reply, {
        status: 200,
        headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": exportDisposition(parsed.fileName), "Cache-Control": "no-store", ...extra },
        body: exportWorkbook(parsed, read.rows),
      });
    }
    const response = await withReader(user, () => handler.handle(odataRequest, ctx), ctx.language);
    response.headers = { ...response.headers, ...extra };
    return send(reply, response);
  };

  const root = servicePath.replace(/\/$/, "");
  app.route({ method: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"], url: root, handler: serve });
  app.route({ method: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"], url: `${root}/*`, handler: serve });

  // D158: a Web API serves OData only (no permissions, variants, administration nor export of the UI)
  for (const api of apis) {
    const serveApi = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
      const user = request.user as User;
      const headers = headersOf(request);
      const relative = belowRoot(request.url, api.path);
      const question = relative.indexOf("?");
      const odataRequest: ODataRequest = { method: request.method, path: question < 0 ? relative : relative.slice(0, question), query: question < 0 ? "" : relative.slice(question + 1), headers };
      if (typeof request.body === "string") {
        odataRequest.body = request.body;
      } else if (Buffer.isBuffer(request.body)) {
        odataRequest.data = request.body;
      }
      const ieee754 = isIeee754(headers);
      const extra: Record<string, string> = {};
      if ((headers["x-csrf-token"] ?? "").toLowerCase() === "fetch") {
        extra["X-CSRF-Token"] = csrf.token(user, user.session);
      }
      if (csrf.required(user, request.method) && !csrf.valid(user, headers["x-csrf-token"], user.session)) {
        return send(reply, errorResponse(new ODataError(403, "CSRF_TOKEN_REQUIRED", "CSRF token validation failed", undefined, [], { "X-CSRF-Token": "Required" }), ieee754));
      }
      const ctx: HandlerContext = { user, ieee754, language: (headers["accept-language"] ?? "en").split(",")[0]?.trim() ?? "en" };
      // D139: the IAM apps name the binding of the Web API, or the service definition
      if (!authorizations.serviceAllowed(user, [api.model.service.binding, api.model.service.name])) {
        return send(reply, errorResponse(new ODataError(403, "FORBIDDEN", `no business catalog of the user gives access to the service ${api.model.service.binding}`), ieee754));
      }
      if (request.method === "HEAD") {
        return send(reply, { status: 200, headers: { "OData-Version": "4.0", ...extra } });
      }
      const response = await withReader(user, () => api.handler.handle(odataRequest, ctx), ctx.language);
      response.headers = { ...response.headers, ...extra };
      return send(reply, response);
    };
    const apiRoot = api.path.replace(/\/$/, "");
    app.route({ method: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"], url: apiRoot, handler: serveApi });
    app.route({ method: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"], url: `${apiRoot}/*`, handler: serveApi });
  }

  // D212: the HTTP services, each request answered by its handler class
  if (options.rap !== undefined && options.model.httpServices !== undefined) {
    registerHttpServices(app, {
      services: options.model.httpServices,
      rap: options.rap,
      db: options.db as unknown as Kysely<unknown>,
      authenticator,
      ...(sessions === undefined ? {} : { sessions }),
      communicationUsers: options.communicationUsers ?? new CommunicationUsers(),
      authorizations,
      abapUsers,
      ...(businessUsers === undefined ? {} : { businessUsers }),
      csrf,
    });
  }

  app.get("/health", async () => ({ status: "ok" }));
  if (options.mcp !== undefined) {
    // D139: the business catalogs that give access to the service give access to its tools
    const allowed = (user: User): boolean => authorizations.serviceAllowed(user, [options.model.service.binding, options.model.service.name]);
    registerMcp(app, { tools: options.mcp, handler, authenticator, allowed, resolveUser: (user) => abapUsers.resolve(user) });
  }
  sessions?.register(app);

  if (options.ui !== undefined) {
    await registerUi(app, options.ui);
  }

  await options.extend?.(app, { service, handler, authenticator, csrf });
  return app;
}
