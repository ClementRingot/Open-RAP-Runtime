---
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

D182: the activation of a draft no longer checks the instance feature control of its fields on the active instance. A draft that made a field editable (D173), such as a price changed from à la carte to package with its highlight, is saved in one step.
