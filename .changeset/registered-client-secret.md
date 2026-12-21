---
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

D181: the built-in identity provider registers confidential MCP clients (`client_secret_basic`, `client_secret_post`) with a secret of their own, as its metadata announced; a client such as Claude's custom connector no longer fails to start the connection.
