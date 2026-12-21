---
"@open-rap/compiler": patch
"@open-rap/model": patch
"@open-rap/cli": patch
---

`ui.settings.<EntitySet>.listReport.liveMode` in `rapt/config.json` turns on the live mode of the filter bar, as `liveMode` in SAP Fiori elements: there is no *Go* button, and the filters apply as they change (D179). The default stays *Go* button mode.
