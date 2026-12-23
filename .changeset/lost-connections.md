---
"@open-rap/runtime": patch
---

The server no longer stops when PostgreSQL closes one of its connections (restart, failover, idle limit of a pooler): the connection is replaced.
