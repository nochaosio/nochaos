# qa/world: what real SMB customers send

Small Docker stacks for the telemetry shapes the language matrix
(`qa/languages`), the framework stacks (`stacks/frameworks`) and the demos do
not cover: logs-only agents, Prometheus targets, queues, databases, LLM calls,
cron jobs, collector features and eBPF on an interpreted runtime. Each one
sends a **known** amount and checks the platform's API (and takes screenshots
of the screens) for **exact** numbers.

```sh
qa/world/account.sh up          # the admin of your installation (OOP_LOGIN/OOP_PASSWORD) -> results/world/account.txt
qa/world/run.sh                 # every scenario, one Docker stack at a time, one ingest key
qa/world/run.sh vector db-clients
qa/world/account.sh down        # revokes the campaign key
WORLD_SHOTS=/some/dir qa/world/run.sh llm-genai   # screenshots somewhere else (default results/world/shots)
```

Needs Docker.
Reports: `results/world/<scenario>/report.json`. Service names carry the
`RUN_ID`, so runs on the same account never mix.

| Scenario | What it is | Sends |
| --- | --- | --- |
| [fluent-bit](fluent-bit/) | Fluent Bit 4 tail + syslog -> `opentelemetry` output | 30 file lines (20/7/3 by level) + 10 RFC 5424 syslog |
| [vector](vector/) | Vector file + syslog, VRL builds OTLP/JSON, `http` sink | 40 JSON access logs + 12 syslog |
| [prometheus-scrape](prometheus-scrape/) | app `/metrics` + node_exporter -> collector `prometheus` receiver -> OTLP | counter, gauge, histogram, info metric with fixed values; host MemTotal and CPUs |
| [rabbitmq-propagation](rabbitmq-propagation/) | Python producer/consumer over RabbitMQ, trace context in headers | 20 orders, 4 declined |
| [collector-pipeline](collector-pipeline/) | tail sampling, attributes (delete/hash), redaction, retry queue through an outage | 30 traces (15 kept), 40 logs during a 30 s outage |
| [llm-genai](llm-genai/) | openai SDK + instrumentation-openai-v2 against a fake OpenAI server | 15 chat calls, exact tokens and cost |
| [db-clients](db-clients/) | psycopg + redis instrumentations, cache-aside | 13 requests: 5 Postgres, 16 Redis spans |
| [cron-heartbeats](cron-heartbeats/) | short-lived job containers with a heartbeat | 5 runs (1 fails) |
| [beyla-python](beyla-python/) | Beyla 3.40 eBPF on a stdlib Python app (no SDK) | 20 /work + 5 /error |

Latest results: [RESULTS.md](RESULTS.md).
