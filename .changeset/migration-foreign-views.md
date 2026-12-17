---
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

A component whose table changes no longer fails to start with `permission denied for schema …` when a consumer, run by another database user, reads that table from its own schema: the views the database user may not drop stay (a new column leaves them valid), and a change they block names them.
