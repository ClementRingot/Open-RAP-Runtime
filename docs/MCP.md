# MCP server: the service for AI agents

The Model Context Protocol (MCP) lets an AI agent (Claude, an IDE assistant, an in-house agent…)
call "tools". Open RAP Runtime turns the OData service of a RAP BO into an MCP server: each
operation becomes a tool, run by the service itself, with the authorizations, the access
controls, the validations and the messages of the BO ([D47](DECISIONS.md)).

## 1. Describing the tools: `rapt mcp`

```sh
rapt mcp my-project          # or, in VS Code: "RAP: Generate the MCP server of the service"
```

The command writes `rapt/mcp.json`, to version with the sources:

```json
{
  "server": {
    "name": "zrt_ui_travel",
    "instructions": "Travel agency. Read with _list and _get before changing; the BO checks each change."
  },
  "tools": {
    "Travel_list": "Lists the travels. Filter by AgencyID, OverallStatus (O open, A accepted, X rejected)…",
    "Travel_acceptTravel": "Accepts a travel: its status becomes A. Refused when the travel is already accepted.",
    "Booking_delete": false
  }
}
```

- One **description** per tool: what it does, when to use it, the meaning of the codes. It is
  what the agent reads to choose the tool; a good description is better than a long prompt.
- `false` removes the tool (a deletion the agent must not do, for example).
- `server.instructions`: the general context given to the agent on connection.
- Run `rapt mcp` again after a change of the service: the written descriptions are kept, the new
  tools are added with a default description, those that no longer exist are removed.

## 2. The tools

| Tool | OData request | Arguments |
|---|---|---|
| `<Set>_list` | `GET <Set>` | `filter` (OData `$filter`), `search`, `select`, `orderby`, `top` (50 by default, 1000 at most), `skip` |
| `<Set>_get` | `GET <Set>(key)` | the keys |
| `<Set>_create` | `POST <Set>` | the editable fields (mandatory ones: `required` of the schema) |
| `<Set>_update` | `PATCH <Set>(key)` | the keys and the fields to change |
| `<Set>_delete` | `DELETE <Set>(key)` | the keys |
| `<Set>_create<_Composition>` | `POST <Set>(key)/<_Composition>` | the keys of the parent and the fields of the child |
| `<Set>_<action>` | `POST <Set>(key)/<namespace>.<action>` | the keys (except for a static action) and the parameters |
| `<Set>_<function>` | `GET …/<namespace>.<function>(…)` | same |

The input schemas (JSON Schema) come from the OData types: `format: uuid`, `date`, `date-time`,
maximum lengths, strings of digits. The read tools are marked `readOnlyHint`, the deletions
`destructiveHint`.

The result is the JSON of the service without its OData control information; an error of the BO
(validation, authorization, lock) comes back as text with its messages and `isError: true`, so
that the agent can correct its request.

## 3. Running and connecting

The application built with `rapt/mcp.json` serves the tools on `/mcp` ("Streamable HTTP"
transport of the protocol, JSON responses). With `rapt dev`, the *MCP server* tile of the
development launchpad points to it.

```sh
rapt dev my-project                                          # http://localhost:8080/mcp
claude mcp add --transport http travel http://localhost:8080/mcp   # Claude Code
```

For a client configured by a file (for example `.mcp.json`):

```json
{ "mcpServers": { "travel": { "type": "http", "url": "http://localhost:8080/mcp" } } }
```

## 4. Security

- In development (`AUTH_MODE=none`), the agent acts as the development user (`DEV_USER`,
  `DEV_ROLES`).
- In production (`AUTH_MODE=oidc`), each MCP request carries a token of the IdP
  (`Authorization: Bearer …`): the agent only has the authorizations of that user. The session
  cookie of the browser is never accepted on `/mcp`.
- In production, `/mcp` is an OAuth 2.0 protected resource (D113): a client that supports the
  authorization of the MCP protocol (Claude, VS Code…) finds the identity provider by itself and
  signs the user in; see below.
- `MCP=off` disables the MCP server of an application built with `rapt/mcp.json`.

### Connecting an MCP client with OAuth 2.0 (D113)

With `AUTH_MODE=oidc` and `PUBLIC_URL`, the application publishes the metadata of the protected
resource (RFC 9728) at `/.well-known/oauth-protected-resource/mcp` (and at
`/.well-known/oauth-protected-resource`):

```json
{
  "resource": "https://helpdesk.example.com/mcp",
  "authorization_servers": ["<OIDC_ISSUER>"],
  "bearer_methods_supported": ["header"],
  "scopes_supported": ["openid", "profile", "email"],
  "resource_name": "zui_helpdesk"
}
```

A request without a valid token gets a `401` whose `WWW-Authenticate` header gives
`resource_metadata="…"` (and `error="invalid_token"` for a refused token, `insufficient_scope`
with a `403`). The client then reads the metadata of the identity provider, registers itself
(dynamic client registration) or uses a client declared by hand, signs the user in with PKCE and
calls `/mcp` with the token: the tools run with the authorizations of that user.

The identity provider must:

- issue JWT access tokens whose audience is the resource: `OIDC_AUDIENCE=<PUBLIC_URL>mcp`, the
  identifier of the API at the provider (Auth0: an API with this identifier and the `resource`
  parameter accepted as the audience; Keycloak: an audience mapper);
- put in the access token the claims the application reads: user (`OIDC_USER_CLAIM`) and roles
  (`OIDC_ROLES_CLAIM`);
- accept the client of the agent: dynamic client registration, or a client created by hand whose
  identifier is given to the agent, with its redirect URI (for Claude:
  `https://claude.ai/api/mcp/auth_callback`).

`OIDC_MCP_SCOPES` (separated by spaces) gives the scopes the clients ask for
(`scopes_supported`); without it, the client chooses.

### With the built-in identity provider (D169)

Without an identity provider of the company, the launchpad is its own (`IDENTITY=on`, D142) and
the MCP clients connect with nothing to declare by hand:

- the metadata of the provider are at `<PUBLIC_URL>.well-known/oauth-authorization-server/identity`
  (RFC 8414), with a registration endpoint (`/identity/register`, RFC 7591): the client registers
  itself as a public client (PKCE), or as a confidential one (`client_secret_basic`,
  `client_secret_post`: the answer gives its secret once, D181), PKCE still required;
- its redirect URIs are on the loopback (`http://127.0.0.1:<port>/…`, `http://localhost:<port>/…`:
  Claude Code, IDEs) or on an origin of `IDENTITY_REDIRECT_ORIGINS`: `IDENTITY_REDIRECT_ORIGINS=https://claude.ai`
  for Claude (callback `https://claude.ai/api/mcp/auth_callback`);
- the user signs in on the login page of the provider, which names the client that asks; the
  client then calls `/mcp` with the authorizations of that user, and renews its token with a
  refresh token (30 days, renewed at each use). A new password, a lock or the deletion of the user
  ends this access;
- a registered client that has no valid refresh token an hour after its registration (a
  connection abandoned or failed, a connector unused for 30 days) is removed; at most 20 clients
  wait for their first token and 500 are registered, the next registration is answered `503` with
  `Retry-After`, the seconds until a client is removed (D183; `IDENTITY_CLIENT_GRACE_MINUTES`,
  `IDENTITY_MAX_PENDING_CLIENTS`, `IDENTITY_MAX_CLIENTS`).
  A removed client registers again when its user connects it again.

```sh
claude mcp add --transport http gestion https://launchpad.example.com/mcp   # Claude Code
```

In Claude: *Settings → Connectors → Add custom connector*, the URL of `/mcp`.

## 5. One MCP server for the launchpad (D163)

A launchpad (`rapt launchpad`, `rapt launchpad dev`) serves at `/mcp` one MCP server with the
tools of every application behind it: the agent is configured once, whatever the number of
applications.

```sh
rapt launchpad dev launchpad.json                                   # http://localhost:8090/mcp
claude mcp add --transport http launchpad http://localhost:8090/mcp
```

- The name of a tool starts with the id of its application in `launchpad.json` and `_`:
  `travel_Travel_list`, `helpdesk_Ticket_create`. Its title and description start with the title
  of the application; the instructions given on connection list the applications with their own
  `server.instructions`.
- The launchpad is a gateway: it asks the MCP server of each application for its tools (on each
  `tools/list`) and sends each call to its application. The application runs it as for its own
  MCP clients: its authorizations, access controls, validations and messages. An application
  without MCP server (no `rapt/mcp.json`, `MCP=off`) or that does not answer has no tools; the
  others are served.
- Authentication: as `/mcp` of an application, a bearer token (never the session of the
  browser), or the development user with `AUTH_MODE=none`. The launchpad checks the token, then
  forwards it to the application, which checks it again and reads its user.
- In OIDC mode the launchpad is the protected resource (D113): its metadata are at
  `<PUBLIC_URL>.well-known/oauth-protected-resource/mcp`, and the tokens are issued for
  `<PUBLIC_URL>mcp`. The applications behind it receive those tokens: give them the same
  `OIDC_AUDIENCE` as the launchpad (the applications of the generated `docker-compose.yml`
  already share its `PUBLIC_URL`).
- `MCP=off` in the environment of the launchpad leaves it out; `MCP=off` in an application
  removes its tools.

Limits: [KNOWN_GAPS.md](../KNOWN_GAPS.md#mcp-d47).
