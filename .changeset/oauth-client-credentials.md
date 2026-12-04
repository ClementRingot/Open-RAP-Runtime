---
"@open-rap/cli": minor
---

Destinations of remote APIs with OAuth 2.0 client credentials (D122): `DESTINATION_<NAME>_TOKEN_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_AUTH` (`basic` or `post`), `_SCOPE` and `_TOKEN_PARAMS`; the access token is kept until shortly before it expires and requested again after a `401`, for the HTTP client and the OData client proxy.
