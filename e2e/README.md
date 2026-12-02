# e2e

End-to-end tests of the nochaos community edition. Each test **sends real
telemetry** (OTLP traces, metrics and logs, NDJSON events, browser RUM) to a
running installation, checks that every screen and API reports exactly what
was sent, and opens the portal in a real Chromium to catch broken pages,
JavaScript errors and failed calls.

They run against any installation: `make dev` (the default,
`http://localhost:18080`), the Helm chart on kind, or your own.

## Run

```sh
cd e2e
make -C .. dev                                   # or any running installation
echo 'OOP_LOGIN=alice' >> .env.local             # the admin to sign in as
echo 'OOP_PASSWORD=alice-password-123' >> .env.local

./run.sh                     # every suite, in order (exit code = suites failed)
./run.sh apm logs            # some suites
./run.sh --list              # what exists
qa/features/run.sh           # one desk test per feature and sub-feature
qa/scenarios/run.sh          # several scenarios per menu item, like a manual tester
```

On a fresh installation `OOP_SETUP=1` makes the first run: with
`OOP_LOGIN=admin` it signs in as admin / admin and changes the password to
`OOP_PASSWORD`, as the portal asks (with `DEFAULT_ADMIN=false`, it creates
the organization with that admin through the first-run screen's call). Every variable, with its default, is in
[`config.env`](config.env); `.env.local` (gitignored) and the environment
override it.

## What is here

| Folder | What it tests |
|---|---|
| `suites/` | One suite per area: ingestion, APM, logs, metrics, events, SLOs, infrastructure, members, settings, frontend, schema, dashboards, MCP, flow, UI, and every "Get started" method in `onboarding/` |
| `qa/features/` | One desk test per feature and sub-feature of the menu |
| `qa/scenarios/` | Several scenarios per menu item, each in its own process with its own data |
| `qa/world/` | Customer-shaped stacks: Fluent Bit, Vector, Prometheus, RabbitMQ, tail sampling, GenAI, cron heartbeats, Beyla |
| `qa/languages/` | Ten languages instrumented the way a customer would |
| `qa/rum/`, `qa/llm/`, `qa/correlation/`, `qa/synthetics/`, `qa/k8s-operator/` | Browser monitoring, AI costs, logs-traces-metrics correlation, synthetic probes, the OpenTelemetry Operator on kind |
| `demos/` | Four open-source demo systems sending realistic traffic |

Reports, logs and screenshots go to `results/` (never committed): each test
writes `report.json` with every check and its detail.

## Requirements

- Node.js 22+ (`npm install` runs the first time)
- Chromium (`CHROME=/usr/bin/chromium`)
- Docker for the methods that run real agents; `kind`, `kubectl` and `helm`
  for the Kubernetes methods

## Writing a test

A test signs in with `signIn()` from `lib/oop.mjs`, creates its own API key
with `apiKey()` (revoked at the end), sends data whose names carry the run id
(`CFG.runId`) so runs never count each other's data, and checks exact
numbers. See `suites/slo/test.mjs` for a short example.
