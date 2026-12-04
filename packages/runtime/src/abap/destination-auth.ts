/**
 * The authentication methods of the outbound communication users of ABAP Cloud beyond basic and
 * OAuth 2.0 client credentials with a secret (D124):
 *
 * - X.509 client certificate (mTLS) for the API, and a certificate authority of its own for the
 *   server of a destination: `node:https` (the `fetch` of Node.js takes no client certificate);
 * - client authentication of an OAuth 2.0 client by mTLS (RFC 8705) or by a JWT signed with its
 *   private key (RFC 7523, `private_key_jwt`), with the thumbprints of its certificate;
 * - OAuth 1.0 (RFC 5849): HMAC-SHA1 or HMAC-SHA256 signature of each request.
 */

import { createHash, createHmac, createPrivateKey, randomBytes, randomUUID, X509Certificate, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { rootCertificates } from "node:tls";
import { SignJWT } from "jose";

/** Certificates and key of a destination, PEM. */
export interface TlsMaterial {
  /** The client certificate (and its chain). */
  cert?: string;
  /** Its private key. */
  key?: string;
  passphrase?: string;
  /** Certificate authorities trusted for the server, besides the ones of Node.js. */
  ca?: string;
}

export interface OAuth1Config {
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
  signatureMethod: "HMAC-SHA1" | "HMAC-SHA256";
  realm?: string;
}

/** A PEM variable: the PEM itself (`\n` written as two characters allowed) or the path of a file. */
export function pemOf(variable: string, value: string): string {
  let text: string;
  if (value.includes("-----BEGIN")) {
    text = value.replace(/\\n/g, "\n");
  } else {
    try {
      text = readFileSync(value, "utf8");
    } catch (error) {
      throw new Error(`${variable}: the file ${value} cannot be read (${(error as Error).message})`);
    }
  }
  if (!text.includes("-----BEGIN")) {
    throw new Error(`${variable} is not PEM (-----BEGIN …)`);
  }
  return text;
}

export function privateKeyOf(variable: string, tls: TlsMaterial): KeyObject {
  try {
    return createPrivateKey(tls.passphrase === undefined ? tls.key ?? "" : { key: tls.key ?? "", passphrase: tls.passphrase });
  } catch (error) {
    throw new Error(`${variable} is not a private key that can be read: ${(error as Error).message}`);
  }
}

export function certificateOf(variable: string, pem: string): X509Certificate {
  const first = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(pem)?.[0];
  try {
    return new X509Certificate(first ?? pem);
  } catch (error) {
    throw new Error(`${variable} is not an X.509 certificate: ${(error as Error).message}`);
  }
}

// ------------------------------------------------------------------------------- HTTPS with TLS

export interface TlsExchange {
  status: number;
  reason: string;
  headers: Headers;
  body: Buffer;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * One request with the certificates of a destination. Redirects are followed on the same origin
 * only: the client certificate is not shown to another server.
 */
export function exchangeTls(method: string, url: string, headers: Record<string, string>, body: string | Buffer | undefined, timeoutSeconds: number, tls: TlsMaterial, redirects = 0): Promise<TlsExchange> {
  const target = new URL(url);
  if (target.protocol !== "https:") {
    return Promise.reject(new Error(`${url}: a client certificate or a certificate authority needs an https URL`));
  }
  const payload = body === undefined || method === "GET" || method === "HEAD" ? undefined : typeof body === "string" ? Buffer.from(body, "utf8") : body;
  return new Promise<TlsExchange>((resolve, reject) => {
    const request = httpsRequest(
      target,
      {
        method,
        headers: { ...headers, ...(payload === undefined ? {} : { "content-length": String(payload.length) }) },
        ...(tls.cert === undefined ? {} : { cert: tls.cert }),
        ...(tls.key === undefined ? {} : { key: tls.key }),
        ...(tls.passphrase === undefined ? {} : { passphrase: tls.passphrase }),
        // the authorities of Node.js and the ones of the destination (`ca` alone would replace them)
        ...(tls.ca === undefined ? {} : { ca: [...rootCertificates, tls.ca] }),
        timeout: (timeoutSeconds > 0 ? timeoutSeconds : 60) * 1000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          const location = response.headers.location;
          if (REDIRECTS.has(status) && location !== undefined && redirects < 5) {
            const next = new URL(location, target);
            if (next.origin === target.origin) {
              const again = status === 303 || ((status === 301 || status === 302) && method === "POST") ? "GET" : method;
              resolve(exchangeTls(again, next.toString(), headers, again === "GET" ? undefined : body, timeoutSeconds, tls, redirects + 1));
              return;
            }
          }
          const result = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            for (const one of Array.isArray(value) ? value : value === undefined ? [] : [String(value)]) {
              result.append(name, one);
            }
          }
          resolve({ status, reason: response.statusMessage ?? "", headers: result, body: Buffer.concat(chunks) });
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error(`no answer within ${timeoutSeconds > 0 ? timeoutSeconds : 60} seconds`)));
    request.on("error", (error) => reject(Object.assign(new Error(error.message), { cause: error })));
    if (payload !== undefined) {
      request.write(payload);
    }
    request.end();
  });
}

// ------------------------------------------------------------------- JWT client assertion (RFC 7523)

const base64url = (data: Buffer): string => data.toString("base64url");

function algorithmOf(key: KeyObject): string {
  if (key.asymmetricKeyType === "rsa") {
    return "RS256";
  }
  if (key.asymmetricKeyType === "ec") {
    const curve = key.asymmetricKeyDetails?.namedCurve;
    const alg = curve === "prime256v1" ? "ES256" : curve === "secp384r1" ? "ES384" : curve === "secp521r1" ? "ES512" : undefined;
    if (alg !== undefined) {
      return alg;
    }
  }
  if (key.asymmetricKeyType === "ed25519") {
    return "EdDSA";
  }
  throw new Error(`a ${key.asymmetricKeyType ?? "symmetric"} key cannot sign a client assertion: RSA, EC (P-256, P-384, P-521) or Ed25519 expected`);
}

/**
 * The client assertion of an OAuth client (`private_key_jwt`): issuer and subject the client ID,
 * audience the token endpoint, 5 minutes; the thumbprints of the certificate in the header (`x5t`,
 * the SHA-1 Microsoft Entra ID reads, and `x5t#S256`), or `kid`.
 */
export async function clientAssertion(clientId: string, audience: string, key: KeyObject, certificate?: X509Certificate, keyId?: string): Promise<string> {
  const header: Record<string, string> = { alg: algorithmOf(key), typ: "JWT" };
  if (certificate !== undefined) {
    header["x5t"] = base64url(createHash("sha1").update(certificate.raw).digest());
    header["x5t#S256"] = base64url(createHash("sha256").update(certificate.raw).digest());
  }
  if (keyId !== undefined) {
    header["kid"] = keyId;
  }
  return new SignJWT({})
    .setProtectedHeader(header as unknown as Parameters<SignJWT["setProtectedHeader"]>[0])
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}

// --------------------------------------------------------------------------------- OAuth 1.0

/** Percent-encoding of RFC 3986 (section 3.6 of RFC 5849): `!'()*` encoded too. */
function encode(text: string): string {
  return encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * The `Authorization` header of an OAuth 1.0 request (RFC 5849, section 3): the parameters of the
 * query, of a form body and of the protocol, normalized and signed with the consumer secret and the
 * token secret.
 */
export function oauth1Authorization(
  config: OAuth1Config,
  method: string,
  url: string,
  body: string | Buffer | undefined,
  contentType: string | undefined,
  nonce = randomBytes(16).toString("hex"),
  timestamp = String(Math.floor(Date.now() / 1000)),
): string {
  const target = new URL(url);
  const params: Array<[string, string]> = [];
  target.searchParams.forEach((value, name) => params.push([name, value]));
  if (body !== undefined && (contentType ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    new URLSearchParams(body.toString()).forEach((value, name) => params.push([name, value]));
  }
  const protocol: Array<[string, string]> = [
    ["oauth_consumer_key", config.consumerKey],
    ["oauth_nonce", nonce],
    ["oauth_signature_method", config.signatureMethod],
    ["oauth_timestamp", timestamp],
    ...(config.token === undefined ? [] : ([["oauth_token", config.token]] as Array<[string, string]>)),
    ["oauth_version", "1.0"],
  ];
  const normalized = [...params, ...protocol]
    .map(([name, value]): [string, string] => [encode(name), encode(value)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  // scheme and host in lower case, the default port left out (URL does both)
  const baseUri = `${target.protocol}//${target.host}${target.pathname}`;
  const base = `${method.toUpperCase()}&${encode(baseUri)}&${encode(normalized)}`;
  const signingKey = `${encode(config.consumerSecret)}&${encode(config.tokenSecret ?? "")}`;
  const signature = createHmac(config.signatureMethod === "HMAC-SHA256" ? "sha256" : "sha1", signingKey).update(base).digest("base64");
  const fields = [...protocol, ["oauth_signature", signature] as [string, string]].map(([name, value]) => `${encode(name)}="${encode(value)}"`);
  return `OAuth ${config.realm === undefined ? "" : `realm="${encode(config.realm)}", `}${fields.join(", ")}`;
}
