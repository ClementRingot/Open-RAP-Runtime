---
"@open-rap/cli": minor
"@open-rap/compiler": minor
"@open-rap/runtime": minor
"@open-rap/model": minor
---

D180: bridges to the ABAP syntax of 9.15 to 9.21 that abaplint does not know yet. `DELETE DUPLICATES FROM itab [COMPARING …]`, a data object as a logical expression (`IF dobj.`, `xsdbool( dobj )`, `COND … WHEN dobj`), Boolean value expressions (`flag = a > 0.`, target `c LENGTH 1`) and the built-in functions `factorial`, `binomial`, `erf`, `erfc`, `erf_inv`, `erfc_inv`, `gamma`, `log_gamma`, `gamma_lower` pass `rapt check` and run. The forms a bridge does not cover are refused with ABP014. Each bridge, and each older workaround of an abaplint gap, has a probe test that fails once abaplint knows the construct (docs/ABAPLINT_BRIDGES.md). The rewrite of host components after an alias (`@( ls-comp )`) is removed: the transpiler translates them right.
