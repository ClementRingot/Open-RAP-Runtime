---
"@open-rap/compiler": minor
"@open-rap/runtime": minor
"@open-rap/model": minor
"@open-rap/cli": minor
---

Business configurations, step 3b (D168): text tables. The foreign keys of a table source (`#KEY`, `#TEXT_KEY`, `#NON_KEY`) are written to the abapGit XML as abapGit writes them; `_Text.Text : localized` in a projection reads the text in the language of the request; a path from a draft reads the draft of a target of the same BO; a new draft gets its literal elements. `rapt generate bcobject` takes the text table of the configuration (a foreign key `#TEXT_KEY`): a text entity maintained in the same draft, the text in the list and a *Texts* facet.
