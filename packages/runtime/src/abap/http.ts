/**
 * The HTTP client of the behavior pools (decision D31): the kernel side of the clean-room
 * cl_http_destination_provider / cl_web_http_client_manager / if_web_http_client.
 *
 * Destinations come from the environment of the application, one set of variables per
 * destination: `DESTINATION_<NAME>_URL` (required), `DESTINATION_<NAME>_USER` and `_PASSWORD`
 * (basic authentication), `DESTINATION_<NAME>_TOKEN` (bearer), `DESTINATION_<NAME>_HEADERS` (a
 * JSON object of further headers, an API key for example), or an OAuth 2.0 client of the
 * client credentials grant (D122): `DESTINATION_<NAME>_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`,
 * `_CLIENT_AUTH` (`basic`, the default, or `post`), `_SCOPE` and `_TOKEN_PARAMS` (a JSON object of
 * further parameters of the token request: `audience`, `resource`…); with
 * `DESTINATION_<NAME>_REFRESH_TOKEN`, the refresh token grant instead (D123). The other methods of
 * the outbound communication users of ABAP Cloud (D124): an X.509 client certificate
 * (`_CLIENT_CERT`, `_CLIENT_KEY`, `_CLIENT_KEY_PASSPHRASE`) and a certificate authority of the
 * server (`_CA`), the client of OAuth 2.0 authenticated by mTLS, a signed JWT or nothing
 * (`_CLIENT_AUTH` `mtls`, `jwt`, `none`, `_CLIENT_KEY_ID`), OAuth 1.0 (`_OAUTH1_CONSUMER_KEY`,
 * `_OAUTH1_CONSUMER_SECRET`, `_OAUTH1_TOKEN`, `_OAUTH1_TOKEN_SECRET`, `_OAUTH1_SIGNATURE_METHOD`,
 * `_OAUTH1_REALM`). `<NAME>` is the name of
 * create_by_cloud_destination, or the communication scenario of create_by_comm_arrangement
 * (`<SCENARIO>_<SERVICE_ID>` first when a service ID is given), in upper case, other characters
 * than letters and digits as `_`. The credentials stay in the kernel: the ABAP code only sees the
 * URL.
 */

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { destinationKeys } from "@open-rap/model";
import { abapGlobal, abapString, appendRow, component, rowsOf, type AbapData } from "./convert.js";
import { certificateOf, clientAssertion, exchangeTls, oauth1Authorization, pemOf, privateKeyOf, type OAuth1Config, type TlsMaterial } from "./destination-auth.js";

export { destinationKeys };

type Input = Record<string, AbapData> | undefined;

/** OAuth 2.0 client of a destination: the client credentials grant (RFC 6749, section 4.4). */
export interface OAuthClient {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /**
   * How the client authenticates at the token endpoint: `basic` (client_secret_basic), `post`
   * (client_secret_post), `none` (its ID only), `mtls` (its certificate, RFC 8705), `jwt` (a JWT
   * signed with its private key, private_key_jwt of RFC 7523).
   */
  clientAuth: "basic" | "post" | "none" | "mtls" | "jwt";
  /** The certificate and key of `mtls` and `jwt`, the certificate authority of the token endpoint. */
  tls?: TlsMaterial;
  /** `kid` of the client assertion (`jwt`). */
  keyId?: string;
  scope?: string;
  params: Record<string, string>;
  /** The refresh token grant (D123): the refresh token of the environment, and the key of the destination it belongs to. */
  refreshToken?: string;
  destination?: string;
}

export interface Destination {
  url: string;
  headers: Record<string, string>;
  oauth?: OAuthClient;
  /** Client certificate and certificate authority of the requests to the API (D124). */
  tls?: TlsMaterial;
  oauth1?: OAuth1Config;
}

const CLIENT_AUTHS = ["basic", "post", "none", "mtls", "jwt"] as const;

/** The certificates of a destination: client certificate and key, certificate authority. */
function tlsMaterial(key: string, env: NodeJS.ProcessEnv): TlsMaterial {
  const name = (suffix: string): string => `DESTINATION_${key}_${suffix}`;
  const variable = (suffix: string): string => env[name(suffix)] ?? "";
  const tls: TlsMaterial = {};
  if (variable("CLIENT_CERT") !== "") {
    tls.cert = pemOf(name("CLIENT_CERT"), variable("CLIENT_CERT"));
    certificateOf(name("CLIENT_CERT"), tls.cert);
  }
  if (variable("CLIENT_KEY") !== "") {
    tls.key = pemOf(name("CLIENT_KEY"), variable("CLIENT_KEY"));
    if (variable("CLIENT_KEY_PASSPHRASE") !== "") {
      tls.passphrase = variable("CLIENT_KEY_PASSPHRASE");
    }
    privateKeyOf(name("CLIENT_KEY"), tls);
  }
  if ((tls.cert === undefined) !== (tls.key === undefined) && variable("CLIENT_AUTH").toLowerCase() !== "jwt") {
    throw new Error(`${name("CLIENT_CERT")} and ${name("CLIENT_KEY")} go together`);
  }
  if (variable("CA") !== "") {
    tls.ca = pemOf(name("CA"), variable("CA"));
  }
  return tls;
}

function oauth1Config(key: string, env: NodeJS.ProcessEnv): OAuth1Config | undefined {
  const variable = (suffix: string): string => env[`DESTINATION_${key}_OAUTH1_${suffix}`] ?? "";
  const consumerKey = variable("CONSUMER_KEY");
  if (consumerKey === "") {
    return undefined;
  }
  const method = (variable("SIGNATURE_METHOD") || "HMAC-SHA1").toUpperCase();
  if (method !== "HMAC-SHA1" && method !== "HMAC-SHA256") {
    throw new Error(`DESTINATION_${key}_OAUTH1_SIGNATURE_METHOD is ${method}: HMAC-SHA1 or HMAC-SHA256 expected`);
  }
  const optional = (suffix: string, field: "token" | "tokenSecret" | "realm"): Partial<OAuth1Config> => (variable(suffix) === "" ? {} : { [field]: variable(suffix) });
  return { consumerKey, consumerSecret: variable("CONSUMER_SECRET"), signatureMethod: method, ...optional("TOKEN", "token"), ...optional("TOKEN_SECRET", "tokenSecret"), ...optional("REALM", "realm") };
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

function oauthClient(key: string, env: NodeJS.ProcessEnv, tls: TlsMaterial): OAuthClient | undefined {
  const variable = (suffix: string): string => env[`DESTINATION_${key}_${suffix}`] ?? "";
  const tokenUrl = variable("TOKEN_URL");
  if (tokenUrl === "") {
    return undefined;
  }
  const clientId = variable("CLIENT_ID");
  if (clientId === "") {
    throw new Error(`DESTINATION_${key}_TOKEN_URL is set without DESTINATION_${key}_CLIENT_ID`);
  }
  const clientAuth = (variable("CLIENT_AUTH") || "basic").toLowerCase() as OAuthClient["clientAuth"];
  if (!CLIENT_AUTHS.includes(clientAuth)) {
    throw new Error(`DESTINATION_${key}_CLIENT_AUTH is ${clientAuth}: ${CLIENT_AUTHS.join(", ")} expected`);
  }
  if (clientAuth === "mtls" && (tls.cert === undefined || tls.key === undefined)) {
    throw new Error(`DESTINATION_${key}_CLIENT_AUTH mtls needs DESTINATION_${key}_CLIENT_CERT and DESTINATION_${key}_CLIENT_KEY`);
  }
  if (clientAuth === "jwt" && tls.key === undefined) {
    throw new Error(`DESTINATION_${key}_CLIENT_AUTH jwt needs DESTINATION_${key}_CLIENT_KEY (and DESTINATION_${key}_CLIENT_CERT for its thumbprints, or DESTINATION_${key}_CLIENT_KEY_ID)`);
  }
  // the certificate and key of mtls and jwt serve the token endpoint, the authority both
  const own: TlsMaterial = clientAuth === "mtls" || clientAuth === "jwt" ? tls : tls.ca === undefined ? {} : { ca: tls.ca };
  const keyId = variable("CLIENT_KEY_ID");
  const scope = variable("SCOPE");
  const params = variable("TOKEN_PARAMS");
  const refreshToken = variable("REFRESH_TOKEN");
  return {
    tokenUrl,
    clientId,
    clientSecret: variable("CLIENT_SECRET"),
    clientAuth,
    ...(Object.keys(own).length === 0 ? {} : { tls: own }),
    ...(keyId === "" ? {} : { keyId }),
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
    const tls = tlsMaterial(key, env);
    const oauth = oauthClient(key, env, tls);
    const oauth1 = oauth1Config(key, env);
    if (oauth !== undefined && oauth1 !== undefined) {
      throw new Error(`DESTINATION_${key}_TOKEN_URL (OAuth 2.0) and DESTINATION_${key}_OAUTH1_CONSUMER_KEY (OAuth 1.0) exclude each other`);
    }
    // the client certificate serves the API unless the OAuth client authenticates with it
    const api: TlsMaterial = oauth?.clientAuth === "mtls" || oauth?.clientAuth === "jwt" ? (tls.ca === undefined ? {} : { ca: tls.ca }) : tls;
    return {
      url,
      headers,
      ...(oauth === undefined ? {} : { oauth }),
      ...(Object.keys(api).length === 0 ? {} : { tls: api }),
      ...(oauth1 === undefined ? {} : { oauth1 }),
    };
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

// ------------------------------------------------------------------------- refresh tokens (D123)

/**
 * Where the refresh tokens the provider gives in place of the one of the environment are kept, so
 * that they survive a restart (the kernel keeps them in the database of the application),
 * encrypted with a key derived from the refresh token of the environment (`sealRefreshToken`). A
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

/**
 * The key that encrypts the refresh tokens kept for a destination: derived (HKDF-SHA256) from the
 * refresh token of the environment, the secret the row belongs to, so that the database alone
 * does not give the refresh token and no other variable is needed.
 */
function refreshTokenKey(environmentToken: string, destination: string): Buffer {
  return Buffer.from(hkdfSync("sha256", environmentToken, "open-rap-runtime refresh token", destination, 32));
}

/** A refresh token as it is kept: `v1.<iv>.<cipher text>.<tag>`, AES-256-GCM, bound to its row. */
export function sealRefreshToken(environmentToken: string, destination: string, initial: string, token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", refreshTokenKey(environmentToken, destination), iv);
  cipher.setAAD(Buffer.from(`${destination} ${initial}`, "utf8"));
  const text = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", iv, text, cipher.getAuthTag()].map((part) => (typeof part === "string" ? part : part.toString("base64url"))).join(".");
}

/** The refresh token of a kept value; an Error when it was not sealed for this row and this refresh token of the environment. */
export function openRefreshToken(environmentToken: string, destination: string, initial: string, sealed: string): string {
  const [version, iv, text, tag] = sealed.split(".");
  if (version !== "v1" || iv === undefined || text === undefined || tag === undefined) {
    throw new Error("not an encrypted refresh token");
  }
  const decipher = createDecipheriv("aes-256-gcm", refreshTokenKey(environmentToken, destination), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(`${destination} ${initial}`, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(text, "base64url")), decipher.final()]).toString("utf8");
}

async function storedRefreshToken(oauth: OAuthClient): Promise<string | undefined> {
  const refresh = refreshOf(oauth);
  if (refresh === undefined || store === undefined) {
    return undefined;
  }
  let sealed: string | undefined;
  try {
    sealed = await store.load(refresh.destination, refresh.initial);
  } catch (error) {
    warn(`the refresh token of the destination ${refresh.destination} could not be read`, error);
    return undefined;
  }
  if (sealed === undefined || oauth.refreshToken === undefined) {
    return undefined;
  }
  try {
    return openRefreshToken(oauth.refreshToken, refresh.destination, refresh.initial, sealed);
  } catch (error) {
    // kept in clear text by an earlier version, or changed in the database: the one of the environment
    warn(`the refresh token kept for the destination ${refresh.destination} cannot be decrypted, the one of the environment is used`, error);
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
    if (store !== undefined && oauth.refreshToken !== undefined) {
      // encrypted: the database alone does not give the refresh token
      await store.save(refresh.destination, refresh.initial, sealRefreshToken(oauth.refreshToken, refresh.destination, refresh.initial, token));
    }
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
  const failed = (reason: string): Error => new Error(`the token request to ${oauth.tokenUrl} failed: ${reason}`);
  if (oauth.clientAuth === "none" || oauth.clientAuth === "mtls" || (refresh !== undefined && oauth.clientSecret === "" && (oauth.clientAuth === "basic" || oauth.clientAuth === "post"))) {
    // a public client (RFC 6749 section 6), or one its certificate authenticates (RFC 8705): its ID in the body
    body.set("client_id", oauth.clientId);
  } else if (oauth.clientAuth === "jwt") {
    const tls = oauth.tls ?? {};
    let assertion: string;
    try {
      assertion = await clientAssertion(oauth.clientId, oauth.tokenUrl, privateKeyOf("the client key", tls), tls.cert === undefined ? undefined : certificateOf("the client certificate", tls.cert), oauth.keyId);
    } catch (error) {
      throw failed((error as Error).message);
    }
    body.set("client_id", oauth.clientId);
    body.set("client_assertion_type", "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    body.set("client_assertion", assertion);
  } else if (oauth.clientAuth === "basic") {
    headers["authorization"] = `Basic ${Buffer.from(`${formEncode(oauth.clientId)}:${formEncode(oauth.clientSecret)}`).toString("base64")}`;
  } else {
    body.set("client_id", oauth.clientId);
    body.set("client_secret", oauth.clientSecret);
  }
  let response: Exchange;
  try {
    response = await exchange("POST", oauth.tokenUrl, headers, body.toString(), 0, oauth.tls);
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

/** The answer of a service of the application to the HTTP client (D137). */
export interface LocalAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/**
 * A service of the application in the process, the default of a destination without URL: the
 * notification service of SAP Build Work Zone for `SAP_Notifications` (D137).
 */
export type LocalService = (method: string, path: string, query: string, headers: Record<string, string>, body: string | undefined) => Promise<LocalAnswer>;

/** The services of the application by destination key (`kernel.localServices`). */
export type LocalServices = Map<string, LocalService>;

/** The base URL of a service of the application in the process. */
const LOCAL = "rapt-local://";

const REASONS: Record<number, string> = { 200: "OK", 201: "Created", 204: "No Content", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict" };

export interface Exchange {
  status: number;
  reason: string;
  headers: Headers;
  body: Buffer;
}

/** One HTTP request, with the certificates of a destination when it has some; a failure of the connection is an Error with the cause. */
export async function exchange(method: string, url: string, headers: Record<string, string>, body?: string | Buffer, timeoutSeconds = 0, tls?: TlsMaterial): Promise<Exchange> {
  if (tls !== undefined && (tls.cert !== undefined || tls.ca !== undefined)) {
    return exchangeTls(method, url, headers, body, timeoutSeconds, tls);
  }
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
  const tls = destination?.tls;
  if (destination?.oauth1 !== undefined && own["authorization"] === undefined) {
    // OAuth 1.0: each request signed (a new nonce for each)
    headers["authorization"] = oauth1Authorization(destination.oauth1, method, url, body, headers["content-type"]);
  }
  let token = oauth === undefined ? undefined : await accessToken(oauth);
  if (token !== undefined) {
    headers["authorization"] = `Bearer ${token.token}`;
  }
  let response = await exchange(method, url, headers, body, timeoutSeconds, tls);
  if (response.status === 401 && oauth !== undefined && token?.reused === true) {
    forgetToken(oauth);
    token = await accessToken(oauth);
    response = await exchange(method, url, { ...headers, authorization: `Bearer ${token.token}` }, body, timeoutSeconds, tls);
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
      // D137: a service of the application stands for the destination
      const local = destinationKeys(name).find((k) => (kernel.localServices as LocalServices | undefined)?.has(k));
      if (local !== undefined) {
        return new abap.types.String().set(`${LOCAL}${local}`);
      }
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
    if (url.startsWith(LOCAL)) {
      // D137: a service of the application, in the process
      const rest = url.slice(LOCAL.length);
      const slash = rest.search(/[/?]/);
      const key = slash < 0 ? rest : rest.slice(0, slash);
      const target = new URL(`http://local${slash < 0 ? "/" : rest.slice(slash)}`);
      const service = (kernel.localServices as LocalServices | undefined)?.get(key);
      if (service === undefined) {
        return raise("CX_WEB_HTTP_CLIENT_ERROR", `${method} ${url}: no service of the application`);
      }
      const answer = await service(method, decodeURIComponent(target.pathname), target.search.replace(/^\?/, ""), headers, typeof body === "string" ? body : body?.toString("utf8"));
      response = { status: answer.status, reason: REASONS[answer.status] ?? "", headers: new Headers(answer.headers), body: Buffer.from(answer.body, "utf8") };
    } else {
    try {
      const destination = name === "" ? undefined : resolveDestination(name);
      response = await exchangeWith(destination, method, url, headers, body, Number(input?.["timeout"]?.get?.() ?? 0));
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause?.message;
      return raise("CX_WEB_HTTP_CLIENT_ERROR", `${method} ${url}: ${cause ?? (error as Error).message}`);
    }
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
