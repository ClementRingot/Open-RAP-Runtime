/**
 * The kernel side of the API consumption (D31) without ABAP: destinations of the environment,
 * request URLs, $metadata documents of OData V2 and V4.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessToken, clearTokens, destinationKeys, exchangeWith, openRefreshToken, requestUrl, resolveDestination, sealRefreshToken, setRefreshTokenStore, type OAuthClient } from "../src/abap/http.js";
import { parseMetadata } from "../src/abap/odata-client.js";

describe("destinations", () => {
  it("names the environment variables of a destination", () => {
    expect(destinationKeys("RATINGS")).toEqual(["RATINGS"]);
    expect(destinationKeys("my-api.v2")).toEqual(["MY_API_V2", "MY_API"]);
    // a communication arrangement: the service ID first, then the scenario
    expect(destinationKeys("ZRT_TRAVEL_REMOTE.ZRT_TRAVEL_REMOTE_REST")).toEqual(["ZRT_TRAVEL_REMOTE_ZRT_TRAVEL_REMOTE_REST", "ZRT_TRAVEL_REMOTE"]);
  });

  it("reads the URL and the credentials of a destination", () => {
    const env = {
      DESTINATION_RATINGS_URL: "https://ratings.example.com",
      DESTINATION_RATINGS_USER: "rater",
      DESTINATION_RATINGS_PASSWORD: "s3cret",
      DESTINATION_API_URL: "https://api.example.com/v1",
      DESTINATION_API_TOKEN: "t-1",
      DESTINATION_API_HEADERS: '{"X-Api-Key":"k-1","APIKey":42}',
    };
    expect(resolveDestination("ratings", env)).toEqual({ url: "https://ratings.example.com", headers: { authorization: `Basic ${Buffer.from("rater:s3cret").toString("base64")}` } });
    expect(resolveDestination("API", env)).toEqual({ url: "https://api.example.com/v1", headers: { authorization: "Bearer t-1", "x-api-key": "k-1", apikey: "42" } });
    expect(resolveDestination("MISSING", env)).toBeUndefined();
  });

  it("takes the destination of the service of a communication arrangement before the one of its scenario", () => {
    const env = { DESTINATION_SCENARIO_URL: "https://scenario.example.com", DESTINATION_SCENARIO_SERVICE_URL: "https://service.example.com" };
    expect(resolveDestination("SCENARIO.SERVICE", env)?.url).toBe("https://service.example.com");
    expect(resolveDestination("SCENARIO.OTHER", env)?.url).toBe("https://scenario.example.com");
  });
});

describe("OAuth 2.0 client credentials (D122)", () => {
  interface TokenRequest {
    headers: Record<string, string | string[] | undefined>;
    form: URLSearchParams;
  }
  let server: Server;
  let base = "";
  const requests: TokenRequest[] = [];
  let answer: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        if (req.url === "/token") {
          requests.push({ headers: req.headers, form: new URLSearchParams(Buffer.concat(chunks).toString("utf8")) });
          res.writeHead(answer.status, { "content-type": "application/json" });
          res.end(JSON.stringify({ ...answer.body, access_token: answer.body["access_token"] ?? `at-${requests.length}` }));
          return;
        }
        res.writeHead(req.headers["authorization"] === "Bearer at-1" ? 200 : 401);
        res.end(String(req.headers["authorization"]));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    clearTokens();
    requests.length = 0;
    answer = { status: 200, body: { token_type: "Bearer", expires_in: 3600 } };
    vi.useRealTimers();
  });

  const client = (extra: Partial<OAuthClient> = {}): OAuthClient => ({ tokenUrl: `${base}/token`, clientId: "app", clientSecret: "s3cret", clientAuth: "basic", params: {}, ...extra });

  it("reads the OAuth client of a destination", () => {
    const env = {
      DESTINATION_ENERGY_URL: "https://api.example.com",
      DESTINATION_ENERGY_TOKEN_URL: "https://auth.example.com/oauth/token",
      DESTINATION_ENERGY_CLIENT_ID: "app",
      DESTINATION_ENERGY_CLIENT_SECRET: "s3cret",
      DESTINATION_ENERGY_CLIENT_AUTH: "POST",
      DESTINATION_ENERGY_SCOPE: "read write",
      DESTINATION_ENERGY_TOKEN_PARAMS: '{"audience":"https://api.example.com"}',
    };
    expect(resolveDestination("ENERGY", env)).toEqual({
      url: "https://api.example.com",
      headers: {},
      oauth: { tokenUrl: "https://auth.example.com/oauth/token", clientId: "app", clientSecret: "s3cret", clientAuth: "post", scope: "read write", params: { audience: "https://api.example.com" } },
    });
    expect(resolveDestination("ENERGY", { ...env, DESTINATION_ENERGY_CLIENT_AUTH: "" })?.oauth?.clientAuth).toBe("basic");
    expect(() => resolveDestination("ENERGY", { ...env, DESTINATION_ENERGY_CLIENT_ID: "" })).toThrow("DESTINATION_ENERGY_TOKEN_URL is set without DESTINATION_ENERGY_CLIENT_ID");
    expect(() => resolveDestination("ENERGY", { ...env, DESTINATION_ENERGY_CLIENT_AUTH: "saml" })).toThrow("DESTINATION_ENERGY_CLIENT_AUTH is saml: basic, post, none, mtls, jwt expected");
    expect(() => resolveDestination("ENERGY", { ...env, DESTINATION_ENERGY_CLIENT_AUTH: "jwt" })).toThrow("DESTINATION_ENERGY_CLIENT_AUTH jwt needs DESTINATION_ENERGY_CLIENT_KEY");
    expect(() => resolveDestination("ENERGY", { ...env, DESTINATION_ENERGY_TOKEN_PARAMS: "[1]" })).toThrow("DESTINATION_ENERGY_TOKEN_PARAMS is not a JSON object");
  });

  it("authenticates the client with HTTP basic, form-encoded (client_secret_basic)", async () => {
    expect(await accessToken(client({ clientId: "sb-app!b1|x", scope: "read" }))).toEqual({ token: "at-1", reused: false });
    const [request] = requests;
    expect(request?.headers["authorization"]).toBe(`Basic ${Buffer.from("sb-app%21b1%7Cx:s3cret").toString("base64")}`);
    expect(Object.fromEntries(request?.form ?? [])).toEqual({ grant_type: "client_credentials", scope: "read" });
  });

  it("authenticates the client in the body (client_secret_post), with the further parameters", async () => {
    await accessToken(client({ clientAuth: "post", params: { audience: "https://api.example.com", resource: "urn:energy" } }));
    const [request] = requests;
    expect(request?.headers["authorization"]).toBeUndefined();
    expect(Object.fromEntries(request?.form ?? [])).toEqual({ grant_type: "client_credentials", audience: "https://api.example.com", resource: "urn:energy", client_id: "app", client_secret: "s3cret" });
  });

  it("keeps the token until a little before the end of its lifetime, one request for concurrent calls", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const tokens = await Promise.all([accessToken(client()), accessToken(client()), accessToken(client())]);
    expect(tokens.map((t) => t.token)).toEqual(["at-1", "at-1", "at-1"]);
    expect(requests).toHaveLength(1);
    vi.advanceTimersByTime(3560 * 1000);
    expect(await accessToken(client())).toEqual({ token: "at-1", reused: true });
    vi.advanceTimersByTime(20 * 1000); // 30 seconds before the end of its lifetime
    expect(await accessToken(client())).toEqual({ token: "at-2", reused: false });
    expect(requests).toHaveLength(2);
  });

  it("reports the error of the authorization server, and asks again on the next call", async () => {
    answer = { status: 401, body: { error: "invalid_client", error_description: "Bad credentials" } };
    await expect(accessToken(client())).rejects.toThrow(`the token request to ${base}/token failed: 401 invalid_client: Bad credentials`);
    answer = { status: 200, body: { token_type: "mac" } };
    await expect(accessToken(client())).rejects.toThrow("token type mac, only bearer tokens are supported");
    answer = { status: 200, body: {} };
    expect((await accessToken(client())).token).toBe("at-3");
  });

  it("sends the token, keeps an authorization of the request, tries once more with a new token after a 401", async () => {
    const destination = { url: base, headers: { "x-api-key": "k" }, oauth: client() };
    let response = await exchangeWith(destination, "GET", `${base}/api`, {});
    expect(response.body.toString()).toBe("Bearer at-1");
    response = await exchangeWith(destination, "GET", `${base}/api`, { authorization: "Bearer own" });
    expect(response.status).toBe(401);
    expect(requests).toHaveLength(1);
    // a token of the cache refused: forgotten, a new one (refused too here: no third try)
    clearTokens();
    answer = { status: 200, body: { access_token: "stale" } };
    await accessToken(client());
    answer = { status: 200, body: {} };
    response = await exchangeWith(destination, "GET", `${base}/api`, {});
    expect(response.status).toBe(401);
    expect(response.body.toString()).toBe("Bearer at-3");
    expect(requests).toHaveLength(3);
  });
});

describe("OAuth 2.0 refresh tokens (D123)", () => {
  let server: Server;
  let base = "";
  const forms: URLSearchParams[] = [];
  const authorizations: Array<string | undefined> = [];
  /** The provider: the valid refresh token, replaced at each use when `rotate`. */
  let valid = "rt-1";
  let rotate = true;
  let issued = 0;
  /** The store of the kernel (the database), here a map. */
  const kept = new Map<string, string>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        forms.push(form);
        authorizations.push(req.headers["authorization"]);
        res.writeHead(form.get("refresh_token") === valid ? 200 : 400, { "content-type": "application/json" });
        if (form.get("refresh_token") !== valid) {
          res.end(JSON.stringify({ error: "invalid_grant" }));
          return;
        }
        issued++;
        if (rotate) {
          valid = `rt-${issued + 1}`;
        }
        res.end(JSON.stringify({ access_token: `at-${issued}`, token_type: "Bearer", expires_in: 300, ...(rotate ? { refresh_token: valid } : {}) }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    setRefreshTokenStore({
      load: async (destination, initial) => kept.get(`${destination} ${initial}`),
      save: async (destination, initial, token) => void kept.set(`${destination} ${initial}`, token),
    });
  });

  afterAll(async () => {
    setRefreshTokenStore(undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    clearTokens();
    forms.length = 0;
    authorizations.length = 0;
    kept.clear();
    valid = "rt-1";
    rotate = true;
    issued = 0;
  });

  /** The refresh tokens of the store, decrypted with the refresh token of the environment rt-1. */
  const plain = (): string[] =>
    [...kept.entries()].map(([row, sealed]) => {
      const [destination = "", initial = ""] = row.split(" ");
      return openRefreshToken("rt-1", destination, initial, sealed);
    });

  const client = (extra: Partial<OAuthClient> = {}): OAuthClient => ({ tokenUrl: `${base}/token`, clientId: "app", clientSecret: "s3cret", clientAuth: "basic", params: {}, refreshToken: "rt-1", destination: "ENERGY", ...extra });

  it("reads the refresh token of a destination", () => {
    const env = { DESTINATION_ENERGY_URL: "https://api.example.com", DESTINATION_ENERGY_TOKEN_URL: "https://auth.example.com/token", DESTINATION_ENERGY_CLIENT_ID: "app", DESTINATION_ENERGY_REFRESH_TOKEN: "rt-1" };
    expect(resolveDestination("energy", env)?.oauth).toEqual({ tokenUrl: "https://auth.example.com/token", clientId: "app", clientSecret: "", clientAuth: "basic", params: {}, refreshToken: "rt-1", destination: "ENERGY" });
  });

  it("uses the refresh token grant, then the refresh token the provider gave in its place, kept by the store", async () => {
    expect((await accessToken(client({ scope: "meter.read" }))).token).toBe("at-1");
    expect(Object.fromEntries(forms[0] ?? [])).toEqual({ grant_type: "refresh_token", refresh_token: "rt-1", scope: "meter.read" });
    expect(authorizations[0]).toBe(`Basic ${Buffer.from("app:s3cret").toString("base64")}`);
    expect(plain()).toEqual(["rt-2"]);
    clearTokens(); // a restart: the store gives rt-2
    expect((await accessToken(client({ scope: "meter.read" }))).token).toBe("at-2");
    expect(forms[1]?.get("refresh_token")).toBe("rt-2");
    expect(plain()).toEqual(["rt-3"]);
  });

  it("sends only the client ID of a public client (no secret)", async () => {
    rotate = false;
    await accessToken(client({ clientSecret: "" }));
    expect(authorizations[0]).toBeUndefined();
    expect(Object.fromEntries(forms[0] ?? [])).toEqual({ grant_type: "refresh_token", refresh_token: "rt-1", client_id: "app" });
    expect(kept.size).toBe(0);
  });

  it("takes the refresh token another instance kept when the provider refuses its own", async () => {
    await accessToken(client());
    // another instance used rt-2: the provider gave rt-3, that instance kept it
    valid = "rt-3";
    const [row = ""] = [...kept.keys()];
    kept.set(row, sealRefreshToken("rt-1", "ENERGY", row.split(" ")[1] ?? "", "rt-3"));
    issued = 2;
    const other = client({ scope: "x" }); // another access token, the same refresh token
    expect((await accessToken(other)).token).toBe("at-3");
    expect(forms.map((f) => f.get("refresh_token"))).toEqual(["rt-1", "rt-2", "rt-3"]);
    expect(plain()).toEqual(["rt-4"]);
  });

  it("keeps the refresh tokens encrypted, bound to their destination and the refresh token of the environment", async () => {
    await accessToken(client());
    const [[row = "", sealed = ""] = []] = [...kept.entries()];
    expect(sealed).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain("rt-2");
    const [destination = "", initial = ""] = row.split(" ");
    expect(openRefreshToken("rt-1", destination, initial, sealed)).toBe("rt-2");
    // a random IV: two seals of one token differ
    expect(sealRefreshToken("rt-1", destination, initial, "rt-2")).not.toBe(sealRefreshToken("rt-1", destination, initial, "rt-2"));
    // another refresh token of the environment, another destination or a changed value: refused
    expect(() => openRefreshToken("rt-other", destination, initial, sealed)).toThrow();
    expect(() => openRefreshToken("rt-1", "OTHER", initial, sealed)).toThrow();
    // flip one bit of the authentication tag: replacing its last characters can leave it as it was
    const parts = sealed.split(".");
    const tag = Buffer.from(parts[3] ?? "", "base64url");
    tag[0] = (tag[0] ?? 0) ^ 1;
    const tampered = [...parts.slice(0, 3), tag.toString("base64url")].join(".");
    expect(tampered).not.toBe(sealed);
    expect(() => openRefreshToken("rt-1", destination, initial, tampered)).toThrow();
    expect(() => openRefreshToken("rt-1", destination, initial, "rt-2")).toThrow("not an encrypted refresh token");
  });

  it("uses the refresh token of the environment when the one kept cannot be decrypted", async () => {
    rotate = false;
    await accessToken(client());
    // kept in clear text (an earlier version), then a restart
    kept.set(`ENERGY ${[...kept.keys()][0]?.split(" ")[1] ?? ""}`, "rt-2");
    clearTokens();
    expect((await accessToken(client())).token).toBe("at-2");
    expect(forms.map((f) => f.get("refresh_token"))).toEqual(["rt-1", "rt-1"]);
  });

  it("starts again from a new refresh token of the environment (a new consent)", async () => {
    await accessToken(client());
    expect(plain()).toEqual(["rt-2"]);
    valid = "rt-new";
    expect((await accessToken(client({ refreshToken: "rt-new" }))).token).toBe("at-2");
    expect(forms[1]?.get("refresh_token")).toBe("rt-new");
  });
});

describe("request URLs", () => {
  it("adds the path and the query to the destination", () => {
    expect(requestUrl("https://h.example.com/", "/api/x", "")).toBe("https://h.example.com/api/x");
    expect(requestUrl("https://h.example.com/base", "api/x", "?a=1")).toBe("https://h.example.com/base/api/x?a=1");
    expect(requestUrl("https://h.example.com/base?k=v", "", "a=1")).toBe("https://h.example.com/base?k=v&a=1");
    // an absolute URI replaces the destination
    expect(requestUrl("https://h.example.com", "https://other.example.com/y", "")).toBe("https://other.example.com/y");
  });
});

describe("$metadata documents", () => {
  it("reads the entity sets, keys and property types of OData V4 (namespace and alias)", () => {
    const metadata = parseMetadata(`<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="com.example.v0001" Alias="SAP__self" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityType Name="TravelType">
        <Key><PropertyRef Name="TravelUUID"/></Key>
        <Property Name="TravelUUID" Type="Edm.Guid" Nullable="false"/>
        <Property Name="Fee" Type="Edm.Decimal" Precision="16" Scale="2"/>
        <Property Name="ChangedAt" Type="Edm.DateTimeOffset" Precision="7"/>
      </EntityType>
      <EntityContainer Name="Container">
        <EntitySet Name="Travel" EntityType="SAP__self.TravelType"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`);
    expect(metadata.sets.get("Travel")).toEqual({
      name: "TravelType",
      keys: ["TravelUUID"],
      properties: [
        { name: "TravelUUID", type: "Edm.Guid", nullable: false },
        { name: "Fee", type: "Edm.Decimal", nullable: true, scale: 2, precision: 16 },
        { name: "ChangedAt", type: "Edm.DateTimeOffset", nullable: true, precision: 7 },
      ],
    });
  });

  it("reads OData V2 documents with several key properties", () => {
    const metadata = parseMetadata(`<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="1.0" xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">
  <edmx:DataServices m:DataServiceVersion="2.0">
    <Schema Namespace="ZSRV" xmlns="http://schemas.microsoft.com/ado/2008/09/edm">
      <EntityType Name="Item">
        <Key><PropertyRef Name="Order"/><PropertyRef Name="Item"/></Key>
        <Property Name="Order" Type="Edm.String" Nullable="false"/>
        <Property Name="Item" Type="Edm.Int32" Nullable="false"/>
      </EntityType>
      <EntityContainer Name="ZSRV_Entities" m:IsDefaultEntityContainer="true">
        <EntitySet Name="ItemSet" EntityType="ZSRV.Item"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`);
    expect(metadata.sets.get("ItemSet")?.keys).toEqual(["Order", "Item"]);
  });
});
