---
"@open-rap/compiler": patch
"@open-rap/cli": patch
---

The actions of the generated UI follow SAP Fiori elements (D175).

- The list report selects several rows.
- A table action under instance feature control is enabled when one of the selected rows allows it, and runs only on the rows that allow it, after a warning.
- A deletion is confirmed with *Delete* instead of *OK*.
- The header actions of an object page are hidden, not greyed out, while it is edited.
- Texts with an apostrophe and an argument (French *Nom d'utilisateur : {0}*) are shown right.
