# Road to 1.0

What Open RAP Runtime needs before version 1.0.0, in order, with one pull request per item. The
[ROADMAP](ROADMAP.md) says where the project goes; this page says what 1.0 promises and what is
left to keep that promise.

## What 1.0 means

Until 1.0 (versions `0.x`), any minor version may change what a user relies on. From 1.0 on,
[semantic versioning](https://semver.org) holds:

- a **patch** fixes; a **minor** adds; only a **major** (2.0) breaks the public contract below;
- a project that builds and runs with 1.x builds and runs with any later 1.y, on the same
  database, without a manual step;
- the behavior measured against SAP BAIP does not go back from one version to the next.

1.0 is **not** the end of the roadmap: the features left (phases 2 to 7, except ABAP Unit: B4) come
in minor versions after it. 1.0 is about the stability of what exists and the proof of its fidelity.

## The plan

| # | Item | Stage | Blocks 1.0 | Who |
|---|---|---|---|---|
| A1 | The public contract, written down (done: [D184](DECISIONS.md)) | Contract | yes | Claude |
| A2 | Versioned migrations of the runtime tables (done: [D190](DECISIONS.md)) | Contract | yes | Claude |
| A3 | A format version in the backups (done: [D191](DECISIONS.md)) | Contract | yes | Claude |
| A4 | Deprecation policy and supported platforms (done: [D192](DECISIONS.md)) | Contract | yes | Claude |
| B1 | Round 3 on the SAP BAIP trial | Fidelity | yes | maintainer (trial), Claude (fixes) |
| B2 | Conformance metrics in the CI (done: [D193](DECISIONS.md)) | Fidelity | yes | Claude |
| B3 | Triage of the known gaps (proposed: [D196](DECISIONS.md)) | Fidelity | yes | Claude, maintainer decides |
| B4 | ABAP Unit: `rapt test`, test doubles and VS Code (done: [D185, D186, D194, D195](DECISIONS.md); D96 of the roadmap) | Fidelity | yes | Claude |
| C1 | Security review of what faces the Internet, `SECURITY.md` (done: [D197](DECISIONS.md)) | Quality | yes | Claude |
| C2 | Getting started tested from a clean machine (done: [D198](DECISIONS.md)) | Quality | yes | Claude |
| C3 | Release candidate in production | Release | yes | maintainer |
| D | Features after 1.0, declared in the roadmap | Scope | no | Claude |

The order follows the dependencies: the contract (A) says what the metrics (B2) and the tests (C2)
protect; round 3 (B1) can run in parallel, as it needs only the trial. ABAP Unit (B4) comes after
the contract, which its command and its output join.

### A. The contract

- **A1. The public contract, written down** ([PUBLIC_API.md](PUBLIC_API.md), done: D184). What a
  user may rely on, and what may change at any time:
  - public: the commands and options of `rapt` and their exit codes; the files a project writes
    (`rapt/config.json`, `launchpad.json`, `rapt/authorizations.json`, `rapt/mcp.json` and the
    others the GUIDE documents) and their fields; the environment variables of the
    [GUIDE](GUIDE.md); the URLs served (OData services, `/identity`, `/mcp`, `/health`, the Web
    APIs); the exports of `@open-rap/runtime` the generated servers use; the names of the `rapt_*`
    tables, for backups and grants; the format of the backups;
  - internal: the generated code and its layout (`dist/`, `.rapt/`), the columns of the `rapt_*`
    tables, the messages of the diagnostics (their codes are public, their text is not).
  - Each public file gets a JSON schema checked by `rapt check`, where it has none yet. A test
    lists the entries of the contract, and fails when one disappears. A4 adds the deprecation
    that comes before a removal.
- **A2. Versioned migrations of the runtime tables** (done: D190). The tables of the applications follow the
  activation of SAP (D140): nothing to do. The runtime tables (`rapt_*`: drafts, identity, jobs,
  messages…) are created with `CREATE TABLE IF NOT EXISTS` and changed with `ADD COLUMN IF NOT
  EXISTS`, which only adds. 1.0 needs:
  - numbered migrations, a `rapt_schema_version` table, run in one transaction at start-up;
  - a test that starts the current version on a database written by the previous minor version
    (a snapshot kept in the repository), and on one written by 0.11.
- **A3. A format version in the backups** (done: D191). A backup (D141) carries the version of its format;
  `restore` reads the formats of every 1.x and refuses a newer one with a clear message. A test
  restores a backup of the previous minor version.
- **A4. Deprecation policy and supported platforms** (done: D192).
  - What becomes obsolete warns (`rapt check`, the log at start-up) during at least one minor
    version before it goes, in a major version only; the changesets of a removal say what to do
    instead.
  - The supported versions of Node.js (the LTS versions in support), PostgreSQL and PGlite are
    written in the README, and the CI tests each of them (a matrix).

### B. The proof of fidelity

- **B1. Round 3 on the SAP BAIP trial** ([round-3.md](../conformance/btp/round-3.md), not run yet).
  Its questions are the behaviors decided since round 2 without an answer from SAP. The
  maintainer runs it on the trial; each answer that differs from Open RAP Runtime becomes a pull
  request, or a known gap when SAP cannot be followed.
- **B2. Conformance metrics in the CI** (done: D193). `pnpm conformance` writes
  `conformance/report.json`: the verdicts of the round trip identical to SAP, the difference of the
  normalized `$metadata`, the protocol cases of Fiori elements that pass; it prints the number of
  known gaps per section. The CI fails when an indicator goes back compared to `main`.
- **B3. Triage of the known gaps.** Each line of [KNOWN_GAPS.md](../KNOWN_GAPS.md) gets a status:
  accepted for 1.x (with its reason, as the *Not planned* section does), or planned with its
  version. A gap that would force a breaking change after 1.0 is fixed before it. Proposed in D196
  (the last column of KNOWN_GAPS.md); left to do **before 1.0**, because a later change would alter
  the payload or the data of a running application:
  - the conversion exits ISOLA and CUNIT: a language or unit code changes in the payloads
    (`E` becomes `EN`), once the trial has confirmed what SAP sends (round 3);
  - `DraftUUID` out of the `$metadata` of the draft entities, as on SAP BAIP (done: [D199](DECISIONS.md));
  - the drafts nobody resumes, discarded after 28 days as on SAP: the first start of a version that
    does it deletes data (done: [D200](DECISIONS.md)).
- **B4. ABAP Unit** (D96 of the [roadmap](ROADMAP.md), phase 3). The tool that runs the same tests
  on SAP and here, and the first thing an ABAP developer looks for; the maintainer decided to have
  it in 1.0. The test classes (`.testclasses.abap`) are transpiled with a clean-room
  `cl_abap_unit_assert`; `rapt test [--json]` runs them on a fresh database (done: D185); then the test doubles
  released for ABAP Cloud, SQL and CDS (done: D186) and RAP BO (done: D194), one pull request each; the
  Testing view of VS Code and a tool of `rapt agent` (done: D195).

### C. Quality and release

- **C1. Security review of what faces the Internet.** The built-in identity provider (login,
  registration of the clients, tokens: D142, D169, D181, D183), `/mcp`, the proxy of the
  launchpad, the Web APIs and their OAuth 2.0, the uploads of attachments and mass imports. The
  findings are fixed or written as known gaps; `SECURITY.md` says how to report a vulnerability
  and which versions get security fixes.
- **C2. Getting started tested from a clean machine.** A job of the CI follows the
  [TUTORIAL](TUTORIAL.md) as a new user would: `npx @open-rap/cli` of the version being released,
  `rapt new`, `rapt build`, the application started on PostgreSQL, a read and a change through
  OData, `/health`. The tutorial is corrected where it differs.
- **C3. Release candidate in production.** `1.0.0-rc.1` is published (the prerelease mode of
  changesets), and a real installation runs on it for a few weeks (*bobine*, the café management
  launchpad, already runs every release in production). Fixes go into further candidates; 1.0.0
  is the last candidate without change.

### D. After 1.0

These items of the [roadmap](ROADMAP.md) come in minor versions after 1.0, as additions that break
nothing; the roadmap says so:

- the generation of Fiori elements applications (D80), ALP and OVP driven by annotations (D84),
  the extended `$apply` (D83b);
- catchable SQL errors (D91), conversion exits and currencies (D92);
- ABAP debugging, data preview, SQL trace and runtime errors (D97, D98), ATC-like checks (D101);
- OData V2 (D85).

## Exit criteria of 1.0.0

- A1 to A4, B1 to B4, C1 and C2 merged; their checks are in the CI.
- The conformance report of B2 has no indicator that goes back, and every difference with SAP
  found by round 3 is fixed or written as a gap.
- The last release candidate ran in production without a fix for the period agreed with the
  maintainer.
