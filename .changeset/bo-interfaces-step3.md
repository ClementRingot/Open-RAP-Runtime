---
"@open-rap/model": minor
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

BO interfaces across components: `MODIFY ENTITIES`, actions and drafts on the released BO interface of a component run in the LUW of the consumer, with the authorizations (the roles and authorization objects of the component), locks, drafts (its draft administration), number ranges, determinations and validations of the component; one commit saves both business objects or neither, and the start checks the grants to write the tables of the component (D160 step 3).
