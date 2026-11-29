---
"@open-rap/cli": minor
---

The MCP server of an application is an OAuth 2.0 protected resource in OIDC mode (D113): metadata at `/.well-known/oauth-protected-resource/mcp` and `resource_metadata` in the `401`, so that Claude or another MCP client signs the user in at the identity provider; `OIDC_MCP_SCOPES`.
