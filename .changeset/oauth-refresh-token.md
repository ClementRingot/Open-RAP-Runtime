---
"@open-rap/cli": minor
---

Destinations of remote APIs with an OAuth 2.0 refresh token (D123): `DESTINATION_<NAME>_REFRESH_TOKEN`; the refresh token the provider gives in its place is used at once and kept encrypted (AES-256-GCM, a key derived from the refresh token of the environment) in the database of the application (`rapt_oauth_refresh_token`), so that it survives a restart and is shared by the instances.
