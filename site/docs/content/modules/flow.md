---
title: "Telemetry flow"
description: "A shared lab, proxied at /flow-lab/, to capture a slice of a synthetic telemetry stream and run Flink SQL on it."
order: 10
---

The user opens a lab inside the portal: capture a slice of a live stream, run Flink SQL on it and watch the output change.
The lab is one shared instance fed by synthetic services. It does not read the account's own telemetry.

## At a glance

| | |
|---|---|
| Module id and flag | `flow`, `module.flow`, off by default (an account gets it through a targeting rule on its `optin` list) |
| Menu | Explore: Telemetry flow (`/flow`) |
| Portal | `apps/portal/src/pages/Embedded.jsx` (`FlowPage`), `apps/portal/src/lib/flow.js`, `apps/portal/src/lib/flowTheme.js` |
| API | No `/api` route. One proxied prefix: `/flow-lab/` |
| Backend code | `apps/services/internal/api/telemetry_proxy.go` (`proxyFlow`), `apps/flow` (the lab: Java in `apps/flow/src/main/java/io/nochaos/flow`, UI in `apps/flow/public`) |
| Processes | `apps/services/cmd/api` (proxy). The lab's own pods: `flow-lab`, `flow-engine`, `flow-kafka`, `flow-generator`, `flow-gateway` (managed-service layout; locally the services of `apps/flow/compose.yaml`) |
| Background jobs | none |
| Stream jobs (Flink) | none on the platform session cluster. The lab runs its own Flink MiniCluster (docs/flow.md) |
| Storage | No PostgreSQL table. The lab's own single-broker Kafka, data in an `emptyDir` |
| Open-source tools | Kafka, Flink, nginx |
| Needs modules | none |
| Tests | 4 unit test files on the platform side, 11 JUnit classes and 19 scripts in `apps/flow`, e2e suite `e2e/suites/flow` |

## Write path

```mermaid
flowchart LR
  gen["flow-generator: synthetic OTLP"] --> lab["flow-lab: OTLP ingest"]
  lab --> kafka["flow-kafka (own broker)"]
  kafka --> engine["flow-engine: Flink MiniCluster"]
```

- The data is synthetic. `flow-generator` sends OTLP from 20 fake services to the lab (`docs/flow.md`; locally the `telemetrygen` service of `apps/flow/compose.yaml`).
- The lab keeps it in its own Kafka (the `kafka` service of `apps/flow/compose.yaml`; in the managed service, the namespace `oop-flow`). Retention comes from `FLOW_RETENTION_MS` and `FLOW_RETENTION_BYTES` (`apps/flow/src/main/java/io/nochaos/flow/Broker.java`; the managed service sets 6 hours or 256 MiB per partition).
- Nothing comes from the platform topics. The lab has its own Kafka and no access to the platform's PostgreSQL, Redis or secrets.
- The internals of the lab (`apps/flow/src/main/java/io/nochaos/flow`) were not read in detail: not verified beyond file names and `apps/flow/README.md`.

## Read path

```mermaid
flowchart LR
  page["/flow FlowPage"] --> health["GET /flow-lab/api/health"]
  health --> gate["module gate: flow"]
  gate --> proxy["proxyFlow"]
  proxy --> gw["flow-gateway (FLOW_URL)"]
  gw --> lab["flow-lab"]
  lab --> engine["flow-engine"]
  page --> frame["iframe /flow-lab/canvas"]
  frame --> gate
```

- `FlowPage` in `apps/portal/src/pages/Embedded.jsx` first asks `/flow-lab/api/health`. `flowUnavailable` in `apps/portal/src/lib/flow.js` turns the status into a message: 404 "not turned on", 502, 503 or 504 "starting or unavailable" with a retry button.
- When healthy, the page frames `/flow-lab/canvas`, or `/flow-lab/?view=panels` for the tabbed view.
- `proxyFlow` (`telemetry_proxy.go`) removes the `/flow-lab` prefix and forwards to `FLOW_URL`. It drops `Cookie`, `Authorization`, `Origin` and `Referer`, so nothing of the portal session reaches the lab.
- The response always gets `frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN` and `nosniff`.
- `FLOW_URL` is read in `apps/services/cmd/api/main.go`. In `make dev` it defaults to `http://host.docker.internal:18787` (`dev/compose.yaml`); the lab is started apart, with Compose in `apps/flow`.

## Data

- The platform stores nothing for this module.
- The lab has no accounts. Every user with the flag on sees the same continuous session and the same captures (docs/flow.md, "Limits").
- The lab's Kafka data is in an `emptyDir`; it is lost when the pod is replaced.

## When something is down

- Flag off: `/flow-lab/` answers 404 (module gate in `apps/services/internal/api/auth_modules.go`).
- `FLOW_URL` empty: 503 "telemetry flow is not configured (FLOW_URL)".
- Lab unreachable: 502 "telemetry flow is not reachable yet" (proxy `ErrorHandler`). Tested in `flow_proxy_test.go` (`TestFlowProxyLabDown`).
- The portal shows a message and a retry button instead of an error inside the frame. docs/maturity.md reports a 30 second wait before that message appears.
- The platform's own Kafka and Flink do not matter here: the lab does not use them.

## Maturity

Score: 1 of 5 (Telemetry flow).

What works: docs/maturity.md lists no working evidence. In code, the proxy, the flag gate and the manifests have tests.
What is left:
- The lab is a separate app; the page waits 30 s before saying it is unavailable.
- It shows synthetic data, not the account's telemetry (seen in code: page subtitle, docs/flow.md).
- One shared instance without accounts or tenant isolation (docs/flow.md).
- Nothing runs for it in `make dev`; the lab must be started by hand (seen in `dev/modules.json`).
- `docs/flow.md` still places the menu entry in the home section and names an external test repository; `apps/portal/src/lib/nav.js` has it in Explore and the suite is `e2e/suites/flow` (seen in code).
- `docs/modules.md` says flow has no end-to-end suite yet, which no longer matches (seen in code).

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: `proxyFlow` is a method of `api.Server` registered in `telemetry_routes.go`; the path `/flow-lab/` is hard-coded in `auth_modules.go`; the manifest declares no route for it; `FlowPage` shares `EmbedPage` in `Embedded.jsx` with the Grafana and Jaeger frames.

## Decisions worth knowing

- The lab is one shared instance, not a tenant component, so the proxy strips the whole session instead of passing a user header as it does for Grafana (`telemetry_proxy.go`).
- A missing `Origin` is a same-origin call for the lab's CSRF check, which is why the proxy can drop it (`telemetry_proxy.go`).
- The platform code never imports `apps/flow`; it only knows `FLOW_URL` (`flow_infra_test.go`, `TestPlatformDoesNotImportFlowLab`).
- The flag fails closed: no flag or flagd down means off (`docs/flow.md`, `apps/services/internal/features/features.go`).
- The lab runs at PriorityClass `oop-flow-lab` (value -100, never preempts), so it is evicted before platform pods (`docs/flow.md`; managed-service layout).
