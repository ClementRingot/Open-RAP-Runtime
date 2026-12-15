---
"@open-rap/compiler": minor
"@open-rap/runtime": patch
---

`rapt abapgit` writes the draft tables SAP needs when the project does not define them (`--check` reports them), `rapt check` checks the draft tables as SAP does (BDEF039: defined as a table or a table entity, a field per element of the same type, the admin include, the client, `DRAFTUUID` with late numbering), table entities read `include SYCH_BDL_DRAFT_ADMIN_INC.* signature only` and `not null`, and `rapt/seed.json` takes `"X"` and `""` for an `abap_boolean` field (D164).
