# Desk test: OpenTelemetry Operator on Kubernetes (kind)

**Date:** 2026-11-05. **Account:** `boutique-k8s` (Business). **Environment:** `qa-k8sop`
(created for the test and deleted at the end). **Cluster:** kind `qa-operator`
(Kubernetes v1.37.0, deleted at the end).

## Goal

Prove that a customer who follows **Get started > Kubernetes Operator**
(`/setup?method=k8s`) can instrument real apps in several languages with
annotations only, and that nochaos shows: services with exact counts,
a service map with the right edges, traces crossing the services, logs
correlated by trace_id and the Kubernetes infrastructure view (with a
collector managed by the Operator via the `OpenTelemetryCollector` CR).

## Preconditions

- Docker, kind, kubectl and helm (`mise exec helm@3 -- helm`).
- Account credentials read at run time from
  `results/preprod/accounts.json` (no secret in `qa/`); the API key
  lives in `$QA_SCRATCH/qa-k8sop.env` (0600, outside the repository).

## Test architecture

```
load (Job curl) --> frontend (Node/Express, inject-nodejs)
                      |--> inventory  (Python Flask + SQLite, inject-python)
                      |--> petclinic  (real Spring PetClinic, inject-java)
                      |--> aspnetapp  (Microsoft ASP.NET Core sample, inject-dotnet)
                      `--> pricing    (Go net/http, inject-go = eBPF sidecar)
OpenTelemetryCollector "node"    (DaemonSet: kubeletstats + k8sattributes)  --> nochaos
OpenTelemetryCollector "cluster" (Deployment: k8s_cluster)                  --> nochaos
apps --> nochaos directly (portal Instrumentation, OTLP/HTTP)
```

| File | What it is |
| --- | --- |
| `run.sh` | reproduces everything: key, snippet, kind, cert-manager, Operator, apps, collectors, load, verification, cleanup |
| `manifests/portal-snippet.txt` | portal snippet as the user copies it (with `<YOUR_API_KEY>`) |
| `manifests/10-instrumentation.yaml` | `Instrumentation` identical to the portal one |
| `manifests/20-apps.yaml` | the 5 apps with the `inject-*` annotations |
| `manifests/30-collector.yaml` | RBAC + 2 `OpenTelemetryCollector` |
| `manifests/40-load.yaml` | known load |
| `apps/` | code of our own apps (frontend, inventory, pricing) and the aspnetapp Dockerfile |
| `lib/verify.mjs` | check through the API + cropped screenshots; writes `results/result.json` |
| `lib/snippet.mjs`, `lib/extra-shots.mjs`, `lib/session.mjs` | portal snippet, extra screenshots, login with session cache |

## Steps

1. `node ../languages/lib/key.mjs up qa-k8sop`: creates the `qa-k8sop` environment and a key.
2. Captures the snippet from `/setup?method=k8s` (screenshot `results/00-portal-snippet.png`).
3. `kind create cluster --name qa-operator`; cert-manager v1.19.1; Operator
   (chart `open-telemetry/opentelemetry-operator` 0.129.0, app 0.162.0) with
   `manager.autoInstrumentation.go.enabled=true`.
4. Namespace `shop`: Secret `nochaos` (portal command, plus the
   `token` key for the collectors), the portal `Instrumentation`, collectors, apps.
5. Checks that the Operator injected the agents (`results/injected-pods.txt`):
   init containers `opentelemetry-auto-instrumentation-{nodejs,python,java,dotnet}`
   and the eBPF sidecar `opentelemetry-auto-instrumentation` in the Go pod.
6. Job `load`: **60 x GET /checkout** (the frontend calls the 4 backends) and
   **6 x GET /fail** (the frontend calls `petclinic /owners/1/pets/99999`, a
   nonexistent pet, which throws `NullPointerException` and answers 500).
7. `node lib/verify.mjs`: checks everything through the API (15 min window, with no data
   from earlier runs in the window) and takes the cropped screenshots.
8. Cleanup: deletes the cluster, revokes the key, deletes the environment.

## Input

| Request | Count | Response (from `results/load.txt`) |
| --- | --- | --- |
| `GET /checkout` | 60 | 60 x 200 |
| `GET /fail` | 6 | 6 x 500 |

Load started at 2026-11-05T22:07:31Z.

## Expected vs actual

| # | Check | Expected | Actual | Verdict |
| --- | --- | --- | --- | --- |
| 1 | APM frontend (Node, inject-nodejs) | 66 req, 6 errors | 66 req, 6 errors | PASS |
| 2 | APM inventory (Python Flask, inject-python) | 60 req, 0 errors | 60 req, 0 errors | PASS |
| 3 | APM petclinic (Java Spring PetClinic, inject-java) | 66 req, 6 errors | 66 req, 6 errors | PASS |
| 4 | APM aspnetapp (.NET, inject-dotnet) | 60 req | **50 req** (the first 10 of the burst did not arrive) | FAIL (see K8S-OP-03) |
| 5 | APM pricing (Go eBPF, inject-go) | 60 req | 60 req | PASS |
| 6 | `/checkout` trace crosses the 5 services | 5 services in one trace | `c3ea11e1...613e`: 40 spans, 5 services (frontend 9, petclinic 28, inventory 1, pricing 1, aspnetapp 1) | PASS |
| 7 | Frontend traces in search | 66 | 66 | PASS |
| 8 | Attributes `k8s.pod.name`, `k8s.namespace.name`, `k8s.deployment.name`, `k8s.node.name` | present | present | PASS |
| 9 | Service map frontend -> inventory | 60 calls, 0 errors | 60, 0 | PASS |
| 10 | Service map frontend -> petclinic | 66 calls, 6 errors | 66, 6 | PASS |
| 11 | Service map frontend -> pricing | 60 calls | 60 | PASS |
| 12 | Service map frontend -> aspnetapp | 60 calls | 50 paired + 10 as an external peer (consequence of item 4) | FAIL |
| 13 | petclinic error group (NPE) | 6 occurrences | **no new group** since ~21:37 in the tenant (only groups from 21:28) | FAIL (see K8S-OP-02) |
| 14 | frontend logs (pino) with trace_id/span_id | 66 lines, all with trace_id | 66, 66 with trace_id and span_id | PASS |
| 15 | inventory logs (logging) with trace_id | 60 | **59** (59 with trace_id) | PASSED WITH NOTES (1 line lost) |
| 16 | petclinic logs (Java agent) | exceptions with trace_id | 6 lines (the 6 NPEs) with trace_id and stacktrace | PASS |
| 17 | aspnetapp and pricing logs | — | 0 (the sample does not log per request; Go eBPF does not export logs) | N/A |
| 18 | K8s infra: cluster `qa-operator` listed | yes | yes | PASS |
| 19 | K8s infra: node Ready with CPU/memory | yes | Ready, 0.065 core, 2.55 GB of 32.8 GB | PASS |
| 20 | K8s infra: pods in the `shop` namespace | 5 apps + 2 collectors Running | 7 Running (+ Job load Succeeded); workloads 1/1 | PASS |
| 21 | K8s infra: CPU/memory per pod (kubeletstats) | > 0 | > 0 | PASS |

Full numbers: `results/result.json` and `results/verify.log`.

### Earlier runs (what had to be fixed to get here)

- **Run 1 (21:28):** the image `mcr.microsoft.com/dotnet/samples:aspnetapp`
  (latest) is .NET 11 RC on Alpine: the Operator .NET agent (1.17.0) does not load
  (`FileNotFoundException: OpenTelemetry.Api`) and the app **sends nothing**, with
  no error at all in the container log (only in `/tmp/otel-dotnet-auto-*.log`).
  I also used wrong PetClinic routes for this image (`/owners?lastName=`
  -> 405, `/oups` -> 404). See `results/round-2-aspnet-net11/`.
- **Run 2 (21:51):** with the annotation `otel-dotnet-auto-runtime: linux-musl-x64`
  the musl profiler was injected, but .NET 11 was still unsupported. Tag
  `aspnetapp-10.0` (chiseled, without libstdc++): "CLR profiler was not correctly
  loaded". Final fix: the same sample copied onto `aspnet:10.0` Debian
  (`apps/aspnetapp/Dockerfile`).
- **Run 3 (22:07):** the one in this table.

## Verdict

**PASSED WITH NOTES.** The Operator path works end to end for
Java, Python, Node.js and Go (eBPF, including on kernel 7.2) with exact
counts, a distributed trace across 5 services, a correct service map, logs with
trace_id and a complete Kubernetes view. Caveats: .NET lost the first 10
requests of the burst (and only worked after swapping the image), error groups
stopped being updated in the tenant during the test, and 1 Python log was lost.
Details and severities in [FINDINGS.md](FINDINGS.md).

## Evidence (cropped screenshots in `results/`)

| Screenshot | Proves |
| --- | --- |
| `00-portal-snippet.png` | the portal snippet used as the reference |
| `01-services.png` | the 5 service rows in APM (environment `qa-k8sop`) with a 9.1% error rate on frontend and petclinic |
| `02-service-map.png` | edges user -> frontend -> {inventory, petclinic, aspnetapp, pricing} and petclinic -> hsqldb |
| `03-trace-across-services.png` | waterfall of a `/checkout` with 40 spans and 5 services |
| `04-trace-error-petclinic.png` | `/fail` trace with the petclinic 500 (in place of the error group, which did not show up) |
| `05-infra-kubernetes.png` | cluster `qa-operator`: 1/1 node Ready, 20 pods Running, `shop` pods with CPU/memory |
| `06-trace-logs.png` | "Logs for this trace": the frontend and petclinic lines of the same trace_id |
| `injected-pods.txt` | init containers / sidecar injected by the Operator |
| `errors-pipeline.json` | error groups stuck at 21:28 (qa-k8sop) and 21:37 (qa-langs) |

## Who puts trace_id in the logs (on this Operator path)

| Language | Logs exported by default | trace_id/span_id |
| --- | --- | --- |
| Node.js (pino) | yes (the pino instrumentation sends over OTLP) | yes, 66/66 |
| Python (logging) | yes: the Operator sets `OTEL_LOGS_EXPORTER=otlp` and the logging handler comes enabled | yes, 59/59 received |
| Java (agent 2.x) | yes (Spring Boot logback) | yes, on the 6 exceptions |
| .NET (ILogger) | yes by default in the agent; the sample does not log per request | not measured |
| Go (eBPF) | no (eBPF does not capture logs) | does not apply |
