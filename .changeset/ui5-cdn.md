---
"@open-rap/runtime": minor
---

`UI5_CDN=openui5` (or the URL of a CDN) loads OpenUI5 from a CDN at the version of the packages: the pages bootstrap from it, the `Component-preload.js` of an application holds its own files and `/resources/` redirects to the CDN, so the server compiles no theme on a small instance (D166). Without it, OpenUI5 is served from the npm packages as before.
