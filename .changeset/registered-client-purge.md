---
"@open-rap/runtime": patch
"@open-rap/cli": patch
---

D183: the built-in identity provider removes the registered clients that have no valid refresh token an hour after their registration, and lets at most 20 clients wait for their first token; the limits are set by `IDENTITY_MAX_CLIENTS`, `IDENTITY_MAX_PENDING_CLIENTS` and `IDENTITY_CLIENT_GRACE_MINUTES`, and `Retry-After` gives the time until a client is removed.
