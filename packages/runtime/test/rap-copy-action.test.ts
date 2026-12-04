/**
 * The copy action of an instance hierarchy (D118): `instance hierarchy … { copy action …; }` in the
 * BDEF, an instance-bound factory action implemented in the behavior pool. A BO of nodes (a CDS
 * hierarchy on the root entity, feature control of the copy) and a draft BO of folders (the
 * hierarchy on the child entity, the copy made in the draft, then activated).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatedVariant, SERVICE, writableApp, type TestApp } from "./helpers.js";

const NS = "com.sap.gateway.srvd.zrt_ui_travel.v0001";
const lf = (content: string): string => content.replace(/\r\n/g, "\n");

const CLASS_XML = (name: string): string => `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <VSEOCLASS>
    <CLSNAME>${name.toUpperCase()}</CLSNAME>
    <LANGU>E</LANGU>
    <DESCRIPT>Behavior pool</DESCRIPT>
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

const POOL = (name: string, bdef: string): string => `CLASS ${name} DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF ${bdef}.
ENDCLASS.

CLASS ${name} IMPLEMENTATION.
ENDCLASS.
`;

// the nodes: a CDS hierarchy on the root entity of the BO

const NODE_TABLE = `@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Nodes'
define table entity ZRT_NODE
{
  key NodeId   : abap.char(4);
      ParentId : abap.char(4);
      Name     : abap.char(40);
      Seq      : abap.int4;
}
`;

const NODE = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Node'
@OData.hierarchy.recursiveHierarchy: [{ entity.name: 'ZRT_I_NodeHier' }]
define root view entity ZRT_I_Node
  as select from ZRT_NODE
  association of many to one ZRT_I_Node as _Parent on $projection.ParentId = _Parent.NodeId
{
  key NodeId,
      ParentId,
      Name,
      Seq,
      _Parent
}
`;

const NODE_HIERARCHY = `define hierarchy ZRT_I_NodeHier
  as parent child hierarchy(
    source ZRT_I_Node
    child to parent association _Parent
    start where ParentId is initial
    siblings order by Seq ascending
  )
{
  key NodeId,
      ParentId,
      Name
}
`;

const NODE_BDEF = `managed implementation in class zbp_rt_i_node unique;
strict ( 2 );

define behavior for ZRT_I_Node alias Node
persistent table zrt_node
lock master
authorization master ( global )
{
  create;
  update;
  delete;
  field ( readonly : update ) NodeId;

  instance hierarchy ZRT_I_NodeHier
  {
    copy action ( features : instance ) copyNode;
  }
}
`;

const NODE_POOL = `CLASS lhc_node DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR Node RESULT result.

    METHODS get_instance_features FOR INSTANCE FEATURES
      IMPORTING keys REQUEST requested_features FOR Node RESULT result.

    METHODS copyNode FOR MODIFY
      IMPORTING keys FOR ACTION Node~copyNode.
ENDCLASS.

CLASS lhc_node IMPLEMENTATION.

  METHOD get_global_authorizations.
    result-%create = if_abap_behv=>auth-allowed.
    result-%update = if_abap_behv=>auth-allowed.
    result-%delete = if_abap_behv=>auth-allowed.
    result-%action-copyNode = if_abap_behv=>auth-allowed.
  ENDMETHOD.

  METHOD get_instance_features.
    " A root node cannot be copied.
    READ ENTITIES OF zrt_i_node IN LOCAL MODE
      ENTITY Node
        FIELDS ( ParentId ) WITH CORRESPONDING #( keys )
      RESULT DATA(nodes)
      FAILED failed.

    result = VALUE #( FOR node IN nodes
                      ( %tky             = node-%tky
                        %action-copyNode = COND #( WHEN node-ParentId IS INITIAL
                                                   THEN if_abap_behv=>fc-o-disabled
                                                   ELSE if_abap_behv=>fc-o-enabled ) ) ).
  ENDMETHOD.

  METHOD copyNode.
    " The copy is a sibling of the node, after it: its key is the key of the node followed by C.
    DATA copies TYPE TABLE FOR CREATE zrt_i_node\\\\Node.

    READ ENTITIES OF zrt_i_node IN LOCAL MODE
      ENTITY Node
        ALL FIELDS WITH CORRESPONDING #( keys )
      RESULT DATA(nodes).

    LOOP AT keys INTO DATA(key).
      READ TABLE nodes INTO DATA(node) WITH KEY NodeId = key-NodeId.
      IF sy-subrc <> 0.
        CONTINUE.
      ENDIF.
      APPEND VALUE #( %cid     = key-%cid
                      NodeId   = |{ node-NodeId }C|
                      ParentId = node-ParentId
                      Name     = |Copy of { node-Name }|
                      Seq      = node-Seq + 1 ) TO copies.
    ENDLOOP.

    MODIFY ENTITIES OF zrt_i_node IN LOCAL MODE
      ENTITY Node
        CREATE FIELDS ( NodeId ParentId Name Seq ) WITH copies
      MAPPED DATA(created).

    mapped-node = created-node.
  ENDMETHOD.

ENDCLASS.
`;

// the folders of a directory: a draft BO, the CDS hierarchy on its child entity

const DIR_TABLE = `@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Directories'
define table entity ZRT_DIR
{
  key DirId         : abap.char(4);
      Name          : abap.char(40);
      LastChangedAt : abap.utcl;
}
`;

const FOLDER_TABLE = `@ClientHandling.type: #CLIENT_DEPENDENT
@AbapCatalog.deliveryClass: #APPLICATION_DATA
@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Folders'
define table entity ZRT_FOLDER
{
  key DirId    : abap.char(4);
  key FolderId : abap.char(4);
      ParentId : abap.char(4);
      Name     : abap.char(40);
      Seq      : abap.int4;
}
`;

const DIR = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Directory'
define root view entity ZRT_I_Dir
  as select from ZRT_DIR
  composition [0..*] of ZRT_I_Folder as _Folder
{
  key DirId,
      Name,
      @Semantics.systemDateTime.lastChangedAt: true
      LastChangedAt,
      _Folder
}
`;

const FOLDER = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Folder'
define view entity ZRT_I_Folder
  as select from ZRT_FOLDER
  association to parent ZRT_I_Dir as _Dir on $projection.DirId = _Dir.DirId
  association of many to one ZRT_I_Folder as _Parent on $projection.ParentId = _Parent.FolderId
{
  key DirId,
  key FolderId,
      ParentId,
      Name,
      Seq,
      _Dir,
      _Parent
}
`;

// the projections exposed by the service: the hierarchy actions are reused with use action
const DIR_PROJECTION = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Directory'
define root view entity ZRT_C_Dir
  provider contract transactional_query
  as projection on ZRT_I_Dir
{
  key DirId,
      Name,
      LastChangedAt,
      _Folder : redirected to composition child ZRT_C_Folder
}
`;

const FOLDER_PROJECTION = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Folder'
@OData.hierarchy.recursiveHierarchy: [{ entity.name: 'ZRT_I_FolderHier' }]
define view entity ZRT_C_Folder
  as projection on ZRT_I_Folder
{
  key DirId,
  key FolderId,
      ParentId,
      Name,
      Seq,
      _Dir    : redirected to parent ZRT_C_Dir,
      _Parent : redirected to ZRT_C_Folder
}
`;

const DIR_PROJECTION_BDEF = `projection;
strict ( 2 );
use draft;

define behavior for ZRT_C_Dir alias Dir
{
  use create;
  use update;
  use delete;

  use action Edit;
  use action Activate;
  use action Discard;
  use action Resume;
  use action Prepare;

  use association _Folder { create; with draft; }
}

define behavior for ZRT_C_Folder alias Folder
{
  use update;
  use delete;

  use action copyFolder;

  use association _Dir { with draft; }
}
`;

const FOLDER_HIERARCHY = `define hierarchy ZRT_I_FolderHier
  as parent child hierarchy(
    source ZRT_I_Folder
    child to parent association _Parent
    start where ParentId is initial
    siblings order by Seq ascending
  )
{
  key DirId,
  key FolderId,
      ParentId,
      Name
}
`;

const DIR_BDEF = `managed implementation in class zbp_rt_i_dir unique;
strict ( 2 );
with draft;

define behavior for ZRT_I_Dir alias Dir
persistent table zrt_dir
draft table zrt_d_dir
lock master total etag LastChangedAt
authorization master ( global )
{
  create;
  update;
  delete;
  field ( readonly : update ) DirId;
  field ( readonly ) LastChangedAt;
  association _Folder { create; with draft; }

  draft action Edit;
  draft action Activate optimized;
  draft action Discard;
  draft action Resume;
  draft determine action Prepare;
}

define behavior for ZRT_I_Folder alias Folder
persistent table zrt_folder
draft table zrt_d_folder
lock dependent by _Dir
authorization dependent by _Dir
{
  update;
  delete;
  field ( readonly ) DirId;
  field ( readonly : update ) FolderId;
  association _Dir { with draft; }

  instance hierarchy ZRT_I_FolderHier
  {
    copy action copyFolder;
  }
}
`;

const DIR_POOL = `CLASS lhc_dir DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR Dir RESULT result.
ENDCLASS.

CLASS lhc_dir IMPLEMENTATION.

  METHOD get_global_authorizations.
    result-%create = if_abap_behv=>auth-allowed.
    result-%update = if_abap_behv=>auth-allowed.
    result-%delete = if_abap_behv=>auth-allowed.
  ENDMETHOD.

ENDCLASS.

CLASS lhc_folder DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS copyFolder FOR MODIFY
      IMPORTING keys FOR ACTION Folder~copyFolder.
ENDCLASS.

CLASS lhc_folder IMPLEMENTATION.

  METHOD copyFolder.
    " The copy is a sibling of the folder in the same directory, in the draft or the active
    " instance of the folder: its key is the key of the folder followed by C.
    DATA copies TYPE TABLE FOR CREATE zrt_i_dir\\\\Dir\\_Folder.

    READ ENTITIES OF zrt_i_dir IN LOCAL MODE
      ENTITY Folder
        ALL FIELDS WITH CORRESPONDING #( keys )
      RESULT DATA(folders).

    LOOP AT keys INTO DATA(key).
      READ TABLE folders INTO DATA(folder) WITH KEY DirId = key-DirId FolderId = key-FolderId.
      IF sy-subrc <> 0.
        CONTINUE.
      ENDIF.
      APPEND VALUE #( %is_draft = key-%is_draft
                      DirId     = folder-DirId
                      %target   = VALUE #( ( %cid      = key-%cid
                                             %is_draft = key-%is_draft
                                             FolderId  = |{ folder-FolderId }C|
                                             ParentId  = folder-ParentId
                                             Name      = |Copy of { folder-Name }|
                                             Seq       = folder-Seq + 1 ) ) ) TO copies.
    ENDLOOP.

    MODIFY ENTITIES OF zrt_i_dir IN LOCAL MODE
      ENTITY Dir
        CREATE BY \\_Folder FIELDS ( FolderId ParentId Name Seq ) WITH copies
      MAPPED DATA(created).

    mapped-folder = created-folder.
  ENDMETHOD.

ENDCLASS.
`;

// A (A1, A2), B; the directory D1: F1 (F2)
const SEED = `INSERT INTO zrt_node (nodeid, parentid, name, seq) VALUES
 ('A', '', 'Alpha', 1), ('A1', 'A', 'Alpha one', 1), ('A2', 'A', 'Alpha two', 3), ('B', '', 'Beta', 2);
INSERT INTO zrt_dir (dirid, name, lastchangedat) VALUES ('D1', 'Documents', '2026-01-01T00:00:00Z');
INSERT INTO zrt_folder (dirid, folderid, parentid, name, seq) VALUES ('D1', 'F1', '', 'Projects', 1), ('D1', 'F2', 'F1', 'Archive', 1);`;

let test: TestApp;

beforeAll(async () => {
  test = await writableApp(
    generatedVariant({
      "zrt_node.ddls.asddls": NODE_TABLE,
      "zrt_i_node.ddls.asddls": NODE,
      "zrt_i_nodehier.ddls.asddls": NODE_HIERARCHY,
      "zrt_i_node.bdef.asbdef": NODE_BDEF,
      "zbp_rt_i_node.clas.abap": POOL("zbp_rt_i_node", "zrt_i_node"),
      "zbp_rt_i_node.clas.locals_imp.abap": NODE_POOL,
      "zbp_rt_i_node.clas.xml": CLASS_XML("zbp_rt_i_node"),
      "zrt_dir.ddls.asddls": DIR_TABLE,
      "zrt_folder.ddls.asddls": FOLDER_TABLE,
      "zrt_i_dir.ddls.asddls": DIR,
      "zrt_i_folder.ddls.asddls": FOLDER,
      "zrt_i_folderhier.ddls.asddls": FOLDER_HIERARCHY,
      "zrt_i_dir.bdef.asbdef": DIR_BDEF,
      "zbp_rt_i_dir.clas.abap": POOL("zbp_rt_i_dir", "zrt_i_dir"),
      "zbp_rt_i_dir.clas.locals_imp.abap": DIR_POOL,
      "zbp_rt_i_dir.clas.xml": CLASS_XML("zbp_rt_i_dir"),
      "zrt_c_dir.ddls.asddls": DIR_PROJECTION,
      "zrt_c_folder.ddls.asddls": FOLDER_PROJECTION,
      "zrt_c_dir.bdef.asbdef": DIR_PROJECTION_BDEF,
      "zrt_ui_travel.srvd.srvdsrv": (c) =>
        lf(c).replace("  expose ZRT_C_Booking as Booking;", "  expose ZRT_C_Booking as Booking;\n  expose ZRT_I_Node as Node;\n  expose ZRT_C_Dir as Directory;\n  expose ZRT_C_Folder as Folder;"),
    }),
  );
  await test.pglite.exec(SEED);
}, 240_000);

afterAll(async () => {
  await test?.close();
});

type Response = { status: number; body: Record<string, unknown> };

async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
  const response = await test.app.inject({
    method,
    url: `${SERVICE}${path}`,
    headers: { accept: "application/json", "content-type": "application/json", "if-match": "*" },
    ...(method === "POST" ? { payload: JSON.stringify(body ?? {}) } : {}),
  });
  return { status: response.statusCode, body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>) };
}

describe("copy action of an instance hierarchy (D118)", () => {
  it("is a bound action returning the copy, named by Hierarchy.RecursiveHierarchyActions", async () => {
    const xml = (await test.app.inject({ method: "GET", url: `${SERVICE}$metadata` })).body;
    expect(xml).toMatch(/<Action Name="copyNode" IsBound="true" EntitySetPath="_it">\s*<Parameter Name="_it" Type="SAP__self.NodeType" Nullable="false"\/>\s*<ReturnType Type="SAP__self.NodeType" Nullable="false"\/>/);
    expect(xml).toMatch(
      new RegExp(`<Annotation Term="Hierarchy.RecursiveHierarchyActions" Qualifier="ZRT_I_NodeHier">\\s*<Record>\\s*<PropertyValue Property="CopyAction" String="${NS}.copyNode"/>`),
    );
    expect(xml).toContain(`<PropertyValue Property="CopyAction" String="${NS}.copyFolder"/>`);
    expect(xml).toContain('<Annotation Term="Core.OperationAvailable" Path="_it/__OperationControl/copyNode"/>');
  });

  it("creates the copy of the node with the behavior pool, returns it, and the hierarchy shows it", async () => {
    const copy = await call("POST", `Node('A1')/${NS}.copyNode`);
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    expect(copy.body).toMatchObject({ NodeId: "A1C", ParentId: "A", Name: "Copy of Alpha one", Seq: 2 });
    expect((await call("GET", "Node('A1C')")).body).toMatchObject({ NodeId: "A1C", Name: "Copy of Alpha one" });
    // the copy is a sibling of the node, after it (Seq), in the recursive hierarchy
    const top = "com.sap.vocabularies.Hierarchy.v1.TopLevels(HierarchyNodes=$root/Node,HierarchyQualifier='ZRT_I_NodeHier',NodeProperty='NodeId')";
    const tree = await call("GET", `Node?$apply=${encodeURIComponent(top)}&$select=NodeId,DistanceFromRoot`);
    expect((tree.body["value"] as Array<Record<string, unknown>>).map((r) => [r["NodeId"], r["DistanceFromRoot"]])).toEqual([
      ["A", 0],
      ["A1", 1],
      ["A1C", 1],
      ["A2", 1],
      ["B", 0],
    ]);
  });

  it("follows its feature control: a root node cannot be copied", async () => {
    const nodes = await call("GET", "Node?$select=NodeId,__OperationControl&$filter=NodeId eq 'A' or NodeId eq 'A2'&$orderby=NodeId");
    expect(nodes.body["value"]).toEqual([
      expect.objectContaining({ NodeId: "A", __OperationControl: { copyNode: false } }),
      expect.objectContaining({ NodeId: "A2", __OperationControl: { copyNode: true } }),
    ]);
    const refused = await call("POST", `Node('A')/${NS}.copyNode`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: { message: "The action copyNode is not possible for Node('A')" } });
    expect((await call("GET", "Node('AC')")).status).toBe(404);
  });

  it("copies a folder of a draft into the draft, and the activation keeps the copy", async () => {
    const edit = await call("POST", `Directory(DirId='D1',IsActiveEntity=true)/${NS}.Edit`, { PreserveChanges: true });
    expect(edit.status, JSON.stringify(edit.body)).toBe(201);
    const copy = await call("POST", `Folder(DirId='D1',FolderId='F2',IsActiveEntity=false)/${NS}.copyFolder`);
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    expect(copy.body).toMatchObject({ DirId: "D1", FolderId: "F2C", ParentId: "F1", Name: "Copy of Archive", IsActiveEntity: false });
    // the copy is a draft, under the draft of the directory
    expect((await call("GET", "Folder(DirId='D1',FolderId='F2C',IsActiveEntity=false)")).status).toBe(200);
    expect((await call("GET", "Folder(DirId='D1',FolderId='F2C',IsActiveEntity=true)")).status).toBe(404);
    const drafts = await call("GET", "Directory(DirId='D1',IsActiveEntity=false)/_Folder?$select=FolderId&$orderby=FolderId");
    expect((drafts.body["value"] as Array<Record<string, unknown>>).map((r) => r["FolderId"])).toEqual(["F1", "F2", "F2C"]);
    expect((await call("POST", `Directory(DirId='D1',IsActiveEntity=false)/${NS}.Activate`)).status).toBe(201);
    expect((await call("GET", "Folder(DirId='D1',FolderId='F2C',IsActiveEntity=true)")).body).toMatchObject({ ParentId: "F1", Name: "Copy of Archive" });
  });
});
