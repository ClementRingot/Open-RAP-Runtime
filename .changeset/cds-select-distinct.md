---
"@open-rap/compiler": patch
"@open-rap/model": patch
"@open-rap/runtime": patch
---

`SELECT DISTINCT` of a CDS view entity removes the duplicates: the `DISTINCT` was ignored without a message. `EXCEPT` and `INTERSECT`, compiled as their first `SELECT` only, are refused (CDS002).
