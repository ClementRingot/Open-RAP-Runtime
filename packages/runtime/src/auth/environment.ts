/**
 * The authentication of a generated application or launchpad, from its environment: the
 * development user (`AUTH_MODE=none`) or OIDC (bearer tokens, and browser sessions when
 * `OIDC_CLIENT_ID` is set). See server.ts for the variables.
 */

import { sapTimeZone } from "@open-rap/model";
import type { AuthOptions } from "./auth.js";

/**
 * The time zone of the users without one of their own (`USER_TIME_ZONE`, D131): a SAP key (`CET`)
 * or an IANA name (`Europe/Paris`); undefined when not set (UTC).
 */
export function timeZoneFromEnvironment(env: Record<string, string | undefined>): string | undefined {
  const value = env["USER_TIME_ZONE"];
  if (value === undefined || value.trim() === "") {
    return undefined;
  }
  const zone = sapTimeZone(value);
  if (zone === undefined) {
    throw new Error(`USER_TIME_ZONE=${value}: unknown time zone (a SAP key of I_TimeZone such as CET, or an IANA name such as Europe/Paris)`);
  }
  return zone;
}

/**
 * What the authentication of the environment leaves open, for the log of the start (D197): no
 * sign-in on a public address, or the tokens of every client of the identity provider.
 */
export function authWarnings(env: Record<string, string | undefined>, publicUrl: string): string[] {
  const mode = env["AUTH_MODE"] ?? "";
  if (mode === "none" && publicUrl.startsWith("https:")) {
    return [`auth: AUTH_MODE=none on ${publicUrl}: no sign-in, everybody who reaches this address is the development user`];
  }
  // the built-in identity provider only gives tokens for its host and the applications of it
  if (mode === "oidc" && (env["OIDC_AUDIENCE"] ?? "") === "" && env["IDENTITY"] !== "on" && !/\/identity\/?$/.test(env["OIDC_ISSUER"] ?? "")) {
    return ["auth: OIDC_AUDIENCE is not set: a token the identity provider gave to any other client is accepted"];
  }
  return [];
}

export function authFromEnvironment(env: Record<string, string | undefined>, publicUrl: string, attributeClaims: string[]): AuthOptions {
  // D197: without AUTH_MODE there is no sign-in, for the development; a public address says it
  if ((env["AUTH_MODE"] ?? "") === "" && publicUrl.startsWith("https:")) {
    throw new Error(`PUBLIC_URL=${publicUrl} is a public address and AUTH_MODE is not set: set AUTH_MODE=oidc (or IDENTITY=on) for the sign-in, or AUTH_MODE=none to give everybody every authorization (a demonstration)`);
  }
  // the secret of the generated .env.example and identity.env is known to everybody, who could sign a session with it
  if (env["AUTH_MODE"] === "oidc" && publicUrl.startsWith("https:") && (env["SESSION_SECRET"] ?? "").startsWith("change-me")) {
    throw new Error(`SESSION_SECRET is still the example: set a long random value (openssl rand -hex 32) before ${publicUrl} is public`);
  }
  if ((env["AUTH_MODE"] ?? "") === "" || env["AUTH_MODE"] === "none") {
    const auth: AuthOptions = { mode: "none" };
    const timeZone = timeZoneFromEnvironment(env);
    if (timeZone !== undefined) {
      auth.timeZone = timeZone;
    }
    if (env["DEV_USER"] !== undefined) {
      auth.user = env["DEV_USER"];
    }
    // the roles of the development user (default: all), its claims as JSON ({"agency":["070001"]})
    if (env["DEV_ROLES"] !== undefined) {
      auth.roles = env["DEV_ROLES"].split(",").map((r) => r.trim()).filter((r) => r !== "");
    }
    if (env["DEV_ATTRIBUTES"] !== undefined && env["DEV_ATTRIBUTES"] !== "") {
      const attributes = JSON.parse(env["DEV_ATTRIBUTES"]) as Record<string, unknown>;
      auth.attributes = Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map(String)]));
    }
    return auth;
  }
  const issuer = env["OIDC_ISSUER"];
  if (issuer === undefined) {
    throw new Error("AUTH_MODE=oidc needs OIDC_ISSUER");
  }
  const auth: AuthOptions = { mode: "oidc", issuer, publicUrl };
  const timeZone = timeZoneFromEnvironment(env);
  if (timeZone !== undefined) {
    auth.timeZone = timeZone;
  }
  // the scopes the MCP clients ask for (D113), separated by spaces or commas
  const mcpScopes = (env["OIDC_MCP_SCOPES"] ?? "").split(/[\s,]+/).filter((s) => s !== "");
  if (mcpScopes.length > 0) {
    auth.mcpScopes = mcpScopes;
  }
  if (attributeClaims.length > 0) {
    auth.attributeClaims = attributeClaims;
  }
  const optional: Array<[keyof typeof auth, string]> = [
    ["discoveryUrl", "OIDC_DISCOVERY_URL"],
    ["audience", "OIDC_AUDIENCE"],
    ["requiredRole", "OIDC_REQUIRED_ROLE"],
    ["rolesClaim", "OIDC_ROLES_CLAIM"],
    ["userClaim", "OIDC_USER_CLAIM"],
  ];
  for (const [key, name] of optional) {
    const value = env[name];
    if (value !== undefined && value !== "") {
      (auth as unknown as Record<string, string>)[key] = value;
    }
  }
  const clientId = env["OIDC_CLIENT_ID"];
  if (clientId !== undefined && clientId !== "") {
    const secret = env["SESSION_SECRET"];
    if (secret === undefined || secret.length < 32) {
      throw new Error("browser sessions (OIDC_CLIENT_ID) need SESSION_SECRET, 32 characters or more");
    }
    auth.session = { clientId, baseUrl: publicUrl, secret };
    const clientSecret = env["OIDC_CLIENT_SECRET"];
    if (clientSecret !== undefined && clientSecret !== "") {
      auth.session.clientSecret = clientSecret;
    }
  }
  return auth;
}
