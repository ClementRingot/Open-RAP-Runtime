---
"@open-rap/compiler": patch
"@open-rap/cli": patch
---

A path expression to a view the service does not expose (`_Stats.NoShows` on an aggregate view) reads that view, as on SAP: the view is built; it compiled to NULL without a diagnostic.
