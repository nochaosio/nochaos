---
title: "MCP server"
description: "A Model Context Protocol server so AI clients can read the account, with scoped keys and an audit log."
order: 22
---

A Model Context Protocol server so an AI client (Claude Code, Codex, Cursor and others) can read one account's telemetry. An admin creates a scoped, expiring key in Settings; the client calls read-only tools; every call is audited and passes through the account's privacy rules.

## At a glance

| | |
|---|---|
| Module id and flag | `mcp`, `module.mcp`, off by default (`offByDefault` in `apps/services/internal/features/features.go`; the manifest has no flag block). In `infra/flags/modules.flagd.json` a targeting rule turns it on for accounts with `mcp` in `optin` |
| Menu | Settings, Organization: AI / MCP (`/ai`). The manifest declares no menu entry; the item is in `SETTINGS_NAV` of `apps/portal/src/lib/nav.js` |
| Portal | `apps/portal/src/pages/AiMcp.jsx`, `apps/portal/src/lib/mcp.js` |
| API | 5 routes under `/api/mcp/` (tokens, whoami, audit); the MCP endpoint itself is `POST /mcp` on the `mcp` service |
| Backend code | `apps/services/internal/mcp` (protocol and tools), `apps/services/internal/api/mcp.go`, `mcp_guard.go`, `mcp_routes.go`, `apps/services/internal/store/mcp.go`, `apps/services/internal/tokens` |
| Processes | `mcp` (stateless, `apps/services/cmd/mcp`), `api` |
| Background jobs | `audit-prune` (1 h, shared with the account audit log) in `apps/services/internal/api/jobs.go` |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL `mcp_tokens`, `mcp_audit`; column `tenants.module_optin`; rate limit counters in Redis. No telemetry of its own |
| Open-source tools | none in the manifest; flagd for the flag, Redis for the rate limit |
| Needs modules | none. Each tool needs the module that owns its route |
| Tests | 9 unit and integration test files; e2e `e2e/suites/mcp` |

## Write path

```mermaid
flowchart LR
    admin["AiMcp.jsx (admin)"] -->|"POST /api/mcp/tokens"| api["api (mcp.go)"]
    api -->|"SHA-256 of the key"| tok[("PostgreSQL mcp_tokens")]
    call["any call made with an mcp_ key"] --> guard["serveMCP, refuseMCP (mcp_guard.go)"]
    guard -->|"one row per call"| aud[("PostgreSQL mcp_audit")]
    job["audit-prune job"] -->|"delete old rows"| aud
```

- `mcpTokenCreate` (`apps/services/internal/api/mcp.go`) needs admin, accepts an expiry of 7, 30 or 90 days and an optional environment. The plaintext is returned once; only the hash is stored (`apps/services/internal/store/mcp.go`).
- `mcpTokenRevoke` sets `revoked_at`. Revoked and expired keys are not found by `MCPTokenByHash`.
- `serveMCP` and `refuseMCP` write one `mcp_audit` row per call: key id, tool name (from the `X-MCP-Tool` header), method, route without the query, status, duration and answer size. Rate-limited calls are not audited.
- `last_used_at` is updated at most once a minute per key.
- An operator can opt an account in without a deploy through `tenants.module_optin` (migration `039_mcp_scope_audit.sql`; `admin module-optin` per `docs/mcp.md`).

## Read path

```mermaid
flowchart LR
    client["AI client"] -->|"POST /mcp, Bearer mcp_..."| mcp["mcp service (internal/mcp)"]
    mcp -->|"one API call per tool, same key"| api["api"]
    api -->|"mcpSession: key hash"| tok[("PostgreSQL mcp_tokens")]
    api -->|"checkMCP: allowlist, env scope, flag, rate limit"| guard["mcp.go, mcp_guard.go"]
    guard --> handler["the module's own handler"]
    handler --> stores[("tenant stores")]
    guard -->|"mask answer, audit"| mcp
```

- `apps/services/internal/mcp/server.go` speaks JSON-RPC over HTTP. It holds no state and no credentials (`apps/services/cmd/mcp/main.go`); every tool is one API call with the client's key.
- `apps/services/internal/mcp/tools.go` defines 39 tools, each tagged with a module. `tools/list` shows only tools of modules that are on (per `docs/mcp.md`).
- `mcpSession` turns the key into a session of the member who created it. `checkMCP` forces the viewer role, allows only GET on `mcpReadPrefixes` plus `POST /api/events/sql`, forces the key's environment, checks `module.mcp`, and limits each key to 240 calls a minute.
- `serveMCP` buffers the handler's answer, masks every string with the account's privacy rules (`maskJSON`) and then writes it.
- The MCP server wraps each result in `<untrusted-telemetry>` tags and cuts answers at 60000 characters (`wrapUntrusted`, `maxResultChars`).
- The portal page reads `/api/mcp/tokens`, `/api/mcp/whoami` and `/api/mcp/audit` (default 100 rows, at most 500).

## Data

- `mcp_tokens` (migrations `026_mcp_tokens.sql`, `039_mcp_scope_audit.sql`): `tenant_id`, `user_id`, `name`, `hash`, `display`, `environment`, `expires_at`, `last_used_at`, `revoked_at`.
- `mcp_audit`: `token_id`, `tool`, `method`, `route`, `status`, `duration_ms`, `bytes`, `at`. Never the query or the answer.
- Retention: audit rows are pruned by `audit-prune` after 30 days (`MCPAuditRetention` in `apps/services/internal/store/mcp.go`).
- Keys are `mcp_` plus 43 base62 characters per `docs/mcp.md`; format code is in `apps/services/internal/tokens/tokens.go`.

## When something is down

- flagd down or the flag missing: the module is off (fails closed, `offByDefault`). With the module off `checkMCP` refuses with 404 "the MCP module is turned off for this account".
- The privacy rules cannot be loaded: the answer is withheld and replaced by 503 (`serveMCP`).
- Redis fails during the rate limit check: the call is allowed and a warning is logged (`allow` in `apps/services/internal/api/auth.go`).
- A key lookup error other than not found: the call is treated as unauthenticated and a warning is logged (`mcpSession`).
- Flink jobs down: tools over error groups, log patterns, deployments and failure patterns answer empty lists (per `docs/mcp.md`, not verified here).
- The API unreachable from the `mcp` service: the HTTP client has a 35 s timeout; how the error is shown to the client was not verified.

## Maturity

Score: 5 of 5 (AI / MCP, docs/maturity.md).

What works: key test finds 22 tools, environment scope enforced, revocation immediate.
What is left:
- docs/maturity.md lists no open gap.
- The rate limit fails open when Redis is unavailable. Seen in code.
- Rate-limited calls leave no audit row. Seen in code.
- `docs/mcp.md` says about 37 tools; `tools.go` defines 39. Seen in code.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the guard runs inside the session middleware of `internal/api` (`auth_session.go` calls `mcpSession`, `checkMCP`, `serveMCP`); the allowlist names routes of every other module; token storage is in the shared `internal/store`; the opt-in is a column of `tenants`; audit pruning shares a job with the account audit log.

## Decisions worth knowing

- The `mcp` service has no database and no credentials: every tool is one API call with the client's own key (`apps/services/cmd/mcp/main.go`).
- A key always acts as a viewer, whatever the role of its creator (`apps/services/internal/api/mcp.go`).
- Replay routes and `/api/usage/stream` are excluded from the allowlist: recordings carry what users typed, and the stream never ends (`apps/services/internal/api/mcp.go`).
- The module fails closed, unlike most modules, because it opens a new way into an account's data (`apps/services/internal/features/features.go`).
- Telemetry is treated as untrusted data: results are delimited so a log line cannot pass as instructions (`docs/mcp.md`, `apps/services/internal/mcp/server.go`).
