# @open-rap/compiler

## 0.4.0

### Minor Changes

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

- 2135ec2: abaplint updated: `@abaplint/core` 2.120.107, `@abaplint/transpiler` and `@abaplint/runtime` 2.14.33.
- a2710f0: Responsive tables on a phone, as in Fiori Elements V4: the List Report and Object Page tables
  place their columns themselves (`autoPopinMode`) by the `@UI.lineItem` importance, the others in
  pop-in under each row.
- df16630: The roadmap is organized in phases towards fidelity to the SAP BTP ABAP environment, and the known gaps list what is not planned.
- bcf5d81: Roadmap: the objects a project uses and does not have (D94) are told apart: APIs of SAP (released and not provided, deprecated, not released), content under a namespace and other repositories.
- 7e60aa7: A standalone application with browser sessions no longer shows a shell bar above its pages: the
  avatar of the user and its menu (sign-out) are in the title of the List Report, Object Page and
  Overview Page, as in a SAP Fiori elements application (D116).
- @open-rap/model@0.3.0

## 0.2.1

### Patch Changes

- @open-rap/model@0.2.1
