---
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

ABAP Unit: the test doubles of the database. `cl_osql_test_environment` doubles the tables and CDS entities ABAP SQL reads and writes; `cl_cds_test_environment` tests a CDS entity, or a business object through EML, over doubles of its data sources (unit and hierarchy tests, `enable_double_redirection`, `create_for_multiple_cds`).
