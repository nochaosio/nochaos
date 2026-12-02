# Editions

nochaos is one code base that other editions can build on. This repository
builds the **community edition**, open source. Another edition imports it
as a Go module and adds what it needs through the extension points below,
without changing or forking the community code. Decision:
[ADR 0004](adr/0004-community-edition.md).

## Community edition

One installation serves **one organization**:

- many users with roles (owner, admin, member, viewer), invited by an admin;
  there is **no public sign-up**;
- many environments, API keys, alerts, dashboards, every module;
- the first admin is created on the **first run**: the API makes the
  organization with the default admin, user `admin`, password `admin`, as
  Grafana does. Its first sign-in asks for a new password, and until then
  the API refuses every other call of that user (403
  `password_change_required`, Grafana and Jaeger included), so the default
  password never stays in use. Headless installs set `ADMIN_EMAIL`,
  `ADMIN_USERNAME` and `ADMIN_PASSWORD` (and optionally
  `ADMIN_ORGANIZATION`) on the API instead; with `DEFAULT_ADMIN=false` and
  neither, the portal's first screen asks for the organization and its admin
  ("Create the admin", what `make dev` uses to seed its accounts);
- the organization starts with two environments: `production` and
  `synthetic`, where demo and test data go (fake data picks it by default);
- **fake data** (top bar, admins): realistic demo telemetry of every kind
  (traces, logs, metrics, events, hosts and Kubernetes, browser sessions, AI
  traces) from a made-up shop into one environment (`synthetic` unless the
  admin picks another), at a chosen volume (low, medium, high) for 15 min,
  1 h, 4 h or always (until turned off), to try the platform without
  instrumenting anything. The panel estimates what a run sends, per signal
  a second and in total for its duration (measured rates, the generator is
  random around them). It goes through the real ingestion path
  with an API key of its own, created when it starts and revoked when it
  stops (`/api/fake-data`; the generator is `internal/loadgen`, also the
  `loadgen` command). The API reaches the ingestion edge at
  `FAKE_DATA_ENDPOINT` (Compose and Helm set it; empty hides the control);
- while the installation starts, the portal shows what is coming up
  (`GET /api/boot`: database, cache, every store and UI, each ok or
  starting) and continues on its own when everything answers;
- **one fixed stack of stores** (metrics, logs, traces, events, Grafana,
  Jaeger) at the URLs in `TENANT_BACKENDS`, always ready, never provisioned
  per organization;
- no commercial limits: what an organization may use is decided by the
  installation's technical guards.

| Guard | Setting (API, authz) | Default |
|---|---|---|
| Payload limits (depth, attributes, sizes, event fields) | built in | on |
| Ingestion rate per organization | `RATE_LIMIT_RPS` | 1000 requests/s, 0 turns it off |
| Cardinality (new series per hour and day) | `MAX_HOURLY_SERIES`, `MAX_DAILY_SERIES`, and the metrics store's own flags | not enforced by the platform |
| Query retention | `RETENTION_DAYS` | the stores decide |
| Session recordings | `RUM_REPLAY` | on |
| Environments per organization | `MAX_ENVIRONMENTS` | 100, 0 turns it off |

`EDITION` unset means community. A community process **requires**
`TENANT_BACKENDS`. With `EDITION` set to another edition, this repository's
`api`, `authz` and `rum-collector` refuse to start (`ErrNoPlanCatalog`):
that edition runs its own binaries, built with its implementations of the
extension points. The binaries that use no extension point (`alerter`,
`prober`, `mcp`, `tenant-router`, `nochaos-admin`) run unchanged in any
edition.

## Extension points

The community code never imports another edition's code. Go forbids
importing `internal/` from another module, so what an edition needs is
public, and only that:

| Package | What |
|---|---|
| `pkg/edition` | the interfaces below and their community implementations |
| `pkg/bootstrap` | `Extensions` (the implementations an edition passes), `API`, `Authz`, `RUMCollector`, `Migrate`, `SignUp`, the process helpers (`Logger`, `Context`, `Trace`, `Fatal`, `Redis`, `Mux`, `Serve`) |
| `pkg/extension` | API extensions: `API` (`Name`, `Register`), `Registrar` (public and authenticated routes, background jobs, `/api/me` fields, hooks), `Host` (database, logger, mail queue, Redis, sessions, audit and the account services), plus helpers (`WriteAudit`, `ReadJSON`, `WriteJSON`, `WriteError`) |
| `pkg/signals` | the shared vocabulary: signals, ingestion paths, environments, account kinds, statuses, ids |

| Interface (`pkg/edition`) | What it answers | Community implementation |
|---|---|---|
| `Limits` | what an organization may use (`Quota`; zero means no limit) | `NoLimits{Guards}`: the guards above |
| `Provisioner` | create, resize and remove an organization's stores, and their readiness | `FixedStores{URLs}`: the fixed stores, always ready |
| `Catalog` | the plan id a new organization stores and the rows it seeds | `NoCatalog`: one row, `community` (migration `052_community_plan.sql`) |
| `Accounts` | hears the life of organizations, inside the platform's transactions | `NoAccounts`: nothing |
| `Admission` | admits ingestion by volume, after authz's own checks | none |
| `ClassAdmission` | admits ingestion for the accounts of the edition's account class | none |

An edition may also declare an **account class** (`signals.AccountClass`,
`bootstrap.Extensions.Class`, or `ACCOUNT_CLASS_PREFIX`, `ACCOUNT_CLASS_PATH`
and `ACCOUNT_CLASS_NAMESPACE` for the binaries it runs unchanged): accounts it
creates itself (`extension.NewAccount.Class`) whose ids start with a reserved
prefix, which stop ingesting at their deadline (`Host.SetTenantDeadline`,
refused without one), which authz admits through `ClassAdmission` with the
decoded body size, optionally under their own ingestion path segment and in
their own namespace prefix. And it may create **shared read-only users**
(`extension.NewAccount.ReadOnly`, column `users.read_only`): no password,
two-hour sessions, always viewers. The community edition has neither.

Through them, another edition can add:

- **routes and jobs**: an API extension registers its own public and
  authenticated routes (`Registrar.Authenticated(pattern, role, handler)`
  gets the platform's session check and the declared role), background jobs
  (one pass per interval across replicas, optional advisory lock, a
  deadline), fields of `/api/me` and hooks on the account's life. Its
  routes go through the same middleware as the platform's (CSRF, secure
  headers, metrics) and appear in the route table test of the binary that
  registers them;
- **migrations**: `Extensions.Migrate` applies the edition's own tables, in
  its own sequence, after the platform's migrations on every API start;
- **screens**: the portal resolves `@nochaos/extensions` to
  `src/extensions/index.js`, which adds nothing; another build points
  `NOCHAOS_PORTAL_EXTENSIONS` at its own module, which imports the portal's
  code as `@nochaos/portal/<file>`;
- **stream jobs**: `submit-jobs.sh` has a job registry
  (`/opt/flink/usrlib/jobs.d/<x>.jobs` lists the main classes of `<x>.jar`),
  so an edition's Flink image can add jars to the same session cluster.

Contract tests: `TestExtensionContract`, `TestExtensionAuthenticatedRole`,
`TestExtensionAuthenticatedRoutesAndHost`, `TestExtensionVerifiedHook`,
`TestExtensionDeletionHooks` and `TestExtensionAccountHooks` (integration)
in `internal/api`; `TestNoCatalog`, `TestNoAccounts` and `TestFixedStores`
in `pkg/edition`; `TestClassAdmissionHook` and `TestClassDeadlineRefusedAtAuthz` in `internal/authz`, `TestTenantGateClassDeadline` in `internal/router`; the route tables
`internal/api/testdata/routes.golden` and `routes.community.golden`.

The platform's migration sequence (`internal/db/migrations`) still holds
some tables only another edition writes, so existing databases never
diverge; no table is dropped. The community edition leaves them empty.

The portal never checks the edition by itself: `/api/me` carries `edition`
and `limits`, `/api/setup` carries `edition`, `signup` and `required` before
anyone signs in, and `apps/portal/src/lib/edition.js` turns them into what
each screen shows.

## How another edition builds on top

It imports this repository as a Go module, pinned to a commit, and builds
its own binaries:

```go
import (
    "github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"
    "github.com/nochaosio/nochaos/apps/services/pkg/extension"
)

func main() {
    log := bootstrap.Logger("api")
    x := bootstrap.RequireCloud(log, "api")   // its EDITION or stop
    x.Limits, x.Catalog, x.Accounts = myLimits{}, myCatalog{}, myAccounts{}
    x.APIExtensions = []extension.API{myExtension}
    bootstrap.API(log, x)                     // refuses that edition without Limits, Catalog, Accounts
}
```

Such an edition has no defaults for `Limits`, `Catalog` and `Accounts`:
`bootstrap.API` (all three), `bootstrap.Authz` and `bootstrap.RUMCollector`
(`Limits`) stop with `ErrNoPlanCatalog` without them.

## What is left of the edition switch

The code under `internal/` has no edition branch: what differs between
editions comes through the extension points. `Edition` is read in two
places:

- `pkg/bootstrap` (`FromEnv`, `Normalize`, `Require`, `RequireCloud`): the
  community edition gets its defaults (`NoLimits` with the installation's
  guards, `FixedStores`, `NoCatalog`, `NoAccounts`) and needs
  `TENANT_BACKENDS`; another edition gets none and its services refuse to
  start without its own;
- the API reports it to the portal (`/api/setup` and `/api/me` `edition`).

Public sign-up is a capability, not an edition check:
`Extensions.PublicSignup` (`api.Config.PublicSignup`). Without it the
installation has one organization, made by the first run (`POST /api/setup`
or `ADMIN_EMAIL`), and `POST /api/auth/signup` answers that sign-up is
closed. Without a `Provisioner` the API probes stores made outside it; the
community bootstrap passes `FixedStores`.
