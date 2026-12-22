/**
 * What the application and the launchpad answer the same way, whatever the route (D197): the
 * security headers, and the unexpected errors, whose details stay in the log.
 */

import type { FastifyInstance } from "fastify";
import { AuthenticationError } from "./auth/auth.js";

export interface SecurityOptions {
  /**
   * Whether the pages may only be framed by their own origin (a server with sign-in: a page of
   * another site could have a signed-in user click on it unknowingly).
   */
  ownFrames: boolean;
}

export function registerSecurity(app: FastifyInstance, options: SecurityOptions): void {
  app.addHook("onSend", async (_request, reply, payload) => {
    if (!reply.hasHeader("X-Content-Type-Options")) {
      reply.header("X-Content-Type-Options", "nosniff");
    }
    if (options.ownFrames && String(reply.getHeader("content-type") ?? "").startsWith("text/html")) {
      if (!reply.hasHeader("Content-Security-Policy")) {
        reply.header("Content-Security-Policy", "frame-ancestors 'self'");
      }
      if (!reply.hasHeader("X-Frame-Options")) {
        reply.header("X-Frame-Options", "SAMEORIGIN");
      }
    }
    return payload;
  });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    const status = error instanceof AuthenticationError ? error.status : (error.statusCode ?? 500);
    if (status >= 500) {
      request.log.error({ err: error }, "request failed");
    }
    // the message of an unexpected error names tables, files or internal addresses
    const message = status < 500 || error instanceof AuthenticationError ? error.message : "Internal Server Error";
    return reply.status(status).send({ statusCode: status, ...(status < 500 && error.code !== undefined ? { code: error.code } : {}), message });
  });
}

/**
 * The part of a request URL after the root path of its route, as the client wrote it. The router
 * compares the decoded path, so the root may be written with escapes (`/%73ap/…`): it is counted
 * in segments, not compared.
 */
export function belowRoot(url: string, root: string): string {
  const question = url.indexOf("?");
  const pathname = question < 0 ? url : url.slice(0, question);
  const segments = root.replace(/\/$/, "").split("/").length;
  return pathname.split("/").slice(segments).join("/") + (question < 0 ? "" : url.slice(question));
}

/**
 * A path of this server to go back to after the login, else `/`: read as a browser reads it, which
 * takes `/\host`, `/<tab>/host` and `/.//host` for another host.
 */
export function ownPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return "/";
  }
  try {
    const url = new URL(value, "http://own.invalid");
    return url.origin === "http://own.invalid" && !url.pathname.startsWith("//") ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch {
    return "/";
  }
}
