---
"@open-rap/cli": minor
---

Destinations of remote APIs with an OAuth 2.0 refresh token (D118): `DESTINATION_<NAME>_REFRESH_TOKEN`; the refresh token the provider gives in its place is used at once and kept in the database of the application (`rapt_oauth_refresh_token`), so that it survives a restart and is shared by the instances.
