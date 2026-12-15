---
"@open-rap/compiler": minor
"@open-rap/runtime": patch
---

`rapt abapgit` writes the draft tables SAP needs when the project does not define them (`--check` reports them), and `rapt/seed.json` takes `"X"` and `""` for an `abap_boolean` field (D164).
