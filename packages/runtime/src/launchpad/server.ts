/**
 * The launchpad of applications (decision D37), the counterpart of the SAP Fiori launchpad built
 * with OpenUI5: one origin for the browser, one login, and tiles assigned to roles.
 *
 * - `/` and `/ui/`: the launchpad (ShellBar, groups of tiles, dynamic tiles with a `$count`);
 * - `/launchpad/config`: the tiles the user sees (roles of the identity provider), the user;
 * - `/go/<SemanticObject>-<action>`: navigation by intent to the application of a tile;
 * - `/apps/<id>/…`: the UI of an application, forwarded to it; its services keep their paths;
 * - `/auth/…`: the login (OIDC, authorization code with PKCE) whose session the applications read
 *   (same `SESSION_SECRET`): a single sign-on, as the session of the front-end server of SAP;
 * - `/mcp`: one MCP server with the tools of every application (D163), `MCP=off` to leave it out.
 *
 * Configuration by the environment, as an application (server.ts): `PORT` (8090), `HOST`,
 * `PUBLIC_URL`, `LOG_LEVEL`, `AUTH_MODE`, `DEV_USER`, `DEV_ROLES`, `OIDC_*`, `SESSION_SECRET`, and
 * `APP_<ID>_URL` for the internal URL of each application, `ADMIN_ROLE` for the administrators (D138),
 * `MCP=off` without MCP server (D163), `OIDC_MCP_SCOPES` (D113).
 */

import { platformEnvironment } from "../platform.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { administeredAreas, appUrlVariable, BUSINESS_CONFIGURATIONS_CATALOG, BUSINESS_USERS_CATALOG, DEFAULT_ADMIN_ROLE, tileVisible, userCatalogs, type AdminArea, type LaunchpadApp, type LaunchpadModel, type LaunchpadTile } from "@open-rap/model";
import { AuthenticationError, Authenticator, type AuthOptions } from "../auth/auth.js";
import { authFromEnvironment, authWarnings } from "../auth/environment.js";
import { OidcSessions } from "../auth/session.js";
import { initials, type User } from "../auth/user.js";
import { cdnFromEnvironment, registerUi, type UiOptions } from "../ui/plugin.js";
import { registerLaunchpadMcp } from "./mcp.js";
import { forward, targetUrl } from "./proxy.js";
import { MCP_PATH } from "../mcp/server.js";
import { databaseFromEnvironment } from "../server.js";
import { logSupport } from "../support.js";
import { registerSecurity } from "../security.js";
import { identityEnvironment, identityFromEnvironment } from "../identity/environment.js";
import { isIdentityPath, type IdentityProvider } from "../identity/provider.js";

export interface LaunchpadOptions {
  config: LaunchpadModel;
  auth?: AuthOptions;
  /** The `ui/` folder of the generated launchpad and the OpenUI5 resources. */
  ui?: UiOptions;
  /** Internal URLs of the applications, replacing those of the configuration (`APP_<ID>_URL`). */
  appUrls?: Record<string, string>;
  logger?: FastifyServerOptions["logger"];
  /** Timeout of a request forwarded to an application (ms, default 120 s). */
  timeout?: number;
  /** D138: the role of the administrators (default `rapt_admin`): every catalog of the administration apps (D139). */
  adminRole?: string;
  /** D142: the built-in identity provider, under /identity. */
  identity?: IdentityProvider;
  /** D163: the MCP server of the applications at /mcp (default: served). */
  mcp?: boolean;
}

/** The tiles of the launchpad for a user, as `/launchpad/config` answers them. */
export interface LaunchpadView {
  title: string;
  /** The home page and the mark of the launchpad, for the shell bar of the applications. */
  home: string;
  logo: string;
  /** D178: the page of help of the launchpad (`help` of launchpad.json). */
  help?: string;
  user: { id: string; name: string; initials: string };
  /** The logout of the launchpad (OIDC sessions). */
  logout?: string;
  groups: ViewGroup[];
  /** The spaces and pages of the user (D48): one space of one page when launchpad.json has groups only. */
  spaces: Array<{ id: string; title: string; pages: Array<{ id: string; title: string; groups: ViewGroup[] }> }>;
  /** D137: the notifications of the applications of the user (`<service path>$notifications`), for the bell. */
  notifications: string[];
  /** D138: for an administrator, the administration apps and the applications they manage. */
  admin?: LaunchpadAdmin;
  /** D142: the page of the administration of the users, for a user with RAPT_BC_BUSINESS_USERS. */
  users?: string;
  /** D168: *Custom Business Configurations*, for a user with RAPT_BC_BUSINESS_CONFIGURATIONS: the configurations of the user. */
  configurations?: LaunchpadConfigurations;
}

/** D168: the page of *Custom Business Configurations* and the business configurations it lists. */
export interface LaunchpadConfigurations {
  ui: string;
  items: Array<{ app: string; appTitle: string; name: string; title: string; description?: string; group?: string; target: string }>;
}

/** D138: the administration apps (`ui`) and, for each application, what they manage at `source/<area>`. */
export interface LaunchpadAdmin {
  ui: string;
  apps: Array<{ id: string; title: string; source: string; areas: AdminArea[] }>;
}

export interface LaunchpadViewOptions {
  /** D138: the role of the administrators (default `rapt_admin`). */
  adminRole?: string;
  /** D138: the page of the administration apps (default `/ui/admin/index.html`). */
  adminUi?: string;
  /** D142: the page of the administration of the users, when the launchpad hosts the identity provider. */
  usersUi?: string;
  /** D168: the page of *Custom Business Configurations* (default `/ui/configurations/index.html`). */
  configurationsUi?: string;
}

type ViewGroup = { title: string; tiles: Array<Omit<LaunchpadTile, "roles" | "app">> };

/** The tiles a user sees; the groups without such a tile are left out. */
/** D142: the business roles the launchpad knows: of its tiles, spaces and catalogs, and the administrators'. */
export function launchpadRoles(config: LaunchpadModel, adminRole: string = DEFAULT_ADMIN_ROLE): string[] {
  const roles = new Set<string>([adminRole]);
  const add = (list: readonly string[] | undefined): void => list?.filter((r) => r !== "*").forEach((r) => roles.add(r));
  config.apps.forEach((a) => add(Object.keys(a.catalogs ?? {})));
  config.groups.forEach((g) => g.tiles.forEach((t) => add(t.roles)));
  (config.spaces ?? []).forEach((s) => {
    add(s.roles);
    s.pages.forEach((p) => p.sections.forEach((g) => g.tiles.forEach((t) => add(t.roles))));
  });
  return [...roles].sort();
}

/** D139: the business catalogs of a user, from the catalogs of its roles in the applications. */
export function launchpadCatalogs(config: LaunchpadModel, roles: string[], adminRole: string = DEFAULT_ADMIN_ROLE): string[] {
  return [...new Set(config.apps.flatMap((a) => userCatalogs(roles, a.catalogs, adminRole)).concat(userCatalogs(roles, undefined, adminRole)))];
}

export function launchpadView(config: LaunchpadModel, user: User, logout: string | undefined, options: LaunchpadViewOptions = {}): LaunchpadView {
  const name = user.name ?? user.id;
  const adminRole = options.adminRole ?? DEFAULT_ADMIN_ROLE;
  const catalogs = launchpadCatalogs(config, user.roles, adminRole);
  const view: LaunchpadView = { title: config.title, home: "/", logo: "/ui/logo.svg", user: { id: user.id, name, initials: initials(name) }, groups: [], spaces: [], notifications: [] };
  if (config.help !== undefined) {
    view.help = config.help;
  }
  if (logout !== undefined) {
    view.logout = logout;
  }
  const visibleGroups = (groups: LaunchpadModel["groups"]): ViewGroup[] =>
    groups
      .map((group) => ({ title: group.title, tiles: group.tiles.filter((t) => tileVisible(t, user.roles, catalogs)).map(({ roles: _roles, app: _app, catalogs: _catalogs, ...tile }) => tile) }))
      .filter((group) => group.tiles.length > 0);
  const spaces = config.spaces ?? [{ id: "home", title: config.title, roles: [], pages: [{ id: "home", title: config.title, sections: config.groups }] }];
  for (const space of spaces) {
    if (!tileVisible(space, user.roles)) {
      continue;
    }
    const pages = space.pages.map((page) => ({ id: page.id, title: page.title, groups: visibleGroups(page.sections) })).filter((page) => page.groups.length > 0);
    if (pages.length > 0) {
      view.spaces.push({ id: space.id, title: space.title, pages });
      view.groups.push(...pages.flatMap((page) => page.groups));
    }
  }
  // the applications with notifications of which the user sees a tile
  const visibleApps = new Set(spaces.flatMap((space) => (tileVisible(space, user.roles) ? space.pages.flatMap((page) => page.sections.flatMap((section) => section.tiles.filter((t) => tileVisible(t, user.roles, catalogs)).map((t) => t.app))) : [])));
  view.notifications = config.apps.filter((a) => a.notifications === true && visibleApps.has(a.id) && a.servicePaths[0] !== undefined).map((a) => `${a.servicePaths[0]}$notifications`);
  // D138: the administration of the applications (every application, its tiles or not), D139: the
  // areas whose catalog the user has in the application (all of them for the role of the administrators)
  const managed = config.apps
    .filter((a) => a.servicePaths[0] !== undefined)
    .map((a) => ({ id: a.id, title: a.title, source: `${a.servicePaths[0]}$admin`, areas: administeredAreas(a.admin ?? [], user.roles, a.catalogs, adminRole) }))
    .filter((a) => a.areas.length > 0);
  if (managed.length > 0) {
    view.admin = { ui: options.adminUi ?? "/ui/admin/index.html", apps: managed };
  }
  if (options.usersUi !== undefined && ((user.authenticatedBy === "development" && user.roles.includes("*")) || catalogs.includes(BUSINESS_USERS_CATALOG.name))) {
    view.users = options.usersUi;
  }
  // D168: the business configurations whose service the user may call (its catalogs, D139)
  if (user.roles.includes("*") || catalogs.includes(BUSINESS_CONFIGURATIONS_CATALOG.name)) {
    const items = config.apps.flatMap((a) => {
      const own = userCatalogs(user.roles, a.catalogs, adminRole);
      return (a.configurations ?? [])
        .filter((c) => c.catalogs === undefined || user.roles.includes("*") || c.catalogs.some((name) => own.includes(name)))
        .map((c) => ({ app: a.id, appTitle: a.title, name: c.name, title: c.title, ...(c.description === undefined ? {} : { description: c.description }), ...(c.group === undefined ? {} : { group: c.group }), target: `/apps/${a.id}/ui/index.html#${c.route}` }));
    });
    if (items.length > 0) {
      view.configurations = { ui: options.configurationsUi ?? "/ui/configurations/index.html", items: items.sort((x, y) => x.title.localeCompare(y.title)) };
    }
  }
  return view;
}

const servicePathOf = (pathname: string, apps: Array<{ app: LaunchpadApp; root: string }>): { app: LaunchpadApp; root: string } | undefined =>
  apps.find(({ root }) => pathname === root || pathname.startsWith(`${root}/`));

export async function createLaunchpad(options: LaunchpadOptions): Promise<FastifyInstance> {
  const { config } = options;
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 20 * 1024 * 1024, return503OnClosing: true });
  const auth = options.auth ?? { mode: "none" };
  const authenticator = new Authenticator(auth);
  registerSecurity(app, { ownFrames: auth.mode === "oidc" });
  if (auth.mode === "oidc" && auth.session === undefined) {
    throw new Error("the launchpad needs browser sessions: set OIDC_CLIENT_ID and SESSION_SECRET");
  }
  const sessions = auth.mode === "oidc" && auth.session !== undefined ? new OidcSessions(authenticator, { ...auth, session: auth.session }) : undefined;
  const timeout = options.timeout ?? 120_000;
  const urls = new Map(config.apps.map((a) => [a.id, new URL(options.appUrls?.[a.id] ?? a.url)]));
  const services = config.apps.flatMap((a) => a.servicePaths.map((p) => ({ app: a, root: p.replace(/\/$/, "") })));
  // D212: the application signs in the callers of its HTTP services (a communication user, a public service)
  const httpServices = config.apps.flatMap((a) => (a.httpServices ?? []).map((h) => ({ app: a, ...h })));
  const httpRoutes = new Set(httpServices.flatMap((h) => [h.path, `${h.path}/*`]));

  // bodies are forwarded as they came
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
  app.decorateRequest("user", undefined);

  app.addHook("onRequest", async (request, reply) => {
    if (httpRoutes.has(request.routeOptions.url ?? "")) {
      return;
    }
    const pathname = request.url.split("?")[0] ?? "/";
    // D142: the identity provider checks its own requests (the login, the tokens, its administration)
    // D163: the MCP server authenticates its requests itself (a bearer token, never the session)
    const mcp = options.mcp !== false && (pathname === MCP_PATH || pathname.startsWith("/.well-known/oauth-protected-resource"));
    if (mcp || pathname === "/health" || pathname === "/auth" || pathname.startsWith("/auth/") || pathname.startsWith("/resources/") || isIdentityPath(pathname)) {
      return;
    }
    const service = servicePathOf(pathname, services) !== undefined;
    const api = service || pathname.startsWith("/launchpad/");
    try {
      // a session of the launchpad, else (API clients) a bearer token; the development user
      const user = (request.headers.authorization === undefined ? sessions?.user(request) : undefined) ?? (sessions === undefined || request.headers.authorization !== undefined ? await authenticator.fromAuthorization(request.headers.authorization) : undefined);
      if (user !== undefined) {
        request.user = user;
        return;
      }
      if (!api && sessions !== undefined && (request.method === "GET" || request.method === "HEAD")) {
        return reply.redirect(sessions.loginUrl(pathname === "/" ? "/ui/index.html" : request.url));
      }
      throw new AuthenticationError("authentication required");
    } catch (error) {
      const status = error instanceof AuthenticationError ? error.status : 401;
      const message = (error as Error).message;
      if (status === 401) {
        reply.header("WWW-Authenticate", 'Bearer realm="open-rap-runtime"');
      }
      return api ? reply.status(status).type("application/json").send({ error: { code: status === 403 ? "FORBIDDEN" : "UNAUTHORIZED", message } }) : reply.status(status).type("text/plain").send(message);
    }
  });

  const logout = sessions === undefined ? undefined : "/auth/logout";
  const viewOptions: LaunchpadViewOptions = { ...(options.adminRole === undefined ? {} : { adminRole: options.adminRole }), ...(options.identity === undefined ? {} : { usersUi: "/ui/users/index.html" }) };
  app.get("/launchpad/config", async (request, reply) => reply.header("Cache-Control", "no-store").send(launchpadView(config, request.user as User, logout, viewOptions)));
  // D142: the identity provider; its users are administered with the catalog RAPT_BC_BUSINESS_USERS
  if (options.identity !== undefined) {
    const adminRole = options.adminRole ?? DEFAULT_ADMIN_ROLE;
    options.identity.options.administrator ??= async (request) => {
      const user = (request.headers.authorization === undefined ? sessions?.user(request) : undefined) ?? (await authenticator.fromAuthorization(request.headers.authorization));
      return user !== undefined && ((user.authenticatedBy === "development" && user.roles.includes("*")) || launchpadCatalogs(config, user.roles, adminRole).includes(BUSINESS_USERS_CATALOG.name)) ? user : undefined;
    };
    options.identity.options.roles ??= () => launchpadRoles(config, adminRole);
    options.identity.register(app);
  }

  // navigation by intent: the first tile of the user with this semantic object and action
  app.get("/go/:intent", async (request, reply) => {
    const intent = (request.params as { intent: string }).intent;
    const user = request.user as User;
    const catalogs = launchpadCatalogs(config, user.roles, options.adminRole);
    const tile = config.groups.flatMap((g) => g.tiles).find((t) => t.intent === intent && tileVisible(t, user.roles, catalogs));
    if (tile === undefined) {
      return reply.status(404).type("text/plain").send(`No application of the launchpad for the intent ${intent}`);
    }
    const question = request.url.indexOf("?");
    const query = question < 0 ? "" : request.url.slice(question + 1);
    // (D167: the parameters before the route of the list report, #Closure)
    const hash = tile.target.indexOf("#");
    const base = hash < 0 ? tile.target : tile.target.slice(0, hash);
    const target = (query === "" ? base : `${base}${base.includes("?") ? "&" : "?"}${query}`) + (hash < 0 ? "" : tile.target.slice(hash));
    return reply.redirect(target);
  });

  const mounted = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
    const { id } = request.params as { id: string };
    const base = urls.get(id);
    if (base === undefined) {
      return reply.status(404).type("text/plain").send(`No application ${id} in the launchpad`);
    }
    const prefix = `/apps/${id}`;
    const rest = request.url.slice(prefix.length);
    if (rest === "" || rest.startsWith("?")) {
      return reply.redirect(`${prefix}/${rest}`);
    }
    return forward(request, reply, targetUrl(base, rest), { prefix, timeout, app: id, odata: false });
  };
  const methods: Array<"GET" | "HEAD" | "POST" | "PATCH" | "PUT" | "DELETE"> = ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"];
  app.route({ method: methods, url: "/apps/:id", handler: mounted });
  app.route({ method: methods, url: "/apps/:id/*", handler: mounted });

  // the services of the applications, at their own paths (the URIs of their UIs)
  for (const { app: target, root } of services) {
    const handler = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
      const base = urls.get(target.id) as URL;
      return forward(request, reply, targetUrl(base, request.url), { timeout, app: target.id, odata: true });
    };
    app.route({ method: methods, url: root, handler });
    app.route({ method: methods, url: `${root}/*`, handler });
  }

  for (const { app: target, path: root, maxBodyKB } of httpServices) {
    const handler = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> =>
      forward(request, reply, targetUrl(urls.get(target.id) as URL, request.url), { timeout, app: target.id, odata: true });
    for (const url of [root, `${root}/*`]) {
      app.route({ method: methods, url, ...(maxBodyKB === undefined ? {} : { bodyLimit: maxBodyKB * 1024 }), handler });
    }
  }

  // D163: one MCP server for the applications of the launchpad
  if (options.mcp !== false) {
    registerLaunchpadMcp(app, { config, urls, authenticator, timeout, log: app.log });
  }

  app.get("/health", async () => ({ status: "ok" }));
  sessions?.register(app);
  if (options.ui !== undefined) {
    await registerUi(app, options.ui);
  }
  return app;
}

export interface StartLaunchpadOptions {
  /** The generated launchpad folder (launchpad/config.json, ui/). */
  dir: string;
  env?: Record<string, string | undefined>;
  listen?: boolean;
}

export interface RunningLaunchpad {
  app: FastifyInstance;
  url: string;
  close(): Promise<void>;
}

/** Start-up of a generated launchpad (`node server.mjs`), configured by the environment. */
export async function startLaunchpad(options: StartLaunchpadOptions): Promise<RunningLaunchpad> {
  const platform = platformEnvironment(options.env ?? process.env);
  const dir = path.resolve(options.dir);
  const port = Number(platform["PORT"] ?? 8090);
  const host = platform["HOST"] ?? "0.0.0.0";
  const publicUrl = platform["PUBLIC_URL"] ?? `http://localhost:${port}/`;
  // D142: with IDENTITY=on, the launchpad is the identity provider of its applications (its users in DATABASE_URL or PGLITE_DIR)
  const env = identityEnvironment(platform, publicUrl, port);
  const db = env["IDENTITY"] === "on" ? await databaseFromEnvironment(env) : undefined;
  await logSupport(platform, db, (line) => void process.stderr.write(`${line}\n`));
  const identity = db === undefined ? undefined : await identityFromEnvironment(env, db, publicUrl, { log: (line) => process.stderr.write(`${line}\n`) });
  const config = JSON.parse(readFileSync(path.join(dir, "launchpad", "config.json"), "utf8")) as LaunchpadModel;
  const appUrls: Record<string, string> = {};
  for (const a of config.apps) {
    const url = env[appUrlVariable(a.id)];
    if (url !== undefined && url !== "") {
      appUrls[a.id] = url;
    }
  }
  // D166: OpenUI5 from its CDN, unless UI5_CDN=off
  const cdn = cdnFromEnvironment(env);
  authWarnings(env, publicUrl).forEach((line) => process.stderr.write(`${line}\n`));
  const app = await createLaunchpad({
    config,
    auth: authFromEnvironment(env, publicUrl, config.claims),
    appUrls,
    logger: { level: env["LOG_LEVEL"] ?? "info" },
    ui: { dir: path.join(dir, "ui"), resourcesFrom: dir, bundle: env["UI_BUNDLE"] !== "off", ...(cdn === undefined ? {} : { cdn }) },
    ...(env["ADMIN_ROLE"] === undefined || env["ADMIN_ROLE"] === "" ? {} : { adminRole: env["ADMIN_ROLE"] }),
    ...(identity === undefined ? {} : { identity }),
    mcp: env["MCP"] !== "off",
  });
  let url = publicUrl;
  if (options.listen !== false) {
    url = (await app.listen({ port, host })).replace("0.0.0.0", "localhost");
  } else {
    await app.ready();
  }
  return {
    app,
    url,
    close: async () => {
      await app.close();
      await db?.destroy();
    },
  };
}
