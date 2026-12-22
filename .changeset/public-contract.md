---
"@open-rap/compiler": minor
---

The public contract is written down (`docs/PUBLIC_API.md`) and protected by a test. The project files (`rapt/*.json`, `launchpad.json`) have JSON schemas: `rapt check` reports a misspelled setting or a value of the wrong type with its line (CFG004, LPD018) instead of ignoring it, and VS Code completes them. An unknown `rapt` command is refused before the sources are read.
