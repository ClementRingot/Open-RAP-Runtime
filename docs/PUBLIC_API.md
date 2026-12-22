# The public contract

What you may rely on from one version of Open RAP Runtime to the next, and what may change at any
time ([D184](DECISIONS.md)). [ROAD_TO_1.0.md](ROAD_TO_1.0.md) says when this contract becomes firm.

## The rule

- **From 1.0**, [semantic versioning](https://semver.org) applies to what this page calls public: a
  patch fixes, a minor version adds, only a major version removes or changes the meaning of an
  entry.
- **Until 1.0** (versions `0.x`), a minor version may still change an entry; its line in the
  changelog says what to do.
- A **fix toward the behavior of SAP** is a fix, even when an application relied on the difference:
  in `standard` mode, the contract of a RAP source is the behavior of SAP.
- An addition breaks nothing: a new command, setting, variable, property of a JSON answer, or a new
  **warning** of `rapt check`. A build with `--warnings-as-errors` accepts that a minor version can
  report more; pin the version of `rapt` in the CI, as for any compiler.

[public-api.json](https://github.com/ClementRingot/Open-RAP-Runtime/blob/main/docs/public-api.json)
records the entries one by one. A test
(`packages/runtime/test/public-api.test.ts`) compares it with the code: it fails when an entry
disappears, and when a new one is not recorded.

## What goes away

Before a major version removes an entry, a minor version **deprecates** it ([D192](DECISIONS.md)):

- it still works, for the rest of the major version and at least one minor version;
- its use is a warning: `rapt check` for a setting of a project file (with its line), the log of the
  start for an environment variable, the standard error of `rapt` for a command or an option;
- the changelog of the version that deprecates it, and of the one that removes it, says what to use
  instead.

Nothing is deprecated today.

## Supported platforms

The LTS versions of Node.js and the major versions of PostgreSQL that their projects still
support, listed in the [README](https://github.com/ClementRingot/Open-RAP-Runtime#supported-platforms)
and tested by the CI. A version that reaches its end of life leaves the list in a minor version, and
its changelog says so: this is not a breaking change. On a version outside the list, the
application starts and its log says that it is not tested.

## What is public

### The sources

A project that `rapt check` accepts without error builds and runs with every later version of the
same major version: the CDS, BDEF, SRVD, DCL and ABAP constructs supported, the released objects
provided, both modes (`standard`, `enhanced`), the freestyle applications (`webapps/`), the
extensions of the generated UI (`ext/`, their functions and arguments as the [guide](GUIDE.md)
documents them).

### The `rapt` command

- The commands and the options of `rapt --help`, with their meaning.
- The exit codes: `0` success, `1` the command found errors or failed, `2` wrong command line.
- The format of a diagnostic, `file:line:column: severity CODE message`, and the
  [codes](DIAGNOSTICS.md) with their meaning. The text of a message is not public.
- `--json`: the properties of the answers. `rapt check --json`: `command`, `ok`, `root`, `counts`
  and `diagnostics` (`severity`, `code`, `message`, `file`, `path`, `line`, `column`).
  `rapt test --json` adds `error` (why the tests did not run), `totals` (`passed`, `failed`,
  `error`, `skipped`) and `tests` (`object`, `class`, `method`, `status`, `duration`, `file`,
  `path`, `line`, and the `alerts`: `message`, `expected`, `actual`, `differences`, `file`, `line`).
  `rapt test --list --json` adds `classes` (`object`, `class`, `file`, `path`, `line`, and the
  `methods`: `name`, `file`, `path`, `line`).

### The files of a project

`rapt/config.json`, `rapt/authorizations.json`, `rapt/number-ranges.json`, `rapt/seed.json`,
`rapt/mcp.json` and `launchpad.json`: their settings and values, as their JSON schemas describe
them (`@open-rap/compiler/schemas/`). `rapt check` reports what a schema refuses (CFG004, LPD018).
`rapt/seed.sql` runs on the tables of the application.

### The servers

- The [environment variables](GUIDE.md#12-environment-variables-of-the-application) of the guide:
  their names, meaning and defaults.
- The commands of a generated application: `node server.mjs`, `backup`, `restore`, `import`.
- The addresses:

| Address | What it serves |
|---|---|
| `/sap/opu/odata4/…/` | the OData V4 services, UI and Web API, at the paths of SAP; their `$metadata` follows the sources |
| `/`, `/ui/` | the generated UI |
| `/mcp`, `/.well-known/oauth-protected-resource` | the MCP server; the names of its tools follow the entity sets and the actions of the service |
| `/auth/login`, `/auth/callback`, `/auth/logout`, `/auth/me` | the session of the browser |
| `/identity/` | the built-in identity provider: the OpenID Connect and OAuth 2.0 endpoints its metadata announce |
| `/health` | the state of the server, for the host |
| `/apps/<id>/`, `/go/<intent>` | launchpad: an application, an intent |

### The database

- The tables of the business objects: they follow the sources, as the activation of SAP
  ([D140](DECISIONS.md)).
- The **names** of the `rapt_*` tables, for the grants and the backups. Their columns are not
  public: read their content through the released views (`I_Currency`…), the administration
  applications or the classes of ABAP.
- The upgrade: a later version starts on the database of an earlier one and migrates the `rapt_*`
  tables by itself ([D190](DECISIONS.md)). The way back is a backup.
- The format of the backups: `rapt-backup`, version 1. A later 1.x restores the backups of every
  earlier version ([D191](DECISIONS.md)).

### The packages

- `@open-rap/cli`: the `rapt` command.
- `@open-rap/runtime`: `start`, `runCommand`, `startLaunchpad` (with their options `dir` and `env`,
  the `url` and `close()` of the running server), `prepareUi5` and `RUNTIME_VERSION`: what the
  generated servers use, for a server of your own around an application.

## What is internal

These may change in any version, without notice:

- the generated code and its layout (`.rapt/`, the folder of `rapt build`), `model/model.json` and
  the output of `rapt ir`, the ids and the structure of the generated UI. Rebuild an application
  with the version of `rapt` that runs it;
- the other exports of `@open-rap/runtime`, and `@open-rap/compiler` and `@open-rap/model` as
  libraries: use the `rapt` command, with `--json` in a tool;
- the columns of the `rapt_*` tables, the views `rapt_*_v` and `rapt_*_vh`;
- the texts of the messages, of the logs and of the generated UI;
- the addresses not listed above (`/launchpad/config`, `$admin`, `$notifications`, `/resources/`…)
  and those of the development (`/oauth/`, `/docs/`);
- the variables `DEV_LAUNCHPAD` and `RAPT_DEBUG`, set for the development of Open RAP Runtime.

## Changing the contract

For the contributors:

- **A new entry**: `UPDATE_PUBLIC_API=1 npx vitest run packages/runtime/test/public-api.test.ts`
  records it. Look at the difference: from then on it is a promise.
- **An entry that goes**: the update never removes one. Take it out of `public-api.json` by hand, in
  a pull request whose changeset says what replaces it; from 1.0, in a major version only.
- **An entry to deprecate**: `"deprecated": true` in the schema of the file, with a description that
  says what to use instead; `DEPRECATED_VARIABLES` (`packages/runtime/src/support.ts`) for an
  environment variable.
- **A setting of a project file**: change its reader and its schema together
  (`packages/compiler/schemas/`).
