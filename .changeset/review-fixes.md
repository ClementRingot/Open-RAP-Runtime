---
"@open-rap/cli": patch
---

Fixes from the review of D125 to D150 (D151): a restore into a new database keeps the runtime tables and sequences and names the tables it empties, active attachment types are downloaded in a sandbox, the role `*` is the development user's only, `rapt dev` resets its database only on a failed schema adjustment, a changed primary key keeps the foreign keys on it, and malformed requests answer 400.
