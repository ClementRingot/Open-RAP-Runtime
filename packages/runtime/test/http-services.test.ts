/**
 * HTTP services (D212): the handler class (IF_HTTP_SERVICE_EXTENSION) answers the requests to
 * `/sap/bc/http/sap/<name>` with what it reads of them, commits as often as it wants; the callers
 * sign in as a user, or as a communication user with HTTP basic authentication; a public service
 * (enhanced mode) runs as its technical user, for a limited number of requests and a limited body.
 */

import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Model } from "@open-rap/model";
import { CommunicationUsers } from "../src/auth/communication-users.js";
import { signSession } from "../src/auth/session.js";
import { RequestLimit } from "../src/http-services.js";
import { createApp } from "../src/app.js";
import { createLaunchpad } from "../src/launchpad/server.js";
import { generatedVariant, T1, testLaunchpad, variantChanges, writableApp, type GeneratedFixture, type TestApp } from "./helpers.js";

const HOOK = "/sap/bc/http/sap/zrt_travel_hook";
const PASSWORD = "a-long-random-password-of-a-partner";
const SECRET = "a-secret-shared-by-the-launchpad-and-its-apps";
const UUID = T1.replaceAll("-", "").toUpperCase();

/** A handler through its superclass, which writes tables with ABAP SQL and ends its LUWs with COMMIT WORK. */
const DIRECT_BASE = `CLASS zcl_rt_direct_base DEFINITION PUBLIC ABSTRACT CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_http_service_extension.
  PROTECTED SECTION.
    METHODS write IMPORTING text TYPE string.
ENDCLASS.

CLASS zcl_rt_direct_base IMPLEMENTATION.
  METHOD if_http_service_extension~handle_request.
    CASE request->get_header_field( '~path_info' ).
      WHEN '/implicit'.
        write( 'Implicit' ).
      WHEN '/work'.
        write( 'Committed' ).
        COMMIT WORK.
        write( 'Rolled back' ).
        ROLLBACK WORK.
      WHEN '/both'.
        write( 'Direct' ).
        MODIFY ENTITIES OF zrt_r_travel ENTITY Travel
          UPDATE FIELDS ( EndDate ) WITH VALUE #( ( TravelUUID = '${T1.replaceAll("-", "").toUpperCase()}' EndDate = '20260620' ) ).
        COMMIT WORK.
      WHEN '/refused'.
        MODIFY ENTITIES OF zrt_r_travel ENTITY Travel
          UPDATE FIELDS ( EndDate ) WITH VALUE #( ( TravelUUID = '${T1.replaceAll("-", "").toUpperCase()}' EndDate = '20200101' ) ).
        COMMIT ENTITIES.
        DATA(commits) = |{ sy-subrc }|.
        COMMIT ENTITIES.
        commits = |{ commits }{ sy-subrc }|.
        ROLLBACK ENTITIES.
        COMMIT ENTITIES.
        response->set_header_field( i_name = 'X-Commits' i_value = |{ commits }{ sy-subrc }| ).
      WHEN '/signed'.
        " the check of the guide, on the bytes received
        DATA(key) = 'secret of the provider'.
        cl_abap_hmac=>calculate_hmac_for_raw(
          EXPORTING if_algorithm     = 'SHA256'
                    if_key           = cl_abap_hmac=>string_to_xstring( key )
                    if_data          = request->get_binary( )
          IMPORTING ef_hmacb64string = DATA(signature) ).
        IF signature <> request->get_header_field( 'x-signature' ).
          response->set_status( 401 ).
          RETURN.
        ENDIF.
      WHEN '/block'.
        COMMIT ENTITIES IN SIMULATION MODE.
        COMMIT ENTITIES BEGIN RESPONSE OF zrt_r_travel FAILED DATA(failed).
        response->set_header_field( i_name = 'x-begin' i_value = |{ sy-subrc }| ).
        COMMIT ENTITIES END.
        write( 'After the block' ).
    ENDCASE.
    response->set_status( 204 ).
  ENDMETHOD.

  METHOD write.
    UPDATE zrt_travel SET description = @text WHERE travel_id = '00000001'.
  ENDMETHOD.
ENDCLASS.
`;
const DIRECT = `CLASS zcl_rt_direct DEFINITION PUBLIC INHERITING FROM zcl_rt_direct_base CREATE PUBLIC.
ENDCLASS.

CLASS zcl_rt_direct IMPLEMENTATION.
ENDCLASS.
`;
const DIRECT_SERVICE = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0"><asx:abap><asx:values><HTTP><HANDLER>ZCL_RT_DIRECT</HANDLER></HTTP></asx:values></asx:abap></abapGit>
`;

let fixture: GeneratedFixture;
let app: TestApp;

beforeAll(async () => {
  fixture = await generatedVariant({ ...variantChanges("http"), "zcl_rt_direct_base.clas.abap": DIRECT_BASE, "zcl_rt_direct.clas.abap": DIRECT, "zrt_direct.http.xml": DIRECT_SERVICE });
  app = await writableApp(Promise.resolve(fixture));
}, 180_000);

afterAll(async () => {
  await app?.close();
});

async function description(): Promise<unknown> {
  return (await app.pglite.query<{ description: string }>(`SELECT description FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows[0]?.description;
}

const values = (text: string): Record<string, string> => Object.fromEntries(text.split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));

const basic = (user: string, password: string): string => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

/** The same application with other settings (one ABAP runtime per worker). */
async function other(options: Partial<Parameters<typeof createApp>[0]>, model: Model = fixture.model): Promise<Awaited<ReturnType<typeof createApp>>> {
  const instance = await createApp({ model, metadata: fixture.metadata, db: app.db, ...(app.rap === undefined ? {} : { rap: app.rap }), ...options });
  await instance.ready();
  return instance;
}

describe("the request and the response (D212)", () => {
  it("gives the class the request, with the pseudo header fields, and never the credentials", async () => {
    const answer = await app.app.inject({
      method: "POST",
      url: `${HOOK}/echo?uuid=42&b=c%20d`,
      headers: { "x-signature": "abc", cookie: "session=secret", authorization: "Bearer secret", "content-type": "application/json" },
      payload: '{"a":"é"}',
    });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers["content-type"]).toBe("text/plain");
    expect(values(answer.body)).toEqual({
      method: "POST",
      user: "DEVELOPER",
      request_method: "POST",
      request_uri: `${HOOK}/echo?uuid=42&b=c%20d`,
      path: `${HOOK}/echo`,
      path_info: "/echo",
      script_name: HOOK,
      query_string: "uuid=42&b=c%20d",
      signature: "abc",
      authorization: "",
      cookie: "",
      uuid: "42",
      fields: "2",
      text: '{"a":"é"}',
    });
  });

  it("reads the fields of a form, and gives bytes back unchanged", async () => {
    const form = await app.app.inject({ method: "POST", url: `${HOOK}/echo`, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "uuid=7&x=1&y=2" });
    expect(values(form.body)).toMatchObject({ uuid: "7", fields: "3", text: "uuid=7&x=1&y=2" });
    const bytes = Buffer.from([0, 255, 128, 10, 13, 65]);
    const binary = await app.app.inject({ method: "PUT", url: `${HOOK}/binary`, headers: { "content-type": "image/png" }, payload: bytes });
    expect(binary.headers["content-type"]).toBe("application/octet-stream");
    expect(binary.rawPayload.equals(bytes)).toBe(true);
  });

  it("lets the class check the signature of the body", async () => {
    const url = "/sap/bc/http/sap/zrt_direct/signed";
    const payload = '{ "total": "é 12,50 €" }';
    const signature = createHmac("sha256", "secret of the provider").update(payload).digest("base64");
    expect((await app.app.inject({ method: "POST", url, headers: { "x-signature": signature, "content-type": "application/json" }, payload })).statusCode).toBe(204);
    expect((await app.app.inject({ method: "POST", url, headers: { "x-signature": signature, "content-type": "application/json" }, payload: `${payload} ` })).statusCode).toBe(401);
  });

  it("answers with the status of the class, 200 and text/html by default", async () => {
    const page = await app.app.inject({ method: "GET", url: `${HOOK}/default` });
    expect([page.statusCode, page.headers["content-type"], page.body]).toEqual([200, "text/html; charset=utf-8", "<p>Travels</p>"]);
    expect((await app.app.inject({ method: "GET", url: HOOK })).statusCode).toBe(404);
    expect((await app.app.inject({ method: "HEAD", url: `${HOOK}/default` })).statusCode).toBe(200);
  });
});

describe("the LUWs of a request (D212)", () => {
  it("commits with COMMIT ENTITIES, and reports a failure of the save sequence", async () => {
    const saved = await app.app.inject({ method: "POST", url: `${HOOK}/describe?uuid=${UUID}`, payload: "From outside" });
    expect(saved.statusCode, saved.body).toBe(204);
    expect(await description()).toBe("From outside");
    expect((await app.app.inject({ method: "POST", url: `${HOOK}/describe?uuid=${"0".repeat(31)}9`, payload: "Nothing" })).statusCode).toBe(404);
  });

  it("keeps the first LUW when the second one fails", async () => {
    const twice = await app.app.inject({ method: "POST", url: `${HOOK}/twice?uuid=${UUID}` });
    expect([twice.statusCode, twice.headers["x-second"]]).toEqual([200, "404"]);
    expect(await description()).toBe("First");
  });

  it("loses the changes without COMMIT ENTITIES, and says it in the log", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect((await app.app.inject({ method: "POST", url: `${HOOK}/uncommitted?uuid=${UUID}` })).statusCode).toBe(204);
      expect(write.mock.calls.map((c) => String(c[0])).join("")).toContain("ZCL_RT_TRAVEL_HOOK ended without COMMIT ENTITIES");
    } finally {
      write.mockRestore();
    }
    expect(await description()).toBe("First");
  });

  it("keeps the buffer of a refused commit until ROLLBACK ENTITIES", async () => {
    // a validation refuses the end date: sy-subrc 4, 4 again with the same buffer, 0 once it is empty
    const refused = await app.app.inject({ method: "POST", url: "/sap/bc/http/sap/zrt_direct/refused" });
    expect([refused.statusCode, refused.headers["x-commits"]]).toEqual([204, "440"]);
    expect((await app.pglite.query(`SELECT end_date::text FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows).toEqual([{ end_date: "2026-06-15" }]);
  });

  it("commits ABAP SQL at the end of the request, or with COMMIT WORK", async () => {
    const direct = "/sap/bc/http/sap/zrt_direct";
    expect((await app.app.inject({ method: "POST", url: `${direct}/implicit` })).statusCode).toBe(204);
    expect(await description()).toBe("Implicit");
    expect((await app.app.inject({ method: "POST", url: `${direct}/work` })).statusCode).toBe(204);
    expect(await description()).toBe("Committed");
    // COMMIT WORK saves the business objects too
    expect((await app.app.inject({ method: "POST", url: `${direct}/both` })).statusCode).toBe(204);
    expect((await app.pglite.query(`SELECT description, end_date::text FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows).toEqual([{ description: "Direct", end_date: "2026-06-20" }]);
    const block = await app.app.inject({ method: "POST", url: `${direct}/block` });
    expect([block.statusCode, block.headers["x-begin"]]).toEqual([204, "0"]);
    expect(await description()).toBe("After the block");
    await app.pglite.query(`UPDATE zrt_travel SET description = 'First' WHERE travel_uuid = '${T1}'`);
  });

  it("undoes the running LUW after an exception: 500, without its text", async () => {
    const crash = await app.app.inject({ method: "POST", url: `${HOOK}/crash?uuid=${UUID}` });
    expect(crash.statusCode).toBe(500);
    expect(crash.body).not.toMatch(/ZCL_|ZERODIVIDE/i);
    expect(await description()).toBe("Before the crash");
    // the next request has a LUW of its own
    expect((await app.app.inject({ method: "GET", url: `${HOOK}/default` })).statusCode).toBe(200);
  });
});

describe("the sign-in of the callers (D212)", () => {
  const oidc = { mode: "oidc" as const, issuer: "http://127.0.0.1:9/", session: { clientId: "rapt", baseUrl: "http://localhost/", secret: SECRET } };

  it("needs a user: a communication user with its password, never without credentials", async () => {
    const communicationUsers = new CommunicationUsers({ COMMUNICATION_USER_PARTNER_PASSWORD: PASSWORD, COMMUNICATION_USER_PARTNER_ROLES: "travel_manager" });
    const instance = await other({ auth: oidc, csrfSecret: SECRET, communicationUsers });
    try {
      const nobody = await instance.inject({ method: "GET", url: `${HOOK}/echo` });
      expect(nobody.statusCode).toBe(401);
      expect(nobody.headers["www-authenticate"]).toContain("Basic");
      for (const header of [basic("PARTNER", "wrong"), basic("NOBODY", PASSWORD), "Basic !!!"]) {
        expect((await instance.inject({ method: "GET", url: `${HOOK}/echo`, headers: { authorization: header } })).statusCode).toBe(401);
      }
      const partner = await instance.inject({ method: "GET", url: `${HOOK}/echo`, headers: { authorization: basic("partner", PASSWORD) } });
      expect(partner.statusCode, partner.body).toBe(200);
      expect(values(partner.body)).toMatchObject({ user: "PARTNER", authorization: "" });
      const saved = await instance.inject({ method: "POST", url: `${HOOK}/describe?uuid=${UUID}`, headers: { authorization: basic("PARTNER", PASSWORD) }, payload: "By the partner" });
      expect(saved.statusCode).toBe(204);
      expect((await app.pglite.query<{ last_changed_by: string }>(`SELECT last_changed_by FROM zrt_travel WHERE travel_uuid = '${T1}'`)).rows[0]?.last_changed_by).toBe("PARTNER");
      // the services of the application (OData) take no communication user
      expect((await instance.inject({ method: "GET", url: `${fixture.model.service.path}Travel`, headers: { authorization: basic("PARTNER", PASSWORD) } })).statusCode).toBe(401);
    } finally {
      await instance.close();
    }
  });

  it("asks the session of a browser for a CSRF token", async () => {
    const instance = await other({ auth: oidc, csrfSecret: SECRET });
    try {
      const cookie = `rapt_session=${encodeURIComponent(signSession({ id: "alice", abapName: "ALICE", roles: ["travel_manager"], authenticatedBy: "session" }, SECRET))}`;
      const read = await instance.inject({ method: "GET", url: `${HOOK}/echo`, headers: { cookie, "x-csrf-token": "Fetch" } });
      expect(read.statusCode, read.body).toBe(200);
      expect(values(read.body)).toMatchObject({ user: "ALICE", cookie: "" });
      const url = `${HOOK}/describe?uuid=${UUID}`;
      expect((await instance.inject({ method: "POST", url, headers: { cookie }, payload: "x" })).statusCode).toBe(403);
      expect((await instance.inject({ method: "POST", url, headers: { cookie, "x-csrf-token": String(read.headers["x-csrf-token"]) }, payload: "By Alice" })).statusCode).toBe(204);
    } finally {
      await instance.close();
    }
  });

  it("refuses a short password at the start", () => {
    expect(() => new CommunicationUsers({ COMMUNICATION_USER_PARTNER_PASSWORD: "short" })).toThrow("COMMUNICATION_USER_PARTNER_PASSWORD");
  });
});

describe("a public service (enhanced mode, D212)", () => {
  const model = (access: { roles?: string[]; requestsPerMinute?: number; maxBodyKB?: number }): Model => ({
    ...fixture.model,
    httpServices: (fixture.model.httpServices ?? []).map((h) => ({ ...h, public: { user: "HOOK", roles: [], requestsPerMinute: 100, maxBodyKB: 1, ...access } })),
  });
  const oidc = { mode: "oidc" as const, issuer: "http://127.0.0.1:9/" };

  it("runs as its technical user, whatever the caller sends, and with its roles only", async () => {
    const instance = await other({ auth: oidc }, model({}));
    try {
      const echo = await instance.inject({ method: "POST", url: `${HOOK}/echo`, headers: { authorization: "Signature 123", cookie: "a=b" }, payload: "x" });
      expect(echo.statusCode, echo.body).toBe(200);
      // the class checks the caller: it reads the header field, not the cookies of the application
      expect(values(echo.body)).toMatchObject({ user: "HOOK", authorization: "Signature 123", cookie: "" });
      expect((await instance.inject({ method: "POST", url: `${HOOK}/describe?uuid=${UUID}`, payload: "x" })).statusCode).toBe(403);
      expect((await instance.inject({ method: "POST", url: `${HOOK}/echo`, payload: "x".repeat(1025) })).statusCode).toBe(413);
    } finally {
      await instance.close();
    }
    const allowed = await other({ auth: oidc }, model({ roles: ["travel_manager"] }));
    try {
      expect((await allowed.inject({ method: "POST", url: `${HOOK}/describe?uuid=${UUID}`, payload: "By the hook" })).statusCode).toBe(204);
      expect(await description()).toBe("By the hook");
    } finally {
      await allowed.close();
    }
  });

  it("accepts a limited number of requests per minute", async () => {
    const instance = await other({ auth: oidc }, model({ requestsPerMinute: 2 }));
    try {
      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push(await instance.inject({ method: "GET", url: `${HOOK}/default` }));
      expect(statuses.map((s) => s.statusCode)).toEqual([200, 200, 429]);
      expect(Number(statuses[2]?.headers["retry-after"])).toBeGreaterThan(0);
    } finally {
      await instance.close();
    }
    let now = 0;
    const limit = new RequestLimit(1, () => now + 1_000_000);
    expect([limit.take(), limit.take()]).toEqual([0, 60]);
    now = 60_000;
    expect(limit.take()).toBe(0);
  });
});

describe("behind a launchpad (D212)", () => {
  it("forwards the requests without a session of the launchpad: the application signs their callers in", async () => {
    const model: Model = {
      ...fixture.model,
      httpServices: (fixture.model.httpServices ?? []).map((h) => (h.name === "ZRT_TRAVEL_HOOK" ? { ...h, public: { user: "HOOK", roles: [], requestsPerMinute: 100, maxBodyKB: 1 } } : h)),
    };
    const oidc = { mode: "oidc" as const, issuer: "http://127.0.0.1:9/", session: { clientId: "rapt", baseUrl: "http://localhost/", secret: SECRET } };
    const instance = await other({ auth: oidc, csrfSecret: SECRET }, model);
    await instance.listen({ port: 0, host: "127.0.0.1" });
    const { config } = testLaunchpad(fixture.dir, `http://127.0.0.1:${(instance.server.address() as { port: number }).port}/`);
    // the launchpad configuration of the build, with the access of this test
    expect(config.apps[0]?.httpServices).toEqual([{ path: "/sap/bc/http/sap/zrt_direct" }, { path: HOOK }]);
    const app0 = config.apps[0] as NonNullable<(typeof config.apps)[0]>;
    app0.httpServices = [{ path: "/sap/bc/http/sap/zrt_direct" }, { path: HOOK, maxBodyKB: 1 }];
    const launchpad = await createLaunchpad({ config, auth: oidc });
    try {
      const echo = await launchpad.inject({ method: "POST", url: `${HOOK}/echo?a=1`, headers: { "x-signature": "s", authorization: "Signature 1" }, payload: "body" });
      expect(echo.statusCode, echo.body).toBe(200);
      expect(values(echo.body)).toMatchObject({ user: "HOOK", request_uri: `${HOOK}/echo?a=1`, signature: "s", authorization: "Signature 1", text: "body" });
      expect((await launchpad.inject({ method: "POST", url: `${HOOK}/echo`, payload: "x".repeat(1025) })).statusCode).toBe(413);
      // the other service is not public: the application refuses the request
      expect((await launchpad.inject({ method: "POST", url: "/sap/bc/http/sap/zrt_direct/implicit" })).statusCode).toBe(401);
      const cookie = `rapt_session=${encodeURIComponent(signSession({ id: "alice", abapName: "ALICE", roles: ["travel_manager"], authenticatedBy: "session" }, SECRET))}`;
      expect((await launchpad.inject({ method: "GET", url: "/sap/bc/http/sap/zrt_direct", headers: { cookie } })).statusCode).toBe(204);
    } finally {
      await launchpad.close();
      await instance.close();
    }
  });
});
