---
"@open-rap/compiler": patch
"@open-rap/runtime": patch
---

*Adapt Filters* offers every simple property of the entity that is not hidden, as SAP Fiori elements, and an intent parameter or the `parameters` of a tile on one of them brings it into the filter bar instead of being ignored. A parameter that is no filter field is reported (LPD019 for a tile, a warning in the log of UI5 otherwise). `@Consumption.filter.hidden` now applies, and a mandatory filter is always shown.
