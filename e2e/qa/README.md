# qa/: desk tests per feature

Desk tests and automated tests of **every feature and subfeature** of
nochaos, with instrumentation in 10 languages, the operator
on kind, RUM apps one by one and
correlation between logs, traces and metrics.

Each test folder has:

```
<folder>/
  README.md     desk test: goal, preconditions, steps, input,
                expected result, actual result, verdict, evidence
  test.mjs | run.sh   what runs the test (when automated)
  results/      CROPPED screenshots (only the element that proves the result,
                via qa/lib/shot.mjs) + result.json / summarized outputs
```

## Tracks

| Folder | What it covers |
| --- | --- |
| [`scenarios/`](scenarios/) | 126 individual scenarios across 35 menu items, each in its own process, driving the screen like a manual tester; its own catalog |
| [`features/`](features/) | one folder per menu feature and subfeature, desk test + run |
| [`synthetics/`](synthetics/) | synthetic probes, against your installation and in a local lab |
| [`llm/`](llm/) | AI observability: cost, tokens and runs from GenAI spans |
| [`languages/`](languages/) | the 10 languages sending data: auto-instrumentation and manual |
| [`world/`](world/) | customer-shaped stacks: Fluent Bit, Vector, Prometheus scrape, RabbitMQ, collector pipeline, LLM app, Postgres/Redis, cron + heartbeats, Beyla on Python |
| [`k8s-operator/`](k8s-operator/) | kind + OpenTelemetry Operator injecting agents into real apps |
| [`rum/`](rum/) | RUM test apps one by one: Web Vitals and Sessions |
| [`correlation/`](correlation/) | navigate between logs, traces and metrics by trace_id |

## Conventions

- Screenshots: `import { crop } from '../lib/shot.mjs'` (adjust the path), never the
  whole page. One screenshot per test claim.
- Accounts: credentials in `../.env.local` and `../results/preprod/accounts.json`
  (never copy passwords or keys into `qa/`).
- Each run has a `RUN_ID` in service/metric/log names so data does not
  mix between runs.
- Everything a test creates (keys, rules, environments) is deleted at the end.
- Verdict per test: PASS, FAIL, PASSED WITH NOTES, BLOCKED.
