# Security

## Report a vulnerability

Report it in private: on the page of the repository, **Security** → **Report a vulnerability**
([direct link](https://github.com/ClementRingot/Open-RAP-Runtime/security/advisories/new)). Please
do not open a public issue for it.

Say what somebody can do that they should not, on which version (`rapt --version`), and how to see
it: a small project or a request is enough. Do not test on an application that is not yours.

What follows:

1. an answer in the advisory: confirmed or not, and how serious;
2. a fix in a new version, with a test that shows the problem;
3. the advisory is published with the version that fixes it, with your name if you wish.

This is a project maintained by few people, on their time: there is no guaranteed delay and no
reward.

## Versions that get security fixes

The latest published version. A fix comes as a new version of it (a patch), not as a patch of an
older minor version: the public contract ([PUBLIC_API.md](docs/PUBLIC_API.md)) is what makes the
update safe. The dependencies follow the same way.

## What is a vulnerability here

The server side of a generated application or launchpad, with sign-in (`AUTH_MODE=oidc` or
`IDENTITY=on`): reading or changing data without the authorization that the behavior definition,
the access controls, the business catalogs or the administration role ask for; taking the session
of somebody else; running code or SQL from a request; reading a file of the server.

Not here:

- `AUTH_MODE=none`, `rapt dev` and the development OAuth server: without sign-in on purpose, for a
  trusted machine or network;
- what the ABAP code of an application allows (a missing `authorization` or access control): the
  runtime does what the sources say, as SAP does;
- the limits written in [KNOWN_GAPS.md](KNOWN_GAPS.md), under *Security*. An idea to lift one is
  welcome as an issue.

What to set on a public address is in [DEPLOYMENT.md](docs/DEPLOYMENT.md#security).
