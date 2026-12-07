---
"@open-rap/cli": minor
---

Backup and restore of the database of a generated application: node server.mjs backup [file] and node server.mjs restore <file> write and read a logical copy of every table (gzipped JSON lines, the same for PostgreSQL and PGlite), restored into the current schema (D141).
