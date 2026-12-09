---
"@open-rap/cli": minor
---

Preload bundles of the UI (D129): `sap-ui-core.js`, the `library-preload.js` of the libraries and the `Component-preload.js` of each application, computed from the OpenUI5 packages and compressed with gzip; a UI starts with about 40 requests instead of several hundred (`sap-ui-debug=true` and `UI_BUNDLE=off` load the sources).
