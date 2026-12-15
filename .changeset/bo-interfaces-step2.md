---
"@open-rap/model": minor
"@open-rap/compiler": minor
"@open-rap/runtime": patch
---

BO interfaces across components: a component of the workspace releases a BO interface (API state C1 of its BDEF, or `released` in its `rapt/config.json`); an application that uses it runs the business object behind it on the tables of the component, views of its schema on the schema of the component, and reads it with `READ ENTITIES` and ABAP SQL on the interface view (CMP001 for an interface that is not released, D160 step 2). `newBusinessObject` is exported by the compiler.
