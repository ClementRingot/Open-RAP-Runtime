---
"@open-rap/runtime": minor
---

Upgrade: the tables of the runtime (users, identity provider, views, refresh tokens) have numbered migrations, run once at the start and kept in `rapt_schema_version`. A database that a later version migrated is refused with a clear message.
