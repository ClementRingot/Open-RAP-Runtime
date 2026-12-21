/**
 * The built-in identity provider from the environment (D142):
 *
 * - `IDENTITY=on`: the provider under `/identity`, its users in the database of the host;
 * - `IDENTITY_ADMIN` (default `admin`) and `IDENTITY_ADMIN_PASSWORD`: the first administrator,
 *   created when there is no user yet, with the role of the administrators (`ADMIN_ROLE`); the
 *   password is a temporary one, replaced at the first login;
 * - `IDENTITY_CLIENTS`: the technical clients, as JSON (`[{"clientId":"jobs","clientSecret":"…",
 *   "roles":["…"]}]`) for the client credentials flow;
 * - `IDENTITY_REDIRECT_ORIGINS`: the origins the browser may come back to, separated by commas
 *   (default: the one of `PUBLIC_URL`);
 * - `IDENTITY_MAX_CLIENTS` (500), `IDENTITY_MAX_PENDING_CLIENTS` (20) and
 *   `IDENTITY_CLIENT_GRACE_MINUTES` (60): the limits of the clients that register themselves (D183);
 *
 * and the host signs its users in with it: `AUTH_MODE=oidc`, `OIDC_ISSUER=<PUBLIC_URL>identity`,
 * `OIDC_CLIENT_ID=rapt-app`, the discovery read at the local port, unless they are set.
 */

import type { Kysely } from "kysely";
import { DEFAULT_ADMIN_ROLE } from "@open-rap/model";
import { DEFAULT_IDENTITY_CLIENT, IDENTITY_PATH, IdentityProvider, type IdentityClient } from "./provider.js";
import { IdentityStore, passwordProblem, type RegistrationLimits } from "./store.js";

export function identityEnabled(env: Record<string, string | undefined>): boolean {
  return (env["IDENTITY"] ?? "off") === "on";
}

/** The environment of a host of the provider: its own users sign in with it. */
export function identityEnvironment(env: Record<string, string | undefined>, publicUrl: string, port: number): Record<string, string | undefined> {
  if (!identityEnabled(env)) {
    return env;
  }
  const issuer = new URL(IDENTITY_PATH.slice(1), publicUrl.endsWith("/") ? publicUrl : `${publicUrl}/`).href;
  const result = { ...env };
  result["AUTH_MODE"] = env["AUTH_MODE"] ?? "oidc";
  if (result["AUTH_MODE"] === "oidc" && (env["OIDC_ISSUER"] ?? "") === "") {
    result["OIDC_ISSUER"] = issuer;
    result["OIDC_DISCOVERY_URL"] = env["OIDC_DISCOVERY_URL"] ?? `http://127.0.0.1:${port}${IDENTITY_PATH}`;
    result["OIDC_CLIENT_ID"] = env["OIDC_CLIENT_ID"] ?? DEFAULT_IDENTITY_CLIENT;
  }
  return result;
}

/** The provider of `IDENTITY=on`, its first administrator created; undefined otherwise. */
export async function identityFromEnvironment(env: Record<string, string | undefined>, db: Kysely<any>, publicUrl: string, options: { title?: string; roles?: () => string[]; log?: (line: string) => void } = {}): Promise<IdentityProvider | undefined> {
  if (!identityEnabled(env)) {
    return undefined;
  }
  const store = new IdentityStore(db, registrationLimits(env));
  await store.init();
  const password = env["IDENTITY_ADMIN_PASSWORD"];
  if ((await store.count()) === 0) {
    if (password === undefined || password === "") {
      options.log?.("identity: no user yet; set IDENTITY_ADMIN_PASSWORD to create the first administrator");
    } else {
      const problem = passwordProblem(password);
      if (problem !== undefined) {
        throw new Error(`IDENTITY_ADMIN_PASSWORD: ${problem}`);
      }
      const admin = (env["IDENTITY_ADMIN"] ?? "admin").toLowerCase();
      await store.create(admin, password, { name: "Administrator", roles: [env["ADMIN_ROLE"] ?? DEFAULT_ADMIN_ROLE], mustChangePassword: true });
      options.log?.(`identity: administrator ${admin} created (a new password is asked at the first login)`);
    }
  }
  let clients: IdentityClient[] = [];
  const configured = env["IDENTITY_CLIENTS"];
  if (configured !== undefined && configured !== "") {
    clients = JSON.parse(configured) as IdentityClient[];
    if (!Array.isArray(clients) || clients.some((c) => typeof c.clientId !== "string" || typeof c.clientSecret !== "string")) {
      throw new Error('IDENTITY_CLIENTS: a JSON list of {"clientId", "clientSecret", "roles"}');
    }
  }
  const origins = (env["IDENTITY_REDIRECT_ORIGINS"] ?? "").split(",").map((o) => o.trim()).filter((o) => o !== "");
  return new IdentityProvider({
    store,
    publicUrl,
    clients,
    ...(origins.length === 0 ? {} : { redirectOrigins: [new URL(publicUrl).origin, ...origins.map((o) => new URL(o).origin)] }),
    ...(options.roles === undefined ? {} : { roles: options.roles }),
    ...(options.title === undefined ? {} : { title: options.title }),
  });
}

/** D183: the limits of the registration of clients set in the environment. */
export function registrationLimits(env: Record<string, string | undefined>): Partial<RegistrationLimits> {
  const limits: Partial<RegistrationLimits> = {};
  const read = (name: string, key: keyof RegistrationLimits): void => {
    const value = env[name];
    if (value === undefined || value.trim() === "") {
      return;
    }
    if (!/^\d+$/.test(value.trim()) || Number(value) < 1) {
      throw new Error(`${name}: a whole number of at least 1`);
    }
    limits[key] = Number(value);
  };
  read("IDENTITY_MAX_CLIENTS", "maxClients");
  read("IDENTITY_MAX_PENDING_CLIENTS", "maxPendingClients");
  read("IDENTITY_CLIENT_GRACE_MINUTES", "graceMinutes");
  return limits;
}
