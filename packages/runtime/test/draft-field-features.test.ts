/**
 * D173: the instance feature control of a field in a draft BO. RAP computes it on the draft, as the
 * handler reads it (%is_draft): the __FieldControl of a draft and the refusal of a change in the
 * draft follow the values of the draft, not those of the active instance.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CHANGES, edit, generatedVariant, SERVICE, T1, T2, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const BDEF = "zrt_r_travel.bdef.asbdef";
const ABP = "zbp_rt_r_travel.clas.locals_imp.abap";

const draftBdef = DRAFT_CHANGES[BDEF] as (content: string) => string;
const draftAbp = DRAFT_CHANGES[ABP] ?? ((content: string) => content);

// Description is read-only once the travel is accepted
const FEATURES: [string, string] = [
  `                        %action-acceptTravel = COND #( WHEN travel-OverallStatus = travel_status-accepted
                                                       THEN if_abap_behv=>fc-o-disabled
                                                       ELSE if_abap_behv=>fc-o-enabled ) ) ).`,
  `                        %action-acceptTravel = COND #( WHEN travel-OverallStatus = travel_status-accepted
                                                       THEN if_abap_behv=>fc-o-disabled
                                                       ELSE if_abap_behv=>fc-o-enabled )
                        %field-Description   = COND #( WHEN travel-OverallStatus = travel_status-accepted
                                                       THEN if_abap_behv=>fc-f-read_only
                                                       ELSE if_abap_behv=>fc-f-unrestricted ) ) ).`,
];

const JSON_HEADERS = { "content-type": "application/json;charset=UTF-8;IEEE754Compatible=true", accept: "application/json;odata.metadata=minimal;IEEE754Compatible=true" };

let t: TestApp;

async function call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.app.inject({ method, url: `${SERVICE}${path}`, headers: { ...JSON_HEADERS, "if-match": "*" }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

const operations = async (path: string): Promise<unknown> => (await call("GET", `${path}?$select=OverallStatus,__OperationControl`)).body["__OperationControl"];
const control = async (path: string): Promise<unknown> => (await call("GET", `${path}?$select=OverallStatus,__FieldControl`)).body["__FieldControl"];

beforeAll(async () => {
  t = await writableApp(
    generatedVariant({
      ...DRAFT_CHANGES,
      [BDEF]: (c) => {
        const drafted = draftBdef(c);
        const anchor = drafted.match(/ {2}field \( [^)]*\) TravelUUID;/)?.[0] as string;
        return drafted.replace(anchor, `${anchor}\n  field ( features : instance ) Description;`);
      },
      [ABP]: (c) => edit(draftAbp(c), [FEATURES]),
    }),
  );
}, 180_000);

afterAll(async () => {
  await t?.close();
});

describe("instance feature control of a field in a draft (D173)", () => {
  it("makes the field of a draft read-only from the values of the draft", async () => {
    // an open travel: Description editable in its draft, until the draft is accepted
    expect((await call("POST", `Travel(TravelUUID=${T1},IsActiveEntity=true)/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    const draft = `Travel(TravelUUID=${T1},IsActiveEntity=false)`;
    expect(await control(draft)).toEqual({ Description: 3 });
    // D187: the feature control of the actions too; Edit is for the active instance
    expect(await operations(draft)).toMatchObject({ Edit: false, acceptTravel: true, copyTravel: true });
    expect((await call("PATCH", draft, { Description: "Changed in the draft" })).status).toBe(200);
    const accepted = await call("POST", `${draft}/${NS}.acceptTravel`, {});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(await control(draft)).toEqual({ Description: 1 });
    expect(await operations(draft)).toMatchObject({ Edit: false, acceptTravel: false, copyTravel: true });
    expect(await operations(`Travel(TravelUUID=${T1},IsActiveEntity=true)`)).toMatchObject({ Edit: true, acceptTravel: true });
    // the active instance is still open
    expect(await control(`Travel(TravelUUID=${T1},IsActiveEntity=true)`)).toEqual({ Description: 3 });
    const refused = await call("PATCH", draft, { Description: "Changed once accepted" });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { message: "Description is read-only" } });
  });

  it("keeps the field of the draft of an accepted travel read-only", async () => {
    expect(await control(`Travel(TravelUUID=${T2},IsActiveEntity=true)`)).toEqual({ Description: 1 });
    expect((await call("POST", `Travel(TravelUUID=${T2},IsActiveEntity=true)/${NS}.Edit`, { PreserveChanges: true })).status).toBe(201);
    const draft = `Travel(TravelUUID=${T2},IsActiveEntity=false)`;
    expect(await control(draft)).toEqual({ Description: 1 });
    expect((await call("PATCH", draft, { Description: "Changed" })).status).toBe(400);
    // another field of the draft is still changed
    expect((await call("PATCH", draft, { BookingFee: "12.00" })).status).toBe(200);
  });
});
