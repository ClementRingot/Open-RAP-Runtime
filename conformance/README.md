# Conformance with SAP BAIP

The results of the round trips of the fixtures to the SAP BAIP, ABAP Environment (D84, D99), by
release of SAP BAIP: how SAP activated the sources (`activation.md`), the scenarios of SAP Fiori
elements recorded on the trial (`recording.md`, the case files are in
`packages/runtime/test/fe-protocol/cases/trial-*-har.json`), the `$metadata` SAP generated for the
service of the fixture (`metadata.xml`), its differences with the `$metadata` of Open RAP Runtime
(`metadata-diff.md`, written by `rapt conformance compare`, D90), and the report of the round trip
(`REPORT.md`).

The sources SAP must refuse are in `fixtures/negative/cases.json` (D91): `node
scripts/btp-roundtrip.mjs --negative --suffix XYZ --out <dir>` writes them for the trial, and the
outcome of SAP goes back to the `sap` member of each case.

The next session on the trial and what it must settle: [btp/round-2.md](btp/round-2.md).

To compare a project of your own with the `$metadata` SAP BAIP generated for it:

```
rapt conformance compare <src> --sap <metadata.xml> [--suffix XYZ] [--out metadata-diff.md]
```

`--suffix` is the suffix of the copy pulled on a shared system (`rapt abapgit --suffix`).
`conformance.test.ts` keeps `btp/<release>/metadata-diff.md` up to date: a change of Open RAP
Runtime that removes or adds a difference changes that file (`vitest -u`).

## The indicators

[report.json](report.json) counts what is known of the distance to SAP BAIP (D193). `pnpm
conformance` writes it, from files the tests keep true, and prints the number of known gaps of
each section of [KNOWN_GAPS.md](../KNOWN_GAPS.md).

| Indicator | Meaning |
|---|---|
| `verdicts` | The sources SAP must accept or refuse (`fixtures/negative/cases.json`): how many there are, how many the trial settled, how many of those have the same outcome here |
| `metadata` | The facts of the `$metadata` that are the same, only on SAP, only here, or different (`btp/<release>/metadata-diff.md`) |
| `protocol` | The scenarios of SAP Fiori elements, recorded on the trial or written from its specification, and those that fail |

The CI compares the report with the one of `main` and fails when an indicator goes back. When this
is meant (a fixture that gains an entity, for example), say why in `conformance/accepted.json`:

```json
[{ "indicator": "metadata.onlyHere.structure", "from": 20, "to": 22, "reason": "The fixture has a new entity, not yet on the trial" }]
```

An entry holds for this change only (`from` and `to`): remove it in a later pull request.

## Origin

The files of `btp/` are the reference Open RAP Runtime is compared with. They come from the SAP BAIP trial of a
contributor, on the sources of this repository; they hold no SAP software, no credentials and no
host name.

| Release | Fixture | Variants | Report |
|---|---|---|---|
| 2611 (HFC 3) | `fixtures/travel` | `draft`, `trial` | [btp/2611/REPORT.md](btp/2611/REPORT.md) |
