---
"@open-rap/runtime": minor
"@open-rap/compiler": minor
---

OpenUI5 comes from its CDN by default, at the version of the packages (`https://sdk.openui5.org/<version>/`): the pages bootstrap from it, the `Component-preload.js` of an application holds its own files and `/resources/` redirects to the CDN, so the server compiles no theme. `UI5_CDN` sets another CDN, or `off` for the npm packages: the generated Dockerfiles then prepare the bundles, the themes and the preloads of the applications when the image is built (`ui5-build/`, `prepareUi5`), instead of on the first request (D166).
