---
"@open-rap/compiler": minor
---

A component releases its views as on SAP: the API state *Use System-Internally (C1)* that ADT sets and abapGit writes (`<name>.apis.xml`) is read, a deprecated one warns at each use (CMP006), one that cannot be read warns (CMP005); `released` of `rapt/config.json` stays for the objects without one. `rapt abapgit --suffix` of a consumer renames its references to its components, so that a component and its consumer copied with the same suffix match on the trial (D159 step 4).
