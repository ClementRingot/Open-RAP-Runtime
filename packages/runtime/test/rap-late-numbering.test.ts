/**
 * Late numbering (D109): a managed BO (order, items) whose keys are given by adjust_numbers of the
 * saver class in the late save phase. The instances have preliminary keys until then; the OData
 * responses, the Location header and a changeset (content IDs) end with the final keys. D150: a
 * background operation converts the preliminary keys of its creations into the final keys with
 * CONVERT KEY between COMMIT ENTITIES BEGIN and COMMIT ENTITIES END. D240: the same with draft: the
 * key DraftUUID, the key fields initial until the activation.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, id } from "./browser.js";
import { batchBody, edit, generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const lf = (content: string): string => content.replace(/\r\n/g, "\n");

const tableEntity = (name: string, label: string, fields: string): string => `@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: '${label}'
define table entity ${name}
{
${fields}
}
`;

const ORDER = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Order (late numbering)'
define root view entity ZRT_R_LOrder
  as select from ZRT_LORD
  composition [0..*] of ZRT_R_LItem as _Item
{
  key OrderNo,
      Description,
      _Item
}
`;

const ITEM = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Item (late numbering)'
define view entity ZRT_R_LItem
  as select from ZRT_LITEM
  association to parent ZRT_R_LOrder as _Order on $projection.OrderNo = _Order.OrderNo
{
  key OrderNo,
  key ItemNo,
      Product,
      _Order
}
`;

const BDEF = `managed implementation in class zbp_rt_lorder unique;
strict ( 2 );

define behavior for ZRT_R_LOrder alias LOrder
persistent table zrt_lord
late numbering
lock master
authorization master ( global )
{
  create;
  update;
  delete;
  field ( readonly ) OrderNo;
  association _Item { create; }
  static action numberInBackground;
}

define behavior for ZRT_R_LItem alias LItem
persistent table zrt_litem
late numbering
lock dependent by _Order
authorization dependent by _Order
{
  update;
  delete;
  field ( readonly ) OrderNo, ItemNo;
  association _Order;
}
`;

const POOL = `"! <p class="shorttext synchronized">Behavior pool of ZRT_R_LORDER</p>
CLASS zbp_rt_lorder DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zrt_r_lorder.
ENDCLASS.



CLASS zbp_rt_lorder IMPLEMENTATION.
ENDCLASS.
`;

const POOL_XML = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <VSEOCLASS>
    <CLSNAME>ZBP_RT_LORDER</CLSNAME>
    <LANGU>E</LANGU>
    <DESCRIPT>Behavior pool of ZRT_R_LORDER</DESCRIPT>
    <STATE>1</STATE>
    <CLSCCINCL>X</CLSCCINCL>
    <FIXPT>X</FIXPT>
    <UNICODE>X</UNICODE>
    <ABSTRACT>X</ABSTRACT>
   </VSEOCLASS>
  </asx:values>
 </asx:abap>
</abapGit>
`;

const LOCALS = `CLASS lcl_numbering DEFINITION.
  PUBLIC SECTION.
    INTERFACES if_bgmc_op_single_tx_uncontr.
ENDCLASS.

CLASS lcl_numbering IMPLEMENTATION.
  METHOD if_bgmc_op_single_tx_uncontr~execute.
    MODIFY ENTITIES OF zrt_r_lorder
      ENTITY LOrder
        CREATE FIELDS ( Description )
        WITH VALUE #( ( %cid = 'B1' Description = 'Background 1' ) ( %cid = 'B2' Description = 'Background 2' ) )
      MAPPED DATA(mapped).
    COMMIT ENTITIES BEGIN.
    DATA(first) = mapped-lorder[ 1 ].
    CONVERT KEY OF zrt_r_lorder FROM first-%pid TO DATA(final_first).
    DATA(second) = mapped-lorder[ 2 ].
    CONVERT KEY OF zrt_r_lorder FROM TEMPORARY VALUE #( %pid = second-%pid %tmp = second-%key ) TO DATA(final_second).
    COMMIT ENTITIES END.
    TRY.
        DATA(log) = cl_bali_log=>create( ).
        log->set_header( cl_bali_header_setter=>create( object = 'ZRT_LOG' subobject = 'NUMBERING' ) ).
        log->add_item( cl_bali_free_text_setter=>create( severity = if_bali_constants=>c_severity_information text = |PID { final_first-OrderNo }| ) ).
        log->add_item( cl_bali_free_text_setter=>create( severity = if_bali_constants=>c_severity_information text = |TEMPORARY { final_second-OrderNo }| ) ).
        cl_bali_log_db=>get_instance( )->save_log( log ).
      CATCH cx_bali_runtime.
    ENDTRY.
  ENDMETHOD.
ENDCLASS.

CLASS lhc_lorder DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR LOrder RESULT result.
    METHODS numberInBackground FOR MODIFY
      IMPORTING keys FOR ACTION LOrder~numberInBackground.
ENDCLASS.

CLASS lhc_lorder IMPLEMENTATION.
  METHOD get_global_authorizations.
    result-%create = if_abap_behv=>auth-allowed.
    result-%update = if_abap_behv=>auth-allowed.
    result-%delete = if_abap_behv=>auth-allowed.
    result-%action-numberInBackground = if_abap_behv=>auth-allowed.
  ENDMETHOD.

  METHOD numberInBackground.
    TRY.
        DATA(process) = cl_bgmc_process_factory=>get_default( )->create( ).
        process->set_name( \`numbering\` ).
        process->set_operation_tx_uncontrolled( NEW lcl_numbering( ) ).
        process->save_for_execution( ).
      CATCH cx_bgmc.
    ENDTRY.
  ENDMETHOD.
ENDCLASS.

CLASS lsc_zrt_r_lorder DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS adjust_numbers REDEFINITION.
ENDCLASS.

CLASS lsc_zrt_r_lorder IMPLEMENTATION.
  METHOD adjust_numbers.
    " the orders: the next numbers after the highest one
    SELECT MAX( orderno ) FROM zrt_lord INTO @DATA(last_order).
    DATA next_order TYPE n LENGTH 8.
    next_order = last_order.
    LOOP AT mapped-lorder ASSIGNING FIELD-SYMBOL(<order>).
      next_order = next_order + 1.
      <order>-OrderNo = next_order.
    ENDLOOP.
    " the items: the final number of their order (new or not), then the next item numbers
    SELECT MAX( itemno ) FROM zrt_litem INTO @DATA(last_item).
    DATA next_item TYPE n LENGTH 4.
    next_item = last_item.
    LOOP AT mapped-litem ASSIGNING FIELD-SYMBOL(<item>).
      <item>-OrderNo = <item>-%tmp-OrderNo.
      LOOP AT mapped-lorder ASSIGNING <order> WHERE %tmp-OrderNo = <item>-%tmp-OrderNo.
        <item>-OrderNo = <order>-OrderNo.
      ENDLOOP.
      next_item = next_item + 1.
      <item>-ItemNo = next_item.
    ENDLOOP.
  ENDMETHOD.
ENDCLASS.
`;

let test: TestApp;
const JSON_HEADERS = { "content-type": "application/json", accept: "application/json" };

beforeAll(async () => {
  test = await writableApp(
    generatedVariant({
      "zrt_lord.ddls.asddls": tableEntity("ZRT_LORD", "Orders", "  key OrderNo     : abap.numc(8);\n      Description : abap.char(40);"),
      "zrt_litem.ddls.asddls": tableEntity("ZRT_LITEM", "Items", "  key OrderNo : abap.numc(8);\n  key ItemNo  : abap.numc(4);\n      Product : abap.char(20);"),
      "zrt_r_lorder.ddls.asddls": ORDER,
      "zrt_r_litem.ddls.asddls": ITEM,
      "zrt_r_lorder.bdef.asbdef": BDEF,
      "zbp_rt_lorder.clas.abap": POOL,
      "zbp_rt_lorder.clas.xml": POOL_XML,
      "zbp_rt_lorder.clas.locals_imp.abap": LOCALS,
      "zrt_ui_travel.srvd.srvdsrv": (c) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_R_LOrder as LOrder;\n  expose ZRT_R_LItem as LItem;"),
    }),
  );
}, 180_000);

afterAll(async () => {
  await test?.close();
});

async function request(method: string, path: string, payload?: unknown, app: TestApp = test): Promise<{ status: number; headers: Record<string, unknown>; body: Record<string, unknown> }> {
  const response = await app.app.inject({ method: method as "GET", url: `${SERVICE}${path}`, headers: JSON_HEADERS, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  return { status: response.statusCode, headers: response.headers, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

describe("late numbering (D109)", () => {
  it("gives the final keys of adjust_numbers to a deep create, in the response and the Location", async () => {
    const created = await request("POST", "LOrder", { Description: "First", _Item: [{ Product: "P1" }, { Product: "P2" }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ OrderNo: "00000001", Description: "First" });
    expect(String(created.headers["location"])).toMatch(/LOrder\('00000001'\)$/);
    const items = await request("GET", "LOrder('00000001')/_Item?$orderby=ItemNo");
    expect((items.body["value"] as Array<Record<string, unknown>>).map((i) => [i["OrderNo"], i["ItemNo"], i["Product"]])).toEqual([
      ["00000001", "0001", "P1"],
      ["00000001", "0002", "P2"],
    ]);
    const second = await request("POST", "LOrder", { Description: "Second" });
    expect(second.body).toMatchObject({ OrderNo: "00000002" });
    // a new item of an existing order keeps the number of its order
    const item = await request("POST", "LOrder('00000001')/_Item", { Product: "P3" });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    expect(item.body).toMatchObject({ OrderNo: "00000001", ItemNo: "0003", Product: "P3" });
    const rows = await test.pglite.query<{ orderno: string }>("SELECT orderno FROM zrt_lord ORDER BY orderno");
    expect(rows.rows.map((r) => r.orderno)).toEqual(["00000001", "00000002"]);
  });

  it("numbers the instances of a changeset, which refer to each other by content ID before", async () => {
    const boundary = "batch_late";
    const body = batchBody(
      boundary,
      [
        { method: "POST", url: "LOrder", body: { Description: "Batch" }, contentId: "1" },
        { method: "POST", url: "$1/_Item", body: { Product: "B1" }, contentId: "2" },
      ],
      true,
    );
    const response = await test.app.inject({ method: "POST", url: `${SERVICE}$batch`, headers: { "content-type": `multipart/mixed;boundary=${boundary}` }, payload: body });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toContain('"OrderNo":"00000003"');
    expect(response.body).toMatch(/Location: .*LOrder\('00000003'\)/);
    expect(response.body).toContain('"ItemNo":"0004"');
    const items = await request("GET", "LOrder('00000003')/_Item");
    expect((items.body["value"] as Array<Record<string, unknown>>).map((i) => i["Product"])).toEqual(["B1"]);
  });

  it("converts the preliminary keys of a background operation with CONVERT KEY (D150)", async () => {
    const started = await test.app.inject({ method: "POST", url: `${SERVICE}LOrder/com.sap.gateway.srvd.zrt_ui_travel.v0001.numberInBackground`, headers: JSON_HEADERS, payload: "{}" });
    expect(started.statusCode, started.body).toBeLessThan(300);
    await expect.poll(async () => (await test.pglite.query<{ n: number }>("SELECT count(*)::int AS n FROM rapt_background_process WHERE state = 'NEW'")).rows[0]?.n, { timeout: 20_000 }).toBe(0);
    const processes = await test.pglite.query<{ state: string; error_text: string }>("SELECT state, error_text FROM rapt_background_process WHERE process_name = 'numbering'");
    expect(processes.rows).toEqual([{ state: "SUCCESSFUL", error_text: "" }]);
    const orders = await test.pglite.query<{ orderno: string; description: string }>("SELECT orderno, description FROM zrt_lord WHERE description LIKE 'Background%' ORDER BY orderno");
    expect(orders.rows).toEqual([
      { orderno: "00000004", description: "Background 1" },
      { orderno: "00000005", description: "Background 2" },
    ]);
    // the final keys CONVERT KEY gave, written to an application log
    const logs = await test.pglite.query<{ message_text: string }>("SELECT message_text FROM rapt_application_log_item ORDER BY item_number");
    expect(logs.rows.map((r) => r.message_text)).toEqual(["PID 00000004", "TEMPORARY 00000005"]);
  });
});

const DRAFT_BDEF = edit(BDEF, [
  ["strict ( 2 );\n", "strict ( 2 );\nwith draft;\n"],
  ["persistent table zrt_lord\n", "persistent table zrt_lord\ndraft table zrt_lord_d\n"],
  ["lock master\n", "lock master\ntotal etag LastChangedAt\n"],
  [
    "  association _Item { create; }\n  static action numberInBackground;\n",
    `  association _Item { create; with draft; }
  field ( readonly ) LastChangedAt;
  draft action Edit;
  draft action Activate optimized;
  draft action Discard;
  draft action Resume;
  draft determine action Prepare { validation checkDescription; validation LItem~checkProduct; }
  determination firstItem on modify { create; }
  validation checkDescription on save { create; field Description; }
  action addItem result [1] $self;
  factory action copyOrder [1];
`,
  ],
  ["persistent table zrt_litem\n", "persistent table zrt_litem\ndraft table zrt_litem_d\n"],
  ["  association _Order;\n", "  association _Order { with draft; }\n  validation checkProduct on save { create; field Product; }\n"],
]);

const DRAFT_LOCALS = edit(LOCALS.slice(LOCALS.indexOf("CLASS lhc_lorder DEFINITION")), [
  [
    "    METHODS numberInBackground FOR MODIFY\n      IMPORTING keys FOR ACTION LOrder~numberInBackground.\n",
    `    METHODS firstItem FOR DETERMINE ON MODIFY
      IMPORTING keys FOR LOrder~firstItem.
    METHODS checkDescription FOR VALIDATE ON SAVE
      IMPORTING keys FOR LOrder~checkDescription.
    METHODS addItem FOR MODIFY
      IMPORTING keys FOR ACTION LOrder~addItem RESULT result.
    METHODS copyOrder FOR MODIFY
      IMPORTING keys FOR ACTION LOrder~copyOrder.
`,
  ],
  ["    result-%action-numberInBackground = if_abap_behv=>auth-allowed.\n", "    result-%action-addItem = if_abap_behv=>auth-allowed.\n"],
]).replace(
  / {2}METHOD numberInBackground\.[\s\S]*? {2}ENDMETHOD\.\n/,
  () => `  METHOD firstItem.
    READ ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LOrder FIELDS ( Description ) WITH CORRESPONDING #( keys ) RESULT DATA(orders).
    MODIFY ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LOrder CREATE BY \\_Item AUTO FILL CID FIELDS ( Product )
        WITH VALUE #( FOR order IN orders WHERE ( Description = 'With item' ) ( %tky = order-%tky %target = VALUE #( ( %is_draft = order-%is_draft Product = 'First' ) ) ) ).
  ENDMETHOD.

  METHOD checkDescription.
    READ ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LOrder FIELDS ( Description ) WITH CORRESPONDING #( keys ) RESULT DATA(orders).
    LOOP AT orders INTO DATA(order) WHERE Description = 'Bad'.
      APPEND VALUE #( %tky = order-%tky ) TO failed-lorder.
      APPEND VALUE #( %tky = order-%tky %msg = new_message_with_text( text = 'Bad description' ) %element-Description = if_abap_behv=>mk-on ) TO reported-lorder.
    ENDLOOP.
  ENDMETHOD.

  METHOD addItem.
    MODIFY ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LOrder CREATE BY \\_Item AUTO FILL CID FIELDS ( Product )
        WITH VALUE #( FOR key IN keys ( %tky = key-%tky %target = VALUE #( ( %is_draft = key-%is_draft Product = 'Action' ) ) ) ).
    READ ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LOrder ALL FIELDS WITH CORRESPONDING #( keys ) RESULT DATA(orders).
    result = VALUE #( FOR order IN orders ( %tky = order-%tky %param = order ) ).
  ENDMETHOD.

  METHOD copyOrder.
    READ ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LOrder FIELDS ( Description ) WITH CORRESPONDING #( keys ) RESULT DATA(orders).
    LOOP AT keys INTO DATA(key).
      DATA(order) = orders[ KEY entity %tky = key-%tky ].
      MODIFY ENTITIES OF zrt_r_lorder IN LOCAL MODE
        ENTITY LOrder
          CREATE FIELDS ( Description )
            WITH VALUE #( ( %cid = key-%cid %is_draft = if_abap_behv=>mk-on Description = |Copy of { order-Description }| ) )
          CREATE BY \\_Item FIELDS ( Product )
            WITH VALUE #( ( %cid_ref = key-%cid %is_draft = if_abap_behv=>mk-on %target = VALUE #( ( %cid = 'ITEM' %is_draft = if_abap_behv=>mk-on Product = 'Copied' ) ) ) )
        MAPPED DATA(created).
      INSERT LINES OF created-lorder INTO TABLE mapped-lorder.
    ENDLOOP.
  ENDMETHOD.
`,
);

const ITEM_HANDLER = `
CLASS lhc_litem DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS checkProduct FOR VALIDATE ON SAVE
      IMPORTING keys FOR LItem~checkProduct.
ENDCLASS.

CLASS lhc_litem IMPLEMENTATION.
  METHOD checkProduct.
    READ ENTITIES OF zrt_r_lorder IN LOCAL MODE
      ENTITY LItem FIELDS ( Product ) WITH CORRESPONDING #( keys ) RESULT DATA(items)
      ENTITY LItem BY \\_Order FROM CORRESPONDING #( keys ) LINK DATA(links).
    LOOP AT items INTO DATA(item) WHERE Product = 'Bad'.
      APPEND VALUE #( %tky = item-%tky ) TO failed-litem.
      APPEND VALUE #( %tky = item-%tky
                      %path = VALUE #( lorder-%tky = links[ KEY id source-%tky = item-%tky ]-target-%tky )
                      %msg = new_message_with_text( text = 'Bad product' )
                      %element-Product = if_abap_behv=>mk-on ) TO reported-litem.
    ENDLOOP.
  ENDMETHOD.
ENDCLASS.
`;

const PROJECTIONS = {
  "zrt_c_lorder.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Order (projection)'
define root view entity ZRT_C_LOrder
  provider contract transactional_query
  as projection on ZRT_R_LOrder
{
      @UI.facet: [ { id: 'Order', type: #IDENTIFICATION_REFERENCE, label: 'Order', position: 10 },
                   { id: 'Items', type: #LINEITEM_REFERENCE, targetElement: '_Item', label: 'Items', position: 20 } ]
      @UI: { lineItem: [ { position: 10 } ], identification: [ { position: 10 } ] }
  key OrderNo,
      @UI: { lineItem: [ { position: 20 } ], identification: [ { position: 20 } ] }
      Description,
      LastChangedAt,
      _Item : redirected to composition child ZRT_C_LItem
}
`,
  "zrt_c_litem.ddls.asddls": `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Item (projection)'
define view entity ZRT_C_LItem
  as projection on ZRT_R_LItem
{
  key OrderNo,
      @UI: { lineItem: [ { position: 10 } ], identification: [ { position: 10 } ] }
  key ItemNo,
      @UI: { lineItem: [ { position: 20 } ], identification: [ { position: 20 } ] }
      Product,
      _Order : redirected to parent ZRT_C_LOrder
}
`,
  "zrt_c_lorder.bdef.asbdef": `projection;
strict ( 2 );
use draft;

define behavior for ZRT_C_LOrder alias LOrder
{
  use create;
  use update;
  use delete;
  use action Edit;
  use action Activate;
  use action Discard;
  use action Resume;
  use action Prepare;
  use action addItem;
  use action copyOrder;
  use association _Item { create; with draft; }
}

define behavior for ZRT_C_LItem alias LItem
{
  use update;
  use delete;
  use association _Order { with draft; }
}
`,
};

const DRAFT_FILES: Parameters<typeof generatedVariant>[0] = {
  "zrt_lord.ddls.asddls": tableEntity("ZRT_LORD", "Orders", "  key OrderNo     : abap.numc(8);\n      Description : abap.char(40);\n      @Semantics.systemDateTime.lastChangedAt: true\n      LastChangedAt : abap.utclong;"),
  "zrt_litem.ddls.asddls": tableEntity("ZRT_LITEM", "Items", "  key OrderNo : abap.numc(8);\n  key ItemNo  : abap.numc(4);\n      Product : abap.char(20);"),
  "zrt_r_lorder.ddls.asddls": ORDER.replace("      Description,\n", "      Description,\n      LastChangedAt,\n"),
  "zrt_r_litem.ddls.asddls": ITEM,
  ...PROJECTIONS,
  "zrt_r_lorder.bdef.asbdef": DRAFT_BDEF,
  "zbp_rt_lorder.clas.abap": POOL,
  "zbp_rt_lorder.clas.xml": POOL_XML,
  "zbp_rt_lorder.clas.locals_imp.abap": DRAFT_LOCALS + ITEM_HANDLER,
  "zrt_ui_travel.srvd.srvdsrv": (c) => lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_C_LOrder as LOrder;\n  expose ZRT_C_LItem as LItem;"),
};

describe("late numbering with draft (D240)", () => {
  let draft: TestApp;
  const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
  const NONE = "00000000-0000-0000-0000-000000000000";
  const send = (method: string, path: string, payload?: unknown): ReturnType<typeof request> => request(method, path, payload, draft);
  const values = (r: { body: Record<string, unknown> }): Array<Record<string, unknown>> => {
    expect(r.body["value"], JSON.stringify(r.body)).toBeDefined();
    return r.body["value"] as Array<Record<string, unknown>>;
  };
  const draftOrder = (uuid: unknown): string => `LOrder(OrderNo='00000000',DraftUUID=${String(uuid)},IsActiveEntity=false)`;

  beforeAll(async () => {
    draft = await writableApp(generatedVariant(DRAFT_FILES));
  }, 180_000);
  afterAll(async () => draft?.close());

  it("has the key DraftUUID in the $metadata", async () => {
    const metadata = await draft.app.inject({ method: "GET", url: `${SERVICE}$metadata` });
    const type = /<EntityType Name="LOrder(?:Type)?">[\s\S]*?<\/EntityType>/.exec(metadata.body)?.[0] ?? "";
    expect([...type.matchAll(/<PropertyRef Name="(\w+)"/g)].map((m) => m[1])).toEqual(["OrderNo", "DraftUUID", "IsActiveEntity"]);
    expect(type).toMatch(/<Property Name="DraftUUID" Type="Edm.Guid" Nullable="false"/);
    expect(type).not.toContain("DraftAdminUUID");
  });

  it("shows a new draft with an initial key and its DraftUUID, and numbers it when it is activated", async () => {
    const created = await send("POST", "LOrder", { Description: "One", _Item: [{ Product: "P1" }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const uuid = created.body["DraftUUID"];
    expect(created.body).toMatchObject({ OrderNo: "00000000", IsActiveEntity: false, HasActiveEntity: false, Description: "One" });
    expect(uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(uuid).not.toBe(NONE);
    expect(String(created.headers["location"])).toContain(`DraftUUID=${String(uuid)}`);
    // a second draft at the same time: both have an initial key
    const other = await send("POST", "LOrder", { Description: "Other" });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    expect(other.body["DraftUUID"]).not.toBe(uuid);

    const path = draftOrder(uuid);
    expect((await send("GET", path)).body).toMatchObject({ Description: "One", DraftUUID: uuid });
    expect((await send("PATCH", path, { Description: "Changed" })).body).toMatchObject({ OrderNo: "00000000", Description: "Changed" });
    const item = await send("POST", `${path}/_Item`, { Product: "P2" });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    expect(item.body).toMatchObject({ OrderNo: "00000000", ItemNo: "0000", Product: "P2", IsActiveEntity: false });
    const itemPath = `LItem(OrderNo='00000000',ItemNo='0000',DraftUUID=${String(item.body["DraftUUID"])},IsActiveEntity=false)`;
    expect((await send("PATCH", itemPath, { Product: "P2b" })).body).toMatchObject({ Product: "P2b" });
    expect(values(await send("GET", `${path}/_Item?$orderby=Product`)).map((i) => i["Product"])).toEqual(["P1", "P2b"]);
    expect((await send("GET", `${itemPath}/_Order`)).body).toMatchObject({ Description: "Changed", DraftUUID: uuid });
    expect(values(await send("GET", `${draftOrder(other.body["DraftUUID"])}/_Item`))).toEqual([]);
    const expanded = await send("GET", "LOrder?$filter=IsActiveEntity eq false&$orderby=Description&$expand=_Item($orderby=Product),DraftAdministrativeData,SiblingEntity");
    expect(values(expanded).map((o) => [o["Description"], (o["_Item"] as unknown[]).length, (o["DraftAdministrativeData"] as { InProcessByUser?: string } | null)?.InProcessByUser !== undefined, o["SiblingEntity"]])).toEqual([
      ["Changed", 2, true, null],
      ["Other", 0, true, null],
    ]);

    const active = await send("POST", `${path}/${NS}.Activate`, {});
    expect(active.status, JSON.stringify(active.body)).toBeLessThan(300);
    expect(active.body).toMatchObject({ OrderNo: "00000001", DraftUUID: NONE, IsActiveEntity: true, Description: "Changed" });
    expect(String(active.headers["location"])).toContain(`OrderNo='00000001',DraftUUID=${NONE},IsActiveEntity=true`);
    expect((await send("GET", path)).status).toBe(404);
    expect(values(await send("GET", `LOrder(OrderNo='00000001',DraftUUID=${NONE},IsActiveEntity=true)/_Item?$orderby=ItemNo`)).map((i) => [i["OrderNo"], i["Product"]])).toEqual([["00000001", "P1"], ["00000001", "P2b"]]);
    expect((await send("POST", `${draftOrder(other.body["DraftUUID"])}/${NS}.Discard`, {})).status).toBe(204);
    expect((await draft.pglite.query("SELECT 1 FROM zrt_lord_d UNION ALL SELECT 1 FROM zrt_litem_d UNION ALL SELECT 1 FROM rapt_draft_admin")).rows).toEqual([]);
  });

  it("edits an active instance: its key stays, a new item gets one", async () => {
    const activePath = `LOrder(OrderNo='00000001',DraftUUID=${NONE},IsActiveEntity=true)`;
    const edited = await send("POST", `${activePath}/${NS}.Edit`, { PreserveChanges: true });
    expect(edited.status, JSON.stringify(edited.body)).toBe(201);
    expect(edited.body).toMatchObject({ OrderNo: "00000001", IsActiveEntity: false, HasActiveEntity: true });
    const path = `LOrder(OrderNo='00000001',DraftUUID=${String(edited.body["DraftUUID"])},IsActiveEntity=false)`;
    expect((await send("GET", `${activePath}?$expand=SiblingEntity`)).body).toMatchObject({ HasDraftEntity: true, SiblingEntity: { DraftUUID: edited.body["DraftUUID"] } });
    const item = await send("POST", `${path}/_Item`, { Product: "P3" });
    expect(item.body).toMatchObject({ OrderNo: "00000001", ItemNo: "0000", Product: "P3" });
    const items = values(await send("GET", `${path}/_Item?$orderby=Product`));
    expect(items.map((i) => i["Product"])).toEqual(["P1", "P2b", "P3"]);
    const first = items[0] as Record<string, unknown>;
    expect((await send("DELETE", `LItem(OrderNo='00000001',ItemNo='${String(first["ItemNo"])}',DraftUUID=${String(first["DraftUUID"])},IsActiveEntity=false)`)).status).toBe(204);
    expect((await send("PATCH", path, { Description: "Again" })).status).toBe(200);
    const active = await send("POST", `${path}/${NS}.Activate`, {});
    expect(active.status, JSON.stringify(active.body)).toBeLessThan(300);
    expect(active.body).toMatchObject({ OrderNo: "00000001", DraftUUID: NONE, Description: "Again" });
    expect(values(await send("GET", `${activePath}/_Item?$orderby=ItemNo`)).map((i) => [i["ItemNo"], i["Product"]])).toEqual([["0002", "P2b"], ["0003", "P3"]]);
  });

  it("runs the logic of the business object on the draft: a created item, an action, state messages", async () => {
    const created = await send("POST", "LOrder", { Description: "With item" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const path = draftOrder(created.body["DraftUUID"]);
    expect(values(await send("GET", `${path}/_Item`))).toMatchObject([{ OrderNo: "00000000", ItemNo: "0000", Product: "First" }]);
    const acted = await send("POST", `${path}/${NS}.addItem`, {});
    expect(acted.status, JSON.stringify(acted.body)).toBe(200);
    expect(acted.body).toMatchObject({ OrderNo: "00000000", DraftUUID: created.body["DraftUUID"], IsActiveEntity: false });
    expect(values(await send("GET", `${path}/_Item?$orderby=Product`)).map((i) => i["Product"])).toEqual(["Action", "First"]);
    await send("PATCH", path, { Description: "Bad" });
    expect((await send("POST", `${path}/${NS}.Prepare`, {})).status).toBeLessThan(300);
    expect((await send("GET", path)).body["SAP__Messages"]).toMatchObject([{ message: "Bad description", target: "Description" }]);
    const refused = await send("POST", `${path}/${NS}.Activate`, {});
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.body)).toContain("Bad description");
    await send("PATCH", path, { Description: "Good" });
    expect((await send("POST", `${path}/${NS}.Activate`, {})).body).toMatchObject({ OrderNo: "00000002", Description: "Good" });
    expect(values(await send("GET", `LItem?$filter=OrderNo eq '00000002'&$orderby=Product`)).map((i) => i["Product"])).toEqual(["Action", "First"]);
  });

  it("names a draft item by its DraftUUID in the messages of the activation", async () => {
    const created = await send("POST", "LOrder", { Description: "Bad item", _Item: [{ Product: "Good" }, { Product: "Bad" }] });
    const path = draftOrder(created.body["DraftUUID"]);
    const [bad] = values(await send("GET", `${path}/_Item?$filter=Product eq 'Bad'`));
    const refused = await send("POST", `${path}/${NS}.Activate`, {});
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const itemPath = `LItem(OrderNo='00000000',ItemNo='0000',DraftUUID=${String(bad?.["DraftUUID"])},IsActiveEntity=false)`;
    expect(refused.body["error"]).toMatchObject({ message: "Bad product", target: `/${itemPath}/Product` });
    expect((await send("POST", `${path}/${NS}.Prepare`, {})).status).toBeLessThan(300);
    expect((await send("GET", itemPath)).body["SAP__Messages"]).toMatchObject([{ message: "Bad product", target: "Product" }]);
    expect((await send("POST", `${path}/${NS}.Discard`, {})).status).toBe(204);
  });

  it("creates a draft with EML (%is_draft) and in a changeset", async () => {
    const copy = await send("POST", `LOrder(OrderNo='00000001',DraftUUID=${NONE},IsActiveEntity=true)/${NS}.copyOrder`, {});
    expect(copy.status, JSON.stringify(copy.body)).toBeLessThan(300);
    expect(copy.body).toMatchObject({ OrderNo: "00000000", IsActiveEntity: false, Description: "Copy of Again" });
    const path = draftOrder(copy.body["DraftUUID"]);
    expect(values(await send("GET", `${path}/_Item`))).toMatchObject([{ OrderNo: "00000000", ItemNo: "0000", Product: "Copied" }]);
    // the copy of a draft is a draft of its own
    const again = await send("POST", `${path}/${NS}.copyOrder`, {});
    expect(again.status, JSON.stringify(again.body)).toBeLessThan(300);
    expect(again.body).toMatchObject({ OrderNo: "00000000", IsActiveEntity: false, Description: "Copy of Copy of Again" });
    expect(again.body["DraftUUID"]).not.toBe(copy.body["DraftUUID"]);
    expect((await send("POST", `${path}/${NS}.Activate`, {})).body).toMatchObject({ OrderNo: "00000003", Description: "Copy of Again" });
    expect((await send("POST", `${draftOrder(again.body["DraftUUID"])}/${NS}.Discard`, {})).status).toBe(204);

    const boundary = "batch_late_draft";
    const body = batchBody(
      boundary,
      [
        { method: "POST", url: "LOrder", body: { Description: "Batch" }, contentId: "1" },
        { method: "POST", url: "$1/_Item", body: { Product: "B1" }, contentId: "2" },
      ],
      true,
    );
    const response = await draft.app.inject({ method: "POST", url: `${SERVICE}$batch`, headers: { "content-type": `multipart/mixed;boundary=${boundary}` }, payload: body });
    expect(response.statusCode, response.body).toBe(200);
    const uuid = /Location: .*LOrder\(OrderNo='00000000',DraftUUID=([0-9a-f-]{36}),IsActiveEntity=false\)/.exec(response.body)?.[1];
    expect(uuid, response.body).toBeDefined();
    expect(values(await send("GET", `${draftOrder(uuid)}/_Item`))).toMatchObject([{ Product: "B1" }]);
    expect((await send("POST", `${draftOrder(uuid)}/${NS}.Discard`, {})).status).toBe(204);
  });

  it("discards an edit: the active instance has no draft any more, its draft has gone", async () => {
    const activePath = `LOrder(OrderNo='00000001',DraftUUID=${NONE},IsActiveEntity=true)`;
    const edited = await send("POST", `${activePath}/${NS}.Edit`, { PreserveChanges: true });
    const path = `LOrder(OrderNo='00000001',DraftUUID=${String(edited.body["DraftUUID"])},IsActiveEntity=false)`;
    expect((await send("POST", `${activePath}/${NS}.Edit`, { PreserveChanges: true })).status).toBe(409);
    expect((await send("GET", `${path}/SiblingEntity`)).body).toMatchObject({ IsActiveEntity: true, DraftUUID: NONE });
    expect((await send("DELETE", path)).status).toBe(204);
    expect((await send("GET", path)).status).toBe(404);
    expect((await send("GET", activePath)).body).toMatchObject({ HasDraftEntity: false, Description: "Again" });
    expect((await draft.pglite.query("SELECT 1 FROM zrt_lord_d UNION ALL SELECT 1 FROM zrt_litem_d UNION ALL SELECT 1 FROM rapt_draft_admin")).rows).toEqual([]);
    expect((await send("DELETE", activePath)).status).toBe(204);
    expect((await send("GET", activePath)).status).toBe(404);
  });
});

describe.skipIf(chromium() === undefined)("late numbering with draft in the UI (D240)", () => {
  it("creates an order with an item in the browser, and edits it", async () => {
    const fixture = generatedVariant({
      ...DRAFT_FILES,
      "zrt_ui_travel.srvd.srvdsrv": () => "@EndUserText.label: 'Orders'\ndefine service ZRT_UI_TRAVEL {\n  expose ZRT_C_LOrder as LOrder;\n  expose ZRT_C_LItem as LItem;\n}\n",
    });
    const t = await writableApp(fixture, { ui: { dir: path.join((await fixture).dir, "ui"), resourcesFrom: fileURLToPath(new URL("..", import.meta.url)) } });
    const browser = await (chromium() as NonNullable<ReturnType<typeof chromium>>).launch();
    try {
      await t.app.listen({ port: 0, host: "127.0.0.1" });
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      await page.goto(`http://127.0.0.1:${(t.app.server.address() as { port: number }).port}/`);
      const field = (name: string): string => `${id("LOrderObject", `field_Order_${name}`)}-inner`;
      await page.locator(id("LOrderList", "create")).click();
      await page.locator(field("Description")).waitFor({ timeout: 60_000 });
      await page.waitForFunction("location.hash.includes('IsActiveEntity=false')", undefined, { timeout: 30_000 });
      await page.locator(field("Description")).fill("In the browser");
      await page.locator(field("Description")).press("Tab");
      await expect.poll(async () => ((await request("GET", "LOrder?$filter=IsActiveEntity eq false", undefined, t)).body["value"] as Array<Record<string, unknown>>).map((o) => o["Description"]), { timeout: 10_000 }).toEqual(["In the browser"]);
      await page.locator(id("LOrderObject", "save")).click();
      await page.waitForFunction("location.hash.includes('IsActiveEntity=true')", undefined, { timeout: 30_000 });
      expect(await page.evaluate("location.hash")).toContain("OrderNo='00000001',DraftUUID=00000000-0000-0000-0000-000000000000");
      await page.locator(id("LOrderObject", "edit")).click();
      await page.waitForFunction("location.hash.includes('IsActiveEntity=false')", undefined, { timeout: 30_000 });
      await page.locator(id("LOrderObject", "cancel")).click();
      await page.locator(".sapMMessageBox button", { hasText: "Discard" }).first().click();
      await page.waitForFunction("location.hash.includes('IsActiveEntity=true')", undefined, { timeout: 30_000 });
      expect((await request("GET", "LOrder", undefined, t)).body["value"]).toMatchObject([{ OrderNo: "00000001", HasDraftEntity: false }]);
    } finally {
      await browser.close();
      await t.close();
    }
  }, 240_000);
});
