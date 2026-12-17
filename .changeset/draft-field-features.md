---
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

The instance feature control of a field (`field ( features : instance )`) applies to drafts: their `__FieldControl` is computed on the draft and a change of a read-only field in a draft is refused (D173).
