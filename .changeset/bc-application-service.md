---
"@open-rap/compiler": patch
"@open-rap/cli": patch
---

Business configurations (D168): in a project that already has a service with a UI binding, `rapt generate bcobject` exposes the configuration in that service, and its maintenance object names its binding, instead of writing a second service the project could not build (PRJ001); an entity set of the same name is refused before anything is written. A maintenance object of a service with a UI and a Web API binding served together no longer fails the build of the Web API (SMBC002).
