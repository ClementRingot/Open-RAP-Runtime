# @open-rap/runtime

## 0.4.0

### Minor Changes

- b04f07c: OData: `dependsOn` of a JSON batch, with 424 Failed Dependency when a dependency failed (D120).
- 1ea351c: RAP change documents (D119): `changedocuments master`, `changedocuments dependent` and the logging options are checked as on SAP, written by the managed runtime at save and read with `cl_chdo_read_tools`, filtered by the database (period, object IDs, users, change numbers).
- 051cfdc: The copy action of an instance hierarchy (`instance hierarchy … { copy action …; }`) is supported: an instance-bound factory action implemented in the behavior pool, also on drafts, named in `Hierarchy.RecursiveHierarchyActions` of the `$metadata` (D118).

### Patch Changes

- a01e640: The behavior pools run on `@abaplint/transpiler` and `@abaplint/runtime` 2.14.41
  (`@abaplint/core` 2.120.126): the addition, subtraction, multiplication and `MOD` of packed numbers
  are exact beyond 15 significant digits (D117), a `utclong` column of a table still transpiles; dependency updates (jose, nodemailer,
  kysely, fast-xml-parser, PGlite 0.6.1, OpenUI5 1.154.0).
- 0b976a8: Stopping the server no longer hangs when a client stops reading a response: the requests in
  progress get 2 s to finish, then the remaining connections are cut; `rapt dev` kills a server
  that still does not stop after 10 s instead of waiting forever before a rebuild.
- @open-rap/model@0.4.0

## 0.3.0

### Patch Changes

- @open-rap/model@0.3.0

## 0.2.1

### Patch Changes

- @open-rap/model@0.2.1
