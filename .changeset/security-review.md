---
"@open-rap/runtime": minor
---

Security review before 1.0: update the applications and launchpads that are on a public address.

- `/mcp` checks the business catalogs of the service, as OData does, and a key given to a tool stays a key.
- The sessions, the page after the login, the paths of the launchpad and the unexpected errors are stricter; the pages are framed by their own origin only when there is a sign-in.
- Built-in identity provider: a refresh token used twice ends its connection, the logins checked at the same time are bounded, a password has 256 characters at most.
- **To check when you update**: a server whose `PUBLIC_URL` is an `https` address needs `AUTH_MODE` (`oidc`, or `none` for a demonstration without sign-in) and a `SESSION_SECRET` other than the one of the examples; without `OIDC_AUDIENCE` the start warns that the tokens of the other clients of the identity provider are accepted.

`SECURITY.md` says how to report a vulnerability and which versions get fixes.
