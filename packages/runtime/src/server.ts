/**
 * Start-up of a generated application (`node server.mjs`), configured by the environment:
 *
 * - `PORT` (8080), `HOST` (0.0.0.0), `PUBLIC_URL` (http://localhost:<PORT>/), `LOG_LEVEL` (info);
 * - `DATABASE_URL` (PostgreSQL), or `PGLITE_DIR` for an embedded PGlite database (development);
 *   `SCHEMA=skip` to leave the database schema alone (default: applied at start-up, idempotent);
 *   `SEED=auto` to load db/seed.json and db/seed.sql when the tables are empty (D42);
 * - `AUTH_MODE` = `none` (development user `DEV_USER`, its roles `DEV_ROLES` — default: all —
 *   and claims `DEV_ATTRIBUTES`) or `oidc`: `OIDC_ISSUER`, `OIDC_DISCOVERY_URL`, `OIDC_AUDIENCE`,
 *   `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REQUIRED_ROLE`, `OIDC_ROLES_CLAIM`,
 *   `OIDC_USER_CLAIM`, `OIDC_MCP_SCOPES` (scopes in the OAuth metadata of /mcp, D113), `SESSION_SECRET`;
 * - `AUTHORIZATIONS_FILE`: roles replacing those of rapt/authorizations.json (D34);
 * - `DEV_OAUTH=on` (development mode only): the development OAuth 2.0 server under /oauth,
 *   clients `DEV_OAUTH_CLIENTS` (JSON, default rapt-client / rapt-secret and rapt-pkce) (D60);
 * - `COMMUNICATION_USER_<NAME>_PASSWORD`, `COMMUNICATION_USER_<NAME>_ROLES`: the technical users
 *   who call the HTTP services with HTTP basic authentication (D212);
 * - `COMMUNICATION_ARRANGEMENT_<SCENARIO>`: the properties the ABAP code reads with
 *   cl_com_arrangement_factory (D213).
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { adminAreas, type LaunchpadModel, type McpToolsModel, type Model } from "@open-rap/model";
import { registerDevLaunchpad } from "./launchpad/dev.js";
import { platformEnvironment } from "./platform.js";
import { createApp } from "./app.js";
import type { DevOAuthClient } from "./auth/dev-oauth.js";
import { authFromEnvironment, authWarnings } from "./auth/environment.js";
import { Authorizations, authorizationsFromJson } from "./auth/authorizations.js";
import { resolveAbapSqlSchema } from "./db/abap-schema.js";
import { communicationArrangements } from "./abap/communication-arrangements.js";
import { componentReads, viewRecovery } from "./db/component-schema.js";
import { logSupport } from "./support.js";
import { applySchema, createSearchPathSchema, createPostgresDatabase, embeddedDatabase, type Database } from "./db/database.js";
import { applySeed } from "./db/seed.js";
import { CommunicationUsers } from "./auth/communication-users.js";
import { identityEnvironment, identityFromEnvironment } from "./identity/environment.js";
import { RapRuntime } from "./rap/runtime.js";
import { cdnFromEnvironment } from "./ui/plugin.js";

export interface StartOptions {
  /** The generated application folder (model/, db/, odata/, abap/, ui/). */
  dir: string;
  /** Environment (default: process.env). */
  env?: Record<string, string | undefined>;
  /** A database to use instead of the environment's (tests). */
  db?: Database;
  /** Listen (default true); false gives the application without opening a port. */
  listen?: boolean;
}

export interface RunningServer {
  app: FastifyInstance;
  /** The URL the server listens on. */
  url: string;
  close(): Promise<void>;
}

export async function databaseFromEnvironment(env: Record<string, string | undefined>): Promise<Database> {
  const url = env["DATABASE_URL"];
  if (url !== undefined && url !== "") {
    return createPostgresDatabase(url, env["DATABASE_CA"] === undefined ? {} : { ca: env["DATABASE_CA"] });
  }
  const dir = env["PGLITE_DIR"];
  if (dir !== undefined && dir !== "") {
    return embeddedDatabase(path.resolve(dir));
  }
  throw new Error("set DATABASE_URL (PostgreSQL) or PGLITE_DIR (embedded database for development)");
}

export async function start(options: StartOptions): Promise<RunningServer> {
  // on Cloud Foundry: the route and the bound PostgreSQL service (D50)
  const platform = platformEnvironment(options.env ?? process.env);
  const dir = path.resolve(options.dir);
  const port = Number(platform["PORT"] ?? 8080);
  const host = platform["HOST"] ?? "0.0.0.0";
  const publicUrl = platform["PUBLIC_URL"] ?? `http://localhost:${port}/`;
  // D142: with IDENTITY=on, the users sign in with the built-in identity provider
  const env = identityEnvironment(platform, publicUrl, port);
  const model = JSON.parse(readFileSync(path.join(dir, "model", "model.json"), "utf8")) as Model;
  const metadata = readFileSync(path.join(dir, "odata", "metadata.xml"), "utf8");
  // D158: the Web API bindings served beside the UI binding
  const apis = (model.service.webApis ?? []).map((api) => {
    const folder = path.join(dir, "apis", api.binding.toLowerCase());
    return { model: JSON.parse(readFileSync(path.join(folder, "model.json"), "utf8")) as Model, metadata: readFileSync(path.join(folder, "metadata.xml"), "utf8") };
  });
  // the roles of rapt/authorizations.json, or of the file AUTHORIZATIONS_FILE (D34)
  const file = env["AUTHORIZATIONS_FILE"];
  const authorizations =
    file === undefined || file === ""
      ? new Authorizations(model.authorizations)
      : new Authorizations(authorizationsFromJson(JSON.parse(readFileSync(path.resolve(file), "utf8")), model.authorizations?.objects ?? []));
  const auth = authFromEnvironment(env, publicUrl, authorizations.claims());
  authWarnings(env, publicUrl).forEach((line) => process.stderr.write(`${line}\n`));
  const communicationUsers = new CommunicationUsers(env);
  // D213: a wrong variable stops the start, not the first request that reads it
  communicationArrangements(env);
  // D212: what everybody can call is said at each start
  for (const service of model.httpServices?.filter((h) => h.public !== undefined) ?? []) {
    process.stderr.write(`HTTP service ${service.name}: ${service.path} is public, without sign-in (it runs as ${service.public?.user})\n`);
  }
  const db = options.db ?? (await databaseFromEnvironment(env));
  await logSupport(platform, db, (line) => void process.stderr.write(`${line}\n`));
  // SCHEMA: apply (adjusts the tables, refuses a loss of data), convert (also with a loss of data,
  // as a table conversion on SAP), skip (the schema is managed separately) (D140)
  const schemaMode = env["SCHEMA"] ?? "apply";
  // D159: rapt launchpad dev runs the applications linked by components in schemas of one database
  if (env["DEV_CREATE_SCHEMA"] === "on") {
    const created = await createSearchPathSchema(db);
    if (created !== undefined) {
      process.stderr.write(`schema ${created} created (development)\n`);
    }
  }
  let recoverViews: (() => Promise<void>) | undefined;
  if (schemaMode !== "skip") {
    if (schemaMode !== "apply" && schemaMode !== "convert") {
      throw new Error(`SCHEMA=${schemaMode}: apply, convert or skip`);
    }
    const script = readFileSync(path.join(dir, "db", "schema.sql"), "utf8");
    const log = (line: string): void => void process.stderr.write(`${line}\n`);
    await applySchema(db, script, { convert: schemaMode === "convert", log });
    // D159: the views on the components, dropped by a start of a component, are created again
    if (componentReads(script).size > 0) {
      recoverViews = viewRecovery(() => applySchema(db, script, { convert: schemaMode === "convert", log }), log);
    }
  } else {
    // D157: the schema is managed separately, but the ABAP SQL schema still follows the search_path
    await resolveAbapSqlSchema(db);
  }
  if (env["SEED"] === "auto") {
    const rows = await applySeed(db, model, dir);
    if (rows !== undefined) {
      process.stderr.write(`seed data loaded (${rows} rows)\n`);
    }
  }
  const identity = await identityFromEnvironment(env, db, publicUrl, { title: model.service.name, roles: () => authorizations.roleNames(), log: (line) => process.stderr.write(`${line}\n`) });
  const rap = model.abap === undefined ? undefined : await RapRuntime.load(model, path.join(dir, "abap"));
  if (rap !== undefined) {
    rap.authorizations = authorizations;
  }
  const uiDir = path.join(dir, "ui");
  // D166: OpenUI5 from its CDN, unless UI5_CDN=off
  const cdn = cdnFromEnvironment(env);
  // the MCP server (D47): mcp/tools.json, written when the sources have rapt/mcp.json
  // the development launchpad of rapt dev (D49): home/launchpad.json of the development build
  const devFile = path.join(dir, "home", "launchpad.json");
  const devLaunchpad = existsSync(devFile) && env["DEV_LAUNCHPAD"] !== "off" ? (JSON.parse(readFileSync(devFile, "utf8")) as LaunchpadModel) : undefined;
  // `/`: the development launchpad, else the generated UI, else (a Web API) its first freestyle application (D125)
  const home = devLaunchpad !== undefined ? "/home/index.html" : existsSync(path.join(uiDir, "index.html")) ? undefined : model.webapps?.[0]?.path;
  const mcpFile = path.join(dir, "mcp", "tools.json");
  const mcp = existsSync(mcpFile) && env["MCP"] !== "off" ? (JSON.parse(readFileSync(mcpFile, "utf8")) as McpToolsModel) : undefined;
  const devClients = env["DEV_OAUTH_CLIENTS"];
  const devOAuth = env["DEV_OAUTH"] === "on" && auth.mode === "none" ? (devClients === undefined || devClients === "" ? true : (JSON.parse(devClients) as DevOAuthClient[])) : undefined;
  const app = await createApp({
    model,
    metadata,
    ...(recoverViews === undefined ? {} : { recoverViews }),
    ...(apis.length === 0 ? {} : { apis }),
    db,
    auth,
    communicationUsers,
    ...(devOAuth === undefined ? {} : { devOAuth }),
    ...(identity === undefined ? {} : { identity }),
    logger: { level: env["LOG_LEVEL"] ?? "info" },
    ...(rap === undefined ? {} : { rap }),
    authorizations,
    ...(env["ADMIN_ROLE"] === undefined || env["ADMIN_ROLE"] === "" ? {} : { adminRole: env["ADMIN_ROLE"] }),
    ...(env["SESSION_SECRET"] === undefined ? {} : { csrfSecret: env["SESSION_SECRET"] }),
    ...(existsSync(uiDir) && env["UI"] !== "off" ? { ui: { dir: uiDir, resourcesFrom: dir, bundle: env["UI_BUNDLE"] !== "off", ...(home === undefined ? {} : { home }), ...(cdn === undefined ? {} : { cdn }) } } : {}),
    ...(devLaunchpad === undefined ? {} : { extend: (instance, services) => registerDevLaunchpad(instance, { dir, config: devLaunchpad, authenticator: services.authenticator, ...(model.services?.notifications === true ? { notifications: `${model.service.path}$notifications` } : {}), application: { title: model.service.name, servicePath: model.service.path, areas: adminAreas(model.services), catalogs: authorizations.catalogsByRole() }, ...(env["ADMIN_ROLE"] === undefined || env["ADMIN_ROLE"] === "" ? {} : { adminRole: env["ADMIN_ROLE"] }) }) }),
    ...(mcp === undefined ? {} : { mcp }),
  });
  let url = publicUrl;
  if (options.listen !== false) {
    const address = await app.listen({ port, host });
    url = address.replace("0.0.0.0", "localhost");
  } else {
    await app.ready();
  }
  return {
    app,
    url,
    close: async () => {
      await closeApp(app);
      if (options.db === undefined) {
        await db.destroy();
      }
    },
  };
}

/**
 * Closes the HTTP server: the requests in progress may finish during `graceMs`, then the
 * connections still open are cut. Without the limit, a client that stops reading a large response
 * (a browser tab, a test that only looks at the status) keeps its request in progress and
 * `app.close()` never returns, so a restart of `rapt dev` or a stop of the application hangs.
 */
export async function closeApp(app: FastifyInstance, graceMs = 2000): Promise<void> {
  const closed = app.close();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), graceMs);
  });
  if ((await Promise.race([closed, late])) === "late") {
    app.server.closeAllConnections();
  }
  clearTimeout(timer);
  await closed;
}
