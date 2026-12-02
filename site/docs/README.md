# nochaos documentation

nochaos is an observability platform for small and medium companies:
traces, metrics, logs, events, browser sessions, synthetic probes and AI calls
in one account, built on OpenTelemetry.

This folder (`site/docs` in `nochaos`) is the product documentation: how to
send data and use every screen. How the platform is built and how to
contribute is in [`docs/`](../../docs/README.md).

## Product documentation

Written for customers. Source files under [`content/`](content/); how to write
and publish them: [site-authoring-and-delivery.md](site-authoring-and-delivery.md).

**Start**

| Page | |
|---|---|
| [Quickstart](content/start/quickstart.md) | From sign-up to the first traces |
| [Concepts](content/start/concepts.md) | Accounts, environments, API keys, members and signals |

**Send data**

| Page | |
|---|---|
| [Ingestion endpoints](content/send-data/endpoints.md) | OTLP over HTTP and gRPC, events, authentication |
| [OpenTelemetry SDKs](content/send-data/opentelemetry-sdk.md) | Instrumenting a service in each language |
| [OpenTelemetry Collector](content/send-data/collector.md) | Sending through your own Collector, batch sizing |
| [Kubernetes](content/send-data/kubernetes.md) | Cluster metrics, logs and the OpenTelemetry Operator |
| [Hosts and VMs](content/send-data/hosts.md) | Host metrics with the Collector |
| [Events](content/send-data/events.md) | Business events as JSON or NDJSON |
| [Browser (RUM)](content/send-data/browser.md) | The browser SDK: vitals, sessions, errors, privacy |
| [Heartbeats](content/send-data/heartbeats.md) | Watching cron jobs and consumers that go silent |

**Explore**

| Page | |
|---|---|
| [APM and services](content/explore/apm.md) | RED metrics per service and endpoint |
| [Traces](content/explore/traces.md) | Search and the waterfall |
| [Logs, traces and metrics together](content/explore/correlation.md) | Jumping between signals |
| [Service map](content/explore/service-map.md) | Dependencies, edges and databases |
| [Deployments](content/explore/deployments.md) | Each new version and its verdict |
| [Failure patterns](content/explore/failure-patterns.md) | Retry storms, circuit breakers, cascades |
| [SLOs](content/explore/slos.md) | Objectives, error budgets, burn rates |
| [Logs and log patterns](content/explore/logs.md) | The log explorer and pattern detection |
| [Metrics and dashboards](content/explore/metrics.md) | The metrics explorer and dashboards |
| [Events](content/explore/events.md) | The event explorer and the SQL console |
| [Infrastructure](content/explore/infrastructure.md) | Hosts and Kubernetes |
| [Frontend](content/explore/frontend.md) | Web vitals, sessions and replay |
| [Schema changes](content/explore/schema-changes.md) | Attribute changes and semantic convention renames |
| [Alerts](content/explore/alerts.md) | Rule kinds, states, muting |
| [Notifications](content/explore/notifications.md) | E-mail, Slack, Discord and webhook channels |
| [Synthetics](content/explore/synthetics.md) | Probes and modules |
| [AI observability (LLM)](content/explore/ai.md) | Cost, tokens, prices, budget and agent runs |
| [AI clients (MCP)](content/explore/mcp.md) | Asking about telemetry from an AI client |

**Account**

| Page | |
|---|---|
| [Retention](content/account/retention.md) | How long each kind of data is kept |
| [Members and roles](content/account/members-and-roles.md) | Invitations and permissions |
| [Environments and API keys](content/account/environments-and-keys.md) | Environments, keys and revocation |
| [Data privacy](content/account/data-privacy.md) | Masking, hashing, dropping and erasing data (LGPD) |
| [Security and isolation](content/account/security.md) | How accounts are kept apart |

**Reference**

| Page | |
|---|---|
| [How it works](content/reference/architecture.md) | The path of a request, from your app to your account's storage |
| [Ingestion responses](content/reference/ingestion-responses.md) | Every status code the endpoints return |
| [Troubleshooting](content/reference/troubleshooting.md) | When data does not show up |
| [Glossary](content/reference/glossary.md) | Terms used across the product |

The [blog](content/blog/index.md) announces features as they ship.

## For contributors

| Document | |
|---|---|
| [Running nochaos](https://github.com/nochaosio/nochaos/blob/main/docs/running.md) | Docker Compose, kind, and the tests |
| [Repositories](https://github.com/nochaosio/nochaos/blob/main/docs/repositories.md) | What each repository is for |
| [Architecture](https://github.com/nochaosio/nochaos/blob/main/docs/architecture.md) | Components and data flow |
| [Plugins and the SDK](https://github.com/nochaosio/nochaos/blob/main/docs/plugins.md) | Change a plugin or the plugin contract |
| [Flink jobs](https://github.com/nochaosio/nochaos/blob/main/docs/flink-jobs.md) | Change a stream job |
| [Versioning and releases](https://github.com/nochaosio/nochaos/blob/main/docs/versioning.md) | What has a version, how a release is cut |
| [Upgrading](https://github.com/nochaosio/nochaos/blob/main/docs/upgrading.md) | Upgrade nochaos and its tools |
| [End-to-end tests](https://github.com/nochaosio/nochaos/blob/main/e2e/README.md) | Suites, feature desk tests and scenarios |
| [Contributing](https://github.com/nochaosio/nochaos/blob/main/CONTRIBUTING.md) | Pull requests and conventions |
| [Security policy](https://github.com/nochaosio/nochaos/blob/main/SECURITY.md) | How to report a vulnerability |

## Contributing to the product documentation

```bash
npm ci
npm run dev        # build, serve dist/ on http://localhost:4000, rebuild on change
npm test           # build + fail on broken internal links and anchors
```

Writing rules, Markdown extras, screenshots and how the site is published:
[site-authoring-and-delivery.md](site-authoring-and-delivery.md).
