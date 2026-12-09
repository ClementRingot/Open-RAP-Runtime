/**
 * The built-in identity provider (D142): an OpenID Connect provider served under `/identity` by
 * the launchpad or an application started with `IDENTITY=on`, for the installations without an
 * identity provider of their own (Keycloak, SAP Cloud Identity Services, Entra ID…). The
 * applications use it as any provider (`AUTH_MODE=oidc`, `OIDC_ISSUER=<url>/identity`):
 *
 * - discovery (`/identity/.well-known/openid-configuration`) and keys (`/identity/jwks`), the key
 *   kept in the database;
 * - the login (authorization code with PKCE S256, `/identity/authorize`): a form of user name and
 *   password; a temporary password asks for a new one first; failed logins lock the user a while;
 * - the tokens (`/identity/token`): ID and access tokens (RS256) with the roles (`roles`), the
 *   claims of the user (`agency`…), `name`, `email`, `zoneinfo`; client credentials for the
 *   technical clients of `IDENTITY_CLIENTS`;
 * - the logout (`/identity/logout`, RP-initiated);
 * - the administration of the users (`/identity/admin/users`), for the administrators: create,
 *   change, lock, reset the password (a temporary one), delete.
 *
 * The browser endpoints name the public URL; the token endpoint and the keys answer at the address
 * the server was called with, so that the applications reach them over an internal network.
 */

import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { jwtVerify, createLocalJWKSet, SignJWT, type JWK, type JWTPayload } from "jose";
import type { User } from "../auth/user.js";
import { generatePassword, IdentityStore, passwordProblem, type IdentityUser, type UserChanges } from "./store.js";

export const IDENTITY_PATH = "/identity";
/** The client of the applications and launchpads (public: PKCE). */
export const DEFAULT_IDENTITY_CLIENT = "rapt-app";

export interface IdentityClient {
  clientId: string;
  /** A confidential client (client credentials): its secret and the roles of its technical user. */
  clientSecret?: string;
  roles?: string[];
}

export interface IdentityProviderOptions {
  store: IdentityStore;
  /** The public URL of the host (`PUBLIC_URL`). */
  publicUrl: string;
  /** The technical clients (client credentials), besides the public client `rapt-app`. */
  clients?: IdentityClient[];
  /** The origins the browser may be sent back to (default: the one of the public URL). */
  redirectOrigins?: string[];
  /** The user of a request who may administer the users; undefined otherwise (set by the host). */
  administrator?: (request: FastifyRequest) => Promise<User | undefined>;
  /** The business roles to offer (those of the authorizations). */
  roles?: () => string[];
  /** The title of the login page. */
  title?: string;
  tokenLifetime?: number;
}

interface Pending {
  clientId: string;
  redirectUri: string;
  challenge: string;
  nonce?: string;
  scope: string;
  user: string;
  expires: number;
}

interface Authorization {
  client_id: string;
  redirect_uri: string;
  state?: string;
  nonce?: string;
  scope: string;
  code_challenge: string;
}

const CODE_LIFETIME = 60_000;
const TICKET_LIFETIME = 600_000;
const USER_NAME = /^[a-z0-9][a-z0-9._@-]{0,63}$/;

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function bodyOf(request: FastifyRequest): Record<string, unknown> {
  const raw = Buffer.isBuffer(request.body) ? request.body.toString("utf8") : typeof request.body === "string" ? request.body : undefined;
  if (raw === undefined) {
    return (request.body as Record<string, unknown> | undefined) ?? {};
  }
  const type = String(request.headers["content-type"] ?? "");
  if (type.startsWith("application/json")) {
    // a body that is not a JSON object is an empty one: the endpoint then says what is missing (400)
    try {
      const parsed: unknown = raw === "" ? {} : JSON.parse(raw);
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

export class IdentityProvider {
  private readonly codes = new Map<string, Pending>();
  /** Logins waiting for a new password (temporary password). */
  private readonly tickets = new Map<string, { user: string; authorization: Authorization; expires: number }>();
  private key: Awaited<ReturnType<IdentityStore["signingKey"]>> | undefined;
  public readonly issuer: string;

  public constructor(public readonly options: IdentityProviderOptions) {
    this.issuer = new URL(IDENTITY_PATH.slice(1), options.publicUrl.endsWith("/") ? options.publicUrl : `${options.publicUrl}/`).href;
  }

  private async signingKey(): Promise<Awaited<ReturnType<IdentityStore["signingKey"]>>> {
    this.key ??= await this.options.store.signingKey();
    return this.key;
  }

  /** The address of a back-channel endpoint, at the host the request was sent to. */
  private backChannel(request: FastifyRequest, path: string): string {
    const proto = String(request.headers["x-forwarded-proto"] ?? request.protocol ?? "http").split(",")[0];
    return `${proto}://${request.headers.host ?? "localhost"}${IDENTITY_PATH}${path}`;
  }

  private redirectAllowed(uri: string): boolean {
    try {
      const url = new URL(uri);
      const origins = this.options.redirectOrigins ?? [new URL(this.options.publicUrl).origin];
      return origins.includes(url.origin);
    } catch {
      return false;
    }
  }

  private client(id: string | undefined): IdentityClient | undefined {
    if (id === DEFAULT_IDENTITY_CLIENT) {
      return { clientId: DEFAULT_IDENTITY_CLIENT };
    }
    return this.options.clients?.find((c) => c.clientId === id);
  }

  private claims(user: IdentityUser): Record<string, unknown> {
    const claims: Record<string, unknown> = { ...user.attributes, sub: user.id, preferred_username: user.id, roles: user.roles };
    if (user.name !== undefined) claims["name"] = user.name;
    if (user.email !== undefined) claims["email"] = user.email;
    if (user.timeZone !== undefined) claims["zoneinfo"] = user.timeZone;
    return claims;
  }

  private async sign(claims: Record<string, unknown>, audience: string): Promise<string> {
    const key = await this.signingKey();
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: key.kid, typ: "JWT" })
      .setIssuer(this.issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(`${this.options.tokenLifetime ?? 3600}s`)
      .sign(key.privateKey);
  }

  /** Verifies a token of this provider (tests, tools); its claims. */
  public async verify(token: string): Promise<JWTPayload> {
    const key = await this.signingKey();
    return (await jwtVerify(token, createLocalJWKSet({ keys: [key.publicJwk as JWK] }), { issuer: this.issuer })).payload;
  }

  private page(reply: FastifyReply, status: number, title: string, body: string): FastifyReply {
    const product = escapeHtml(this.options.title ?? "Open RAP Runtime");
    return reply
      .status(status)
      .header("Cache-Control", "no-store")
      .header("X-Frame-Options", "DENY")
      .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
      .type("text/html; charset=utf-8")
      .send(
        `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)} – ${product}</title>
<style>body{font-family:"72","Segoe UI",Arial,sans-serif;background:#f5f6f7;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;padding:2rem;border-radius:.75rem;box-shadow:0 0 .5rem rgba(0,0,0,.15);width:20rem}h1{font-size:1.25rem;margin:0 0 1rem}
label{display:block;font-size:.875rem;margin:.75rem 0 .25rem;color:#556b82}input{width:100%;box-sizing:border-box;padding:.5rem;border:1px solid #89919a;border-radius:.25rem;font-size:1rem}
button{margin-top:1.25rem;width:100%;padding:.6rem;border:0;border-radius:.5rem;background:#0a6ed1;color:#fff;font-size:1rem;cursor:pointer}
.error{color:#aa0808;font-size:.875rem;margin-top:.75rem}.product{color:#556b82;font-size:.875rem;margin-bottom:.25rem}</style></head>
<body><main><div class="product">${product}</div><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
      );
  }

  private hidden(authorization: Authorization): string {
    return Object.entries(authorization)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(String(v))}">`)
      .join("");
  }

  private loginPage(reply: FastifyReply, authorization: Authorization, error?: string, userName = ""): FastifyReply {
    return this.page(
      reply,
      error === undefined ? 200 : 401,
      "Sign in",
      `<form method="post" action="${IDENTITY_PATH}/authorize">${this.hidden(authorization)}
<label for="username">User</label><input id="username" name="username" autocomplete="username" autofocus required value="${escapeHtml(userName)}">
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
${error === undefined ? "" : `<div class="error" id="error">${escapeHtml(error)}</div>`}<button type="submit" id="signIn">Sign in</button></form>`,
    );
  }

  private passwordPage(reply: FastifyReply, ticket: string, error?: string): FastifyReply {
    return this.page(
      reply,
      error === undefined ? 200 : 400,
      "Choose a new password",
      `<form method="post" action="${IDENTITY_PATH}/password"><input type="hidden" name="ticket" value="${escapeHtml(ticket)}">
<label for="password">New password</label><input id="password" name="password" type="password" autocomplete="new-password" autofocus required>
<label for="confirm">Repeat it</label><input id="confirm" name="confirm" type="password" autocomplete="new-password" required>
${error === undefined ? "" : `<div class="error" id="error">${escapeHtml(error)}</div>`}<button type="submit" id="save">Save and sign in</button></form>`,
    );
  }

  /** The parameters of an authorization request, checked; a page of error otherwise. */
  private authorization(params: Record<string, unknown>): Authorization | string {
    const clientId = text(params["client_id"]);
    const redirectUri = text(params["redirect_uri"]);
    if (this.client(clientId) === undefined) {
      return `unknown client ${clientId ?? ""}`;
    }
    if (redirectUri === undefined || !this.redirectAllowed(redirectUri)) {
      return "the redirect URI is not allowed";
    }
    if (params["response_type"] !== undefined && params["response_type"] !== "code") {
      return "only the authorization code flow is supported";
    }
    const challenge = text(params["code_challenge"]);
    if (challenge === undefined || (params["code_challenge_method"] ?? "S256") !== "S256") {
      return "PKCE (code_challenge, S256) is required";
    }
    const authorization: Authorization = { client_id: clientId!, redirect_uri: redirectUri, scope: text(params["scope"]) ?? "openid", code_challenge: challenge };
    const state = text(params["state"]);
    const nonce = text(params["nonce"]);
    if (state !== undefined) authorization.state = state;
    if (nonce !== undefined) authorization.nonce = nonce;
    return authorization;
  }

  private issueCode(reply: FastifyReply, authorization: Authorization, user: string): FastifyReply {
    const code = randomBytes(24).toString("base64url");
    const pending: Pending = { clientId: authorization.client_id, redirectUri: authorization.redirect_uri, challenge: authorization.code_challenge, scope: authorization.scope, user, expires: Date.now() + CODE_LIFETIME };
    if (authorization.nonce !== undefined) pending.nonce = authorization.nonce;
    this.codes.set(code, pending);
    const target = new URL(authorization.redirect_uri);
    target.searchParams.set("code", code);
    if (authorization.state !== undefined) target.searchParams.set("state", authorization.state);
    return reply.header("Cache-Control", "no-store").redirect(target.href, 303);
  }

  private clean(): void {
    const now = Date.now();
    for (const [code, pending] of this.codes) if (pending.expires < now) this.codes.delete(code);
    for (const [ticket, pending] of this.tickets) if (pending.expires < now) this.tickets.delete(ticket);
  }

  private tokenError(reply: FastifyReply, status: number, error: string, description: string): FastifyReply {
    return reply.status(status).header("Cache-Control", "no-store").type("application/json").send({ error, error_description: description });
  }

  public register(app: FastifyInstance): void {
    app.get(`${IDENTITY_PATH}/.well-known/openid-configuration`, async (request, reply) =>
      reply.header("Cache-Control", "no-store").send({
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        end_session_endpoint: `${this.issuer}/logout`,
        token_endpoint: this.backChannel(request, "/token"),
        jwks_uri: this.backChannel(request, "/jwks"),
        userinfo_endpoint: this.backChannel(request, "/userinfo"),
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "client_credentials"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
        scopes_supported: ["openid", "profile", "email"],
        claims_supported: ["sub", "preferred_username", "name", "email", "zoneinfo", "roles"],
      }),
    );
    app.get(`${IDENTITY_PATH}/jwks`, async (_request, reply) => reply.send({ keys: [(await this.signingKey()).publicJwk] }));

    app.get(`${IDENTITY_PATH}/authorize`, async (request, reply) => {
      const authorization = this.authorization(request.query as Record<string, unknown>);
      return typeof authorization === "string" ? this.page(reply, 400, "Sign in", `<div class="error" id="error">${escapeHtml(authorization)}</div>`) : this.loginPage(reply, authorization);
    });
    app.post(`${IDENTITY_PATH}/authorize`, async (request, reply) => {
      this.clean();
      const body = bodyOf(request);
      const authorization = this.authorization(body);
      if (typeof authorization === "string") {
        return this.page(reply, 400, "Sign in", `<div class="error" id="error">${escapeHtml(authorization)}</div>`);
      }
      const userName = (text(body["username"]) ?? "").trim().toLowerCase();
      const result = await this.options.store.authenticate(userName, text(body["password"]) ?? "");
      if ("error" in result) {
        return this.loginPage(reply, authorization, result.error === "locked" ? "This user is locked. Ask your administrator." : "Wrong user or password.", userName);
      }
      if (result.user.mustChangePassword) {
        const ticket = randomBytes(24).toString("base64url");
        this.tickets.set(ticket, { user: result.user.id, authorization, expires: Date.now() + TICKET_LIFETIME });
        return this.passwordPage(reply, ticket);
      }
      return this.issueCode(reply, authorization, result.user.id);
    });
    app.post(`${IDENTITY_PATH}/password`, async (request, reply) => {
      this.clean();
      const body = bodyOf(request);
      const ticket = text(body["ticket"]) ?? "";
      const pending = this.tickets.get(ticket);
      if (pending === undefined) {
        return this.page(reply, 400, "Choose a new password", `<div class="error" id="error">The sign-in expired: start again.</div>`);
      }
      const password = text(body["password"]) ?? "";
      const problem = password !== (text(body["confirm"]) ?? "") ? "the two passwords differ" : passwordProblem(password);
      if (problem !== undefined) {
        return this.passwordPage(reply, ticket, `${problem.charAt(0).toUpperCase()}${problem.slice(1)}.`);
      }
      this.tickets.delete(ticket);
      await this.options.store.setPassword(pending.user, password, false);
      return this.issueCode(reply, pending.authorization, pending.user);
    });

    app.post(`${IDENTITY_PATH}/token`, async (request, reply) => {
      this.clean();
      const body = bodyOf(request);
      let clientId = text(body["client_id"]);
      let clientSecret = text(body["client_secret"]);
      const basic = /^Basic\s+(.+)$/i.exec(String(request.headers.authorization ?? ""))?.[1];
      if (basic !== undefined) {
        const decoded = Buffer.from(basic, "base64").toString("utf8");
        const colon = decoded.indexOf(":");
        try {
          clientId = decodeURIComponent(decoded.slice(0, colon));
          clientSecret = decodeURIComponent(decoded.slice(colon + 1));
        } catch {
          return this.tokenError(reply, 401, "invalid_client", "malformed client credentials");
        }
      }
      const client = this.client(clientId);
      if (client === undefined || (client.clientSecret !== undefined && client.clientSecret !== clientSecret)) {
        return this.tokenError(reply, 401, "invalid_client", "unknown client or wrong secret");
      }
      const lifetime = this.options.tokenLifetime ?? 3600;
      if (body["grant_type"] === "client_credentials") {
        if (client.clientSecret === undefined) {
          return this.tokenError(reply, 400, "unauthorized_client", "a public client has no client credentials");
        }
        const accessToken = await this.sign({ sub: client.clientId, client_id: client.clientId, roles: client.roles ?? [] }, client.clientId);
        return reply.header("Cache-Control", "no-store").send({ access_token: accessToken, token_type: "Bearer", expires_in: lifetime });
      }
      if (body["grant_type"] !== "authorization_code") {
        return this.tokenError(reply, 400, "unsupported_grant_type", "authorization_code or client_credentials");
      }
      const code = text(body["code"]) ?? "";
      const pending = this.codes.get(code);
      this.codes.delete(code);
      const verifier = text(body["code_verifier"]) ?? "";
      if (pending === undefined || pending.clientId !== client.clientId || pending.redirectUri !== body["redirect_uri"]) {
        return this.tokenError(reply, 400, "invalid_grant", "unknown or expired code");
      }
      if (createHash("sha256").update(verifier).digest("base64url") !== pending.challenge) {
        return this.tokenError(reply, 400, "invalid_grant", "the code verifier does not match");
      }
      const user = await this.options.store.get(pending.user);
      if (user === undefined || user.locked) {
        return this.tokenError(reply, 400, "invalid_grant", "the user no longer exists or is locked");
      }
      const claims = this.claims(user);
      const idToken = await this.sign({ ...claims, ...(pending.nonce === undefined ? {} : { nonce: pending.nonce }) }, client.clientId);
      const accessToken = await this.sign({ ...claims, client_id: client.clientId, scope: pending.scope }, client.clientId);
      return reply.header("Cache-Control", "no-store").send({ access_token: accessToken, id_token: idToken, token_type: "Bearer", expires_in: lifetime, scope: pending.scope });
    });

    app.get(`${IDENTITY_PATH}/userinfo`, async (request, reply) => {
      const token = /^Bearer\s+(.+)$/i.exec(String(request.headers.authorization ?? ""))?.[1];
      try {
        const payload = await this.verify(token ?? "");
        const user = await this.options.store.get(String(payload.sub ?? ""));
        if (user === undefined) {
          throw new Error("unknown user");
        }
        return reply.header("Cache-Control", "no-store").send(this.claims(user));
      } catch {
        return reply.status(401).header("WWW-Authenticate", 'Bearer error="invalid_token"').send({ error: "invalid_token" });
      }
    });

    app.get(`${IDENTITY_PATH}/logout`, async (request, reply) => {
      const target = text((request.query as Record<string, unknown>)["post_logout_redirect_uri"]);
      if (target !== undefined && this.redirectAllowed(target)) {
        return reply.redirect(target);
      }
      return this.page(reply, 200, "Signed out", `<p id="signedOut">You are signed out.</p>`);
    });

    this.registerAdministration(app);
  }

  private registerAdministration(app: FastifyInstance): void {
    const base = `${IDENTITY_PATH}/admin/users`;
    const guard = async (request: FastifyRequest, reply: FastifyReply, write: boolean): Promise<User | undefined> => {
      const user = await (this.options.administrator?.(request) ?? Promise.resolve(undefined)).catch(() => undefined);
      if (user === undefined) {
        void reply.status(403).send({ error: { code: "FORBIDDEN", message: "the administration of the users needs the business catalog RAPT_BC_BUSINESS_USERS" } });
        return undefined;
      }
      // no form of another site can send JSON (CSRF): the writes take JSON only
      if (write && !String(request.headers["content-type"] ?? "").startsWith("application/json")) {
        void reply.status(415).send({ error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "send application/json" } });
        return undefined;
      }
      return user;
    };
    const bad = (reply: FastifyReply, message: string, status = 400): FastifyReply => reply.status(status).send({ error: { code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message } });
    const changesOf = (body: Record<string, unknown>): UserChanges | string => {
      const changes: UserChanges = {};
      for (const key of ["name", "email", "timeZone"] as const) {
        if (body[key] !== undefined) {
          if (body[key] !== null && typeof body[key] !== "string") return `${key}: a string`;
          changes[key] = (body[key] as string | null) ?? "";
        }
      }
      if (body["roles"] !== undefined) {
        if (!Array.isArray(body["roles"]) || body["roles"].some((r) => typeof r !== "string")) return "roles: a list of strings";
        changes.roles = [...new Set((body["roles"] as string[]).map((r) => r.trim()).filter((r) => r !== ""))];
        // "*" is the role of the development user, all authorizations: never one of a user of the provider
        if (changes.roles.includes("*")) return "roles: * is not a role";
      }
      if (body["attributes"] !== undefined) {
        const attributes = body["attributes"];
        if (attributes === null || typeof attributes !== "object" || Array.isArray(attributes)) return "attributes: an object of lists of strings";
        const result: Record<string, string[]> = {};
        for (const [k, v] of Object.entries(attributes as Record<string, unknown>)) {
          const values = Array.isArray(v) ? v : [v];
          if (values.some((x) => typeof x !== "string")) return `attributes.${k}: strings`;
          result[k] = values as string[];
        }
        changes.attributes = result;
      }
      if (body["locked"] !== undefined) {
        if (typeof body["locked"] !== "boolean") return "locked: true or false";
        changes.locked = body["locked"];
      }
      return changes;
    };

    app.get(base, async (request, reply) => {
      const admin = await guard(request, reply, false);
      if (admin === undefined) return reply;
      return reply.header("Cache-Control", "no-store").send({ users: await this.options.store.list(), roles: this.options.roles?.() ?? [], me: admin.id });
    });
    app.post(base, async (request, reply) => {
      if ((await guard(request, reply, true)) === undefined) return reply;
      const body = bodyOf(request);
      const id = (text(body["id"]) ?? "").trim().toLowerCase();
      if (!USER_NAME.test(id)) {
        return bad(reply, "id: letters, digits, '.', '_', '@' or '-', 64 characters at most");
      }
      const changes = changesOf(body);
      if (typeof changes === "string") return bad(reply, changes);
      const password = generatePassword();
      if (!(await this.options.store.create(id, password, { ...changes, mustChangePassword: true }))) {
        return bad(reply, `the user ${id} exists`, 409);
      }
      return reply.status(201).send({ user: await this.options.store.get(id), password });
    });
    app.patch(`${base}/:id`, async (request, reply) => {
      const admin = await guard(request, reply, true);
      if (admin === undefined) return reply;
      const id = (request.params as { id: string }).id;
      const changes = changesOf(bodyOf(request));
      if (typeof changes === "string") return bad(reply, changes);
      if (changes.locked === true && id.toLowerCase() === admin.id.toLowerCase()) {
        return bad(reply, "you cannot lock yourself");
      }
      const user = await this.options.store.update(id, changes);
      return user === undefined ? bad(reply, `no user ${id}`, 404) : reply.send({ user });
    });
    app.post(`${base}/:id/password`, async (request, reply) => {
      if ((await guard(request, reply, true)) === undefined) return reply;
      const id = (request.params as { id: string }).id;
      const password = generatePassword();
      return (await this.options.store.setPassword(id, password, true)) ? reply.send({ password }) : bad(reply, `no user ${id}`, 404);
    });
    app.delete(`${base}/:id`, async (request, reply) => {
      const admin = await guard(request, reply, false);
      if (admin === undefined) return reply;
      const id = (request.params as { id: string }).id;
      if (id.toLowerCase() === admin.id.toLowerCase()) {
        return bad(reply, "you cannot delete yourself");
      }
      return (await this.options.store.remove(id)) ? reply.status(204).send() : bad(reply, `no user ${id}`, 404);
    });
  }
}
