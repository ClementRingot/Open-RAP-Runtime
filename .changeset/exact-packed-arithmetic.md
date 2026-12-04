---
"@open-rap/compiler": patch
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.41
(`@abaplint/core` 2.120.126): the addition, subtraction, multiplication and `MOD` of packed numbers
are exact beyond 15 significant digits (D117), a `utclong` column of a table still transpiles; dependency updates (jose, nodemailer,
kysely, fast-xml-parser, PGlite 0.6.1, OpenUI5 1.154.0).
