# FINDINGS: qa/k8s-operator

Pre-production campaign, 2026-11-05. Account `boutique-k8s` (Business),
environment `qa-k8sop`, kind `qa-operator`, OpenTelemetry Operator 0.162.0
(chart 0.129.0), cert-manager v1.19.1. Desk test in [README.md](README.md).

Severities: Critical, High, Medium, Low.

## Defects

### K8S-OP-01 (High): login blocking by IP locks every account behind the same IP

- **What happens:** after N wrong passwords from one IP,
  `POST /api/auth/login` answers `429 too many failed attempts` for ANY
  account from that IP, even with the right password. Each new failure renews the
  15 min window, so an attacker (or a script with a wrong password) keeps the block
  in place indefinitely.
- **Impact:** customers behind NAT/a corporate proxy: one user (or an
  attacker who knows the company's egress IP) takes down login for everyone.
  In this campaign the `qa/security` brute-force test locked the other tracks
  for ~20 min.
- **Repro:** get the password wrong for any login N times from one IP; from the
  same IP, log in with correct credentials for another account: 429.
- **Evidence:** `results/lockout.txt`; `apps/services/internal/api/auth.go`
  (`login`: keys `loginfail-ip` and `loginfail-user` checked before the password,
  `Expire` renewed on every failure).
- **Suggestion:** block per user; per IP use progressive delay/CAPTCHA
  with a much higher limit; fixed window (do not renew on every failure).

### K8S-OP-02 (High): error groups stopped being updated in the tenant

- **What happens:** `GET /api/errors?range=1h` gained no group or
  occurrence after ~21:37 UTC, in any environment of the tenant. The 6
  petclinic `NullPointerException`s at 22:07 (SERVER span with an `exception`
  event, `exception.type=java.lang.NullPointerException`, status 500,
  visible in the trace) never became a group; the last `qa-k8sop` group is from
  21:28:59 and the last `qa-langs` one from 21:37:22. RED, traces, service map, logs and
  metrics kept updating normally.
- **Impact:** the Errors page shows a stale picture with no warning; alerts on
  new errors would not fire.
- **Repro:** generate exceptions in a service and query `/api/errors` 10+ min later.
- **Evidence:** `results/errors-pipeline.json` (snapshot at 22:18 UTC),
  `results/04-trace-error-petclinic.png`, check 13 of `results/result.json`.
- **Suspicion:** the error aggregation job (Flink) stopped or lagging; worth
  checking the JobManager (`/overview`) of tenant `mirp7wq9`. The page should
  show "data up to HH:MM" when the job lags.

### K8S-OP-03 (Medium): 10 .NET SERVER spans lost at the start of the burst

- **What happens:** in the final run the aspnetapp (.NET auto-instrumentation
  1.17.0 injected by the Operator) received 60 requests, but nochaos
  has 50 SERVER spans: exactly the first 10 are missing (22:07:32 to 22:07:37),
  the ones from the first export batch. The frontend recorded all 60 CLIENT calls,
  so the service map shows 50 paired + 10 to an "external peer"
  `aspnetapp`. A second run with `OTEL_LOG_LEVEL=debug` (20 direct
  requests) got 20/20 and the agent log showed no export error.
- **Impact:** silent data loss on the process's first export.
- **Likely repro:** start the instrumented aspnetapp, wait a few minutes
  idle, send a burst; count SERVER spans.
- **Evidence:** `results/result.json` (checks 4 and 12, `observed.edges` with
  two frontend -> aspnetapp rows: 50 and 10).
- **Next step:** check in the ingestion gateway whether there was a 4xx/5xx or
  timeout for that tenant's first POST `/v1/traces` (the .NET exporter does not
  retry on a non-retryable error).

### K8S-OP-04 (Low): 1 Python log lost

59 of 60 `qa-op stock checked` lines arrived (all with trace_id); all 60
spans arrived. Same suspicion as K8S-OP-03 (one export batch rejected).
Evidence: check 15 of `results/result.json`.

### K8S-OP-05 (Medium): OTLP log level shows as "unknown" on the Logs screen

Logs with `severity_text=error` / `severity_number=17` show up as `UNK` in the
logs explorer (embedded Grafana), because there is no `level` field; the
level filter buttons (error, warning, info) do not work for OTLP
data. Evidence: `results/06-trace-logs.png`. Suggestion: map
`severity_text`/`severity_number` to `level` at ingestion or configure the
datasource to use `severity_text`.

### K8S-OP-06 (Low): error group "Error: GET" aggregates CLIENT 4xx without an exception

In run 1 (wrong PetClinic routes, 405/404), the frontend got an `Error` group
with message `GET` and 66 occurrences: these are CLIENT spans with 4xx, with no
exception. A group named just "GET" does not help triage. Suggestion: name it by
`http.response.status_code` + destination (e.g. `HTTP 405 petclinic GET`).
Evidence: `results/errors-pipeline.json`.

### K8S-OP-07 (Low): `/api/traces/services?env=` ignores the environment

`GET /api/traces/services?env=qa-k8sop` returns services from every environment
(boutique, `ql-*` from qa-langs, etc.). Evidence: `results/errors-pipeline.json`
(`traces_services_with_env_qa_k8sop`).

### K8S-OP-08 (Low): p50 "0.0 ms" for Go eBPF spans

The `pricing` row shows P50 `0.0 ms` (spans of ~58 µs). Use µs below
1 ms, as the waterfall already does. Evidence: `results/01-services.png`.

## Documentation gaps (Get started > Kubernetes Operator)

### K8S-OP-D1 (Medium): the snippet only mentions Java and says nothing about per-language prerequisites

The page only shows `inject-java`. Missing: `inject-python`, `inject-nodejs`,
`inject-dotnet`, `inject-go`; that Go needs the Operator with
`manager.autoInstrumentation.go.enabled=true`, the annotation
`instrumentation.opentelemetry.io/otel-go-auto-target-exe` and a privileged
sidecar; that .NET needs an image with libstdc++ (chiseled does not work),
a .NET version supported by the agent (.NET 11 RC is not) and, on Alpine,
`otel-dotnet-auto-runtime: linux-musl-x64`. In this campaign .NET failed twice
**without any message in the container log** before it worked.

### K8S-OP-D2 (Medium): Secret name conflict between "Kubernetes Operator" and "Kubernetes"

Both methods create `secret generic nochaos`, with different keys
(`OTEL_EXPORTER_OTLP_HEADERS` and `token`). Following both in the same namespace
makes the second `kubectl create secret` fail with `AlreadyExists`. Here the
Secret was created with both keys. Suggestion: distinct names or a single
Secret documented on both pages.

### K8S-OP-D3 (Medium): the namespace is not stated, nor that it applies per namespace

`kubectl create secret` and the `Instrumentation` have no namespace. The Operator only
resolves `inject-*: "nochaos"` to an `Instrumentation` in the same namespace
as the pod (or `ns/name`); apps in several namespaces need to repeat both.

### K8S-OP-D4 (Low): Operator warning when applying the snippet

`kubectl apply` prints `Warning: exporter is using https:// but exporter.tls
is unset`. It works (system CA), but it confuses. Suggestion: a comment in the
snippet saying the warning is expected.

### K8S-OP-D5 (Low): no "Operator + collector" path

The snippet sends the apps straight to ingestion. There is no example of an
`OpenTelemetryCollector` CR (what this test used for the Kubernetes view) nor
of how to point the `Instrumentation` at an in-cluster collector (gateway with
batch/retry). `manifests/30-collector.yaml` can serve as a base.

## Improvements

- Show a "smoke test" in Get started after the annotation: list the service
  as soon as the first span arrives (as the other methods do).
- On the Errors page, show the time of the last processing run (K8S-OP-02).
- On the service page, show the `k8s.*` attributes (pod, deployment) that the
  Operator already sends, with a link to the pod's Kubernetes view.

## What worked well

- Java (real Spring PetClinic), Python, Node.js and Go eBPF instrumented by
  annotation only, with exact request and error counts.
- Go eBPF (opentelemetry-go-instrumentation v0.24.0) worked on kernel 7.2
  (unlike Beyla 2.x).
- Trace with 40 spans crossing 5 services and 4 languages + HSQLDB database.
- Complete Kubernetes view with the Operator collector (kubeletstats + k8s_cluster).
