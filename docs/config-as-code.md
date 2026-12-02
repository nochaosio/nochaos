# Configuration as code

Every configuration of an account can live in a Git repository as YAML or
JSON: dashboards, alert rules, heartbeats, SLOs, synthetic probes and their
modules, notification channels and notebooks. The API exports what the
account has, plans a document against it (like `terraform plan`) and applies
it in one transaction.

Portal: **Settings, Organization, Configuration as code** (`/config-as-code`),
and the **View as code** button on a dashboard and on an alert rule.

Code: `apps/services/internal/api/config_*.go` (format, kinds, routes),
migration `045_config_names.sql`.

## Format

Kubernetes-style documents. A file holds one resource, a YAML stream of them
separated by `---`, a list (`{"kind": "List", "items": [...]}`, kind optional)
or a JSON array.

```yaml
apiVersion: nochaos.io/v1
kind: Dashboard            # see the kinds below
metadata:
  name: checkout-overview  # stable id: lowercase letters, digits and -, unique per kind
  labels: {team: web}      # optional, kept by you, not stored
spec:                      # the body the REST API takes, without id, created_by, updated_at, status
  title: Checkout overview
  panels: []
```

- **Identity** is `metadata.name`, stored with the resource (`config_name`).
  A resource that was never applied gets a name derived from its title
  (`Checkout overview` -> `checkout-overview`, then `-2`, `-3` on clashes),
  and keeps it from the first apply on. Changing the title in the file is an
  update; changing `metadata.name` is a delete (with prune) and a create.
- **References** use names, never ids, so a file works in any account:
  `channels: [ops-slack]` on a rule, `config.probe: home-page`,
  `config.slo: checkout-availability`, `module: http_auth` on a probe. A
  reference may point at a resource of the same document.
- **Defaults** are filled in by the API (`enabled: true`, a probe's
  `interval_s: 60` and `timeout_s: 10`, panel ids `p1`, `p2`, ...), so a
  short file and the export of what it created plan the same.
- **Validation** is the resource's own (the same rules and messages as the
  portal and REST API), and errors say which document and field failed.
- `AlertRule` and `Heartbeat` share their names (one table).

### Secrets

Secrets are never exported. They appear as a placeholder `${secret:...}`:

| Where | Exported as | On apply |
| --- | --- | --- |
| `NotificationChannel` `spec.url` (webhook URL or e-mail address) | `${secret:NotificationChannel/<name>}` | a placeholder keeps the stored value; a real value replaces it (the plan shows `url: (secret) -> (new secret)`, never the value) |
| `ProbeModule` passwords, bearer tokens, proxy credentials | `${secret:ProbeModule/<name>}` | same |
| `Heartbeat` ping token (`hb_...`) | not exported | kept; a new heartbeat gets a new token (read it in the portal) |

A **new** channel or module needs the real value: substitute it in CI before
applying (for example keep `url: ${OPS_SLACK_URL}` in Git and run `envsubst`),
the API refuses a placeholder it has nothing stored for.

## Kinds

| Kind | Module | Role to change | Spec (REST body) |
| --- | --- | --- | --- |
| `Dashboard` | core | member | `POST /api/dashboards` |
| `Notebook` | notebooks | member | `POST /api/notebooks` |
| `AlertRule` | alerts | member | `POST /api/alerts` (no `heartbeat` kind; `channels` by name instead of `channel_ids`) |
| `Heartbeat` | alerts | member | an alert rule of kind `heartbeat`, flattened |
| `NotificationChannel` | alerts | **admin** | `POST /api/notification-channels` |
| `SLO` | slo | member | `POST /api/slos` |
| `Probe` | synthetics | member | `POST /api/probes` |
| `ProbeModule` | synthetics | member | `POST /api/probe-modules` (`metadata.name` is the module name) |

A kind whose module is off for the account is refused with
`the <module> module is turned off for this account`, and left out of the
export. `GET /api/config/schema` returns a JSON Schema per kind (for editor
completion, for example the YAML extension of VS Code).

Not covered yet: environments, privacy rules, LLM prices and budgets, members,
API keys (secrets or account administration rather than configuration).
Mute windows (`muted_until`) are operational state and not part of a rule's
spec.

### Examples

One resource of each kind, as an export writes them (the placeholders need
real values to create the channel and the module in another account).
`TestConfigDocsExample` plans this block.

```yaml
apiVersion: nochaos.io/v1
kind: NotificationChannel
metadata: {name: ops-slack}
spec:
  kind: slack
  name: Ops
  url: ${secret:NotificationChannel/ops-slack}
  min_severity: warning
  enabled: true
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: checkout-errors}
spec:
  name: Checkout errors
  kind: apm
  config: {service: checkout, metric: error_rate}
  op: ">"
  threshold: 0.05
  window_s: 300
  for_s: 60
  severity: critical
  enabled: true
  channels: [ops-slack]
---
apiVersion: nochaos.io/v1
kind: Heartbeat
metadata: {name: nightly-backup}
spec:
  name: Nightly backup
  slug: nightly-backup
  window_s: 86400
  for_s: 600
  severity: critical
  enabled: true
---
apiVersion: nochaos.io/v1
kind: SLO
metadata: {name: checkout-availability}
spec:
  name: Checkout availability
  environment: production
  service: checkout
  operation: "*"
  sli: availability
  objective: 0.999
  window_days: 28
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: checkout-slo-burn}
spec: {name: Checkout SLO burn, kind: slo, config: {slo: checkout-availability, metric: page}, window_s: 300, severity: critical, enabled: true}
---
apiVersion: nochaos.io/v1
kind: ProbeModule
metadata: {name: http_auth}
spec:
  prober: http
  config:
    http:
      method: GET
      bearer_token: ${secret:ProbeModule/http_auth}
---
apiVersion: nochaos.io/v1
kind: Probe
metadata: {name: home-page}
spec:
  name: Home page
  target: https://example.com
  module: http_2xx
  interval_s: 60
  timeout_s: 10
  labels: {team: web}
  enabled: true
---
apiVersion: nochaos.io/v1
kind: AlertRule
metadata: {name: home-page-down}
spec: {name: Home page down, kind: probe, config: {probe: home-page, metric: failures}, op: ">=", threshold: 3, window_s: 300, severity: warning, enabled: true}
---
apiVersion: nochaos.io/v1
kind: Dashboard
metadata: {name: checkout-overview}
spec:
  title: Checkout overview
  tags: [checkout]
  panels:
    - {id: p1, title: Errors, source: logs, query: "count() FROM logs WHERE level = 'error' TIMESERIES", viz: line, width: 1}
    - id: p2
      title: Runbook
      source: text
      viz: text
      width: 2
      text: |
        # Checkout
        Page the on-call when errors stay above 5%.
---
apiVersion: nochaos.io/v1
kind: Notebook
metadata: {name: incident-42}
spec:
  title: Incident 42
  range: 1h
  cells:
    - {kind: markdown, text: What happened}
    - {kind: query, title: Errors, source: logs, query: count() FROM logs, viz: line}
```

## API

All bodies are JSON (the CSRF middleware refuses other content types on
mutations); the document travels as a string.

### `GET /api/config/export`

Viewer and up. Query: `format=yaml|json` (default yaml), `kind=Dashboard[,SLO...]`,
`name=<metadata.name>` or `id=<id>` (with exactly one kind: one resource),
`download=1` (adds `Content-Disposition`). Answers the document as text
(`application/yaml` or `application/json`): a `---` stream, a
`{"apiVersion", "kind": "List", "items"}` object, or the bare resource for one.

### `POST /api/config/plan`

Member and up.

```json
{"format": "yaml", "document": "apiVersion: ...", "prune": false, "kinds": ["Notebook"]}
```

`format` may be empty (guessed from the first character). `prune` adds a
`delete` for every stored resource of the document's kinds, plus `kinds`, that
the document does not have. Answer `200`:

```json
{
  "items": [
    {"document": 1, "kind": "Dashboard", "name": "checkout-overview", "id": "9f3c...", "action": "update",
     "changes": [{"path": "panels[0].query", "from": "count() FROM logs", "to": "count() FROM logs WHERE level = 'error'"}]},
    {"document": 2, "kind": "SLO", "name": "api-latency", "action": "create"},
    {"kind": "Notebook", "name": "old-notes", "id": "1a2b...", "action": "delete"}
  ],
  "summary": {"create": 1, "update": 1, "delete": 1, "unchanged": 0}
}
```

`action` is `create`, `update`, `delete` or `unchanged`. `changes` lists the
fields that differ (`from` absent on an added field, `to` on a removed one;
long strings cut at 200 characters, at most 100 changes per resource).
Problems answer `400` with every error found:

```json
{"error": "document 3 (AlertRule \"typo\"): spec: unknown field \"thresold\" (and 1 more)",
 "errors": [{"document": 3, "kind": "AlertRule", "name": "typo", "field": "spec", "message": "unknown field \"thresold\""}]}
```

### `POST /api/config/apply`

Member and up (admin when the plan changes a `NotificationChannel`). Same body
plus `"dry_run": true|false`. Runs the plan in **one transaction**: creates
and updates in reference order (channels, SLOs, probe modules, probes,
dashboards, notebooks, alert rules, heartbeats), then deletes in reverse.
Any failure rolls everything back and answers `400` naming the document. A
dry run executes every statement (so plan limits and unique titles are
checked) and rolls back. Answer `200`: the plan plus
`{"applied": true, "dry_run": false}`. A real apply writes one audit event
`config.apply` ([audit.md](audit.md)).

### `GET /api/config/schema`

`{"apiVersion": "nochaos.io/v1", "kinds": [{"kind", "module", "enabled", "admin", "schema"}]}`;
`?kind=` narrows to one.

## CI

CI authenticates with a **configuration key** (`cfg_...`), created in
Settings, Configuration as code, Keys for CI (or `POST /api/config/keys`
`{name, write, expires_in_days}` with 30, 90, 365 or 0 for never). A key:

- acts as the member who created it, never above that member's current role
  (checked on every call: removing the member stops the key);
- calls only `/api/config/export`, `schema`, `plan` and, with the write scope,
  `apply`; a read key never acts above member and gets 403 on apply;
- never manages keys, has a rate limit of 120 calls a minute, is audited
  (`config_key.create`, `config_key.revoke`, and `config.apply` names the key's
  creator) and is revoked with the account. Only its SHA-256 is stored.

```sh
# OMA_URL is the portal address; NOCHAOS_CONFIG_KEY the CI secret.
auth="Authorization: Bearer $NOCHAOS_CONFIG_KEY"

# Substitute secrets, then plan (fails the job on validation errors).
envsubst < nochaos.yaml > rendered.yaml
jq -Rs '{format: "yaml", document: ., prune: true}' rendered.yaml > body.json
curl -sf -H "$auth" -H 'Content-Type: application/json' --data @body.json \
  "$OMA_URL/api/config/plan" | jq '.summary, (.items[] | select(.action != "unchanged"))'

# On the main branch, with a write key: apply.
curl -sf -H "$auth" -H 'Content-Type: application/json' --data @body.json \
  "$OMA_URL/api/config/apply" | jq .summary

# Drift check: export and compare with Git.
curl -sf -H "$auth" "$OMA_URL/api/config/export?format=yaml" > exported.yaml
```

| Route | Role | What |
| --- | --- | --- |
| `GET /api/config/keys` | member | the account's keys (never the plaintext) |
| `POST /api/config/keys` | member | create; answers `{token, plain}` once |
| `DELETE /api/config/keys/{id}` | member | revoke at once |

An export applied as is plans every resource `unchanged`
(`TestConfigExportPlansUnchanged`, `TestConfigAsCodeRoundTripAndApply`).
