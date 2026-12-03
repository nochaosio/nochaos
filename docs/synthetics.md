# Synthetic probes

Synthetic monitoring checks an account's endpoints from the outside on a
schedule, the way Prometheus' blackbox_exporter does: the platform dials the
target, records whether the check passed, how long each phase took and, for
TLS, when the certificate expires. It answers "is it up for the world?",
which telemetry from inside the service cannot.

The feature is the `synthetics` module. It fails closed in code (off unless a
flag turns it on, like `mcp`), because it makes the platform send traffic to
addresses an account types in. `module.synthetics` in
`infra/flags/modules.flagd.json` is on by default: to limit it to some
accounts, set `defaultVariant: "off"` and add a rule on the account's `optin`
list. `make dev`
turns it on for every local account when the module is selected (the default).

## Model

- **Module**: how to check. A prober (`http`, `tcp`, `icmp`, `dns`) and its
  options. Seven built-in modules exist in code (`http_2xx`, `http_post_2xx`,
  `http_head`, `tcp_connect`, `tls_connect`, `icmp`, `dns_a`); their names are
  reserved. An account adds its own in `probe_modules` (up to 100), usually by
  duplicating a built-in one in the portal.
- **Probe**: a target, a module, an interval (plan minimum 30 s, 60 s on the
  entry plans, up to 24 h), a timeout (1 to 60 s, shorter than the interval),
  an optional environment and labels. An account has as many probes as alert
  rules (`max_alert_rules`, alert add-ons included, at least 5).
- **Result**: one row per check in `probe_results` (success, duration, status
  code, error, certificate expiry, address, location, and `info` with the
  phases and what the prober saw). Kept 31 days (`RETENTION` of the prober).

Module options, per prober (JSON field names, as the API takes them):

| Prober | Options |
| --- | --- |
| http | `method`, `headers`, `body`, `valid_status_codes` (empty: any 2xx), `no_follow_redirects`, `insecure_skip_verify`, `server_name`, `fail_if_ssl`, `fail_if_not_ssl`, `proxy_url` (http, https, socks5), `basic_auth`, `bearer_token`, `fail_if_body_matches`, `fail_if_body_not_matches`, `fail_if_header_not_matches` |
| tcp | `tls`, `insecure_skip_verify`, `server_name`, `proxy_url` (socks5, http CONNECT), `query_response` (steps of `expect` and `send`) |
| icmp | `count` (1 to 10), `payload_size`, `max_loss_percent` (unset: one reply is enough) |
| dns | `server` (default 1.1.1.1:53, not the cluster resolver), `query_type`, `transport` (udp, tcp), `valid_rcodes` (empty: NOERROR), `fail_if_no_answer`, `answer_matches` |
| all | `ip_protocol`: empty (IPv4 first), `ip4` or `ip6` |

The target depends on the prober: an http(s) URL, `host:port`, a host, or the
name to resolve. Regular expressions are RE2 and checked on save. Secrets
(basic auth password, bearer token, proxy credentials, and the value of a
header whose name looks like a credential: `Authorization`, `Cookie`, or one
with `key`, `token`, `secret`, `auth`, `password`, `session` or `signature` in
it) are never returned by the API: responses carry `********`, and sending it
back keeps the stored value. A module that sends one of them to the target
only goes to targets an admin chose: a member cannot create or edit a probe,
or run a test, with such a module (403), since the target is free and the
secret would follow it.

## Running

`cmd/prober` claims due probes (`next_run_at <= now()`, `FOR UPDATE SKIP
LOCKED`, so replicas share the table) of accounts in `provisioning`, `active` or
`grace`, moves each one interval ahead on its own schedule, and runs the checks
on a bounded pool (`WORKERS`, default 64; `PER_TENANT`, default 8, so one
account's slow targets cannot starve the rest). A probe of an account whose
module flag is off is skipped. New probes start at a random point of their
first 30 s, so probes created together do not fire together.

Phases are measured with `httptrace` for HTTP (DNS, connect, TLS, server time
to first byte, transfer of up to 1 MB of body) and around each step for the
other probers. The certificate expiry is the earliest of the chain, like
blackbox's `probe_ssl_earliest_cert_expiry`.

ICMP uses an unprivileged socket (`udp4`); the pod sets the safe sysctl
`net.ipv4.ping_group_range` instead of granting `NET_RAW`.

### Network safety

The prober is the only platform workload that dials addresses typed in by
accounts. Two layers keep it out of the platform's own network:

1. **Guard** (`internal/probes/guard.go`): every connection is checked at
   connect time, after name resolution (so DNS rebinding does not help),
   against private, loopback, link-local, CGNAT, multicast, documentation and
   other reserved ranges, IPv4 and IPv6. It applies to targets, proxies and
   DNS servers.

   A self-hosted installation can set `ALLOW_PRIVATE_TARGETS=true` to probe
   its own network. Even then, three things stay out of reach:
   loopback and link-local (cloud metadata at `169.254.169.254`), the
   addresses of the platform's own services (`PROBE_DENY_HOSTS`, resolved
   again every 30 s; default: the Docker Compose service names, the Helm
   chart passes its own) and any range in `PROBE_DENY_CIDRS` (for example
   the cluster's pod and service CIDRs). Without this, a member could send a
   probe to the platform's Redis or ClickHouse and change data there.
2. **NetworkPolicy** `prober-egress`: the internet minus the same ranges,
   plus PostgreSQL, flagd and DNS only.

A proxy is the supported way to reach a target the prober cannot (an
internal service behind the account's own proxy): the proxy itself must be
public, and what it reaches is the account's decision.

## API

All routes need a session and the module; writing needs the member role.

| Route | |
| --- | --- |
| `GET /api/probes` | probes with `summary` (uptime 24 h and 7 d, p95 and average latency 24 h, last 60 checks), `limits`, `used` |
| `POST /api/probes`, `PUT/DELETE /api/probes/{id}` | create, replace (a changed target or module resets the history), delete |
| `POST /api/probes/{id}/enabled` | `{"enabled": false}` pauses, `true` resumes and runs at once |
| `POST /api/probes/{id}/run` | check now through the prober and store the result |
| `POST /api/probes/test` | check once without storing: `{target, module}` or `{target, module_config}` (a module being edited) |
| `GET /api/probes/{id}?range=` | probe, redacted module and `detail`: uptime of the range and of 24 h, 7 d, 30 d, p50/p95/p99, buckets with the phase averages, incidents (runs of failed checks) and downtime |
| `GET /api/probes/{id}/results?range=&failures=1` | the newest checks |
| `GET/POST /api/probe-modules`, `PUT/DELETE /api/probe-modules/{id}` | modules with how many probes use each; renaming renames it in its probes; a module in use cannot be deleted or change prober |

`range` is `1h`, `6h`, `24h`, `7d` or `30d`, or `start` and `end` in unix seconds.
Test and run now share a limit of 30 per minute per account. The API never
dials a target: it calls the prober's internal `POST /run` (`PROBER_URL`,
optionally authenticated with `PROBER_RUN_TOKEN`).

## Alerts

A probe alert is an alert rule of kind `probe` (`config.probe` is the probe
id). `metric` is `failures` (the current streak of failed checks, so it
clears on the first passed one), `uptime` (percent of passed checks over the
window) or `latency_p95` (ms, passed checks over the window). A probe that
never ran or was deleted is "no data". The portal offers "Alert me after N
failures in a row" when a probe is created, and "Alert when down" on its page.
Probe rules notify `nodata` by default (docs/notifications.md): a probe that
had checks and stopped running (paused, prober down) is announced.

## Portal

- **Probes** (`/probes`): KPIs (probes against the plan, down now, average
  uptime, certificates expiring within 21 days), filters by state, prober and
  text (name, target, `label=value`), and a row per probe with the strip of its
  last 30 checks, uptime 24 h and 7 d, p95, last check and certificate. Down
  probes come first with their error. Create and edit inline, with **Test**.
- **Probe page** (`/probes/{id}`): availability strip over the range, uptime
  24 h, 7 d and 30 d, response time (p95 and average), where the time goes
  (stacked phases), incidents with their first error, the module, alerts on
  the probe and the check log (each check expands to its phases, address,
  TLS, DNS answers or ping statistics).
- **Probe modules** (`/probe-modules`): built-in and custom modules, a form
  per prober (headers, body, authentication, proxy, TLS, body and header
  expressions, TCP dialogue, DNS options) and a live test against any target.

## Limits and next steps

- One location (`LOCATION` labels results). Several locations, each a prober
  Deployment in another region claiming its own share, fit the model: results
  already carry the location.
- Private locations (a prober the account runs inside its network, pulling
  its probes with a key) are the way to probe internal targets without a proxy.
- Results live in PostgreSQL. At a large number of probes, an hourly rollup
  (or writing `probe_success` and `probe_duration_seconds` to the tenant's
  VictoriaMetrics) keeps the table small and opens the data to the metrics
  explorer.
