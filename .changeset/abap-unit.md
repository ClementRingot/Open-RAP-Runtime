---
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

ABAP Unit: `rapt test <src>` runs the test classes of the project (test includes and global test classes) on a database in memory, with `cl_abap_unit_assert`; `--filter` selects tests, `--json` is for tools. The generated application does not contain the tests. The determinations on modify now also run for the EML of a background operation, a job or an event handler, no longer at the end of an OData request only.
