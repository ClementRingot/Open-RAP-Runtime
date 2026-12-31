# Round 3 on the SAP BAIP trial (D154)

Status: **open**, not run yet (set it to *done* with the date and the release once its results are
in the repository).

What the trial must settle about the features of D112 to D153 (and D158 to D162), and how. It comes after
[round 2](round-2.md), which is still to run: both can be done in the same session, round 2
first. Each answer goes back into the repository (`conformance/btp/<release>/round-3/`, the case
files, `fixtures/negative/cases.json`) and decides a fix of Open RAP Runtime, which then follows
SAP (AGENTS.md, rule 1). A new decision whose behavior is assumed where SAP is silent adds its row
here (AGENTS.md, rule 4).

| Question | Today in Open RAP Runtime | Settled by |
|---|---|---|
| Do the new object types import with abapGit for ADT and activate: job catalog entry (SAJC), job template (SAJT), e-mail template (SMTG), event binding (EVTB), change document object (CHDO), domain (DOMA)? | written by `rapt abapgit` in the format of the tests (D134, D135, D136, D119, D150) | step 1, `results/activation.md` |
| The `$metadata` of a stream property: `Edm.Stream`, `Core.MediaType` (path of the MIME type), `Core.ContentDisposition` (inline, the file name), `Core.AcceptableMediaTypes` | as D133 | step 2, `results/metadata.xml` and its comparison |
| Uploading and opening an attachment: a type that is not accepted (`text/plain`), the headers of the content (`Content-Type`, `Content-Disposition` with the file name), `@odata.mediaReadLink` and `@odata.mediaContentType` in the payload | `415`; `inline; filename="…"; filename*=UTF-8''…`; both annotations (D133) | step 3a |
| Events: does `event … parameter` activate with `managed with additional save`? Is the local consumer (`FOR EVENTS OF`) run after the commit, as the user? | the description of a new travel becomes `Consumed by <user>` (D134) | step 3b |
| Events: `RAISE ENTITY EVENT` outside the late save phase (in the handler of `DescriptionChanged`) | runtime error `BEHAVIOR_ILLEGAL_STATEMENT`, the consumer's LUW is lost (D134) | step 3b, the runtime error and its text |
| Jobs: may `cl_apj_rt_api=>schedule_job` be called in a RAP action (acceptTravel)? With which values does the job run, as whom? Does the class of the older interfaces fail with `cx_apj_rt_content`? | allowed; description `Accepted ZRT_TRAVEL_JOB_T R <user>`; the chain of 2 runs a minute apart; the legacy job ends Failed (D135) | step 3c, the *Application Jobs* app if the trial has it |
| E-mail templates: what does the renderer give, and what does `send` raise without a mail configuration? An unknown template | subject `Travel <id> accepted`; the mail is stored; `the e-mail template ZRT_NOTHING does not exist` (D136) | step 3d, the warnings of acceptTravel (exact texts) |
| Change documents: the object ID (key of the master instance), the field names of the items (`OVERALLSTATUS` or `OVERALL_STATUS`), the change indicators and the old and new values; `changedocuments ( create : data, update : none, delete : data )` on Booking | object ID the UUID in hex, items as `rap-change-documents.test.ts` (D119; assumptions where SAP is silent) | step 3e, `results/changedocs.json` |
| The packed division beyond 15 digits, rounded to the target | `17636684144620811271604938.27`, `2894444874779.4462081`, `-15432098626543209862654320.88` (D152) | step 4, `results/checks.txt` |
| The time zone of the user: `cl_abap_context_info=>get_user_time_zone( )`, `sy-zonlo`, `sy-datlo`, `sy-timlo` after `GET TIME` | the time zone of the user's settings, the local date and time in it (D131) | step 4 (set a time zone other than UTC in the user's settings first) |
| ALPHA: AgencyID in a read (`70001` or `070001`), in a key or `$filter` given without the zeros, a value written as `42` (stored `000042`?) and a value that is not a number (`AB12`) | output without the zeros, input right-aligned with zeros, `AB12` as it is (D150) | step 5, `results/alpha/*.json` |
| ISOLA (the text table of the variant `bcconfig`): the language key of a text in the payload, in a key and in `$filter`, and its `MaxLength` in the `$metadata` | one letter (`E`), `MaxLength=1`, warning DDIC012 where the exit is not applied (D150); SAP may send `EN` (D196) | with the variant `bcconfig`: read the texts, `results/isola.json` |
| Does the application of `rapt new --template management` activate as is? | yes (D148) | step 6, `results/activation-management.md` |
| A UI and a Web API binding of one service (variant `webapi`): both published? A PATCH through the Web API of a travel another user edits in a draft of the UI: status and message | both served by the application (D158); `409`, the instance is locked by the draft (durable lock) | step 3f, `results/webapi-lock.json` |
| The release of a view for other software components: the abapGit file of the API state *Use System-Internally (C1)* of `ZRT_R_Travel`; the message when a view of another software component that is not released is read | `<name>.apis.xml`, element `APIS`, rows `API_STATES` with `COMPATIBILITY_CONTRACT` C1 and `RELEASE_STATE` RELEASED, the object named in the header or the file name (read from the sources of abapGit; CMP005 when not understood); else `released` of `rapt/config.json`; CMP001 `… is not released for use in other software components` (D159) | step 7, `results/release-c1.md` |
| The release of a data element and of a class (API state C1 in ADT): the abapGit files, and the message when another software component uses them before their release | the same `.apis.xml` as for a view, with the object type DTEL or CLAS; CMP001 at the name in a `cast` or a call (D162) | step 7, `results/release-c1.md` |
| A BO interface (`interface;` BDEF over `ZRT_I_Travel_TP`, provider contract `transactional_interface`): does it activate as written by D160? The message of EML on it for an operation it does not use (`DELETE` without `use delete`), for a field it does not expose, and for `IN LOCAL MODE`; may an interface view rename an element (`Description as Purpose`)? | activates; ABP006 `… has no use delete`, `… has no field …`, `IN LOCAL MODE is not allowed on the BO interface …`; a renamed element is BDEF026 (D160) | step 8, `results/bo-interface.md` |
| The ABAP of 9.15 to 9.21 that Open RAP Runtime bridges (variant `bridges`, class `ZRT_CL_ROUND3_BRIDGES`, F9 in ADT): `DELETE DUPLICATES` with `COMPARING`, with the primary key (`carrier`), with an empty primary key (warning of the syntax check? rows deleted?) and its `sy-subrc`; `IF dobj`; Boolean value expressions; `factorial`, `binomial` (also `n = -5`, `n = 0 k = 0`), `erf`, `erfc_inv`, `log_gamma`, `gamma_lower` (normalized, inverse); the exception of `factorial( 171 )` and of `gamma( 0 )`. Then, in a scratch method: may the target of a Boolean value expression be typed `i`, `string` or `DATA(…)` inline, and with which value? | `sy-subrc 0, prices 124`; `12`; empty key: `sy-subrc 4, 4 rows` (nothing deleted, as `DELETE ADJACENT DUPLICATES`); `312`; `sy-subrc 4`; `true`; `'X'`; `'', COND f, xsdbool 'X'`; `120`, `10`, `24`; `15`, `0`; `0.5205`; `0.4769`; `12.8018`; `0.2642`; `0.2642`; `1.6783`; `cx_sy_arithmetic_overflow`; `CX_SY_ARG_OUT_OF_DOMAIN`. Other targets than `c LENGTH 1` and inline declarations refused (ABP014) (D180) | step 4, `results/checks.txt` |
| The release of a BO interface for other software components: the abapGit file of the API state C1 of the BDEF `ZRT_I_Travel_TP` (and of its views); the message of EML from another software component on an interface that is not released | the same `.apis.xml` as for a view, for the BDEF and for each view; CMP001 `… is not released for use in other software components` (D160 step 2) | step 8, `results/bo-interface.md` |
| `MODIFY ENTITIES` from another software component on the released interface (`EXECUTE deductDiscount`, then an `UPDATE` of `EndDate` before `BeginDate`, then a `CREATE` with `%is_draft` on an interface with `use draft`): does the behavior of the component run its AUTHORITY-CHECK with the roles of the user, and does its failed validation reject the `COMMIT ENTITIES` of the caller? | the action runs with the checks of the component; the validation fails the commit of both (`failed`, the message of the component in `reported`); the draft is the component's (D160 step 3) | step 8, `results/bo-interface.md` |
| What the business object of a component does when another software component saves it through the released interface (an `UPDATE` of `Description` and `EXECUTE acceptTravel` with the variants `changedocs`, `jobs` and `events`): whose change document is it (the change document object of the component, its change number), does the job of `acceptTravel` run in the component, is the event `DescriptionChanged` raised and consumed after the `COMMIT ENTITIES` of the caller? | the change document and the change number of the component; the job scheduled and run by the component; the event raised in the LUW of the caller, consumed after its commit (D160 step 4) | step 8, `results/bo-interface.md` |
| `field ( readonly : create )` and `field ( mandatory : update )` (ABAP 9.19, 2605): their `$metadata` (BookingFee, Description), whether BookingFee is editable in a new draft and in the draft of an active travel, what a value of BookingFee in the `POST` of a new draft gives, and what saving a travel whose Description was emptied gives | BookingFee neither `Core.Computed` nor `Core.Immutable`, not taken on create (ignored without draft, `400` in a new draft); Description `Common.FieldControl` Mandatory, no runtime check (D161; assumptions where SAP is silent) | step 3g, `results/metadata.xml` and `results/fieldaccess.md` |
| Draft tables: the activation message of the BDEF of the variant `draft` when its draft table is missing, has no field for an element, has a field the entity does not have, a field of another type (DATS for CHAR 8), no client field first, no include `SYCH_BDL_DRAFT_ADMIN_INC`. Does a CDS table entity activate as the draft table (`include SYCH_BDL_DRAFT_ADMIN_INC.* signature only`, no annotation), and is an annotation refused? | each refused, BDEF039 (D164; the rules of the ABAP keyword documentation, the messages are ours); the table entity accepted, an annotation refused (SAP Help, *Using Table Entities*) | step 9, `results/draft-tables.md` |
| A business configuration in the singleton pattern (variant `bcconfig`): does it activate as written? Does `Edit` of the singleton need `%action-Edit` in `get_global_authorizations` (the generated pool sets it), is the draft root read although `I_Language.Language = $session.system_language` reads a column the entity does not expose, and does SAP Fiori elements ask the key of a new code in a dialog before it creates the draft child? A status `Z` in the table (instance features of the variant): is *Edit* hidden? Does the maintenance object `ZRT_STATUS` (`skipRootEntity`) open the singleton in *Custom Business Configurations*, and what does activation say of a wrong binding or root entity set? | activates; `%action-Edit` in the authorization and the features of every draft root; the draft root read; the key asked in a dialog; *Edit* hidden, `403`; the object page of the singleton; SMBC002, SMBC003; the objects of the wizard are those of `rapt generate bcobject` (D168; assumptions where SAP is silent) | step 9b, `results/bcconfig.md` |
| The activation of a draft that made a field editable (variant `featuresdraft`, a repository of its own): Description read-only by instance feature control while the booking fee is under 50; in the draft of a travel with a fee of 10, raise the fee to 60, change Description, *Save*. Is the activation refused (*Description is read-only*, the control of the active instance) or applied? | applied: the activation applies the draft without the feature control of the active instance, which the draft passed (D173, D182; an assumption where SAP is silent) | step 5b, `results/featuresdraft.md` |
| The creation of a child under instance feature control in a draft (variant `featuresdraft`): no booking may be created for an accepted travel. In the draft of an open travel, add a booking, press *Accept Travel*: is *Create* of the bookings disabled or hidden, at once or after a reread? What does a `POST` of a booking on the draft give then? Is *Save* refused because of the booking added before? | the control follows the draft, *Create* disabled; `409`; *Save* applies the draft, the booking included (D202; an assumption where SAP is silent) | step 5b, `results/featuresdraft-create.md` |
| A draft whose lock has expired (more than 15 minutes without a change) and whose active travel another user changed: the status, the code and the message of a change of the draft, of `Resume` and of `Activate`; does *Edit* offer to discard it? Does a change of a booking alone change `LastChangedAt` of the travel? | `409`, the draft can only be discarded; `LastChangedAt` changes with the booking (D188; the rule is documented, the answer is ours) | step 3h, `results/draft-outdated.md` |
| How long does a draft nobody resumes live? A draft of a travel not changed for 28 days: is it still in the list, and in the draft table? | It is discarded after 28 days, with its bookings; the active travel does not change (D200; the duration is not in the ABAP keyword documentation) | step 3i, `results/draft-lifetime.md` |
| The actions of the header of an object page while a draft is edited (variant `draft`): are *Accept Travel* and *Copy Travel* shown in edit mode, in the draft of an active travel and in a new draft? *Accept Travel* on the draft: does the page stay in edit mode, is the button then disabled, and is the status (a read-only field) *Accepted* after *Save*? | shown, enabled by the instance feature control of the draft; the page stays in edit mode, the button is disabled, and the activation keeps the read-only field the action changed (D187; assumptions where SAP is silent) | step 5c, `results/header-actions-draft.md` |
| Collaborative draft (variant `collaborative`, a repository of its own): can a user nobody invited press *Edit* on a travel another user edits (the status and the message), or only a user invited with `Share`? When one user saves or discards the draft, what does the page of the other show (message, active instance, list for a new draft)? | the user joins the draft (D59); a message, then the active instance, or the list for a new draft (D189; assumptions where SAP is silent) | step 5d, `results/collaborative.md` |
| ABAP Unit (variant `unit`, a repository of its own): do the test classes of the behavior pool and of `ZRT_CL_ROUND3_UNIT` activate as written? How does each test end: does `CATCH cx_root` catch an assertion, does the method go on after `quit-no`, does `teardown` run after a `setup` that fails, does `quit-class` keep the other method from running, does `assert_text_matches` need the whole text, does the second test of `ltc_isolation` see the travel the first one inserted without a commit? Does an EML create of a consumer give the status of the determination on modify (`saved`)? The texts of the failures (values, differences of tables) | activate; 28 tests, 18 pass, 7 fail, 1 ends in error, 2 not executed: `CATCH cx_root` does not catch it, the method goes on, `teardown` runs, the other method is not executed, the whole text, undone after each test method; status `O` (D185; assumptions where SAP is silent) | step 9c, `results/unit.md` |
| Test doubles of the database (variant `doubles`, a repository of its own): do the test classes of `ZRT_CL_ROUND3_DOUBLES` activate as written (names and types of the parameters)? Does a CDS view read the table or the double when `cl_osql_test_environment` doubles its table (`view_reads_the_table`)? Do the test data stay after `ROLLBACK ENTITIES` and for the next method (`survives_a_rollback`, `ltc_sql_view`)? Does ABAP SQL on a dependency of a CDS test environment read the double before `enable_double_redirection( )` (`redirection`)? Does `COMMIT ENTITIES` of a managed BO write the double of its table (`modify_and_commit`), and without redirection? | activate; 13 tests, 13 pass: the table; they stay; the data of the application; the double, and the table without redirection (D186) | step 9d, `results/doubles.md` |
| Test doubles of a business object (variant `bodoubles`, a repository of its own): do the test classes of `ZRT_CL_ROUND3_BODOUBLES` activate as written (names and types of the parameters)? With the buffer double: does the buffer stay after `ROLLBACK ENTITIES` (`after_a_rollback`), does managed numbering give a UUID without a fields handler (`numbering_without_handler`), what are the causes of a key created twice (`same_key_twice`) and of the children of a missing parent (`create_ba_without_parent`)? With the mock: what does a statement without a configuration give (`nothing_configured`), does the last output repeat (`outputs_in_sequence`)? | activate; 16 tests, 16 pass: it stays; a UUID; `conflict`, and `not_found` for the parent; empty responses; repeated, up to `for_times` (D194; assumptions where SAP is silent) | step 9e, `results/bodoubles.md` |
| HTTP services (variant `http`, a repository of its own): which file does abapGit write for an HTTP service, and which element holds its handler class? The URL of the service (`/sap/bc/http/sap/zrt_travel_hook`, the paths below)? What do `~path_info`, `~request_uri` and the other pseudo header fields hold, and `authorization`? The status and the content type of a class that sets none, of `set_binary`? Are several `COMMIT ENTITIES` allowed in one request, is a change without one lost, and what does an uncaught exception answer? | any element that names a class with `if_http_service_extension`; `200`, `text/html; charset=utf-8`, `application/octet-stream`; several commits; the uncommitted change is lost; `500`, the first commit stays (D212; assumptions where SAP is silent) | step 9f, `results/http.md` |

Not on the trial, and why: notifications (D137, SAP Build Work Zone), print forms (D145, the
Forms service by Adobe), intent-based navigation (D132, a launchpad), business catalogs and IAM
apps (D139, the trial grants no authorization, D99), `CONVERT KEY` (D150, no BO with late
numbering on SAP yet, D111), the copy of an instance hierarchy (D118, not in the fixture).

## Steps

Use suffixes of your own of 3 letters or digits at most, a different one for each repository,
and not those of round 2: they all live on the same trial.

1. **Draft service with the variants of round 3**
   `node scripts/btp-roundtrip.mjs --suffix <ABF> --variants draft,trial,attachment,events,jobs,mail,changedocs,checks,bridges,webapi,fieldaccess --out ../trial-r3`,
   then follow its `README.md`: push, pull, activate, publish the binding, open the preview. Note
   in `results/activation.md` the result of each object, above all the SAJC, SAJT, SMTG, EVTB and
   CHDO, with the exact texts.
2. **`$metadata`**: save it as `../trial-r3/results/metadata.xml`, then
   `rapt conformance compare ../trial-r3 --sap ../trial-r3/results/metadata.xml --suffix <ABF> --out ../trial-r3/results/metadata-diff.md`.
3. **In the preview** (the browser's developer tools open, *Network* tab):
   - a. Upload a PDF in the *Attachment* section of a travel (in edit mode), then a `.txt`; open
     the link of the attachment. Note the status of each upload and the response headers of the
     content.
   - b. Create a travel, save, reload: its description. Change the description of a travel and
     save: what happens (the runtime error, its text, in the *ABAP Runtime Errors* app if any).
   - c. Accept a travel: the messages; then the jobs in *Application Jobs* (status, values), and
     the description of the accepted travel after a minute.
   - d. The warnings of acceptTravel about the e-mail (exact texts).
   - e. Call `…/0001/Travel(TravelUUID=<uuid>,IsActiveEntity=true)/<namespace>.changeDocs()` of a
     travel changed in a. to d. and save the answer as `results/changedocs.json` (no user name
     kept: replace it by `USER`).
   - f. Publish the binding `ZRT_API_TRAVEL_O4<ABF>` too. In the preview, edit a travel (keep the
     draft open); then, as another user or a communication arrangement, send
     `PATCH …/zrt_api_travel_o4<abf>/…/0001/Travel(<uuid>)` with `{"Description":"API"}` and save
     the status and body as `results/webapi-lock.json`.
   - g. Field characteristics (D161): create a travel, is *Booking Fee* editable? Then
     `POST …/0001/Travel` with `"BookingFee": "40.00"` (the status and the message); edit an
     active travel, is *Booking Fee* editable, and is its value kept after the save? Empty the
     *Description* of a travel and save. Note everything in `results/fieldaccess.md` (exact texts).
   - h. Outdated draft (D188): edit a travel and change its description, wait 20 minutes, then as
     another user (or with the Web API of f.) change a booking of the same travel. As the first
     user, change the draft, then press *Save*: note the status, code and message of each request,
     what the page offers, and `LastChangedAt` of the travel before and after the change of the
     booking, in `results/draft-outdated.md`.
   - i. Lifetime of a draft (D200), to start on the first day: edit a travel, change its description
     and leave the draft. Look at it after 27 days and on the last day of the trial: is it still in
     the list and in the draft table `ZRT_D_TRAVEL<ABF>`? Note the dates in
     `results/draft-lifetime.md`.
4. **The classes `ZRT_CL_ROUND3_CHECKS<ABF>` and `ZRT_CL_ROUND3_BRIDGES<ABF>`**: run them in ADT
   (F9, *Run as ABAP Application (Console)*) and copy their output to `results/checks.txt`. Set a
   time zone other than UTC in the settings of the user first, and note it. Note the warnings of
   the syntax check of `ZRT_CL_ROUND3_BRIDGES<ABF>` (`DELETE DUPLICATES` on the empty key). Then,
   in a scratch method, try `DATA n TYPE i. n = 1 > 0.`, the same with a `string` target, and
   `DATA(b) = 1 > 0.`: the activation message or the value (D180).
5. **ALPHA, a repository of its own** (the type of a field of the table changes):
   `node scripts/btp-roundtrip.mjs --suffix <ABG> --variants trial,alpha --out ../trial-r3-alpha`,
   pull, activate, publish. Save the answers of
   `Travel?$select=TravelID,AgencyID&$top=3`, `Travel?$filter=AgencyID eq '70001'` and
   `Travel?$filter=AgencyID eq '070001'` in `results/alpha/`; then in the preview set the agency
   of a travel to `42`, save, and read it again.
5b. **Activation and instance feature control, a repository of its own** (D182; the variant sets
   instance feature control on Description, which the variant `fieldaccess` of step 1 already
   characterizes):
   `node scripts/btp-roundtrip.mjs --suffix <ABK> --variants draft,trial,featuresdraft --out ../trial-r3-features`,
   pull, activate, publish, open the preview. Edit a travel whose booking fee is under 50: is
   *Description* read-only? Raise the fee to 60 (is *Description* editable then?), change
   *Description* and *Save*. Note what happens (the message, exact text) and the values after
   the save in `results/featuresdraft.md`. Then edit an open travel, add a booking, press
   *Accept Travel* and look at *Create* of the bookings (D202); send
   `POST Travel(…,IsActiveEntity=false)/_Booking` on the same draft (status and message), then
   *Save*. In `results/featuresdraft-create.md`.
5c. **Header actions in edit mode**, in the repository of step 1 (variant `draft`, D187): open an
   open travel, note the buttons of the header, then *Edit* and note them again. Change
   *Description* and press *Accept Travel* at once: note the state of the page, of the button and
   of the travel in the list (another browser session). *Save*, and note the status and the
   description. Then *Create*, and note the buttons of the header of the new draft. Everything in
   `results/header-actions-draft.md`.
5d. **Collaborative draft, a repository of its own** (D59, D189), with two users in two browsers:
   `node scripts/btp-roundtrip.mjs --suffix <ABL> --variants draft,trial,collaborative --out ../trial-r3-collaborative`,
   pull, activate, publish, open the preview. The first user edits a travel; the second one opens
   it and presses *Edit*, before and after the first one invites them: note the status, the code
   and the message of each request. Then the second user saves the draft while the first one still
   edits it: note what the page of the first one shows. The same with *Cancel*, and with a new
   travel that the second user discards. Everything in `results/collaborative.md`.
6. **The application of `rapt new --template management`**:
   `rapt new ../mgmt --template management`, then
   `node scripts/btp-roundtrip.mjs --fixture ../mgmt --suffix <ABH> --variants "" --out ../trial-r3-mgmt`,
   pull and activate: note the messages in `results/activation-management.md`.
7. **Release (C1) of a view**, in the repository of step 1: in ADT, open `ZRT_R_TRAVEL<ABF>`,
   *Properties*, *API State*, add *Use System-Internally (Contract C1)* and save; then stage the
   repository in abapGit and copy into `results/release-c1.md` the files it changes or adds
   (names and content). If the trial lets you create a second software component, read the view
   from a view entity of that component before and after the release, and note the messages of
   the activation (exact texts). Then check the reading: copy `<name>.apis.xml` into
   `fixtures/travel/src/` of a workspace where a consumer declares `fixtures/travel` as its
   component `core` (no `released` list) and run `rapt check` on the consumer: a CMP005 warning
   means the format differs from the one of D159; note it with the file. Do the same for the
   data element `ZRT_AGENCY_ID<ABG>` of the repository of step 5 and for the class
   `ZRT_CL_ROUND3_CHECKS<ABF>` (D162): the files abapGit writes, and in the second software
   component the message of a `cast( … as zrt_agency_id<abg> )` and of a call of the class
   before their release.
8. **BO interface**, in the repository of step 1: add `ZRT_I_Travel_TP<ABF>` and
   `ZRT_I_Booking_TP<ABF>` (projection views of the root and the child, `provider contract
   transactional_interface` on the root) and the BDEF `interface;` of
   `packages/runtime/test/bo-interface-files.ts`, renamed with the suffix; activate them, then
   write in `deductDiscount` the `READ` and `MODIFY ENTITIES` on the interface instead of the
   local mode, and activate; then try a `DELETE`, a field the interface does not expose, `IN LOCAL
   MODE` and `Description as Purpose` in the interface view, one at a time: copy the messages
   of the activation into `results/bo-interface.md` (exact texts). Then set the API state *Use
   System-Internally (C1)* of the BDEF and of its two views, pull the repository with abapGit and
   copy the `.apis.xml` files of the BDEF into `results/`; in the software component of step 7,
   write `READ ENTITIES OF zrt_i_travel_tp<abf>` in a class before and after the release: copy
   the message of the check before it. Then, in a class run with F9 (`if_oo_adt_classrun`) of
   that software component, run the three `MODIFY ENTITIES` of the question with a `COMMIT
   ENTITIES` each, as a user with a role without `ZAO_TRAVL` and then with one: copy `failed`,
   `reported` and the state of the travel after each. With the variants `changedocs`, `jobs` and
   `events` in the repository of step 1, run in the same class an `UPDATE` of `Description` and
   an `EXECUTE acceptTravel` with a `COMMIT ENTITIES`: copy the change document of the travel
   (object, change number, items) from *Change Documents* or `cl_chdo_read_tools`, the job of
   *Application Jobs* (who runs it) and the state of the event in *Event Monitor*.
9. **Draft tables**, in the repository of step 1: in ADT, change `ZRT_D_TRAVEL<ABF>` one way at a
   time and activate it with the BDEF: remove the field `DESCRIPTION`; add a field `EXTRA`; type
   `BEGINDATE` `abap.char(8)`; move the client after the key; remove the admin include. Copy
   each message into `results/draft-tables.md` (exact texts), then restore the table. Then
   create the table entity `ZRT_D_TRAVELTE<ABF>` from the fields of `ZRT_D_TRAVEL<ABF>` (no
   client, `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only`), name it in the BDEF instead
   and activate; then add `@EndUserText.label` to it: copy what activation says of each.
9b. **Business configuration**, in the repository of step 1 with the variant `bcconfig`
   ([D168](../../docs/DECISIONS.md)): activate the objects, publish the binding and open
   `StatusAll` in the preview of SAP Fiori elements: *Edit*, *Create* a code (does a dialog ask
   its key?), change one, delete one, *Save*; then insert a code `Z` with ADT (Data Preview)
   and open it again (is *Edit* there?). Then open the maintenance object `ZRT_STATUS` of the
   variant in *Custom Business Configurations*: does it open the object page of the singleton
   (`skipRootEntity`)? Is `ZRT_STATUS` refused with another binding or a root entity set that is
   not one (the messages)? Copy what happens, and the `$metadata` of `StatusAll`, into
   `results/bcconfig.md`. Last, run the wizard *Generate ABAP Repository Objects → Maintenance
   Object* of ADT on the table `ZRT_STATUS` with *No Transport* and copy the objects it writes
   (names, BDEFs, the pool) into `results/bcconfig-wizard/`: `rapt generate <src> bcobject
   zrt_status` writes the same objects (D168, step 3), the differences go to its tests.
   With the text table `ZRT_STATUST` of the variant (D168, step 3b): does the table import from
   its abapGit XML (the foreign key `#TEXT_KEY`)? Do `ZRT_I_StatusText` and `_StatusText.Text :
   localized` activate? In the preview, add a French and an English text to a code in the draft:
   is `SingletonID` of the text draft `1`, does the list show the draft text before *Save*, and
   the text of the logon language after? Does the wizard propose the text table, and what does it
   write for it (copy into `results/bcconfig-wizard/`)?
9c. **ABAP Unit, a repository of its own** ([D185](../../docs/DECISIONS.md)):
   `node scripts/btp-roundtrip.mjs --suffix <ABU> --variants trial,unit --out ../trial-r3-unit`,
   pull, activate, then in ADT *Run As → ABAP Unit Test* on `ZBP_RT_R_TRAVEL<ABU>` and on
   `ZRT_CL_ROUND3_UNIT<ABU>` (allow the risk level *Dangerous* in the run configuration if it is
   asked). Copy into `results/unit.md` how each method ends and the text of each failure (the
   *Failure Trace*), above all `ltc_outcomes`, `ltc_setup_fails`, `ltc_isolation` and
   `ltc_quit_class`; compare with `rapt test ../trial-r3-unit`. If a travel 999999xx stays in
   `ZRT_TRAVEL<ABU>` after the run, note it and delete it.
9d. **Test doubles of the database, a repository of its own** ([D186](../../docs/DECISIONS.md)):
   `node scripts/btp-roundtrip.mjs --suffix <ABT> --variants trial,doubles --out ../trial-r3-doubles`,
   pull, activate, then in ADT *Run As → ABAP Unit Test* on `ZRT_CL_ROUND3_DOUBLES<ABT>`. Copy into
   `results/doubles.md` the errors of the activation if any (exact texts), how each method ends and
   the text of each failure; compare with `rapt test ../trial-r3-doubles`. Then, in
   `ltc_eml=>class_setup`, replace the environment by `cl_cds_test_environment=>create(
   i_for_entity = 'ZRT_R_Travel<ABT>' i_select_base_dependencies = abap_true )` without
   redirection, keep `modify_and_commit` alone, and note how it ends.
9e. **Test doubles of a business object, a repository of its own** ([D194](../../docs/DECISIONS.md)):
   `node scripts/btp-roundtrip.mjs --suffix <ABB> --variants trial,bodoubles --out ../trial-r3-bodoubles`,
   pull, activate, then in ADT *Run As → ABAP Unit Test* on `ZRT_CL_ROUND3_BODOUBLES<ABB>`. Copy
   into `results/bodoubles.md` the errors of the activation if any (exact texts), how each method
   ends and the text of each failure; compare with `rapt test ../trial-r3-bodoubles`. If
   `create_ba_without_parent` or `same_key_twice` fails, note the value of `%fail-cause`.
9f. **HTTP service, a repository of its own** ([D212](../../docs/DECISIONS.md)):
   `node scripts/btp-roundtrip.mjs --suffix <ABW> --variants trial,http --out ../trial-r3-http`, pull
   and activate; note whether abapGit imports `ZRT_TRAVEL_HOOK<ABW>`. If it does not, create it in ADT
   (*New → HTTP Service*, the class `ZCL_RT_TRAVEL_HOOK<ABW>` as its handler), stage the repository
   and copy the file abapGit writes into `results/`. Open the URL of the service in the browser with
   `/default`, `/echo?uuid=42` and nothing after its name, then send with the developer tools a
   `POST` to `/describe?uuid=<TravelUUID in hex>`, `/twice?uuid=…`, `/uncommitted?uuid=…` and
   `/crash?uuid=…`. After each, note in `results/http.md` the status, the content type, the body
   and the description of the travel.
9g. **Communication arrangements, a repository of its own** ([D213](../../docs/DECISIONS.md)):
   `node scripts/btp-roundtrip.mjs --suffix <ABA> --variants trial,arrangement --out ../trial-r3-arrangement`,
   pull and activate; copy into `results/arrangement.md` the errors of the activation if any (exact
   texts). In ADT, open `IF_COM_ARRANGEMENT` and `IF_COM_ARRANGEMENT_FACTORY` and note the names and
   the types of the parameters of `get_properties`, `get_comm_system_id` and `query_ca`, and the
   components of `ty_query`. If the trial offers the app *Communication Arrangements*, create a
   scenario with two additional properties, fill one, and note what `get_properties` returns.
9h. **Small questions of D216 and D229**, in any repository of the steps above: open
   `CX_SY_OPEN_SQL_DB` in ADT and note its superclasses and the types of `SQLCODE` and `SQLMSG`; open
   `CL_ABAP_TESTDOUBLE` and note the parameters of `CREATE` and `CONFIGURE_CALL`, and the interfaces
   that `CONFIGURE_CALL( )` and `AND_EXPECT( )` return. Open
   `IF_ABAP_BEHV` and note the constants `PERM` (D233) and `OP` (D239) with their values. Open
   `CX_BGMC_OPERATION` and note the type of `RETRY_SETTINGS` (D230). In the ABAP documentation of the
   release, or with a `GET PERMISSIONS` on `ZRT_R_TRAVEL`, note the names of the components of
   `PERM-F` and what a key without an instance gives in `FAILED`. Copy them into `results/classes.md`.
9i. **Conversions of the CDS views** ([D232](../../docs/DECISIONS.md)), if the trial has exchange rates: with
   a view entity that selects `currency_conversion( … )` in both directions of a pair whose rate is
   kept in one only, note whether the inverted rate is used; and with `unit_conversion( … )`, what one
   month in days and one year in days give. Into `results/conversions.md`.
9j. **Regular expressions and late numbering with draft** ([D238](../../docs/DECISIONS.md),
   [D240](../../docs/DECISIONS.md)): in a class run with F9, `SELECT SINGLE` from `I_Language` with
   `locate_regexpr_after( pcre = 'b', value = 'abc' )` and with `replace_regexpr( pcre = 'a|ab', value = 'ab',
   with = 'x' )`; in a view entity, `replace_regexpr( pcre => '\\\\d', … )` on a value with a digit, and on one
   with a backslash. With a managed business object with draft and `late numbering`: the key of the
   entity type in the `$metadata`, the URL of an active instance and of a new draft in the preview, and
   with F2 on `DATA(links)` of `READ … LINK`, on `keys` and on `mapped` the secondary keys and their
   components (D241). Into `results/late-draft.md`.
10. **Bring back** the `results/` folders to `conformance/btp/<release>/round-3/` (exact texts, no
   user name, key or host).

The trial account lasts 30 days: the steps can be split over several sessions, in this order.
