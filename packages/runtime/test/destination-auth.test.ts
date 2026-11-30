/**
 * The authentication methods of the outbound communication users of ABAP Cloud (D119) against a
 * real TLS server: a client certificate for the API, the certificate authority of a destination,
 * an OAuth 2.0 client authenticated by mTLS, by a signed JWT or by nothing, OAuth 1.0. The
 * certificates are made by openssl for the test (a certificate authority, the server, the client).
 */

import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TLSSocket } from "node:tls";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { oauth1Authorization } from "../src/abap/destination-auth.js";
import { clearTokens, exchangeWith, resolveDestination } from "../src/abap/http.js";

const hasOpenssl = ((): boolean => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("OAuth 1.0 signature (RFC 5849)", () => {
  it("signs the reference request of the Twitter documentation", () => {
    const header = oauth1Authorization(
      {
        consumerKey: "xvz1evFS4wEEPTGEFPHBog",
        consumerSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw",
        token: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb",
        tokenSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE",
        signatureMethod: "HMAC-SHA1",
      },
      "POST",
      "https://api.twitter.com/1.1/statuses/update.json?include_entities=true",
      "status=Hello%20Ladies%20%2B%20Gentlemen%2C%20a%20signed%20OAuth%20request%21",
      "application/x-www-form-urlencoded",
      "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg",
      "1318622958",
    );
    expect(header).toBe(
      'OAuth oauth_consumer_key="xvz1evFS4wEEPTGEFPHBog", oauth_nonce="kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", oauth_signature_method="HMAC-SHA1", oauth_timestamp="1318622958", oauth_token="370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", oauth_version="1.0", oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"',
    );
  });

  it("puts the realm first and signs with HMAC-SHA256 without a token", () => {
    const header = oauth1Authorization({ consumerKey: "ck", consumerSecret: "cs", signatureMethod: "HMAC-SHA256", realm: "1234567_SB1" }, "GET", "https://Example.com:443/a?b=1", undefined, undefined, "n", "1");
    expect(header.startsWith('OAuth realm="1234567_SB1", oauth_consumer_key="ck"')).toBe(true);
    expect(header).toContain('oauth_signature_method="HMAC-SHA256"');
    expect(header).not.toContain("oauth_token=");
  });
});

describe.skipIf(!hasOpenssl)("certificates and client authentication (D119)", () => {
  let dir = "";
  let server: Server;
  let base = "";
  const pem: Record<string, string> = {};
  interface Seen {
    url: string;
    authorized: boolean;
    subject: string;
    authorization: string | undefined;
    form: URLSearchParams;
  }
  const seen: Seen[] = [];

  const openssl = (...args: string[]): void => {
    execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
  };

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "rapt-tls-"));
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Open RAP Test CA");
    writeFileSync(path.join(dir, "server.ext"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=localhost");
    openssl("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "server.pem", "-days", "2", "-extfile", "server.ext");
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "client.key", "-out", "client.csr", "-subj", "/CN=rapt-client");
    openssl("x509", "-req", "-in", "client.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "client.pem", "-days", "2");
    for (const name of ["ca.pem", "server.key", "server.pem", "client.key", "client.pem"]) {
      pem[name] = readFileSync(path.join(dir, name), "utf8");
    }
    const clientKey = createPublicKey(pem["client.pem"] ?? "");

    server = createServer({ key: pem["server.key"], cert: pem["server.pem"], ca: pem["ca.pem"], requestCert: true, rejectUnauthorized: false }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        void (async (): Promise<void> => {
          const socket = req.socket as TLSSocket;
          const peer = socket.getPeerCertificate();
          const record: Seen = {
            url: req.url ?? "",
            authorized: socket.authorized,
            subject: String(peer?.subject?.CN ?? ""),
            authorization: req.headers["authorization"],
            form: new URLSearchParams(Buffer.concat(chunks).toString("utf8")),
          };
          seen.push(record);
          const json = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
            res.writeHead(status, { "content-type": "application/json", ...headers });
            res.end(JSON.stringify(body));
          };
          if (req.url === "/redirect") {
            return json(302, {}, { location: "/api?from=redirect" });
          }
          if (req.url === "/elsewhere") {
            return json(302, {}, { location: "https://example.invalid/api" });
          }
          if (req.url === "/token") {
            const assertion = record.form.get("client_assertion");
            if (assertion !== null) {
              try {
                const { payload } = await jwtVerify(assertion, clientKey, { audience: `${base}/token`, issuer: "app" });
                if (payload.sub !== "app" || record.form.get("client_assertion_type") !== "urn:ietf:params:oauth:client-assertion-type:jwt-bearer") {
                  return json(401, { error: "invalid_client" });
                }
              } catch (error) {
                return json(401, { error: "invalid_client", error_description: (error as Error).message });
              }
              return json(200, { access_token: "at-jwt", token_type: "Bearer", expires_in: 300 });
            }
            if (record.authorized && record.subject === "rapt-client" && record.form.get("client_id") === "app") {
              return json(200, { access_token: "at-mtls", token_type: "Bearer", expires_in: 300 });
            }
            if (record.form.get("client_id") === "public-app" && !record.form.has("client_secret")) {
              return json(200, { access_token: "at-public", token_type: "Bearer", expires_in: 300 });
            }
            return json(401, { error: "invalid_client" });
          }
          return json(200, { authorized: record.authorized, subject: record.subject, authorization: record.authorization ?? "" });
        })();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => (server === undefined ? resolve() : server.close(() => resolve())));
    rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    clearTokens();
    seen.length = 0;
  });

  const destination = (env: Record<string, string>): NonNullable<ReturnType<typeof resolveDestination>> => {
    const result = resolveDestination("API", { DESTINATION_API_URL: base, DESTINATION_API_CA: pem["ca.pem"] ?? "", ...env });
    if (result === undefined) {
      throw new Error("no destination");
    }
    return result;
  };
  const answer = async (env: Record<string, string>, url = `${base}/api`): Promise<Record<string, unknown>> => JSON.parse((await exchangeWith(destination(env), "GET", url, {})).body.toString()) as Record<string, unknown>;

  it("reads the PEM variables: the PEM itself (with \\n written as two characters) or a file", () => {
    const inline = (pem["client.pem"] ?? "").replace(/\n/g, "\\n");
    const tls = destination({ DESTINATION_API_CLIENT_CERT: inline, DESTINATION_API_CLIENT_KEY: path.join(dir, "client.key") }).tls;
    expect(tls?.cert).toBe(pem["client.pem"]);
    expect(tls?.key).toBe(pem["client.key"]);
    expect(() => destination({ DESTINATION_API_CLIENT_CERT: pem["client.pem"] ?? "" })).toThrow("DESTINATION_API_CLIENT_CERT and DESTINATION_API_CLIENT_KEY go together");
    expect(() => destination({ DESTINATION_API_CLIENT_CERT: path.join(dir, "missing.pem"), DESTINATION_API_CLIENT_KEY: pem["client.key"] ?? "" })).toThrow("DESTINATION_API_CLIENT_CERT: the file");
    expect(() => destination({ DESTINATION_API_CLIENT_CERT: path.join(dir, "server.ext"), DESTINATION_API_CLIENT_KEY: pem["client.key"] ?? "" })).toThrow("DESTINATION_API_CLIENT_CERT is not PEM");
    expect(() => destination({ DESTINATION_API_CLIENT_CERT: pem["client.pem"] ?? "", DESTINATION_API_CLIENT_KEY: pem["client.pem"] ?? "" })).toThrow("DESTINATION_API_CLIENT_KEY is not a private key");
    expect(() => destination({ DESTINATION_API_TOKEN_URL: `${base}/token`, DESTINATION_API_CLIENT_ID: "app", DESTINATION_API_CLIENT_AUTH: "mtls" })).toThrow("mtls needs DESTINATION_API_CLIENT_CERT");
    expect(() => destination({ DESTINATION_API_TOKEN_URL: `${base}/token`, DESTINATION_API_CLIENT_ID: "app", DESTINATION_API_OAUTH1_CONSUMER_KEY: "ck" })).toThrow("exclude each other");
    expect(() => destination({ DESTINATION_API_OAUTH1_CONSUMER_KEY: "ck", DESTINATION_API_OAUTH1_SIGNATURE_METHOD: "RSA-SHA1" })).toThrow("HMAC-SHA1 or HMAC-SHA256 expected");
  });

  it("trusts the certificate authority of the destination, and refuses the server without it", async () => {
    expect(await answer({})).toMatchObject({ authorized: false, subject: "" });
    // without it: the fetch of Node.js, the reason in the cause (the text of the ABAP exception)
    const error = await exchangeWith(resolveDestination("API", { DESTINATION_API_URL: base }), "GET", `${base}/api`, {}).then(
      () => undefined,
      (e: unknown) => e as { cause?: { message?: string } },
    );
    expect(error?.cause?.message).toMatch(/self[- ]signed|unable to verify|certificate/i);
  });

  it("shows the client certificate to the API (X.509 client certificate of a communication user)", async () => {
    expect(await answer({ DESTINATION_API_CLIENT_CERT: pem["client.pem"] ?? "", DESTINATION_API_CLIENT_KEY: pem["client.key"] ?? "" })).toMatchObject({ authorized: true, subject: "rapt-client" });
  });

  it("follows a redirect on the same origin only", async () => {
    const env = { DESTINATION_API_CLIENT_CERT: pem["client.pem"] ?? "", DESTINATION_API_CLIENT_KEY: pem["client.key"] ?? "" };
    expect(await answer(env, `${base}/redirect`)).toMatchObject({ authorized: true });
    expect(seen.map((s) => s.url)).toEqual(["/redirect", "/api?from=redirect"]);
    const response = await exchangeWith(destination(env), "GET", `${base}/elsewhere`, {});
    expect(response.status).toBe(302);
  });

  it("authenticates the OAuth client with its certificate at the token endpoint (mtls), the API with the token only", async () => {
    const body = await answer({
      DESTINATION_API_TOKEN_URL: `${base}/token`,
      DESTINATION_API_CLIENT_ID: "app",
      DESTINATION_API_CLIENT_AUTH: "mtls",
      DESTINATION_API_CLIENT_CERT: pem["client.pem"] ?? "",
      DESTINATION_API_CLIENT_KEY: pem["client.key"] ?? "",
    });
    expect(body).toMatchObject({ authorized: false, authorization: "Bearer at-mtls" });
    expect(seen[0]?.authorized).toBe(true);
    expect(Object.fromEntries(seen[0]?.form ?? [])).toEqual({ grant_type: "client_credentials", client_id: "app" });
  });

  it("authenticates the OAuth client with a JWT signed by its key, the thumbprints of its certificate in the header (jwt)", async () => {
    const body = await answer({
      DESTINATION_API_TOKEN_URL: `${base}/token`,
      DESTINATION_API_CLIENT_ID: "app",
      DESTINATION_API_CLIENT_AUTH: "jwt",
      DESTINATION_API_CLIENT_CERT: pem["client.pem"] ?? "",
      DESTINATION_API_CLIENT_KEY: pem["client.key"] ?? "",
    });
    expect(body).toMatchObject({ authorization: "Bearer at-jwt" });
    const assertion = seen[0]?.form.get("client_assertion") ?? "";
    const raw = new X509Certificate(pem["client.pem"] ?? "").raw;
    expect(decodeProtectedHeader(assertion)).toEqual({
      alg: "RS256",
      typ: "JWT",
      x5t: createHash("sha1").update(raw).digest("base64url"),
      "x5t#S256": createHash("sha256").update(raw).digest("base64url"),
    });
    expect(seen[0]?.form.get("client_secret")).toBeNull();
  });

  it("signs the client assertion with an EC key and its kid, without a certificate", async () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const oauth = destination({
      DESTINATION_API_TOKEN_URL: `${base}/token`,
      DESTINATION_API_CLIENT_ID: "app",
      DESTINATION_API_CLIENT_AUTH: "jwt",
      DESTINATION_API_CLIENT_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      DESTINATION_API_CLIENT_KEY_ID: "key-1",
    });
    // the server only knows the RSA certificate: the assertion is refused, its header is the one expected
    await expect(exchangeWith(oauth, "GET", `${base}/api`, {})).rejects.toThrow("401 invalid_client");
    expect(decodeProtectedHeader(seen[0]?.form.get("client_assertion") ?? "")).toEqual({ alg: "ES256", typ: "JWT", kid: "key-1" });
  });

  it("sends only the client ID of a public client (none)", async () => {
    expect(await answer({ DESTINATION_API_TOKEN_URL: `${base}/token`, DESTINATION_API_CLIENT_ID: "public-app", DESTINATION_API_CLIENT_AUTH: "none" })).toMatchObject({ authorization: "Bearer at-public" });
    expect(Object.fromEntries(seen[0]?.form ?? [])).toEqual({ grant_type: "client_credentials", client_id: "public-app" });
  });

  it("signs each request with OAuth 1.0, the query in the signature", async () => {
    const env = { DESTINATION_API_OAUTH1_CONSUMER_KEY: "ck", DESTINATION_API_OAUTH1_CONSUMER_SECRET: "cs", DESTINATION_API_OAUTH1_TOKEN: "tk", DESTINATION_API_OAUTH1_TOKEN_SECRET: "ts", DESTINATION_API_OAUTH1_REALM: "R" };
    const sent = String((await answer(env, `${base}/api?q=1`))["authorization"]);
    const field = (name: string): string => decodeURIComponent(new RegExp(`${name}="([^"]*)"`).exec(sent)?.[1] ?? "");
    const expected = oauth1Authorization({ consumerKey: "ck", consumerSecret: "cs", token: "tk", tokenSecret: "ts", signatureMethod: "HMAC-SHA1", realm: "R" }, "GET", `${base}/api?q=1`, undefined, undefined, field("oauth_nonce"), field("oauth_timestamp"));
    expect(sent).toBe(expected);
    // a new nonce for each request
    await answer(env, `${base}/api?q=1`);
    expect(seen[1]?.authorization).not.toBe(sent);
  });
});
