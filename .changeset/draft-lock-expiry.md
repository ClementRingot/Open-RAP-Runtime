---
"@open-rap/model": minor
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

The lock of a draft ends 15 minutes after its last change, as on SAP, whatever the way in: a Web API or the EML of another business object can then change the active instance. Going on with a draft whose active instance was changed in the meantime is refused (`409`, `DRAFT_OUTDATED`, by the total ETag): discard it. The list tells *Locked by Another User* from *Unsaved Changes by Another User*. The runtime table `rapt_draft_admin` gets a column, added at the start.
