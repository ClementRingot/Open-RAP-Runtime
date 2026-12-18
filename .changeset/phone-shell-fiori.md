---
"@open-rap/compiler": patch
"@open-rap/runtime": patch
"@open-rap/model": patch
"@open-rap/cli": patch
---

The generated UI and the launchpad follow SAP Fiori on a phone and in the shell bar (D178).

- On a phone, the filter bar of a list report shows the search and a *Filters (n)* button; the filter fields open in a dialog with *Go* and *Adapt Filters*.
- The back button of the shell bar of an application shows only when there is a page to go back to.
- `help` of `launchpad.json` adds a *Help* button to the shell bars (LPD017 when it is not a URL or a path).
