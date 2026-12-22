---
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

On an object page with draft, the actions and the custom actions of the header stay in edit mode and run on the draft, after its pending changes are sent; the active instance changes with *Save*. The operation control of a draft (`__OperationControl`) is computed on the draft. The activation keeps the read-only fields that an action or a determination changed in the draft: they were lost. Without draft, nothing changes.
