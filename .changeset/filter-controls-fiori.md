---
"@open-rap/compiler": patch
"@open-rap/cli": patch
---

The filter bar uses the controls of SAP Fiori elements (D177).

- A field with a fixed value list (`@ObjectModel.resultSet.sizeCategory: #XS`) is a drop-down list of its values.
- A date filtered on one value or one range is a `DynamicDateRange` with semantic dates (*Today*, *This Week*, *Last X Days*…). A variant keeps those dates as such, so *Today* stays today.
