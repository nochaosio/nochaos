---
title: "Platform"
description: "The backbone, covering sign-in, accounts, roles and access profiles, feature flags, configuration as code, audit, API keys, environments, the plugin host and the job runner."
order: 23
---

The backbone every module stands on. It is not a module and has no flag. It gives sign-in and sessions, accounts and members, roles and access profiles, feature flags, configuration as code, the audit log, API keys, environments, the plugin host and the runner of background jobs.

## At a glance

| | |
|---|---|
| Module id and flag | `platform`, no flag (core, always on) |
| Menu | none of its own in the product sections. Its pages are in the settings area (`SETTINGS_NAV` in `apps/portal/src/lib/nav.js`): Get started `/setup`, Environments `/environments`, API keys `/api-keys`, Members `/members`, Audit log `/audit-log`, Configuration as code `/config-as-code`, Security `/security` |
| Portal | Pages `Auth.jsx`, `Setup.jsx`, `Environments.jsx`, `ApiKeys.jsx`, `Members.jsx`, `AuditLog.jsx`, `ConfigAsCode.jsx`, `Security.jsx` in `apps/portal/src/pages`; components `Shell.jsx`, `AccessProfiles.jsx`, `ViewAsCode.jsx`; lib `features.js`, `roles.js`, `profiles.js`, `session.js`, `configcode.js`, `audit.js`, `nav.js`, `context.jsx` |
| API | 56 routes in `apps/services/internal/api/testdata/routes.golden` under `/api/auth`, `/api/account`, `/api/me`, `/api/members`, `/api/invitations`, `/api/environments`, `/api/tokens`, `/api/health`, `/api/features`, `/api/config`, `/api/audit`, `/api/profiles`, `/api/plugins`; plus `/healthz`, `/readyz`, `/metrics` |
| Backend code | In `apps/services/internal/api`: `auth*.go`, `account*.go`, `roles.go`, `profiles.go`, `config_*.go`, `audit.go`, `plugins.go`, `jobs.go`, `jobs_runner.go`, `routes.go`, `server.go`, `middleware.go`. Packages `apps/services/internal/features`, `store`, `db`, `audit`, `state`, `tokens`, `keys` |
| Processes | `api` (`apps/services/cmd/api`): control-plane API and portal BFF, runs the migrations and the jobs. `authz` (`apps/services/cmd/authz`): checks ingestion keys at the edge (described in `docs/modules/ingestion.md`). flagd, PostgreSQL and Redis as dependencies |
| Background jobs | Run by `jobs_runner.go`, listed in `jobs.go`. Platform ones: `activate` (5 s), `reconcile` (1 min), `tenant-gauges` (30 s, every replica), `audit-prune` (1 h). Plugin jobs and extension jobs are started here too |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL: `users`, `tenants`, `memberships`, `invitations`, `environments`, `ingest_tokens`, `user_mfa`, `user_recovery_codes`, `access_profiles`, `audit_events`, `config_tokens`, `job_runs`. Redis: sessions, tenant state, rate-limit counters |
| Open-source tools | PostgreSQL, Redis, flagd (OpenFeature, OFREP), Envoy |
| Needs modules | none |
| Tests | 28 Go test files and 10 portal test files listed in the catalog entry, e2e suites `e2e/suites/members`, `e2e/suites/settings` |

## Write path

```mermaid
flowchart LR
  user["Person in the portal"] --> login["POST /api/auth/login"]
  login --> pg[("PostgreSQL users, memberships")]
  login --> sess[("Redis session hash")]
  admin["Admin or member"] --> change["Any authed write route"]
  ci["CI with a cfg_ key"] --> apply["POST /api/config/apply"]
  change --> chain["requireSession"]
  apply --> chain
  chain --> store["internal/store"]
  store --> pg2[("PostgreSQL")]
  store --> audit[("audit_events")]
  store --> state[("Redis tenant state and keys")]
```

- Sign-in (`auth.go`, `auth_mfa.go`) checks the password and, when enrolled, the second factor, then `newSession` (`auth_session.go`) writes a hash in Redis and sets a cookie. Sessions slide for 7 days with a 30 day absolute limit; a shared read-only user's sessions (`users.read_only`, created only by an edition through `extension.NewAccount`) last 2 hours and are always viewers.
- Every changing call goes through `requireSession` first (see the read path for the order of checks).
- All PostgreSQL access is in `internal/store`, one file per domain. Audited changes go through `auditEvent` (`audit.go`); handlers with a transaction write the audit row inside it.
- Changes that ingestion must see (key created or revoked, tenant status) are also written to Redis; `reconcile` rebuilds Redis from PostgreSQL every minute (`state.Reconcile`).
- Configuration as code (`config_code.go`, `config_kinds.go`, `config_routes.go`) takes YAML or JSON documents, plans a diff and applies it with the same validation the UI routes use. CI keys (`cfg_`, `config_keys.go`) act as the member who created them and only on `/api/config/*`.
- Schema changes are SQL files in `apps/services/internal/db/migrations`, run by the API at start.

## Read path

```mermaid
flowchart LR
  req["Request with cookie, MCP key or cfg_ key"] --> s1["session lookup (Redis)"]
  s1 --> s2["account status (3 s cache)"]
  s2 --> s3["role of the member (5 s cache)"]
  s3 --> s4["second factor policy"]
  s4 --> s5["access profile"]
  s5 --> s6["module flag (flagd, cached)"]
  s6 --> s7["required role"]
  s7 --> h["Handler of core, module or plugin"]
```

- `requireSession` (`auth_session.go`) runs these checks in this order for every authed route. A module that is off answers 404 before the role check, so a 403 never reveals it.
- Flags: `features.Flags.Modules` (`internal/features/features.go`) evaluates `module.<id>` per account through OpenFeature and flagd, with a per-tenant cache (`FLAGS_CACHE_TTL`, default 10 s) and stale-while-revalidate up to 4 TTLs. `moduleFor` (`auth_modules.go`) maps a path to its module; plugin paths come from the manifests.
- Roles: `requiredRole` (`roles.go`). Reads are open to viewers with a few admin-only exceptions; writes need admin unless the path is in `memberPrefixes` or `viewerWrites`; `ownerPaths` need the owner.
- Access profiles (`profiles.go`) narrow a member per module to `none`, `read` or `write`. A module with `none` is off for that member.
- The portal asks `GET /api/me` and `GET /api/features` and hides what is off (`apps/portal/src/lib/features.js`, `Gate` in `App.jsx`).
- Plugins (`plugins.go`): `builtinPlugins` lists what is compiled in; each manifest registers its flag and routes at start; `GET /api/plugins` lists their state for admins.

## Data

- Accounts and people: `users`, `tenants` (status: pending, provisioning, active, suspended, deleted), `memberships` (role), `invitations`, `environments`, `ingest_tokens` (only the SHA-256 of a key is stored, per `docs/architecture.md`).
- Security: `user_mfa`, `user_recovery_codes`, `access_profiles`.
- Audit: `audit_events`, pruned hourly by `audit-prune`; the comment in `jobs.go` gives 400 days.
- Configuration as code: `config_tokens`, and a `config_name` column on the tables of each kind.
- Jobs: `job_runs` (one row per job name with `started_at`).
- Redis: `keys.Session(id)` hashes, per-user session sets, tenant state, privacy policies, fixed-window counters for per-address limits.

## When something is down

- flagd unreachable or a flag missing: evaluation fails open, modules keep their default. The modules in `offByDefault` (and plugins with `flag.default: false`) stay off. Without `FLAGS_URL` every module is on (`cmd/api/main.go`).
- Redis error on a rate-limit counter: `allow` fails open and logs (`auth.go`).
- Redis error on the session lookup: `session` returns false, so the request answers 401 "not signed in" (seen in code).
- PostgreSQL error on the account status or the role: 500 through `internalError`.
- A job pass that fails is counted (`oop_api_job_errors_total`) and logged; the next interval tries again. A claim is recorded before the work, so a failed pass is not retried earlier.
- Two replicas: a shared job runs once per interval (`db.Claim` on `job_runs`); `exclusive` jobs also hold an advisory lock; `local` jobs run in every replica.
- A plugin that cannot run (missing capability, version out of range) mounts nothing and is listed as unavailable.
- `/readyz` is fed by `waitDeps` (`readiness.go`); what it checks exactly was not verified.

## Maturity

Score: 4 of 5. `docs/maturity.md` has no single row for the platform; these rows are all 4 after the retest: "Sign-up, verify, login, reset", "Two-factor authentication", "Setup, environments, API keys, members", "Audit log", "Configuration as code", "Menu".

What works: lockout can no longer be bypassed with a forged X-Forwarded-For; two-factor enrol and sign-in pass 8 of 8; a revoked key is refused at ingestion within 1.6 s; the viewer role is enforced on 8 write APIs; LLM price and settings changes are audited; configuration as code passes 20 of 20 browser checks; background jobs run once per interval across replicas.
What is left:
- Configuration as code: environments, privacy rules and LLM prices are not kinds yet; no CLI (`docs/maturity.md`).
- No per-user menu layout stored on the server (`docs/maturity.md`).
- The per-session query limit is per API replica, and Grafana trusts the auth-proxy header behind a NetworkPolicy (`docs/maturity.md`, "Architecture and scale").
- `profiles.go` cites `docs/access-profiles.md`, which does not exist in `docs/` (seen in code).
- Only one plugin goes through `plugin.Host`; the 21 manifests under `apps/services/plugins` are declarations checked by `plugin_manifests_test.go`, their code is still in `internal/api` (seen in code and `docs/plugins.md`).
- Access profiles are not in `docs/maturity.md`: not assessed.

Migration to a plugin: does not apply. This is the layer that stays in this repository (`docs/plugins.md`, "The three layers"). The catalog entry uses step 0.
What blocks the next step: for the platform the open work is the reverse: `docs/plugins.md` lists what the SDK must gain before modules can leave (storage per plugin, query access to the stores, configuration kinds, alert kinds, MCP tools from plugins).

## Decisions worth knowing

- Flags are not a security boundary, so evaluation fails open; only modules that open a new way into data fail closed (`internal/features/features.go`).
- A module that is off answers 404 before any role check, because a 403 would tell it exists (`auth_session.go`).
- Membership is checked on every request, so a removed member or a lowered role takes effect within the role cache TTL of 5 s (`auth_session.go`, `roles.go`).
- The claim of a job is written before the work, so a failed run waits for the next interval like a good one (`internal/db/jobs.go`).
- A configuration key never acts above the current role of the member who created it, and never on the key routes themselves (`config_keys.go`).
