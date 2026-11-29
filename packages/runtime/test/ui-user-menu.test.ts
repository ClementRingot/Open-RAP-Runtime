/**
 * The user menu of a standalone application with browser sessions (browser, D115): after the
 * login at the OIDC provider, the shell bar shows the avatar of the user; its menu gives the
 * name, the identifier, the ABAP name, the roles and Sign Out, which logs out at the provider.
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, ROWS, type Browser } from "./browser.js";
import { generatedFixture, writableApp, type TestApp } from "./helpers.js";

const browserType = chromium();
const RUNTIME_DIR = fileURLToPath(new URL("..", import.meta.url));

let provider: FastifyInstance;
let t: TestApp;
let browser: Browser;
let base: string;
let issuer: string;

/** A free port: the application must know its own URL (redirect URI) before it listens. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

beforeAll(async () => {
  if (browserType === undefined) return;
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map<string, { nonce: string; challenge: string }>();
  provider = Fastify();
  provider.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_r, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));
  provider.get("/.well-known/openid-configuration", async () => ({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    end_session_endpoint: `${issuer}/logout`,
  }));
  provider.get("/jwks", async () => ({ keys: [jwk] }));
  // signs Alice in at once
  provider.get("/authorize", async (request, reply) => {
    const q = request.query as Record<string, string>;
    const code = randomBytes(12).toString("hex");
    codes.set(code, { nonce: q["nonce"] ?? "", challenge: q["code_challenge"] ?? "" });
    return reply.redirect(`${q["redirect_uri"]}?code=${code}&state=${encodeURIComponent(q["state"] ?? "")}`);
  });
  provider.post("/token", async (request, reply) => {
    const body = request.body as Record<string, string>;
    const pending = codes.get(body["code"] ?? "");
    if (pending === undefined || createHash("sha256").update(body["code_verifier"] ?? "").digest("base64url") !== pending.challenge) {
      return reply.status(400).send({ error: "invalid_grant" });
    }
    const sign = (claims: Record<string, unknown>, audience: string) =>
      new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(issuer).setAudience(audience).setSubject("u-1").setIssuedAt().setExpirationTime("1h").sign(privateKey);
    return {
      token_type: "Bearer",
      id_token: await sign({ nonce: pending.nonce, preferred_username: "alice.example@corp.test", name: "Alice Example" }, "rapt-app"),
      access_token: await sign({ preferred_username: "alice.example@corp.test", realm_access: { roles: ["travel_viewer"] } }, "account"),
    };
  });
  provider.get("/logout", async (_request, reply) => reply.type("text/html").send("<p id='loggedOut'>Signed out</p>"));
  await provider.listen({ port: 0, host: "127.0.0.1" });
  issuer = `http://127.0.0.1:${(provider.server.address() as { port: number }).port}`;

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const fixture = generatedFixture();
  t = await writableApp(fixture, {
    ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: RUNTIME_DIR },
    auth: { mode: "oidc", issuer, session: { clientId: "rapt-app", clientSecret: "s3cret", baseUrl: `${base}/`, secret: "a-session-secret-of-at-least-32-chars" } },
  });
  await t.app.listen({ port, host: "127.0.0.1" });
  browser = await browserType.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await t?.close();
  await provider?.close();
});

const SHELL = "#container-rapt---appView--";

describe.skipIf(browserType === undefined)("the user menu of a standalone application (D115)", () => {
  it("shows the avatar of the signed-in user, their names and roles, and signs out", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/`);
    await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
    await page.locator(`${SHELL}avatar`).waitFor({ timeout: 30_000 });
    expect((await page.locator(`${SHELL}avatar`).textContent())?.trim()).toBe("AE");
    await page.locator(`${SHELL}avatar`).click();
    await page.locator(`${SHELL}logout`).waitFor({ timeout: 30_000 });
    expect(await page.locator(`${SHELL}userId`).textContent()).toBe("alice.example@corp.test");
    // longer than 12 characters: a generated ABAP name (D114)
    expect(await page.locator(`${SHELL}userAbapName`).textContent()).toMatch(/^User name: CB\d{10}$/);
    expect(await page.locator(`${SHELL}userRoles`).textContent()).toBe("Roles: travel_viewer");
    await page.locator(`${SHELL}logout`).click();
    await page.locator("#loggedOut").waitFor({ timeout: 30_000 });
  }, 120_000);
});
