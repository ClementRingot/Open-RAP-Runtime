---
"@open-rap/compiler": minor
---

`rapt agent` tests the behavior of the sources (D153): `rapt_request` sends OData requests to the application built from them, with its own development database; `rapt_metadata` gives the `$metadata` or the model, of one entity; `rapt_conformance` compares with the `$metadata` of SAP BTP; `rapt_check` filters by severity and limits the list. `rapt ir` without `--out` writes its diagnostics to stderr.
