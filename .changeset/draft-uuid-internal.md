---
"@open-rap/runtime": minor
"@open-rap/compiler": minor
"@open-rap/model": minor
---

`DraftUUID` is no longer a property of the draft entities, as on SAP: neither in the `$metadata` nor in the payloads. A client that reads it takes `DraftAdministrativeData/DraftUUID`.
