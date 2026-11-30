/**
 * The HTTP client of the behavior pools (decision D31): the kernel side of the clean-room
 * cl_http_destination_provider / cl_web_http_client_manager / if_web_http_client.
 *
 * Destinations come from the environment of the application, one set of variables per
 * destination: `DESTINATION_<NAME>_URL` (required), `DESTINATION_<NAME>_USER` and `_PASSWORD`
 * (basic authentication), `DESTINATION_<NAME>_TOKEN` (bearer), `DESTINATION_<NAME>_HEADERS` (a
 * JSON object of further headers, an API key for example), or an OAuth 2.0 client of the
 * client credentials grant (D117): `DESTINATION_<NAME>_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`,
 * `_CLIENT_AUTH` (`basic`, the default, or `post`), `_SCOPE` and `_TOKEN_PARAMS` (a JSON object of
 * further parameters of the token request: `audience`, `resource`…); with
 * `DESTINATION_<NAME>_REFRESH_TOKEN`, the refresh token grant instead (D118). `<NAME>` is the name of
 * create_by_cloud_destination, or the communication scenario of create_by_comm_arrangement
 * (`<SCENARIO>_<SERVICE_ID>` first when a service ID is given), in upper case, other characters
 * than letters and digits as `_`. The credentials stay in the kernel: the ABAP code only sees the
 * URL.
 */

import { createHash } from "node:crypto";
import { destinationKeys } from "@open-rap/model";
import { abapGlobal, abapString, appendRow, component, rowsOf, type AbapData } from "./convert.js";

export { destinationKeys };

type Input = Record<string, AbapData> | undefined;

/** OAuth 2.0 client of a destination: the client credentials grant (RFC 6749, section 4.4). */
export interface OAuthClient {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /** `basic`: the client authenticates with HTTP basic (client_secret_basic); `post`: in the body (client_secret_post). */
  clientAuth: "basic" | "post";
  scope?: string;
  params: Record<string, string>;
  /** The refresh token grant (D118): the refresh token of the environment, and the key of the destination it belongs to. */
  refreshToken?: string;
  destination?: string;
}

export interface Destination {
  url: string;
  headers: Record<string, string>;
  oauth?: OAuthClient;
}

function jsonObject(variable: string, text: string): Record<string, string> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${variable} is not a JSON object`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${variable} is not a JSON object`);
  }
  return Object.fromEntries(Object.entries(value).map(([name, v]) => [name, String(v)]));
}

function oauthClient(key: string, env: NodeJS.ProcessEnv): OAuthClient | undefined {
  const variable = (suffix: string): string => env[`DESTINATION_${key}_${suffix}`] ?? "";
  const tokenUrl = variable("TOKEN_URL");
  if (tokenUrl === "") {
    return undefined;
  }
  const clientId = variable("CLIENT_ID");
  if (clientId === "") {
    throw new Error(`DESTINATION_${key}_TOKEN_URL is set without DESTINATION_${key}_CLIENT_ID`);
  }
  const clientAuth = (variable("CLIENT_AUTH") || "basic").toLowerCase();
  if (clientAuth !== "basic" && clientAuth !== "post") {
    throw new Error(`DESTINATION_${key}_CLIENT_AUTH is ${clientAuth}: basic or post expected`);
  }
  const scope = variable("SCOPE");
  const params = variable("TOKEN_PARAMS");
  const refreshToken = variable("REFRESH_TOKEN");
  return {
    tokenUrl,
    clientId,
    clientSecret: variable("CLIENT_SECRET"),
    clientAuth,
    ...(scope === "" ? {} : { scope }),
    params: params === "" ? {} : jsonObject(`DESTINATION_${key}_TOKEN_PARAMS`, params),
    ...(refreshToken === "" ? {} : { refreshToken, destination: key }),
  };
}

/**
 * The destination of a name, from the environment; undefined when no URL is set. An Error when a
 * variable of the destination is wrong (the caller raises the exception of the framework).
 */
export function resolveDestination(name: string, env: NodeJS.ProcessEnv = process.env): Destination | undefined {
  for (const key of destinationKeys(name)) {
    const url = env[`DESTINATION_${key}_URL`];
    if (url === undefined || url === "") {
      continue;
    }
    const headers: Record<string, string> = {};
    const user = env[`DESTINATION_${key}_USER`];
    if (user !== undefined && user !== "") {
      headers["authorization"] = `Basic ${Buffer.from(`${user}:${env[`DESTINATION_${key}_PASSWORD`] ?? ""}`).toString("base64")}`;
    }
    const token = env[`DESTINATION_${key}_TOKEN`];
    if (token !== undefined && token !== "") {
      headers["authorization"] = `Bearer ${token}`;
    }
    const extra = env[`DESTINATION_${key}_HEADERS`];
    if (extra !== undefined && extra !== "") {
      for (const [header, value] of Object.entries(jsonObject(`DESTINATION_${key}_HEADERS`, extra))) {
        headers[header.toLowerCase()] = value;
      }
    }
    const oauth = oauthClient(key, env);
    return oauth === undefined ? { url, headers } : { url, headers, oauth };
  }
  return undefined;
}

// ------------------------------------------------------------------- OAuth 2.0 client credentials

interface Token {
  token: string;
  /** Time (ms) after which the token is requested again; Infinity when the server gives no lifetime. */
  expires: number;
}

/** The access tokens of the destinations, shared by the requests of the process (one request at a time per client). */
const tokens = new Map<string, Promise<Token>>();

function tokenKey(oauth: OAuthClient): string {
  return JSON.stringify([oauth.tokenUrl, oauth.clientId, oauth.clientAuth, oauth.scope ?? "", oauth.params, oauth.destination ?? "", refreshOf(oauth)?.initial ?? ""]);
}

// ------------------------------------------------------------------------- refresh tokens (D118)

/**
 * Where the refresh tokens the provider gives in place of the one of the environment are kept, so
 * that they survive a restart (the kernel keeps them in the database of the application). A
 * token is kept for its destination and the SHA-256 of the refresh token of the environment: a new
 * refresh token in the environment (a new consent) replaces what was kept.
 */
export interface RefreshTokenStore {
  load(destination: string, initial: string): Promise<string | undefined>;
  save(destination: string, initial: string, token: string): Promise<void>;
}

let store: RefreshTokenStore | undefined;

export function setRefreshTokenStore(value: RefreshTokenStore | undefined): void {
  store = value;
}

/** The refresh token in use per destination and refresh token of the environment (the memory is the reference of the process). */
const refreshTokens = new Map<string, string>();

function refreshOf(oauth: OAuthClient): { destination: string; initial: string; key: string } | undefined {
  if (oauth.refreshToken === undefined) {
    return undefined;
  }
  const destination = oauth.destination ?? "";
  const initial = createHash("sha256").update(oauth.refreshToken).digest("hex");
  return { destination, initial, key: `${destination} ${initial}` };
}

function warn(text: string, error: unknown): void {
  process.stderr.write(`open-rap-runtime: ${text}: ${(error as Error).message ?? String(error)}\n`);
}

async function storedRefreshToken(oauth: OAuthClient): Promise<string | undefined> {
  const refresh = refreshOf(oauth);
  if (refresh === undefined || store === undefined) {
    return undefined;
  }
  try {
    return await store.load(refresh.destination, refresh.initial);
  } catch (error) {
    warn(`the refresh token of the destination ${refresh.destination} could not be read`, error);
    return undefined;
  }
}

/** The refresh token to use: in memory, else the one kept by the store, else the one of the environment. */
async function currentRefreshToken(oauth: OAuthClient): Promise<string> {
  const refresh = refreshOf(oauth);
  if (refresh === undefined || oauth.refreshToken === undefined) {
    throw new Error("no refresh token");
  }
  const current = refreshTokens.get(refresh.key);
  if (current !== undefined) {
    return current;
  }
  const token = (await storedRefreshToken(oauth)) ?? oauth.refreshToken;
  refreshTokens.set(refresh.key, token);
  return token;
}

/** A new refresh token of the provider (rotation): in memory at once, then kept by the store. */
async function replaceRefreshToken(oauth: OAuthClient, token: string): Promise<void> {
  const refresh = refreshOf(oauth);
  if (refresh === undefined) {
    return;
  }
  refreshTokens.set(refresh.key, token);
  try {
    await store?.save(refresh.destination, refresh.initial, token);
  } catch (error) {
    warn(`the new refresh token of the destination ${refresh.destination} could not be kept, it is lost at the next restart`, error);
  }
}

/** application/x-www-form-urlencoded, as RFC 6749 (section 2.3.1) wants it for HTTP basic. */
function formEncode(text: string): string {
  return new URLSearchParams({ v: text }).toString().slice(2);
}

async function requestToken(oauth: OAuthClient, again = false): Promise<Token> {
  const refresh = oauth.refreshToken === undefined ? undefined : await currentRefreshToken(oauth);
  const body = new URLSearchParams(refresh === undefined ? { grant_type: "client_credentials" } : { grant_type: "refresh_token", refresh_token: refresh });
  if (oauth.scope !== undefined) {
    body.set("scope", oauth.scope);
  }
  for (const [name, value] of Object.entries(oauth.params)) {
    body.set(name, value);
  }
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (refresh !== undefined && oauth.clientSecret === "") {
    // a public client (RFC 6749 section 6): its ID only, in the body
    body.set("client_id", oauth.clientId);
  } else if (oauth.clientAuth === "basic") {
    headers["authorization"] = `Basic ${Buffer.from(`${formEncode(oauth.clientId)}:${formEncode(oauth.clientSecret)}`).toString("base64")}`;
  } else {
    body.set("client_id", oauth.clientId);
    body.set("client_secret", oauth.clientSecret);
  }
  const failed = (reason: string): Error => new Error(`the token request to ${oauth.tokenUrl} failed: ${reason}`);
  let response: Exchange;
  try {
    response = await exchange("POST", oauth.tokenUrl, headers, body.toString());
  } catch (error) {
    throw failed((error as { cause?: { message?: string } }).cause?.message ?? (error as Error).message);
  }
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(response.body.toString("utf8")) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  if (response.status !== 200 || typeof json?.["access_token"] !== "string" || json["access_token"] === "") {
    if (refresh !== undefined && json?.["error"] === "invalid_grant") {
      // another instance of the application may have replaced it: the one it kept, once
      const stored = again ? undefined : await storedRefreshToken(oauth);
      if (stored !== undefined && stored !== refresh) {
        await replaceRefreshToken(oauth, stored);
        return requestToken(oauth, true);
      }
      const description = typeof json["error_description"] === "string" ? `: ${json["error_description"]}` : "";
      throw failed(`${response.status} invalid_grant${description}; the refresh token is no longer valid, set a new one in DESTINATION_${oauth.destination ?? "<NAME>"}_REFRESH_TOKEN`);
    }
    const error = typeof json?.["error"] === "string" ? `${json["error"]}${typeof json["error_description"] === "string" ? `: ${json["error_description"]}` : ""}` : "";
    throw failed(`${response.status} ${error || response.reason || "no access_token in the response"}`);
  }
  const type = json["token_type"];
  if (typeof type === "string" && type.toLowerCase() !== "bearer") {
    throw failed(`token type ${type}, only bearer tokens are supported`);
  }
  const next = json["refresh_token"];
  if (refresh !== undefined && typeof next === "string" && next !== "" && next !== refresh) {
    await replaceRefreshToken(oauth, next);
  }
  const lifetime = Number(json["expires_in"]);
  // requested again a little before the end of its lifetime: 30 seconds, a tenth for a short one
  const expires = Number.isFinite(lifetime) && lifetime > 0 ? Date.now() + (lifetime - Math.min(30, lifetime / 10)) * 1000 : Infinity;
  return { token: json["access_token"], expires };
}

/** An access token of the client: from the cache while it is valid (`reused`), else requested. */
export async function accessToken(oauth: OAuthClient): Promise<{ token: string; reused: boolean }> {
  const key = tokenKey(oauth);
  const cached = tokens.get(key);
  if (cached !== undefined) {
    const token = await cached.catch(() => undefined);
    if (token !== undefined && token.expires > Date.now()) {
      return { token: token.token, reused: true };
    }
    if (tokens.get(key) === cached) {
      tokens.delete(key);
    }
  }
  let pending = tokens.get(key);
  const reused = pending !== undefined;
  if (pending === undefined) {
    pending = requestToken(oauth);
    tokens.set(key, pending);
  }
  try {
    return { token: (await pending).token, reused };
  } catch (error) {
    if (tokens.get(key) === pending) {
      tokens.delete(key);
    }
    throw error;
  }
}

/** Forgets the token of a client (refused by the server before the end of its lifetime). */
export function forgetToken(oauth: OAuthClient): void {
  tokens.delete(tokenKey(oauth));
}

/** Forgets every token, access and refresh tokens (tests). */
export function clearTokens(): void {
  tokens.clear();
  refreshTokens.clear();
}

/** Raises an ABAP exception of the framework with a text (`zrap_text`) and further attributes. */
export async function raise(name: string, text: string, extra: Record<string, AbapData> = {}): Promise<never> {
  const abap = abapGlobal();
  const Class = abap.Classes[name.toUpperCase()];
  if (Class === undefined) {
    throw new Error(`${name}: ${text}`);
  }
  throw await new Class().constructor_({ zrap_text: new abap.types.String().set(text), ...extra });
}

/** URL of a request: the destination, then the path (absolute or relative to it), then the query. */
export function requestUrl(base: string, path: string, query: string): string {
  let url = /^[a-z][a-z0-9+.-]*:\/\//i.test(path) ? path : `${base.replace(/\/+$/, "")}${path === "" ? "" : path.startsWith("/") ? path : `/${path}`}`;
  const q = query.replace(/^\?/, "");
  if (q !== "") {
    url += `${url.includes("?") ? "&" : "?"}${q}`;
  }
  return url;
}

export interface Exchange {
  status: number;
  reason: string;
  headers: Headers;
  body: Buffer;
}

/** One HTTP request; a failure of the connection is an Error with the cause. */
export async function exchange(method: string, url: string, headers: Record<string, string>, body?: string | Buffer, timeoutSeconds = 0): Promise<Exchange> {
  const init: RequestInit = { method, headers, redirect: "follow", signal: AbortSignal.timeout((timeoutSeconds > 0 ? timeoutSeconds : 60) * 1000) };
  if (body !== undefined && method !== "GET" && method !== "HEAD") {
    init.body = typeof body === "string" ? body : new Uint8Array(body);
  }
  const response = await fetch(url, init);
  return { status: response.status, reason: response.statusText, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}

/**
 * A request to a destination: its headers, an access token of its OAuth client unless the request
 * sets its own `authorization`, then the headers of the request. A 401 answer to a token of the
 * cache (revoked before the end of its lifetime) gets one more try with a new token.
 */
export async function exchangeWith(destination: Destination | undefined, method: string, url: string, own: Record<string, string>, body?: string | Buffer, timeoutSeconds = 0): Promise<Exchange> {
  const oauth = own["authorization"] === undefined ? destination?.oauth : undefined;
  const headers: Record<string, string> = { ...(destination?.headers ?? {}), ...own };
  let token = oauth === undefined ? undefined : await accessToken(oauth);
  if (token !== undefined) {
    headers["authorization"] = `Bearer ${token.token}`;
  }
  let response = await exchange(method, url, headers, body, timeoutSeconds);
  if (response.status === 401 && oauth !== undefined && token?.reused === true) {
    forgetToken(oauth);
    token = await accessToken(oauth);
    response = await exchange(method, url, { ...headers, authorization: `Bearer ${token.token}` }, body, timeoutSeconds);
  }
  return response;
}

function headerTable(table: AbapData): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of rowsOf(table)) {
    const name = abapString(component(row, "name")).toLowerCase();
    if (name !== "") {
      result[name] = abapString(component(row, "value"));
    }
  }
  return result;
}

export function installHttp(kernel: AbapData): void {
  const abap = abapGlobal();

  kernel.destination = async (input: Input): Promise<AbapData> => {
    const name = abapString(input?.["name"]);
    let destination: Destination | undefined;
    try {
      destination = resolveDestination(name);
    } catch (error) {
      return raise("CX_HTTP_DEST_PROVIDER_ERROR", `the destination ${name} is not configured correctly: ${(error as Error).message}`);
    }
    if (destination === undefined) {
      return raise("CX_HTTP_DEST_PROVIDER_ERROR", `the destination ${name} is not configured: set ${destinationKeys(name).map((k) => `DESTINATION_${k}_URL`).join(" or ")}`);
    }
    return new abap.types.String().set(destination.url);
  };

  kernel.base64_encode = async (input: Input): Promise<AbapData> => new abap.types.String().set(Buffer.from(abapString(input?.["text"]), "utf8").toString("base64"));

  kernel.http_execute = async (input: Input): Promise<void> => {
    const method = (abapString(input?.["method"]) || "GET").toUpperCase();
    const url = requestUrl(abapString(input?.["base"]), abapString(input?.["path"]), abapString(input?.["query"]));
    const own = headerTable(input?.["headers"]);
    const name = abapString(input?.["destination"]);
    const headers = own;
    const binary = abapString(input?.["binary"]);
    const text = String(input?.["body"]?.get?.() ?? "");
    const form = rowsOf(input?.["form"]);
    let body: string | Buffer | undefined;
    if (binary !== "") {
      body = Buffer.from(binary, "hex");
    } else if (text !== "") {
      body = text;
    } else if (form.length > 0) {
      body = new URLSearchParams(form.map((row): [string, string] => [abapString(component(row, "name")), abapString(component(row, "value"))])).toString();
      headers["content-type"] ??= "application/x-www-form-urlencoded";
    }
    let response: Exchange;
    try {
      const destination = name === "" ? undefined : resolveDestination(name);
      response = await exchangeWith(destination, method, url, headers, body, Number(input?.["timeout"]?.get?.() ?? 0));
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause?.message;
      return raise("CX_WEB_HTTP_CLIENT_ERROR", `${method} ${url}: ${cause ?? (error as Error).message}`);
    }
    input?.["status"]?.set(response.status);
    input?.["reason"]?.set(response.reason);
    const responseHeaders = input?.["response_headers"];
    responseHeaders?.clear();
    response.headers.forEach((value, header) => {
      appendRow(responseHeaders, (row) => {
        component(row, "name")?.set(header.toLowerCase());
        component(row, "value")?.set(value);
      });
    });
    input?.["response_body"]?.set(response.body.toString("utf8"));
    input?.["response_binary"]?.set(response.body.toString("hex").toUpperCase());
  };
}
