---
"@open-rap/compiler": patch
"@open-rap/cli": patch
---

The generated UI displays values as SAP Fiori elements does (D176).

- Booleans show as *Yes* / *No*.
- A criticality shows with its icon (`criticalityRepresentation: #WITHOUT_ICON` hides it).
- Empty values show as "–".
- A list with no matching row shows an illustrated message.
- An object being created is titled *New Object*.
- The breadcrumbs show only the pages above the current one.
