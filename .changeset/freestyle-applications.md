---
"@open-rap/cli": minor
---

Freestyle SAPUI5 applications written by hand (D125): `webapps/<name>/` of a project (a `webapp` folder, or a whole project of the SAP Fiori tools) is checked (WAPP001 to WAPP004), copied to `ui/webapps/<name>/` with the OpenUI5 resources served next to it (`sap.ui.table` and `sap.ui.fl` added to the libraries served), and shown on the development launchpad; a tile of `launchpad.json` opens it with `"webapp"` (LPD012); `rapt freestyle <src> <name>` writes a new one as the Basic template of the SAP Fiori tools, and adds its tile to the launchpad of the workspace.
