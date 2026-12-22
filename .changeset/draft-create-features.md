---
"@open-rap/compiler": patch
"@open-rap/runtime": patch
---

The instance feature control of a creation by association (`create ( features : instance )`) applies in a draft: the handler reads the draft, *Create* is disabled, and a creation it forbids is refused in the draft instead of at *Save*.
