/**
 * The singleton pattern of a business configuration (D168), as the SAP generator of a Maintenance
 * Object writes it (variant bcconfig): one root instance over I_Language with a literal key and the
 * max of the change times, `with unmanaged save` and draft; the codes of a table of delivery
 * class C as its draft children; Edit under instance features and the global authorization. Their
 * texts (step 3b): the text table ZRT_STATUST (foreign key #TEXT_KEY) as draft children of the
 * codes, and the text of the logon language beside each code (`localized`).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatedVariant, SERVICE, variantChanges, writableApp, type GeneratedFixture, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
let fixture: GeneratedFixture;
let t: TestApp;

beforeAll(async () => {
  fixture = await generatedVariant(variantChanges("bcconfig"));
  t = await writableApp(Promise.resolve(fixture));
  await t.pglite.exec(`INSERT INTO zrt_status (status_code, description, criticality, last_changed_at, local_last_changed_at) VALUES
    ('O', 'Open', 2, '2026-01-01 10:00:00', '2026-01-01 10:00:00'),
    ('A', 'Accepted', 3, '2026-01-02 10:00:00', '2026-01-02 10:00:00')`);
}, 180_000);

afterAll(async () => {
  await t?.close();
});

const HEADERS = { "content-type": "application/json", accept: "application/json", "if-match": "*" };
type Response = { status: number; body: Record<string, unknown> };

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown, language?: string): Promise<Response> {
  const headers = language === undefined ? HEADERS : { ...HEADERS, "accept-language": language };
  const response = await t.app.inject({ method, url: `${SERVICE}${url}`, headers, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const root = (active: boolean): string => `StatusAll(SingletonID=1,IsActiveEntity=${active})`;
const status = (code: string, active: boolean): string => `Status(StatusCode='${code}',IsActiveEntity=${active})`;
const values = (r: Response): Array<Record<string, unknown>> => r.body["value"] as Array<Record<string, unknown>>;

async function codes(): Promise<Array<Record<string, unknown>>> {
  return (await t.pglite.query<Record<string, unknown>>("SELECT status_code, description, criticality FROM zrt_status ORDER BY status_code")).rows;
}

describe("business configuration: singleton root (D168)", () => {
  it("reads one root instance, with the max of the change times", async () => {
    const list = await call("GET", "StatusAll");
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(values(list)).toHaveLength(1);
    expect(values(list)[0]).toMatchObject({ SingletonID: 1, IsActiveEntity: true });
    expect(String(values(list)[0]?.["LastChangedAtMax"])).toContain("2026-01-02");
    const children = await call("GET", `${root(true)}/_Status?$orderby=StatusCode`);
    expect(values(children).map((c) => [c["StatusCode"], c["SingletonID"]])).toEqual([
      ["A", 1],
      ["O", 1],
    ]);
  });

  it("controls Edit by the instance features and the global authorization", async () => {
    const select = "$select=SingletonID,__OperationControl/Edit,__CreateByAssociationControl/_Status";
    expect((await call("GET", `${root(true)}?${select}`)).body).toMatchObject({ __OperationControl: { Edit: true } });
    expect(fixture.metadata).toContain('Path="_it/__OperationControl/Edit"');
    // a status 'Z' freezes the codes: %action-Edit disabled by the instance features
    await t.pglite.exec("INSERT INTO zrt_status (status_code, description) VALUES ('Z', 'Frozen')");
    try {
      expect((await call("GET", `${root(true)}?${select}`)).body).toMatchObject({ __OperationControl: { Edit: false } });
      expect((await call("POST", `${root(true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(403);
    } finally {
      await t.pglite.exec("DELETE FROM zrt_status WHERE status_code = 'Z'");
    }
  });

  it("edits the codes in a draft and activates them", async () => {
    const edit = await call("POST", `${root(true)}/${NS}.Edit`, { PreserveChanges: true });
    expect(edit.status, JSON.stringify(edit.body)).toBe(201);
    expect(edit.body).toMatchObject({ SingletonID: 1, IsActiveEntity: false });
    // the draft root, and its children copied with the literal SingletonID
    expect((await call("GET", root(false))).status).toBe(200);
    expect(values(await call("GET", `${root(false)}/_Status?$orderby=StatusCode`)).map((c) => [c["StatusCode"], c["SingletonID"]])).toEqual([
      ["A", 1],
      ["O", 1],
    ]);

    const created = await call("POST", `${root(false)}/_Status`, { StatusCode: "X", Description: "Cancelled", Criticality: 1 });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    // the same key twice in the draft
    const twice = await call("POST", `${root(false)}/_Status`, { StatusCode: "X", Description: "Again" });
    expect(twice.status).toBe(409);
    expect((await call("PATCH", status("O", false), { Description: "Open (new)" })).status).toBe(200);
    expect((await call("DELETE", status("A", false))).status).toBe(204);
    // nothing in the table before the activation
    expect(await codes()).toEqual([
      { status_code: "A", description: "Accepted", criticality: 3 },
      { status_code: "O", description: "Open", criticality: 2 },
    ]);

    const activated = await call("POST", `${root(false)}/${NS}.Activate`, {});
    expect(activated.status, JSON.stringify(activated.body)).toBe(201);
    expect(await codes()).toEqual([
      { status_code: "O", description: "Open (new)", criticality: 2 },
      { status_code: "X", description: "Cancelled", criticality: 1 },
    ]);
    // the max of the change times, set by the managed save of the codes
    const after = (await call("GET", root(true))).body;
    expect(String(after["LastChangedAtMax"]) > "2026-01-02").toBe(true);
  });

  it("discards a draft of the codes", async () => {
    expect((await call("POST", `${root(true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    expect((await call("PATCH", status("X", false), { Description: "Not kept" })).status).toBe(200);
    expect((await call("DELETE", root(false))).status).toBe(204);
    expect(values(await call("GET", "StatusAll"))).toHaveLength(1);
    expect((await codes()).find((c) => c["status_code"] === "X")).toMatchObject({ description: "Cancelled" });
  });
});

describe("business configuration: texts (D168, step 3b)", () => {
  const texts = async (): Promise<Array<Record<string, unknown>>> =>
    (await t.pglite.query<Record<string, unknown>>("SELECT langu, status_code, text FROM zrt_statust ORDER BY status_code, langu")).rows;
  const text = (code: string, language: string, active: boolean): string => `StatusText(Langu='${language}',StatusCode='${code}',IsActiveEntity=${active})`;

  it("maintains the texts of the codes in the draft, the text of the logon language beside each code", async () => {
    expect(fixture.metadata).toContain('<EntityType Name="StatusTextType">');
    expect((await call("POST", `${root(true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    const english = await call("POST", `${status("O", false)}/_StatusText`, { Langu: "E", Text: "Open" });
    expect(english.status, JSON.stringify(english.body)).toBe(201);
    // the literal SingletonID of the view, in the draft too: the lock master is found through it
    expect(english.body).toMatchObject({ Langu: "E", StatusCode: "O", SingletonID: 1, IsActiveEntity: false });
    expect((await call("POST", `${status("O", false)}/_StatusText`, { Langu: "F", Text: "Ouvert" })).status).toBe(201);
    // a language twice for a code
    expect((await call("POST", `${status("O", false)}/_StatusText`, { Langu: "F", Text: "Encore" })).status).toBe(409);
    // the localized text of a draft is that of the draft
    expect((await call("GET", `${status("O", false)}?$select=Text`, undefined, "fr-FR")).body).toMatchObject({ Text: "Ouvert" });
    expect(await texts()).toEqual([]);

    expect((await call("POST", `${root(false)}/${NS}.Activate`, {})).status).toBe(201);
    expect(await texts()).toEqual([
      { langu: "E", status_code: "O", text: "Open" },
      { langu: "F", status_code: "O", text: "Ouvert" },
    ]);
    // the text of the logon language (Accept-Language), none in another language
    const list = async (language: string): Promise<unknown[]> => values(await call("GET", "Status?$select=StatusCode,Text&$orderby=StatusCode", undefined, language)).map((c) => [c["StatusCode"], c["Text"]]);
    expect(await list("en")).toEqual([
      ["O", "Open"],
      ["X", ""],
    ]);
    expect(await list("fr")).toEqual([
      ["O", "Ouvert"],
      ["X", ""],
    ]);
    expect(await list("de")).toEqual([
      ["O", ""],
      ["X", ""],
    ]);
    // the name of the language of a text, in the logon language (I_LanguageText)
    expect((await call("GET", `${text("O", "F", true)}?$select=LanguageName`, undefined, "en")).body).toMatchObject({ LanguageName: "French" });
  });

  it("changes a text in a draft, and deletes the texts with their code", async () => {
    expect((await call("POST", `${root(true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    expect((await call("PATCH", text("O", "F", false), { Text: "Ouvert (nouveau)" })).status).toBe(200);
    expect((await call("GET", `${status("O", false)}?$select=Text`, undefined, "fr")).body).toMatchObject({ Text: "Ouvert (nouveau)" });
    expect((await call("GET", `${status("O", true)}?$select=Text`, undefined, "fr")).body).toMatchObject({ Text: "Ouvert" });
    expect((await call("POST", `${root(false)}/${NS}.Activate`, {})).status).toBe(201);
    expect((await texts()).find((r) => r["langu"] === "F")).toMatchObject({ text: "Ouvert (nouveau)" });

    expect((await call("POST", `${root(true)}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    expect((await call("DELETE", status("O", false))).status).toBe(204);
    expect((await call("POST", `${root(false)}/${NS}.Activate`, {})).status).toBe(201);
    expect(await texts()).toEqual([]);
  });
});
