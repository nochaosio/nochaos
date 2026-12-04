# Telemetry Flow (module `flow`)

Telemetry Flow is a telemetry debugger: pick a slice of the stream (any of env, `service.name`, resource attributes as `key=value` pairs and a condition over columns and attributes) as a frozen capture or a continuous Flink job, run Flink SQL on it and watch the output change, with every output row traceable to the events behind it. In the platform it is the optional module **flow**, behind a feature flag, in the main menu as **Telemetry flow**, under Overview and Alerts (`/flow`).

The code lives in [`apps/flow`](../apps/flow) (copied from the telemetry-flow lab, commit `3a65b3a`); its own docs are `apps/flow/README.md`, `STREAMING.md` and `VALIDATION.md`.

## What runs where

The lab runs apart from the platform. In the managed service it has its own namespace **`oop-flow`**; those manifests moved out of this repository with the rest of the cluster topology, and the Helm charts (nochaos-helm-charts) do not include the lab (`modules.flow: false`). Locally it runs from `apps/flow` with its own Compose file. The managed-service layout:

| Pod | Image | Role | Requests / limits |
| --- | --- | --- | --- |
| `flow-kafka` (StatefulSet, 1) | `apache/kafka:4.3.1` | its own single-broker KRaft Kafka, data in an `emptyDir` (3 GiB cap) | 384Mi, 100m / 768Mi, 1 CPU |
| `flow-lab` | `oop/flow` (`FLOW_ROLE=api`) | UI, OTLP ingest, API; sends computation to the engine | 256Mi, 100m / 768Mi, 1 CPU |
| `flow-engine` | `oop/flow` (`FLOW_ROLE=engine`) | Flink 2.2 MiniCluster: captures, batch SQL, the continuous job | 1Gi, 250m / 1536Mi, 2 CPU |
| `flow-generator` | `oop/flow-generator` | synthetic OTLP from 20 fake services, so there is always data | 32Mi, 20m / 128Mi |
| `flow-gateway` | `nginx:1.31-alpine` | the only entry, 256 KiB body cap | 16Mi, 10m / 64Mi |

Independence guarantees. In this repository Go tests (`apps/services/internal/api/flow_infra_test.go`) check that no platform code imports the lab, that the edge sends `/flow-lab/` to the API and that the flag is off by default; the namespace limits below belong to the managed-service layout:

- **Nothing shared.** No platform Kafka, Postgres, Redis or Secret; the platform code never imports `apps/flow` (the API only knows `FLOW_URL`).
- **Network.** `default-deny` for ingress and egress; pods talk to their own namespace and to DNS; the gateway accepts only the `api` pods of `oop-platform` on port 8080.
- **Capacity.** `ResourceQuota` `flow` (requests 1.5 CPU / 3 GiB, limits 6 CPU / 5 GiB, 10 pods, no PVC, no LoadBalancer/NodePort) and a `LimitRange` with defaults and a 2 GiB per-container ceiling.
- **Priority.** PriorityClass `oop-flow-lab` (value -100, `preemptionPolicy: Never`): the platform runs at the default priority 0, so the lab is evicted first under pressure and never preempts platform pods.
- **Retention.** The lab's topic keeps 6 h or 256 MiB per partition (`FLOW_RETENTION_MS`, `FLOW_RETENTION_BYTES`).

## How it is wired

- **Flag.** `module.flow` in `infra/flags/modules.flagd.json`. It fails closed like `mcp`: no flag or flagd down means off. `defaultVariant` is `off`, with no targeting. To turn it on for an account, add a targeting rule on the account's `optin` list, the same rule as `module.mcp`:

  ```json
  "targeting": {"if": [{"in": ["flow", {"var": "optin"}]}, "on", "off"]}
  ```

  To turn it on for everyone, set `"defaultVariant": "on"`. flagd reloads the file within seconds of a change; the API caches flags per tenant for a minute. `make dev` turns it on when `flow` is in the module list.
- **Route.** The API serves `/flow-lab/` with the portal session (`internal/api/telemetry_proxy.go`, `proxyFlow`); the module route list (`internal/api/auth_modules.go`) answers 404 while the flag is off. The `/flow-lab` prefix is removed and the request goes to `FLOW_URL`. Cookies, `Authorization`, `Origin` and `Referer` never reach the lab, and the response may only be framed by the portal (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`, whatever the lab sends). Temporary accounts may use the module.
- **Portal.** `apps/portal/src/lib/features.js` (`flow: ['/flow']`, off by default), `nav.js` (main menu, home section), `pages/Embedded.jsx` (`FlowPage`): it asks `/flow-lab/api/health` first and shows "starting or unavailable" with a retry button instead of an error inside the frame; then an iframe on `/flow-lab/canvas`, with a switch to the tabbed view (`?view=panels`).
- **Lab.** The front-end resolves every asset and API call relative to its own path, so the same build serves at its root (`http://127.0.0.1:18787/`) and behind the `/flow-lab/` prefix. On screens up to 760 px the three boards stack vertically at full size.

## Configuration

| Where | Variable | Value |
| --- | --- | --- |
| `make dev` (`dev/compose.yaml`) | `FLOW_URL` | `http://host.docker.internal:18787` by default (`OOP_DEV_FLOW_URL` overrides); start the lab with `docker compose up -d --build` in `apps/flow` |
| Managed-service cluster | `FLOW_URL` | `http://flow-gateway.oop-flow.svc:8080` |

## CI/CD

`delivery.yml` detects changes under `apps/flow/` and runs `test-flow`: the engine's JUnit tests (Maven), a static check of the UI strings (`tests/ui-static.test.mjs`) and the fast HTTP tests (`npm run test:fast`) against one standalone lab container built from the Dockerfile. The tests that need the whole compose stack or run for minutes (continuous jobs over Kafka, recovery, isolation, protection, throughput, scaling, high-volume, sustained, browser) stay manual, see `apps/flow/README.md`. On `main`, the images `oop/flow` and `oop/flow-generator` are built like the others (`scripts/registry-images.sh`, content-hash tags).

End-to-end checks: `e2e/suites/flow` (login, menu entry, canvas, capture, SQL, panels, phone width, flag-off 404).

## Removing the module

1. **Hide it:** set `module.flow` to `off` for everyone (drop any targeting). The menu entry disappears and `/flow-lab/` answers 404; nothing else changes.
2. **Stop the lab (optional):** stop its containers (`docker compose down` in `apps/flow`) or, in a cluster, delete its namespace. With the lab gone and the flag on, the module answers 502 "not reachable"; with the flag off, 404.
3. **Fully remove:** also drop `FLOW_URL` from the API environment (`dev/compose.yaml`), the `flow` images from `delivery.yml` and `scripts/registry-images.sh`, and `apps/flow`. No platform component reads anything else from the lab.

## Limits

The lab is a single instance without accounts: every user with the flag on sees the same continuous session and the same captures, over synthetic data from the generator, not the account's telemetry. It reads the lab's own Kafka, not the platform topics. That fits a debugging module under evaluation; multi-user operation, tenant isolation and reading the platform topics are future work described in `apps/flow/STREAMING.md`.
