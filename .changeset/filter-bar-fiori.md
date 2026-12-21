---
"@open-rap/compiler": patch
"@open-rap/model": patch
"@open-rap/cli": patch
---

The filter bar of a list report follows SAP Fiori elements (D174). The standard view is named *Standard*. The search has no label and the filter fields have no operator placeholder. The *Clear* button is hidden unless `ui.settings.<EntitySet>.listReport.showClearButton` is set. `ui.settings` in `rapt/config.json` is new: it holds the page settings of the manifest of SAP Fiori elements and works in both modes.
