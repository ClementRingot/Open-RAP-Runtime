---
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

An application reads the released views of the components of its workspace on one database: its views read them in the schema of the component (`RAPT_COMPONENT_<NAME>_SCHEMA`, else the schema named after it), and the start checks that schema and says which grant the database user lacks; a custom entity, a hierarchy or an entity with parameters of a component is refused (CMP004, D159 step 2).
