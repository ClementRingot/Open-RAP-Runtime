# Feature coverage: managed RAP BO

Target (decision D14): all the features of a managed RAP BO; draft came afterwards (D54).
This table is updated at each milestone.

Legend: ✅ supported and tested · 🟡 partial or not covered by a test (see the note) ·
⏳ planned (milestone given) · ❌ out of scope (reason given).

Since M1, all the constructs of these tables are parsed and represented in the IR, with a
positioned diagnostic for those that are out of scope; the status gives the behavior of the
generated application. The tests of M4 use the Travel/Booking fixture and its variants
(`packages/runtime/test/variants.ts`, `rap-variant*.test.ts` tests) which add what the fixture
does not use: numbering, global feature control, saver (additional, unmanaged), ABAP SQL,
dependent ETag, remote APIs.

## BDEF: header and entities

| Feature | Status | Note |
|---|---|---|
| `managed implementation in class … unique` | ✅ | |
| `strict`, `strict ( 2 )` | ✅ | Accepted; the strict rules are those of SAP, the tool does not check them all again. |
| `define root behavior for` / child entity, `alias` | ✅ | |
| `persistent table`, `mapping for … corresponding` | ✅ | |
| `lock master`, `lock dependent by` | ✅ | PostgreSQL row lock on the instance of the lock master (`FOR UPDATE NOWAIT`, cause `locked`, 409); one LUW at a time per process (D11). Conflict with another transaction tested on PostgreSQL (`rap-locks.test.ts`), including a lock refused in EML: the LUW goes on. |
| `etag master` | ✅ | `If-Match` required (428), stale ETag 412, `*` accepted; in a change set, compared with the state read before it (D32). |
| `etag dependent by` | ✅ | ETag of the master (`@odata.etag`, `Core.OptimisticConcurrency` through the navigation), checked on changes; a change of the dependent entity changes the ETag of the master (D32). Test `rap-variant-etag.test.ts`. |
| `authorization master ( global )`, `( instance )`, `( global, instance )` | ✅ | Handlers called outside local mode; refusal → 403. |
| `authorization dependent by` | ✅ | Check of the master (`%update`) for the operations of the dependent entity. |
| `AUTHORITY-CHECK OBJECT … ID … FIELD …` (`DUMMY`, `sy-subrc` 0/4/12) | ✅ | Authorization objects of abapGit (SUSO), roles of `rapt/authorizations.json` given by the roles of the OIDC token, values from the claims (D34). Tests `rap-authorizations.test.ts`, `keycloak.test.ts`. |
| Managed `early numbering` (UUID) | ✅ | |
| External numbering (key given, `mandatory : create`, `readonly : update`) | ✅ | |
| Unmanaged `early numbering` (`FOR NUMBERING` handler) | ✅ | Direct creation (`rap-variant-features.test.ts`) and creation by association, deep create included (`FOR CREATE Travel\_Booking`, one call for all the parents, `failed`/`reported`; `rap-variant-numbering.test.ts`). In a draft: new drafts, their children and deep inserts, with `%is_draft` on (D206; `draft-numbering.test.ts`). |
| `late numbering` | ✅ | Managed BO, with draft too (key `DraftUUID`, D240): `%pid` and preliminary keys, `adjust_numbers` in the late save phase, final keys in OData (D109); `CONVERT KEY` (D150). Test `rap-late-numbering.test.ts`. |
| `with additional save`, `with unmanaged save` (header or entity, `with full data`) | ✅ | Saver class `lsc_…`: `save_modified` and `cleanup`; unmanaged: reads and locks through the CDS view (D30). Tests `rap-variant-additional-save`, `rap-variant-unmanaged-save`. |
| Saver inheriting from `cl_abap_behavior_saver_failed` (`failed` in `save_modified`) | ✅ | Rolls back the LUW, managed write included; message returned to the client. |
| `with draft`, `draft table`, `total etag`, `draft action Edit / Activate optimized / Discard / Resume`, `draft determine action Prepare` | ✅ | Draft tables, `IsActiveEntity`, exclusive lock, activation by the managed runtime (D54); `SiblingEntity` in paths, `$filter` and `$expand`, the draft of the user only; the determinations on modify run on each change of the draft, `Prepare` runs what it names and returns the messages (`204`, the messages in `sap-messages`; `Edit` and `Activate` answer `201` and the `Location` of the result, D88), instance actions run on a draft (D81); `rapt abapgit` writes the draft tables SAP needs when the project does not define them, and `rapt check` checks them as SAP does: defined, a field per element of the same type, the admin include, the client, `DRAFTUUID` with late numbering; a CDS table entity as draft table (D164); the lock of a draft ends 15 minutes after its last change, and a draft whose active instance changed since then (`total etag`) cannot be resumed, only discarded (D188); a draft not changed for 28 days is discarded (D200); the administrative data as on SAP BAIP, entity set `I_DraftAdministrativeData` with `DraftEntityType` and the `…ByMe` booleans for the user of the request, `DraftEntityCreationDateTime` and `DraftEntityLastChangeDateTime` on the draft entities (D87). See the gaps in [KNOWN_GAPS.md](../KNOWN_GAPS.md). |
| Singleton root of a business configuration (pattern of the SAP generator of a Maintenance Object) | ✅ | D168: a literal key, the max of the change times without GROUP BY over `I_Language`, `with draft` and `with unmanaged save` on the root (no table), `draft action ( features : instance ) Edit` with `%action-Edit` in the features and the global authorization, the codes of a table of delivery class C as draft children (a key given twice `409`), the keys asked in a dialog before a draft is created. The maintenance object `<name>.smbc.json` (checked against the service; `skipRootEntity` opens the singleton, without a list report: D170) and the launchpad app *Custom Business Configurations* (catalog `RAPT_BC_BUSINESS_CONFIGURATIONS`, the configurations whose service the user may call; name, description, application, grouped by configuration group: D170). Not used: `appConfiguration`, `transportObject`. `rapt generate <src> bcobject <table>` writes it all from a table of codes, as the wizard of ADT with *No Transport*, with its text table (foreign key `#TEXT_KEY`: a text entity, `localized`, a *Texts* facet). |
| `unmanaged` implementation | ❌ | Out of the target (managed BO). |
| `with privileged mode` | ✅ | `PRIVILEGED` skips the authorization checks. |
| `changedocuments master [asynchronous] [utc] ( Object )`, `changedocuments dependent [by _Assoc]`, `changedocuments ( create : …, update : …, delete : … )` | 🟡 | Written by the managed runtime when it saves the active instances: one document per instance of the master (header and items, old and new values of the fields typed with a data element with the change document flag or a CDS simple type `changeDocumentRelevant`), as the logging options say; read with `cl_chdo_read_tools`, filtered by the database (D119). The change document object (`.chdo.xml`) is required (BDEF037). `asynchronous` written in the same commit; `I_ChangeDocument_2` not provided. See [KNOWN_GAPS.md](../KNOWN_GAPS.md). |
| Change history of the object page (enhanced mode): a section *Change History* on the object page of a change documents master, with the items of its change documents (date, user, object, field, old and new values), read with the rights of the user from `$changes/<EntitySet>(<key>)`; `ui.changeHistory: false` turns it off (D146) | ✅ | Not in standard mode (UIX005). Tests `change-history.test.ts` (compiler, runtime), `ui-change-history.test.ts` (browser). |
| `event`, `extensible` | ❌ | No equivalent infrastructure. |

## Operations

| Feature | Status | Note |
|---|---|---|
| `create`, `update`, `delete` | ✅ | OData (POST, PATCH, PUT, DELETE) and EML. |
| `internal create/update/delete` | ✅ | Available in EML, not exposed in OData (405). |
| Cascading delete of the compositions | ✅ | |
| `association _X { create; }` (create by association) | ✅ | OData (navigation, deep insert) and EML. |
| `( features : instance )` on the operations | ✅ | `__EntityControl`, `__OperationControl`; refused operation → 409. |
| `( features : global )` | ✅ | `FOR GLOBAL FEATURES` handler; refused operation → 409; exposed like the instance feature control (`__EntityControl`), Delete button disabled in the UI. |
| `( precheck )` | ✅ | create, update, delete, actions, create by association. |

## Fields

| Feature | Status | Note |
|---|---|---|
| `readonly` | ✅ | Ignored for an OData consumer (D25); changeable in local mode. |
| `mandatory` | ✅ | No runtime check, as in RAP (D20). In `enhanced` mode (D45): checked on save, without a validation, one message per field. |
| `numbering : managed` | ✅ | |
| `readonly : update`, `mandatory : create` | ✅ | |
| `readonly : create`, `mandatory : update` (ABAP 9.19, SAP BAIP 2605) | ✅ | D161: a value on create is not taken (ignored, `400` in a new draft); `mandatory : update` is a hint (checked on save in `enhanced` mode). `$metadata` to confirm on the trial (round 3). |
| `features : instance` (dynamic field feature control) | ✅ | `__FieldControl` (`Common.FieldControl`), change of a read-only field refused (400), field not editable in the UI; in a draft, computed on the draft (the handler reads it with `%is_draft`) and enforced on its changes (D173); the activation applies the draft without checking it again on the active instance (D182). |
| `suppress` | ✅ | Property absent from the service. |

## Actions and functions

| Feature | Status | Note |
|---|---|---|
| Instance action, `result [1] $self` | ✅ | |
| Action without a result | ✅ | 204 in OData. |
| Result `entity …`, cardinalities `[0..*]` | ✅ | Collection of entities of another entity set. |
| `internal action` | ✅ | Available in EML, not exposed in OData. |
| `static action` | ✅ | Bound to the collection; result `$self` = the created instance. |
| `factory action` | ✅ | The result is the instance of `mapped` for the `%cid` of the call. |
| `copy action` in `instance hierarchy` (D118) | 🟡 | An instance-bound factory action of one instance implemented in the behavior pool, also on a draft; `Hierarchy.RecursiveHierarchyActions/CopyAction` in the `$metadata`. Not yet: the reorder action, the hierarchy index field, the ascending and descending associations (BDEF003). |
| Action parameter (`parameter` to an abstract entity) | ✅ | |
| `( features : instance )` on an action | ✅ | `Core.OperationAvailable` through `__OperationControl`. |
| `( features : global )` on an action | ✅ | Instance action: `Core.OperationAvailable` through `__OperationControl` (one value for all the instances); static action: check at runtime only. |
| Instance `function` | ✅ | GET; abstract entity result (complex type). |
| `static function` | ✅ | GET on the collection. |
| `determine action` | ❌ | Planned after the MVP. |

## Determinations and validations

| Feature | Status | Note |
|---|---|---|
| `determination … on modify` (triggers `create`, `field`) | ✅ | D21 semantics, in rounds; an internal action run from a determination. Also at the end of a `MODIFY ENTITIES` of a consumer: background operation, job, event handler, test (D185). |
| `update`, `delete` triggers | ✅ | `delete`: the determination receives the keys of the deleted instances (still in the database until the save). |
| `determination … on save` | ✅ | |
| `validation … on save` | ✅ | Failure → 400 and rollback of the LUW. |

## Messages and responses

| Feature | Status | Note |
|---|---|---|
| `failed`, `reported`, `mapped` | ✅ | |
| `new_message_with_text` | ✅ | |
| `new_message` (T100 message class, MSAG) | ✅ | OData code `CLASS/NNN`. |
| Exception classes implementing `if_abap_behv_message` | ✅ | Clean-room `cx_root` base (D24); attributes of the message resolved by name. |
| `%element` → OData `target` | ✅ | Relative to the resource of the request, otherwise absolute `/Set(key)/Property`. |
| Severities → OData error or `sap-messages` header | ✅ | |
| `%state_area`, state messages | ✅ | Draft: the messages of the validations run by `Prepare` are stored per instance, read in `SAP__Messages` (`Common.Messages`); a `%state_area` without message removes the messages of its area (D81). Without draft, transition messages. |

## EML in the ABP

| Feature | Status | Note |
|---|---|---|
| `READ ENTITIES` / `READ ENTITY` (`FIELDS`, `ALL FIELDS`, `FROM`), `RESULT`, `FAILED`, `REPORTED` | ✅ | Lowered by our pass (D2). |
| `READ … BY \_assoc`, `LINK` | ✅ | |
| `READ … EXECUTE` (functions) | ✅ | |
| `MODIFY ENTITIES` `CREATE`, `UPDATE`, `DELETE`, `EXECUTE` (`FIELDS`, `SET FIELDS`, `FROM`, `AUTO FILL CID`) | ✅ | Including the forms abaplint does not parse (`AUTO FILL CID SET FIELDS`). |
| `MODIFY … CREATE BY \_assoc` | ✅ | |
| `IN LOCAL MODE`, `PRIVILEGED` | ✅ | Local mode: neither authorization nor feature control, read-only fields changeable. |
| `COMMIT ENTITIES`, `ROLLBACK ENTITIES` in a handler | ✅ | Forbidden, as in RAP (runtime error). |
| `CONVERT KEY OF … FROM [TEMPORARY] … TO …`, `COMMIT ENTITIES BEGIN` … `COMMIT ENTITIES END` (D150) | ✅ | The final keys of late numbering in the saver methods and between `BEGIN` and `END` of a transaction owner (background operation, application job); ABP006 on an entity without late numbering. Tests `rap-late-numbering.test.ts`, `abap-generate.test.ts`. |
| `%is_draft` in `%tky` and in the creations of a draft BO | 🟡 | The indicator of the instance (D110): a creation with it on makes a new draft, a read of the other image works. Not yet: changing the other image. |
| `GET PERMISSIONS`, `SET LOCKS` (short and long form, `ONLY` clauses) | ✅ | D233. Test `eml-permissions.test.ts`. |
| Dynamic forms: `MODIFY ENTITIES OPERATIONS`, `READ ENTITIES OPERATIONS`, `GET PERMISSIONS OPERATIONS`, `SET LOCKS` of a table, `COMMIT ENTITIES RESPONSES`, `CONVERT KEY OF (name)` | ✅ | D239. Test `eml-dynamic.test.ts`. |
| Secondary keys of the derived types: `entity`, `cid`, `draft`, `pid`, `id` | ✅ | D241. |
| `RELATING TO`, `AUGMENTING` | ❌ | Diagnostic ABP005/ABP007. |
| RAP business events: `event` (flat parameter), `TABLE FOR EVENT`, `RAISE ENTITY EVENT` in the late save phase, RAP event handler classes (`FOR EVENTS OF`, `FOR ENTITY EVENT`), event bindings (EVTB) (D134) | ✅ | Consumed after the commit, each handler in its own LUW; CloudEvents POSTed to `EVENTS_URL`; state in `rapt_event`. Tests `events.test.ts`. |
| Application jobs: job catalog entries (SAJC) and templates (SAJT), `if_apj_rt_run`, `if_apj_dt_exec_object` / `if_apj_rt_exec_object`, `cl_apj_rt_api` (`schedule_job`, `get_job_status`, `cancel_job`, `generate_jobkey`, `get_job_runtime_info`) (D135) | ✅ | Run by the scheduler of the application as the scheduling user, each in its own LUW; periodic in minutes, hours, days, weeks, months; state in `rapt_application_job`. Tests `jobs.test.ts`. |
| HTTP services: the object (HTTP) and its handler class (`if_http_service_extension`), `if_web_http_request` and `if_web_http_response` on the server side, `COMMIT ENTITIES`, `ROLLBACK ENTITIES`, `COMMIT WORK` as often as the class wants; users, CSRF token of a session, communication users with HTTP basic authentication, IAM apps; in the enhanced mode, a service without sign-in with its technical user and limits (D212) | ✅ | `/sap/bc/http/sap/<name>`, also behind a launchpad. No multipart request, no cookies. Tests `http-services.test.ts` (compiler, runtime). |
| E-mail templates (SMTG, abapGit XML): `cl_smtg_email_templ_renderer` (`render`, `render_email_message`), placeholders `{{Element}}` of a CDS view, one text per language (D136) | ✅ | HTML values escaped; plain text as the alternative of the HTML. Tests `mail-templates.test.ts`. |
| Print forms: the RAP data services for print forms (`cl_fp_fdp_services`: `get_keys`, `read_to_xml`, `read_to_xml_v2`, `get_xsd`, `get_xsd_v2`) on a service definition without binding, the forms of the project (`forms/<NAME>/`, `cl_fp_form_reader`), `cl_fp_ads_util=>render_pdf` by the Adobe Document Services of the destination `ADS`; in the enhanced mode, HTML templates rendered by the application (D145) | ✅ | XML of the root node and its compositions and associations; `render_4_pq` raises `cx_fp_ads_util` (no print queues). Tests `forms.test.ts` (compiler, runtime). |
| Launchpad notifications: the notification service of SAP Build Work Zone (`NotificationTypes`, `Notifications`, `ExecuteAction` of the actions) called with the HTTP client through the destination `SAP_Notifications`, served by the application unless set; the bell of the shell bar of the launchpad and of the applications (D137) | ✅ | Templates by language (`{name}`, Mustache), properties by language, priority, actor, navigation; `<service path>$notifications`. Tests `notifications.test.ts`, `ui-notifications.test.ts`. |
| Administration apps of the launchpad: *Application Jobs* (schedule from a template, cancel, restart), *Application Logs*, *Sent E-Mails* (show, send again), *Notifications* (types, notifications of every user), *Business Events*, for the role `rapt_admin` (`ADMIN_ROLE`) (D138) | ✅ | `<service path>$admin/<area>` of each application; an *Administration* space in the launchpad and in `rapt dev`. Tests `admin.test.ts`, `ui-admin.test.ts`. |
| Business catalogs: IAM apps (service bindings and their authorizations), business catalogs, the catalogs of the business roles in `rapt/authorizations.json`; access to a service, tiles and administration apps by catalog (D139) | ✅ | One catalog per administration app (`RAPT_BC_…`). Tests `catalogs.test.ts` (compiler, runtime). |

## ABAP SQL in the ABP

| Feature | Status | Note |
|---|---|---|
| `SELECT` on the tables and CDS entities of the project: `SINGLE`, `INTO TABLE`, `APPENDING`, `CORRESPONDING`, `WHERE` (including `IN` on a range, `LIKE`, `BETWEEN`, `EXISTS`), `ORDER BY` (including `PRIMARY KEY`), `UP TO n ROWS`, `GROUP BY`/`HAVING`, aggregates, joins, `FOR ALL ENTRIES` | ✅ | Views in ABAP format of the `rapt_abap` schema, in the transaction of the LUW (D26). Test `rap-variant-sql.test.ts`. |
| Existence check `SELECT SINGLE @abap_true … INTO @DATA(x)`, `MAX`/`MIN`/`SUM`/`AVG`/`COUNT` in an inline declaration | ✅ | Declared by the rewriting pass where abaplint does not type them (D80; the existence check and `COUNT` are typed by abaplint since 2.120.145, docs/ABAPLINT_BRIDGES.md). |
| Other literals, aggregates or expressions in an inline declaration | ❌ | Diagnostic ABP009: declare the target. |
| `SELECT … ENDSELECT` | ✅ | With a field list: read into a table, then `LOOP AT` (D80); ABP007 for an inline target, a list of targets, `PACKAGE SIZE`. |
| Arithmetic of packed numbers (`p`) beyond 15 significant digits | ✅ | `+`, `-`, `*`, `MOD` between `p`, `i` and `int8` exact (abaplint runtime 2.14.41, D117), the division too, rounded half away from zero to the decimals of the target (2.14.46, D152); calculation type `f` with an `f` operand, as on SAP. Test `rap-variant-sql-writes.test.ts`. |
| `OPEN CURSOR`, `FETCH NEXT CURSOR` | 🟡 | Not ABAP Cloud (refused by the check, as on SAP); supported by the runtime. |
| Types of the CDS entities in the ABP (`DATA ls TYPE zr_travel`) | ✅ | "Shadow" tables (D19, D26). |
| `MESSAGE … INTO` | ✅ | Texts of the message classes of the project. |
| `INSERT`, `UPDATE`, `MODIFY`, `DELETE` in the saver (`save_modified`) | ✅ | Exact `MAPPING FROM ENTITY` and `INDICATORS SET STRUCTURE %control` (kernel); `dbtab FROM @wa`, `FROM TABLE @itab`, `INSERT INTO dbtab VALUES` exact by the kernel too, `DELETE dbtab FROM @wa` included (D80); `UPDATE … SET` (exact values, D218), `DELETE FROM … WHERE` through the `rapt_abap` views and their triggers (D30). Test `rap-variant-sql-writes.test.ts`. |
| SQL functions of ABAP SQL (strings, numbers, dates, times, time stamps, `UTCLONG`), host variables in the expressions of the select list, several expressions without an alias | ✅ | Functions of the `rapt_abap` schema written from the ABAP Keyword Documentation (D217), with the regular expressions (D238). Tests `abap-sql-functions.test.ts`, `sql-regular-expressions.test.ts`. |
| `CX_SY_OPEN_SQL_DB`, `CX_SY_OPEN_SQL_ERROR`, `CX_SY_SQL_ERROR` | ✅ | Values, constraints, duplicate keys of `INSERT … FROM TABLE`; the LUW goes on (D216). |
| Parameterized views (`FROM view( p = @value )`, joins), `OFFSET`, views the service does not expose | ✅ | D224, D225. Test `abap-sql-views.test.ts`. |
| `UNION`, `INTERSECT`, `EXCEPT`, `WITH … INTO TABLE` | 🟡 | D234: without ranges tables and `IS INITIAL` behind the first `SELECT`. |
| `INSERT`, `UPDATE`, `MODIFY`, `DELETE` in a handler | ❌ | Diagnostic ABP007: the RAP runtime writes the BO, change it with EML. |

## Remote APIs in the ABP (D31)

| Feature | Status | Note |
|---|---|---|
| HTTP client: `cl_http_destination_provider` (`create_by_url`, `create_by_comm_arrangement`, `create_by_cloud_destination`), `cl_web_http_client_manager`, `if_web_http_client`, `if_web_http_request`, `if_web_http_response` | ✅ | Path, query, headers, text or binary body, form, basic/bearer/OAuth client credentials, status, headers and body of the response. Test `rap-variant-remote.test.ts`. |
| Destinations | ✅ | Environment variables `DESTINATION_<NAME>_URL`, `_USER`/`_PASSWORD`, `_TOKEN`, `_HEADERS`; listed in the generated `.env.example`. |
| Communication arrangements: `cl_com_arrangement_factory=>create_instance( )->query_ca` by scenario and by additional property, `get_properties` | ✅ | Environment variables `COMMUNICATION_ARRANGEMENT_<SCENARIO>`; the key of a signature, for example (D213). Read only. Test `communication-arrangements.test.ts`. |
| Destinations with OAuth 2.0 client credentials | ✅ | `_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_AUTH` (`basic`/`post`), `_SCOPE`, `_TOKEN_PARAMS`; token kept until shortly before it expires, a new one after a `401` (D122). Tests `http-client.test.ts`, `rap-variant-remote.test.ts`. |
| Destinations with an X.509 client certificate, a certificate authority of their own | ✅ | `_CLIENT_CERT`, `_CLIENT_KEY`, `_CLIENT_KEY_PASSPHRASE`, `_CA`; PEM or file (D124). Test `destination-auth.test.ts`. |
| OAuth 2.0 client authentication `mtls`, `jwt` (`private_key_jwt`, `x5t`), `none` | ✅ | `_CLIENT_AUTH`, `_CLIENT_KEY_ID` (D124). Test `destination-auth.test.ts`. |
| OAuth 1.0 | ✅ | HMAC-SHA1, HMAC-SHA256, realm (D124). Test `destination-auth.test.ts`. |
| Destinations with an OAuth 2.0 refresh token | ✅ | `_REFRESH_TOKEN`; the refresh token the provider gives in its place kept encrypted in the database (`rapt_oauth_refresh_token`), public clients (D123). Tests `http-client.test.ts`, `rap-variant-remote.test.ts`. |
| OData V4 client proxy (`/iwbep/cl_cp_factory_remote`, `cl_web_odata_client_factory`) with the class of an SCM2 | ✅ | List read (`create_by_range`, `and`/`or`/`not`, `$select`, `$orderby`, `$top`, `$skip`, `$count`), read by key, create, update, delete, ETag, CSRF token. |
| OData V2 client proxy with the abstract entities of an SCM | ✅ | `d.results`, `__count`, `/Date()/`, `$inlinecount`, `substringof`. |
| Exceptions `cx_http_dest_provider_error`, `cx_web_http_client_error`, `/iwbep/cx_gateway`, `/iwbep/cx_cp_remote` | ✅ | `get_text( )`, `http_status_code`, `http_error_body`. |
| `$batch`, `$expand`, deep insert, navigation by association, remote actions and functions, value controls | ❌ | See KNOWN_GAPS.md. |
| Communication targets, SOAP (`cl_soap_destination_provider`), RFC | ❌ | |

## ABAP syntax of the newer releases (D180)

Bridged while `@abaplint/core` does not know them; each bridge goes once it does
(docs/ABAPLINT_BRIDGES.md).

| Feature | Status | Note |
|---|---|---|
| `DELETE DUPLICATES FROM itab [COMPARING …\|ALL FIELDS]` (9.19, 2605) | ✅ | The first row of each value kept, in order; primary key without `COMPARING`. `USING KEY` refused (ABP014). Test `rap-variant-bridges.test.ts`. |
| A data object as a logical expression: `IF dobj.`, `WHILE`, `CHECK`, `ASSERT`, `xsdbool( dobj )`, `COND … WHEN dobj` (9.19, 2605) | ✅ | Read as `dobj IS NOT INITIAL`. |
| Boolean value expressions `flag = a > 0.` (9.21, 2611) | 🟡 | For a target typed `c LENGTH 1` (`abap_boolean`); another type or an inline declaration is refused (ABP014), to confirm on the trial (round 3). |
| Built-in functions `factorial`, `binomial` (9.15), `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower` (9.16) | 🟡 | Results of type `f` (no `decfloat34` variant); `cx_sy_arithmetic_overflow` at a pole, `cx_sy_arg_out_of_domain` outside the domain. |
| `MERGE`, recursive structure references, `TYPE ANY STRUCTURE`, `IS COMPATIBLE WITH`, `CASE DATA TYPE OF` | ❌ | ABP004; the classic forms in KNOWN_GAPS.md. |

## ABAP Cloud utility classes in the ABP (D40)

| Feature | Status | Note |
|---|---|---|
| JSON: `/ui2/cl_json` (`serialize`, `deserialize`), `xco_cp_json` (`from_string`, `from_abap`, `apply`, `write_to`, `builder`) | ✅ | Naming modes, `compress`, `name_mappings`, booleans, dates, ISO timestamps, base64. Guide: [UTILITIES.md](UTILITIES.md). |
| Encodings: `cl_web_http_utility`, `cl_abap_conv_codepage`, `cl_abap_gzip`, `xco_cp=>string` / `xstring` | ✅ | Base64, UTF-8/16, ISO-8859-1, windows-1252, URL, HTML, gzip. |
| Text: `cl_abap_char_utilities`, `cl_abap_string_utilities`, types `string_table`, `xstring_table` | ✅ | |
| Numbering: `cl_numberrange_runtime` | ✅ | Intervals of `rapt/number-ranges.json`, table `rapt_number_range`. A number is given once, also by the logic on a draft and with several instances of the server (D208; `draft-number-draws.test.ts`). |
| Dates: `cl_abap_tstmp`, `cl_abap_utclong`, `xco_cp=>sy`, `xco_cp_time` | ✅ | System time zone UTC; `xco_cp_time=>time_zone->user` the one of the user (D131). |
| Time zone of the user: `sy-zonlo`, `sy-datlo`, `sy-timlo`, `cl_abap_context_info=>get_user_time_zone`, `CONVERT TIME STAMP` with the SAP time zones, `$session.user_timezone`, `user_date`, dates and times of the generated UI | ✅ | The `zoneinfo` claim of the identity provider, else `USER_TIME_ZONE`, else UTC (D131, `user-time-zone.test.ts`). |
| Application log: `cl_bali_*` | ✅ | Tables `rapt_application_log(_item)`, read by filter. |
| Hashing: `cl_abap_message_digest`, `cl_abap_hmac` | ✅ | MD5, SHA1, SHA2. |
| Random numbers: `cl_abap_random*` | ✅ | Deterministic generator by seed (not cryptographic). |
| Regular expressions: `cl_abap_regex`, `cl_abap_matcher`, types `match_result(_tab)` | ✅ | JavaScript engine. |
| RTTS: `cl_abap_typedescr` and subclasses | 🟡 | `describe_by_data(_ref)`, `describe_by_object_ref`; not `describe_by_name` nor the creation of types. |
| Background processing: `cl_bgmc_process_factory`, `if_bgmc_op_single`, `if_bgmc_op_single_tx_uncontr`, `cl_abap_tx` (D41) | ✅ | After the commit of the LUW, in a separate LUW; `COMMIT ENTITIES` in an uncontrolled operation; state in `rapt_background_process`. Test `background.test.ts`. |
| E-mail: `cl_bcs_mail_message`, `cl_bcs_mail_textpart`, `cl_bcs_mail_binarypart` (D41) | ✅ | Sent after the commit of the LUW through `MAIL_SMTP_URL`, otherwise kept in `rapt_mail`. |

## Projection

| Feature | Status | Note |
|---|---|---|
| `projection` BDEF: `use create/update/delete/action/function/association` | ✅ | |
| `use etag` | ✅ | |
| Elements renamed or omitted in the projection | ✅ | |
| `field ( readonly )`, `( readonly : update )`, `( readonly : create )`, `( mandatory : create )` added by the projection | ✅ | D207: in `$metadata`, the UI and the writes, active and draft. Test `projection-field-access.test.ts`. |
| `augment`, precheck and actions of the projection itself | ❌ | Planned after the MVP. |
| BO interfaces: `interface;` BDEF over views with `provider contract transactional_interface`, `use` of the operations, actions and associations; EML on the interface runs the business object behind it, with its checks, in the LUW of the caller | 🟡 | D160 step 1; elements keep the names of the base, entities its aliases; tests `bo-interface.test.ts`. |
| BO interfaces across components: an interface BDEF released (C1) by a component of the workspace; the consumer runs the business object behind it on the tables of the component (views on its schema, one database); `READ ENTITIES` and ABAP SQL on the interface view; `MODIFY ENTITIES`, actions and drafts in the LUW of the consumer, with the authorizations, locks, drafts and number ranges of the component; its change documents and jobs in its tables, `cl_chdo_read_tools` on its change document objects in its tables, its events and e-mails after the commit; the fingerprint of its release checked at the start and at the first EML of a LUW; the grants to write checked at the start; the views the behavior pools of the component read with ABAP SQL, released or not; CMP001 for an interface that is not released | 🟡 | D160 steps 2 to 4 (the application log of the component in the tables of the consumer); tests `bo-interface.test.ts`, `bo-interface-components.test.ts`, `bo-interface-writes.test.ts`, `bo-interface-drafts.test.ts`, `bo-interface-effects.test.ts`. |

## CDS and service

| Feature | Status | Note |
|---|---|---|
| `define root view entity`, `define view entity`, `as projection on`, `provider contract` | ✅ | |
| `composition`, `association to parent`, `redirected to` | ✅ | |
| Associations to entities without a BO (read-only entity sets) | ✅ | Entities exposed without behavior: read-only. |
| Metadata extensions (DDLX) and merge of the annotations | ✅ | |
| Abstract entities (parameters and results of actions and functions) | ✅ | |
| Custom entities (`define custom entity`, `@ObjectModel.query.implementedBy`, `if_rap_query_provider`) | ✅ | OData reads through the query class: ranges and SQL string of the filter, sorting, paging, count, navigation, `$expand` (D43). |
| `managed with unmanaged save` BO on a custom entity | ✅ | `enhanced` mode only (`rapt/config.json`, D45): instances read by the query class, written by `save_modified` to the API (D43). |
| Standard views `I_Currency`, `I_UnitOfMeasure`, `I_Country`, `I_Language` and their texts | ✅ | Added when a source names them, with their reference data (D44). |
| Value helps (`@Consumption.valueHelpDefinition`) | ✅ | Entity and text view exposed implicitly as read-only, `Common.ValueList` (D44); `additionalBinding` (filter, result), `useForValidation`, drop-down list (`sizeCategory: #XS`) with the texts of the values (D210), action parameters (D56). |
| Table entities (`define [root] table entity`) | ✅ | Table and view entity; implicit persistence of a managed BO; `null`, `not null`, keys, associations, compositions (D55); the draft table of a draft BO, with `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only` (D164). |
| CDS simple types (`define type x : abap.char(40);`) | ✅ | DRTY objects (`.drty.acds`): type and label of the elements (D55). |
| Conversion exit ALPHA of a CHAR domain (D150) | ✅ | Values exchanged without their leading zeros, stored with them: payloads, keys, `$filter` literals, as SAP's OData. Other exits: warning DDIC012. Tests `alpha-conversion.test.ts`, `values.test.ts`, `ir.test.ts`. |
| CDS enumerated types (`define type x : abap.char(1) enum { … }`) | ✅ | Base values in the database; constants usable in the behavior pool. OData exposure: refused in `standard` mode as on SAP (CDS021), `EnumType` in `enhanced` mode (D55). |
| Standard views `I_Region`, `I_CalendarDate`, `I_TimeZone`, `I_BusinessUserBasic`, `I_ExchangeRate` | ✅ | Generated calendar, users of the IdP recorded on sign-in, exchange rates to maintain (D44). |
| CDS expressions in the select list (CASE, CAST, calculations, SQL functions, literals, `$projection`) | ✅ | Computed by the PostgreSQL view, type inferred or given by `CAST` (CDS022 otherwise), read-only (`Core.Computed`), projections, drafts (D67). `$session.user`, `system_language` (of the request), `client` (`100`), `system_date`, `user_date` and `user_timezone` (of the user, D131) (D103). Still CDS002: other functions. |
| Parameters of view entities (`with parameters`, `$parameters`, `@Environment.systemField`, `select from View( p: … )`) | 🟡 | In the select list, WHERE and actual parameters; OData `View(p=…)/Set` with a `…Parameters` entity type (D107). Also in ABAP SQL (D224). Not yet: projections, joins and associations of parameterized views. |
| CDS hierarchies (`define hierarchy`) and the OData recursive hierarchy (`@OData.hierarchy.recursiveHierarchy`) | 🟡 | Recursive view with the `$node` attributes, DEPTH, DIRECTORY, ORPHANS, CYCLES, MULTIPLE PARENTS; `$apply` with `ancestors`, `descendants`, `orderby`, `Hierarchy.TopLevels` (D108). Not yet: PERIOD, GENERATE SPANTREE, editable treeviews, the tree table of the generated UI. |
| `UNION` and `UNION ALL` of view entities | ✅ | Same element names and keys in each branch, annotations in the first one only, compatible types, `@Metadata.ignorePropagatedAnnotations: true` (CDS022 otherwise, as on SAP); typed by the first SELECT (D106). `EXCEPT` and `INTERSECT`: CDS002 (D204). |
| `SELECT DISTINCT` in a view entity or in a branch of a union | ✅ | Over every element, no element of type STRING or RAWSTRING (CDS022), as on SAP (D204). |
| Aggregate expressions, `GROUP BY`, `HAVING` in a view entity | ✅ | `MAX`, `MIN`, `SUM` (type of the operand), `AVG( … AS dtype )`, `COUNT( DISTINCT … )`, `COUNT(*)` (INT4); the GROUP BY must list every non-aggregated element (CDS022), as on SAP (D105). |
| Joins in a view entity (`inner`, `left outer`, `right outer`, `cross`, tables and CDS entities, aliases, ON conditions) | ✅ | PostgreSQL joins; the columns of a joined source by alias (or alone when unique), read-only; also a key (D104). Right outer and cross joins: D223. |
| `extend view entity` | ✅ | Elements and associations added to a view entity or a projection view, diagnostics on the extension (D226). |
| SQL functions of dates, times and time stamps, `instr`, `lpad`, `rpad`; constants of an enumerated type (`Type.#CONST`) | ✅ | D220, D222. Test `cds-functions.test.ts`. |
| `CURRENCY_CONVERSION`, `UNIT_CONVERSION`, `GET_NUMERIC_VALUE`, `BINTOHEX`, `HEXTOBIN`, `FLTP_TO_DEC`, `REPLACE_REGEXPR` (D238) | ✅ | D232, on the exchange rates of `I_ExchangeRate`; the first two in ABAP SQL too (D236). Tests `cds-conversions.test.ts`, `abap-sql-conversions.test.ts`. |
| Included structures in a table (`include … [with suffix …]`) | ✅ | D221. |
| `WHERE` of a view entity or a projection | ✅ | Comparisons, `BETWEEN`, `LIKE`, `IS NULL`, `IS INITIAL`, `AND`/`OR`/`NOT` on columns, elements and to-one association paths, in the PostgreSQL view, also for the drafts (D101, D102); the same operators in `CASE WHEN`. |
| Association paths in the select list (`_Travel.TravelID as TravelNumber`, `_Agency._Country.Name`) | ✅ | To-one associations, in a view entity or a projection, alone or in an expression: correlated subqueries on the views of the targets, read-only (`Core.Computed`), the label of the element reached; drafts read the active targets, or the draft of a target of the same BO (D100, D168). `_Text.Text : localized` in a projection: the text in the language of the request (D168). |
| DCL access control (`define role … grant select on … where …`) | ✅ | OData reads filtered for the user: `aspect pfcg_auth` (filters `ACTVT = '03'`, tuples), `aspect user`, `?=`, comparisons, `like`, `is [not] null`, `and`/`or`/`not`, paths `_Assoc.Element` (to-one), `inheriting conditions from entity` (D35). Tests `rap-authorizations.test.ts`, `dcl.test.ts`. |
| Side effects (`side effects { … }`, `use side effects;` of the projection) | ✅ | `Common.SideEffects` in the `$metadata` when the projection BDEF says `use side effects;`, as on SAP (D86); the generated UI does not use them yet (the object is reloaded after a save). |

## OData V4 service

| Feature | Status | Note |
|---|---|---|
| Service document, `$metadata` (CSDL with annotations) | ✅ | |
| GET collection, GET entity (short and named key) | ✅ | |
| Navigation `Entity(…)/_Assoc`, key on the navigation, `/$count` | ✅ | A single-valued navigation without target: 204 (D81). |
| `$filter`: eq, ne, gt, ge, lt, le, and, or, not, in, parentheses, `null` | ✅ | Parameterized SQL queries. |
| `$filter`: contains, startswith, endswith, tolower, toupper, trim, length, indexof, substring, concat, year…second, now | ✅ | `%` and `_` are literal characters. |
| `$filter` on a to-one navigation (`_Travel/Status`) | ✅ | Scalar subquery. |
| `$filter` with `any`/`all` on a collection | ✅ | `EXISTS` on the target view, with its access controls and the drafts of the user; members without the lambda variable are the instance of the query (D82). |
| `$orderby`, `$top`, `$skip`, `$count` | ✅ | The keys complete the sorting: stable paging. |
| `$select` | ✅ | Keys and ETag always read. |
| `$expand`, nested to 5 levels, with nested `$select`, `$orderby`, `$filter`, `$top`, `$skip`, `$count` | ✅ | One query per navigation and per level for the whole page; `$top`/`$skip` per parent (`row_number()`) (D82). |
| Simple `$search` | ✅ | ILIKE on the `@Search.defaultSearchElement` fields, each term required. |
| `IEEE754Compatible=true` (Decimal and Int64 as strings) | ✅ | Exact JSON numbers otherwise, on read and on write. |
| ETag (`@odata.etag`, `ETag` header), `If-Match` | ✅ | The `ETag` header also on a `204` of `return=minimal` (D88). |
| POST, PATCH, PUT, DELETE, deep insert, creation through a navigation | ✅ | `Location`, `Prefer: return=minimal` and `handling=strict` answered in `Preference-Applied`, as SAP does (D88). |
| Bound and static actions (POST), functions (GET) | ✅ | |
| Multipart `$batch`: reads and change sets | ✅ | One change set = one LUW, `$<Content-ID>` references, deferred responses (D23). |
| Instance feature control in the reads | ✅ | `__EntityControl`, `__OperationControl`, `__FieldControl` (D25); the creation by association in `__CreateByAssociationControl`, `Edit` of a draft root in `__OperationControl`, the actions under operation control advertised (`#<namespace>.<action>`) in a full representation, as on SAP BAIP (D89). In a draft, the creation by association is computed on the draft and refused in it (409), *Create* of the child table is disabled in the UI, and the activation does not check it again (D202). |
| CSRF token (`X-CSRF-Token: Fetch`) | ✅ | Required for cookie sessions (M6). |
| Errors in OData V4 format (`@Common.numericSeverity`, `details`, `target`) | ✅ | Status according to the cause of the failure (D22). |
| `sap-*` parameters | ✅ | Ignored. |
| Authentication: dev mode, Bearer JWT (OIDC, JWKS) | ✅ | Browser sessions (PKCE): M6; *client credentials* tokens (technical user); development OAuth 2.0 server (`/oauth`, client credentials and PKCE) in `rapt dev` (D60). |
| *OData V4 - Web API* binding | ✅ | Without UI annotations, value helps, side effects, feature control; active instances of a draft BO (D60). |
| A Web API created as such (`rapt new --binding-type webapi`, *New complete business object…*), kept out of the launchpad; the UI binding preferred when a service has both | ✅ | D76; LPD011, SRVD002. |
| A UI and Web API bindings of one service served together by one application (as SAP publishes both): the Web API at its own path, its own `$metadata`, on the same RAP runtime and database; the draft of the UI locks the active instance for the Web API | ✅ | D158; tests `web-api-beside-ui.test.ts`, `web-api-app.test.ts`; variant `webapi` (round 3). |
| An application to start from: `rapt new <src> --template management` (*RAP: New sales management application (template)…*, `rapt_new_from_template`): customers, products, sales orders with items in draft, numbering by number ranges, status with actions and criticality, amounts and quantities, value helps, a message class, an Overview Page, a print form, export, seed data, the draft tables for SAP | ✅ | Standard mode, every object renamed with the prefix (at most 4 characters); `--mode enhanced`: an HTML print form (D148). Tests `new-template.test.ts` (compiler), `management-template.test.ts` (runtime). |
| `$apply`: `filter`, `search`, `groupby`, `aggregate` (`sum`, `min`, `max`, `average`, `countdistinct`, `$count`), `orderby`, `topcount`, `bottomcount`, `skip`, `top`, `concat`, one after the other | ✅ | With the DCL of the user; other transformations: 501 (D52, D235). Test `odata-apply.test.ts`. |
| Enumeration types (`EnumType`): JSON by member name, literals `Ns.Type'M'` | ✅ | `enhanced` mode, CDS enumerated types (D55). |
| Stream properties (`@Semantics.largeObject`): `Edm.Stream`, `Core.MediaType`, `Core.ContentDisposition`, `Core.AcceptableMediaTypes`; content read (`GET …/Attachment`), written (`PUT` with `Content-Type` and the file name of `Content-Disposition` or `Slug`) and cleared (`DELETE`) through an update of the BO | ✅ | `@odata.mediaReadLink`, `@odata.mediaContentType` in the payload; 415 for a type not accepted; If-Match (D133); CDS024. A type a browser runs (HTML, SVG…) is downloaded in a sandbox (D151). |
| JSON batch, `$value`, single properties | ✅ | JSON batch of OData 4.01: an atomicity group is one LUW, the ids are `$<id>` references for the later requests; a property (`Travel(…)/Description`) and its raw value (`…/$value`, `text/plain`); `204` for a null value (D95). |
| `dependsOn` of a JSON batch | ✅ | Ids of preceding requests or atomicity groups (unknown name, forward reference: 400); a request or an atomicity group whose dependency failed is not executed and answers `424 Failed Dependency`; a `$<id>` reference is a dependency, and references a created or updated entity; the response carries the atomicity group of its request. `if`: 424 (D120). |
| Sources SAP BAIP must refuse (`fixtures/negative/cases.json`, `scripts/btp-roundtrip.mjs --negative`) | 🟡 | Each case refused by `rapt check` in standard mode with its diagnostic; the outcome of SAP BAIP recorded per case, one known so far (D91). |
| `$metadata` compared with SAP BAIP (`rapt conformance compare <src> --sap <metadata.xml> [--suffix XYZ] [--out report.md]`) | ✅ | Both documents as facts on normalized names (aliases of the vocabularies, namespace of the service, suffix of a renamed copy); the report of the trial 2611 is kept up to date by `conformance.test.ts` (D90). |
| SAP Fiori elements protocol cases (draft List Report and Object Page) | 🟡 | Requests of Fiori elements replayed without SAPUI5 (`fe-protocol.test.ts`): the 13 cases pass (D81); the 9 scenarios recorded on the SAP BAIP trial 2611 pass (D87 to D89); cases recorded on an SAP BAIP trial by `scripts/fe-record-trial.mjs`, on a copy renamed by `rapt abapgit --suffix` (D83), or from a HAR with `scripts/fe-har-to-cases.mjs`; `rapt dev --fe-check` (D79). |

## Generated UI (OpenUI5)

| Feature | Status | Note |
|---|---|---|
| OpenUI5 1.154 served from the npm packages, Horizon theme compiled on the first request, version info (`sap-ui-version.json`) | ✅ | D27, D121; `ui-resources.test.ts`. |
| List Report: columns (`UI.lineItem`), sorting (`UI.presentationVariant`), growing | ✅ | `sap.f.DynamicPage`, `sap.m.Table`; as in SAP Fiori elements, booleans as *Yes* / *No*, a criticality with its icon (`criticalityRepresentation: #WITHOUT_ICON` hides it), an empty value as "–", an illustrated message when no row matches (D176). |
| Filter fields (`UI.selectionField`), search (`@Search.searchable`) | ✅ | Conditions as in SAP Fiori (`=`, `!=`, `>`, `>=`, `<`, `<=`, `a...b`, `*x*`, `<empty>`, exclusions `!(…)`), several values per field, NUMC without leading zeros, dates in the format of the language; a fixed value list (`@ObjectModel.resultSet.sizeCategory: #XS`) in a drop-down list, a date on one value or range in the semantic dates of a `DynamicDateRange`, kept as such in a variant (D177); *Search and Select* / *Define Conditions* dialog as in Fiori elements, operators according to the type and `selectionType` (D68); *Adapt Filters* (columns added as filters), "Filtered By" summary (D51); as in Fiori elements, a search without label, fields without placeholder, *Clear* hidden unless `ui.settings.<EntitySet>.listReport.showClearButton` (D174); *Go* button mode by default, live mode (no *Go*, the filters apply as they change) with `ui.settings.<EntitySet>.listReport.liveMode` (D179). |
| User variants (`sap.m.VariantManagement`) | ✅ | Filters, filters and visible columns, sorting; saved per user by the service (`$variants`); default variant, favorites (D51); the standard view is *Standard* (D174). |
| Table settings: visible columns, sorting | ✅ | `sap.m.p13n.Popup`; number of rows in the title of the table. |
| Export to spreadsheet (List Report, tables of the Object Page): Export, Export As... (file name, filter settings) (D143) | ✅ | `.xlsx` written by the service (`$export`): the query of the table, the visible columns, typed cells. Tests `export.test.ts`, `ui-export.test.ts` (browser). |
| Attachments (`@Semantics.largeObject` on a RAWSTRING): uploaded, opened and removed in the Object Page | ✅ | A link with the file name; upload and removal in edit mode of a draft, in display mode otherwise; the accepted types in the file dialog (D133). |
| Value help (`@Consumption.valueHelpDefinition`) | ✅ | Entity exposed implicitly, `Common.ValueList`, dialog with the descriptions of the text view, in the Object Page (D44) and in the filter dialog with the conditions (D68). |
| Refresh of the list after a change on the Object Page, breadcrumbs | ✅ | D51; the breadcrumbs show the pages above, not the current one, and the parent object of a child entity only (D176). |
| Non-draft creation from the List Report | ✅ | Object Page in create mode, `POST` on save. |
| Delete, table actions (`#FOR_ACTION` in `UI.lineItem`) | ✅ | On the selected rows (several, as in SAP Fiori elements); an action under instance feature control enabled when one of them allows it, run on those that allow it; the deletion confirmed with *Delete* (D175). |
| Header actions of the object page in edit mode | ✅ | With draft, the actions and the custom actions stay and run on the draft (pending changes sent first), enabled by the `__OperationControl` computed on the draft; the active instance changes with *Save* (D187). Without draft, hidden while the object is edited or created (D175). |
| Object Page: header (`UI.headerInfo`), sections (`UI.facet`: identification, field groups, tables) | ✅ | `sap.uxap.ObjectPageLayout`; the title of a form section shown, the one of a table in its toolbar (D115); an empty title is *New Object* while the object is created, else *Unnamed Object* (D176). |
| Edit and save (PATCH in a change set, `If-Match`) | ✅ | Cancel with `resetChanges`. |
| Tables of the compositions, creation and deletion of children in edit mode | ✅ | New row at the top of the table, creation and deletion sent in the same change set on save. |
| Header actions (`UI.identification`), parameters (dialog), factory actions | ✅ | Parameter dialog, error message of the action, opening of the instance created by a factory action. |
| Feature control: actions (`__OperationControl`), Edit/Delete (`__EntityControl`), fields (`__FieldControl`) | ✅ | Instance and global; tested in the browser (`ui-features.test.ts`). |
| Read-only fields, mandatory fields, fields editable on create only | ✅ | From the field characteristics of the BDEF. |
| Messages (errors, warnings, information, success) | ✅ | `MessageBox`, `MessageToast`, `MessagePopover`. The warnings and the information of a save or an action that succeeded in a dialog; the only message, a success, in the toast (D211). |
| Buttons according to the authorizations of the user | ✅ | Create hidden without the global create authorization (`$permissions`); Edit, Delete, actions and creation of children disabled per instance (`__EntityControl`, `__OperationControl`, D36). Test `ui-authorizations.test.ts`. |
| Freestyle SAPUI5 applications written by hand (`webapps/<name>/`, a project of the SAP Fiori tools included), next to the generated UI; `rapt freestyle` (the *Basic* template of the SAP Fiori tools) | ✅ | Checked (WAPP001 to WAPP004), copied to `ui/webapps/<name>/` with the OpenUI5 resources next to it, a tile of `rapt dev` and of the launchpad (`"webapp"`, LPD012) (D125). |
| Intent-based navigation: `#FOR_INTENT_BASED_NAVIGATION` (buttons of the list report and of the object page header), `#WITH_INTENT_BASED_NAVIGATION` and `@Consumption.semanticObject` (links), `requiresContext`, `semanticObjectBinding` | ✅ | `UI.DataFieldForIntentBasedNavigation`, `UI.DataFieldWithIntentBasedNavigation`, `Common.SemanticObject` as on SAP BAIP; shown for the intents of the launchpad of the user; the properties of the context as parameters (D132); CDS023. |
| Extensions of the generated UI as in the flexible programming model (enhanced mode, not portable to SAP Fiori elements): custom sections, columns and actions, controller extension (`ext/`, `ui.extensions`) | ✅ | `template`, `position` (`placement`, `anchor`), `press`; a subset of the extension API (D126); UIX001 to UIX003; UIX004 in standard mode. |
| Texts of the generated UI and of the launchpad in English and French, after the language of the browser | ✅ | `i18n/i18n.properties`, `i18n_fr.properties`; the controls of OpenUI5 with their own message bundles (D127). Other languages: not yet. |
| Overflow button "…" of the toolbars on a phone | ✅ | A workaround of OpenUI5 1.154, whose popover does not open on a phone: the shadow waits for the popover (D171, `ui-texts.test.ts`). |
| Filter bar of a list report on a phone | ✅ | As in SAP Fiori elements: the search and a button *Filters (n)*; the filter fields in a dialog with *Go* and *Adapt Filters* (D178), and *Clear* with `showClearButton` (D201). |
| Conditions of a filter on a phone | ✅ | As in SAP Fiori elements: the dialog in full screen, the operator and the remove button on a line, each value below (D205, `ui-phone.test.ts`). |
| Worklist, Analytical List Page, Overview Page, Form entry floorplans | ✅ | `ui` of `rapt/config.json`, written by `rapt floorplan` or the VS Code command (D61), which asks for it before generating the application (D66); `@UI.chart` charts in SVG, `@UI.selectionVariant` tabs (D53). |
| Draft in the UI: creation and editing in a draft, fields saved, Save / Discard, editing status in the list | ✅ | D54; as in Fiori Elements: *Editing Status* filter (with `SiblingEntity`, D81), draft of the user instead of the active instance, *Locked by X*, `DraftIndicator`, *Keep Draft* / *Discard Draft* (D58); on a phone the text of the `DraftIndicator` is shortened so that *Save* stays in the footer (D172). |
| Collaborative draft (`with collaborative draft`, `draft action Share`) | ✅ | Users of the draft, invitation, joining with Edit, refresh every 5 s (D59); a draft another user saved or discarded leaves the edit mode (D189). |
| Values of an enumerated type: labels, choice list in edit mode and in the filter | ✅ | `enhanced` mode (D55). |

## Launchpad (D37)

| Feature | Status | Note |
|---|---|---|
| Groups and tiles (`launchpad.json`): title, subtitle, footer, icon | ✅ | `sap.m.GenericTile`; `rapt launchpad` checks the content (LPD001 to LPD007). |
| Tiles assigned to roles of the IdP (business catalog of a business role) | ✅ | Filtered by the server; without a role, visible to everyone. |
| Dynamic tiles: `$count` of an entity set, `$filter` | ✅ | With the access controls of the user (DCL); read on load. |
| KPI tiles: the `sum`, `min`, `max`, `average` of a measure or a `count`, with `$filter`, unit, fraction digits and criticality (`maximize`, `minimize`, `target` with tolerance and deviation range values, as `@UI.dataPoint`) (D147) | ✅ | With the access controls of the user; short form of the locale from 10,000 (12.5K); LPD015. Tests `launchpad.test.ts` (compiler), `launchpad-kpi.test.ts` (browser). |
| Intent navigation (`/#Object-action`, `/go/Object-action?…`) | ✅ | Parameters passed to the application in the query string. |
| Shell bar: home, tile search, user, sign-out | ✅ | `sap.f.ShellBar`, also above the applications opened from the launchpad, as the shell header of the SAP Fiori launchpad: back button (only with a page to go back to: D178), logo, name of the launchpad, separator, title of the application (D170); a standalone application with browser sessions has none: the avatar sits in the title of its pages (user menu with the ABAP name and the roles, sign-out: D115, D116). |
| Help of the launchpad (`help` of `launchpad.json`) | ✅ | A *Help* button in the shell bar of the launchpad and of the applications opens the page in a new tab (D178, LPD017). |
| A single origin: UI of the applications under `/apps/<id>/`, services at their paths | ✅ | Redirects rewritten; 502 when an application does not answer. |
| Single sign-on: OIDC session of the launchpad read by the applications | ✅ | Authorizations, DCL, CSRF and required role of each application kept; tested (`launchpad.test.ts`). |
| External tiles (URL) | ✅ | Opened in a new tab. |
| Docker: launchpad, applications and their databases, Keycloak (`oidc` profile) | ✅ | Generated `docker-compose.yml`. |
| Spaces and pages (`spaces` → `pages` → `sections`), assigned to roles | ✅ | Space tabs, list of the pages, last space remembered (D48). |
| Development launchpad (`rapt dev`): application, documentation, `$metadata`, MCP | ✅ | D49. |
| One MCP server for the applications of the launchpad (`/mcp`): the tools of each application named after it (`travel_Travel_list`), each call run by its application with the token of the request; `MCP=off` | ✅ | D163; also in `rapt launchpad dev`. Tests `launchpad-mcp.test.ts`. |
| Launchpad of the workspace in development (`rapt launchpad dev`, *RAP: Start the launchpad*): every application rebuilt on save, behind the launchpad | ✅ | D75; LPD010. |
| Web APIs never in the launchpad: not added, their tiles left out | ✅ | D76; LPD011. |
| Tiles of freestyle applications (`"app"` and `"webapp"`), same origin and session | ✅ | D125; LPD012; added by `rapt freestyle`; their intents from `sap.app.crossNavigation.inbounds` (D132, WAPP005). |
| UI5 linter (`rapt ui5lint`, VS Code, `rapt_ui5lint`) on the freestyle applications and the extensions; manifests of version 2 | ✅ | The linter of the user (not shipped: `@sapui5/types` under the SAP Developer License); UI5L001 to UI5L003; the code rapt writes gives no finding (D130, `ui5lint.test.ts`). |
| One "Launchpad" per workspace, applications added when they are created (`rapt new`, `rapt floorplan`, `rapt launchpad add`) | ✅ | D69; idempotent, `--launchpad`, `--no-launchpad`. |
| Applications built with the launchpad from their sources (`source`); deployment of the complete launchpad or of one application alone | ✅ | D69; `out/launchpad/apps/<id>`, LPD009. |
| Intent parameters: an instance opened by its key or `@ObjectModel.semanticKey`, otherwise the filter bar filled; `parameters` of a tile | ✅ | D128; LPD013; LPD019 for the parameters the list report cannot use (D203). |
| *Adapt Filters* offers every simple property of the entity that is not hidden (`@UI.hidden`, `@Consumption.filter.hidden`); an intent parameter brings its field into the filter bar | ✅ | D203 (`ui-filter-fields.test.ts`). |
| Several root entity sets in one service: the tile of `<EntitySet>-action` opens the list report of that entity set (`#Closure`), with its parameters and title; breadcrumbs back to the list of the page | ✅ | D167 (`intent-entity-set.test.ts`). |
| Navigation between applications from the generated UI (intent-based navigation) | ✅ | D132. |
| Personalization by the user, notifications, navigation services of the launchpad in a freestyle application (`sap.ushell`) | ❌ | See KNOWN_GAPS. |

## Generated application and operations

| Feature | Status | Note |
|---|---|---|
| `package.json`, `server.mjs`, bundled runtime (`vendor/`), `npm install` | ✅ | e2e test. |
| Configuration by environment variables (`.env.example`) | ✅ | |
| PostgreSQL (`DATABASE_URL`), schema applied on startup | ✅ | e2e test on PostgreSQL 16. |
| Adjustment of the existing tables to a new schema (new, wider, converted and dropped columns, keys), conversions with a loss of data only with `SCHEMA=convert`; `rapt dev` keeps its data (D140) | ✅ | Tests `migration.test.ts`, `dev.test.ts`. |
| Upgrade of a database written by an earlier version: numbered migrations of the runtime tables, run once at the start (`rapt_schema_version`), a later database refused (D190) | ✅ | Test `upgrade.test.ts`, on the databases of released versions (`fixtures/databases`). |
| Mass import: `node server.mjs import <EntitySet> <file>` (CSV, `.xlsx`, JSON, JSON lines), through the behavior of the BO (numbering, determinations, validations, drafts activated, children by their parent), names or labels as headers, `--update` (D144) | ✅ | Tests `import.test.ts`, `import-draft.test.ts`. |
| Backup and restore: `node server.mjs backup [file]` / `restore <file>` (`-`: standard output and input), a logical copy of every table in one snapshot, the same for PostgreSQL and PGlite, restored into the current schema (D141), with the tables and number ranges of the runtime, the tables that refer to it emptied and named (D151) | ✅ | Test `backup.test.ts`. |
| Components of a workspace (steps 1 to 4): `components` of `rapt/config.json`, their views, tables and types loaded read-only, the CDS of the project resolved against them, only the released objects usable (CMP001 to CMP004; data elements, domains, structures, classes, interfaces and message classes released too, the uses found by their context, D162); the released views read on one database in the schema of the component, built by the component even when its service does not reach them (D165), the schema and the grants checked at the start, recreated when the component starts again; `rapt launchpad` and `rapt launchpad dev` start the components first on one database, a schema each (LPD016); the release read from the API state C1 of abapGit (`.apis.xml`, CMP005, CMP006), else from `rapt/config.json`; `rapt abapgit --suffix` of a consumer and of its component with the same names; the format of the API state to be confirmed on the trial | 🟡 | D159, D162; tests `components.test.ts`, `component-uses.test.ts`, `workspace-components.test.ts`. |
| Several applications on one database, one schema each (`search_path` of `DATABASE_URL`): tables, runtime tables and ABAP SQL schema `<schema>_rapt_abap` kept apart (D157) | ✅ | Test `shared-database.test.ts`; checked on PostgreSQL 16 with two applications. |
| Embedded PGlite (`PGLITE_DIR`) for development | ✅ | e2e test: startup, data kept after a restart (D33). |
| Multi-stage Dockerfile, `docker-compose.yml` (app + PostgreSQL) | ✅ | Image built and `docker compose up` checked (OData service, actions, UI); `docker` CI job. |
| Keycloak profile (imported realm: client `rapt-app`, user `alice`) | ✅ | `keycloak.test.ts` against a real Keycloak: sign-in form, PKCE, session, CSRF, sign-out, bearer tokens (JWKS); in CI with the `oidc` profile of the generated docker-compose (D33). |
| OIDC: bearer tokens (JWKS), browser sessions (code + PKCE), CSRF, sign-out | ✅ | Sign-out with `id_token_hint`: no confirmation page at the provider (D37). |
| Required role (`OIDC_REQUIRED_ROLE`) | ✅ | Keycloak roles (`realm_access.roles`) or configurable claim. |
| Built-in identity provider (`IDENTITY=on`): OpenID Connect at `/identity` (code + PKCE, client credentials, logout), users in the database (scrypt, temporary passwords, lock after failed logins), *Maintain Business Users* in the Administration space (D142) | ✅ | Tests `identity.test.ts` (a login from the page to the service), `ui-users.test.ts` (browser). |
| The built-in identity provider for MCP clients: the metadata of the authorization server at the paths of RFC 8414, registration of public clients and of confidential ones with a secret of their own (RFC 7591, D181; redirect URIs on the loopback or `IDENTITY_REDIRECT_ORIGINS`), the `resource` of RFC 8707 in the audience, refresh tokens (rotated, 30 days) (D169); the registered clients without a valid refresh token removed an hour after their registration, at most 20 waiting for their first token, the limits set in the environment and `Retry-After` the time until a client is removed (D183) | ✅ | Tests `identity.test.ts`, `launchpad-mcp.test.ts`. |
| Unique ABAP user names (`sy-uname`, `CreatedBy`, `aspect user`) | ✅ | The identifier of the IdP in upper case when it fits in 12 characters and is free, otherwise a generated name `CB…` as on SAP BAIP, kept in `rapt_abap_user`: never cut (D114). |
| Preload bundles of a UI5 build (`sap-ui-core.js`, `library-preload.js`, `Component-preload.js`), gzip | ✅ | Computed from the npm sources, not minified; `sap-ui-debug=true` and `UI_BUNDLE=off` load the sources (D129, `ui-bundle.test.ts`). |
| OpenUI5 from its CDN by default (`UI5_CDN`: `openui5`, a URL, or `off`): bootstrap of the pages rewritten, `Component-preload.js` of the application's files, `/resources/` redirected | ✅ | Checked in Chromium with a CDN on another origin, and on 0.15 CPU: 2 to 4 s for the first start instead of 1 to 2 minutes (D166, `ui-cdn.test.ts`). |
| `UI5_CDN=off`: the npm packages, their bundles, themes and the preloads of the applications prepared when the image is built (`ui5-build/`) | ✅ | The rest computed on first request (D27, D129); 5 to 11 s for the first start on 0.15 CPU (D166). |
| Cloud Foundry (SAP BAIP): `manifest.yml`, route and bound PostgreSQL read from `VCAP_*` | ✅ | D50, guide [DEPLOYMENT.md](DEPLOYMENT.md). |
| MCP server of the service (`rapt mcp`, `/mcp`) | ✅ | One tool per operation, descriptions in `rapt/mcp.json` (D47, guide [MCP.md](MCP.md)). |
| MCP server as an OAuth 2.0 protected resource (RFC 9728) | ✅ | In OIDC mode: metadata at `/.well-known/oauth-protected-resource/mcp`, `resource_metadata` in the `401`; the MCP clients sign the user in at the IdP (D113). |

## Tooling

| Feature | Status | Note |
|---|---|---|
| VS Code extension: commands of the CLI, Problems, wizard, *RAP Objects* view, floorplans | ✅ | D39, D61. |
| `rapt` on the PATH of the terminals of VS Code | ✅ | Shims of the extension (D64). |
| MCP server of rapt for AI coding agents (`rapt agent`), registered in the agent mode of VS Code | ✅ | Check, objects, floorplans, abapGit, documentation (D64); `$metadata` or model of one entity, comparison with SAP BAIP, OData requests to the application built from the sources (D153). |
| npm package `@open-rap/cli` (`rapt`, `npx @open-rap/cli`) | ✅ | D65, D112; archives of `pnpm pack` checked on each release before publication. |
| Releases by Changesets (*Version packages* pull request, changelogs) and trusted publishing to npm, the Marketplace and Open VSX, without stored tokens | ✅ | D77, D78. |
| Public contract recorded and tested; JSON schemas of the project files, checked by `rapt check` (CFG004, LPD018) and completed by VS Code | ✅ | D184, [PUBLIC_API.md](PUBLIC_API.md). |
| ABAP Unit: `rapt test [--filter]… [--list] [--json]`, test includes and global test classes, `cl_abap_unit_assert`, `if_constraint`, EML with several LUWs in a test | 🟡 | D185. Rolled back after each test, on a database in memory. The tests of a component run with the component (D214). |
| Test doubles of the database: `cl_osql_test_environment`, `cl_cds_test_environment` (unit and hierarchy tests, redirection), EML on the doubles | 🟡 | D186. |
| RAP BO test doubles: `cl_botd_txbufdbl_bo_test_env` (transactional buffer, fields handler, configured responses), `cl_botd_mockemlapi_bo_test_env` (mocked EML responses, verification of the calls) | 🟡 | D194. Without the actions handler of the buffer and the locks and permissions of the mock ([KNOWN_GAPS.md](../KNOWN_GAPS.md)). |
| ABAP Unit in the Testing view of VS Code: the tests of the project, a run of a selection, the failures in the source | ✅ | D195. Without debugging and coverage. |
| Test doubles of global interfaces and classes: `cl_abap_testdouble` | 🟡 | D229: `returning`, `set_parameter`, `ignore_parameter`, `ignore_all_parameters`, `raise_exception`, `times`, `and_expect`, `verify_expectations`. Test `oo-doubles.test.ts`. |
| ABAP debugging: `rapt dev --inspect`, breakpoints in the ABAP files of VS Code (*RAP: Debug the ABAP code*, debug type `rapt`), values shown as ABAP; also `rapt test --inspect` (*Debug Test*) and `rapt launchpad dev --inspect` | ✅ | D219, D231. Test `dev-inspect.test.ts`. |
| Coverage of the ABAP Unit tests: `rapt test --coverage`, *Run Test with Coverage* in VS Code, LCOV | ✅ | D237: statements and methods. Test `unit-tests.test.ts`. |
| Website with the documentation | ✅ | D62, D63. |
| Feedback form (website, *RAP: Report a bug or request a feature…*) to the issues of the repository | ✅ | D71, D74. |
