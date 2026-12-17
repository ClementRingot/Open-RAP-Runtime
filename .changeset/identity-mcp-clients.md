---
"@open-rap/runtime": minor
"@open-rap/cli": minor
---

Built-in identity provider for MCP clients (D169): the metadata of the authorization server at the paths of RFC 8414, the registration of public clients (RFC 7591, redirect URIs on the loopback or `IDENTITY_REDIRECT_ORIGINS`), the `resource` of RFC 8707 in the audience, and refresh tokens (rotated, 30 days) for those clients. Claude or Claude Code connect to the MCP server of a launchpad with its built-in provider by themselves.
