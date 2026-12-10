---
"@open-rap/model": minor
"@open-rap/compiler": minor
"@open-rap/runtime": minor
---

What the business object of a component saves with stays the component's when another application saves it through its released BO interface (D160 step 4): its change documents are written in its tables with its change numbers, its application jobs are scheduled in its table and run by its scheduler, its RAP business events (with its event bindings) and its e-mails (with its templates) go out after the commit of the application. An application that defines BO interfaces writes the fingerprint of its release (`rapt_release`); an application built on it refuses, at its start and at its first EML of a LUW on it, a component started from other sources.
