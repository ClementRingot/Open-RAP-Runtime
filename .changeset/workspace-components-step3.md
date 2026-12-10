---
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

The views of an application on its components are recreated when a component starts again (a read failing with `42P01` applies the schema again and runs once more), and the launchpad orders them: `rapt launchpad` puts the applications linked by components on one PostgreSQL, a schema each, the components started first; `rapt launchpad dev` runs them on `DATABASE_URL`, a schema each, and rebuilds the consumers of a rebuilt component (LPD016, D159 step 3).
