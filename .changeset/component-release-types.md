---
"@open-rap/compiler": minor
---

A component of the workspace also releases its data elements, domains, structures, classes, interfaces and message classes (API state C1 or `released`), as ADT does; a released class runs in the consumer. The uses of the objects of a component are found by their context: a name the source declares itself (a data object, an alias, a parameter), a member (`ls_row-field`, `_Assoc.Field`), a comment or a text is no longer a use, so it no longer raises CMP001 (D162).
