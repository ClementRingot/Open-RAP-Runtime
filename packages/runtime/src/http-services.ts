/**
 * The routes of the HTTP services (decision D212): `/sap/bc/http/sap/<name>` and the paths below.
 *
 * As on SAP, the callers sign in: a bearer token, the session of a browser (then a CSRF token for
 * the methods that change), or a communication user with HTTP basic authentication; the IAM apps
 * and business catalogs apply (D139). In the enhanced mode, a service can be public
 * (`http.services.<NAME>.public` of rapt/config.json): it runs as a technical user, for a limited
 * number of requests per minute and a limited body, and its class checks the caller itself.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { HttpServiceModel } from "@open-rap/model";
import type { Kysely } from "kysely";
import { runHttpService, type HttpServiceRequest } from "./abap/http-services.js";
import type { AbapUsers } from "./auth/abap-users.js";
import { AuthenticationError, type Authenticator } from "./auth/auth.js";
import type { Authorizations } from "./auth/authorizations.js";
import type { BusinessUsers } from "./auth/business-users.js";
import type { CommunicationUsers } from "./auth/communication-users.js";
import type { OidcSessions } from "./auth/session.js";
import { technicalUser, type User } from "./auth/user.js";
import type { CsrfTokens } from "./odata/csrf.js";
import type { RapRuntime } from "./rap/runtime.js";
import { belowRoot } from "./security.js";

export interface HttpServiceOptions {
  services: HttpServiceModel[];
  rap: RapRuntime;
  db: Kysely<unknown>;
  authenticator: Authenticator;
  sessions?: OidcSessions;
  communicationUsers: CommunicationUsers;
  authorizations: Authorizations;
  abapUsers: AbapUsers;
  businessUsers?: BusinessUsers;
  csrf: CsrfTokens;
}

declare module "fastify" {
  interface FastifyContextConfig {
    /** D212: the body reaches the route as the bytes received (the signature of a webhook). */
    rawBody?: boolean;
  }
}

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;

/** The credentials of the caller stay in the server: the class of a signed-in service does not see them. */
const CREDENTIALS = new Set(["authorization", "cookie", "proxy-authorization"]);

/** Headers of the connection, which the server writes itself. */
const CONNECTION = new Set(["connection", "content-length", "date", "keep-alive", "trailer", "transfer-encoding", "upgrade"]);

/** The requests of the current minute of a public service. */
export class RequestLimit {
  private start = 0;
  private count = 0;

  public constructor(private readonly perMinute: number, private readonly now: () => number = Date.now) {}

  /** Counts a request: 0 when it is accepted, else the seconds to wait. */
  public take(): number {
    const now = this.now();
    if (now - this.start >= 60_000) {
      this.start = now;
      this.count = 0;
    }
    if (this.count >= this.perMinute) {
      return Math.max(1, Math.ceil((this.start + 60_000 - now) / 1000));
    }
    this.count++;
    return 0;
  }
}

function fail(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  return reply.status(status).type("application/json").send({ error: { code, message } });
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function requestOf(request: FastifyRequest, service: HttpServiceModel): HttpServiceRequest {
  const below = belowRoot(request.url, service.path);
  const question = below.indexOf("?");
  const rest = question < 0 ? below : below.slice(0, question);
  const slash = (request.url.split("?")[0] ?? "").split("/").length > service.path.split("/").length;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    // the cookies are those of the application; the authorization of a public service is its class's to check
    if (value !== undefined && !(CREDENTIALS.has(name) && (service.public === undefined || name === "cookie"))) {
      headers[name] = Array.isArray(value) ? value.join(", ") : value;
    }
  }
  return {
    method: request.method,
    pathInfo: slash ? `/${decoded(rest)}` : "",
    uri: request.url,
    query: question < 0 ? "" : below.slice(question + 1),
    protocol: `HTTP/${request.raw.httpVersion}`,
    headers,
    body: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
  };
}

export function registerHttpServices(app: FastifyInstance, options: HttpServiceOptions): void {
  const { authenticator, sessions, communicationUsers, authorizations, abapUsers, csrf } = options;
  const challenge = `${communicationUsers.defined ? 'Basic realm="open-rap-runtime", charset="UTF-8", ' : ""}Bearer realm="open-rap-runtime"`;

  const signIn = async (request: FastifyRequest): Promise<User> => {
    const header = request.headers.authorization;
    const user = (header === undefined ? sessions?.user(request) : communicationUsers.authenticate(header)) ?? (await authenticator.fromAuthorization(header));
    if (user === undefined) {
      throw new AuthenticationError("authentication required");
    }
    const resolved = await abapUsers.resolve(user);
    if (resolved.authenticatedBy !== "communication") {
      options.businessUsers?.record(resolved);
    }
    return resolved;
  };

  for (const service of options.services) {
    const access = service.public;
    const limit = access === undefined ? undefined : new RequestLimit(access.requestsPerMinute);

    // before the body is read
    const onRequest = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
      if (access !== undefined && limit !== undefined) {
        const wait = limit.take();
        if (wait > 0) {
          return fail(reply.header("Retry-After", String(wait)), 429, "TOO_MANY_REQUESTS", `the HTTP service ${service.name} accepts ${access.requestsPerMinute} requests per minute`);
        }
        request.user = await abapUsers.resolve(technicalUser(access.user, access.roles));
        return;
      }
      let user: User;
      try {
        user = await signIn(request);
      } catch (error) {
        const status = error instanceof AuthenticationError ? error.status : 401;
        if (status === 401) {
          reply.header("WWW-Authenticate", challenge);
        }
        return fail(reply, status, status === 403 ? "FORBIDDEN" : "UNAUTHORIZED", (error as Error).message);
      }
      request.user = user;
      const token = request.headers["x-csrf-token"];
      if (typeof token === "string" && token.toLowerCase() === "fetch") {
        reply.header("X-CSRF-Token", csrf.token(user, user.session));
      }
      if (csrf.required(user, request.method) && !csrf.valid(user, typeof token === "string" ? token : undefined, user.session)) {
        return fail(reply.header("X-CSRF-Token", "Required"), 403, "CSRF_TOKEN_REQUIRED", "CSRF token validation failed");
      }
      if (!authorizations.serviceAllowed(user, [service.name])) {
        return fail(reply, 403, "FORBIDDEN", `no business catalog of the user gives access to the service ${service.name}`);
      }
    };

    const handler = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
      const language = (request.headers["accept-language"] ?? "en").split(",")[0]?.trim() || "en";
      const response = await runHttpService(options.rap, options.db, request.user as User, language, service, requestOf(request, service));
      if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599) {
        throw new Error(`HTTP service ${service.name} (${service.className}): ${response.status} is not the status of a response`);
      }
      reply.status(response.status);
      if (/^[\t\x20-\x7e]+$/.test(response.reason)) {
        reply.raw.statusMessage = response.reason;
      }
      for (const { name, value } of response.headers) {
        if (!CONNECTION.has(name) && !name.startsWith("~")) {
          reply.header(name, value);
        }
      }
      return reply.send(response.body);
    };

    for (const url of [service.path, `${service.path}/*`]) {
      app.route({ method: [...METHODS], url, config: { rawBody: true }, ...(access === undefined ? {} : { bodyLimit: access.maxBodyKB * 1024 }), onRequest, handler });
    }
  }
}
