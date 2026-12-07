---
"@open-rap/compiler": patch
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.46
(`@abaplint/core` 2.120.136): the division of packed numbers is exact beyond 15 significant digits,
rounded half away from zero to the decimals of the target (D125); as on SAP, a data object can no
longer be declared after an expression with a helper variable of the same name (ABP004);
dependency updates (jose 6.3.0, nodemailer 10.6.4).
