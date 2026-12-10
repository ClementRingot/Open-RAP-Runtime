---
"@open-rap/runtime": patch
---

Several applications can share one PostgreSQL database, each in the schema of the `search_path` of its `DATABASE_URL`: the views of the ABAP SQL go to `<schema>_rapt_abap`, so the start of one application no longer drops the views of another (D157).
