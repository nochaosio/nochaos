# Vector: logs-only pipeline (JSON file + syslog) as OTLP/JSON

Vector has no native OTLP log encoder for arbitrary events, so customers build
the OTLP/JSON request in VRL and post it with the `http` sink. This scenario
does exactly that.

| Part | What it does |
| --- | --- |
| `gen.py` | **40 JSON access-log lines** (status 200 x32 `info`, 404 x6 `warn`, 500 x2 `error`; routes `/api/cart` and `/api/checkout` 20 each) and **12 syslog messages** (facility daemon; severity info x8, warning x3, err x1; host `db-host`, app `postgres`) |
| `vector.yaml` | Vector 0.49: `file` + `syslog` (udp) sources; two `remap` transforms building `resourceLogs` (service.name `tw-vec-<run>-app` / `-syslog`, `host.name`, severity text and number, `http.route` and int `http.response.status_code`); `http` sink to `/v1/logs`, `batch.max_events: 1` (one valid OTLP document per request) |

## Expected (exact)

| Check | Expected |
| --- | --- |
| app lines | 40, requests 0..39 each once |
| app severity_text | INFO 32, WARN 6, ERROR 2 |
| `http.response.status_code` | 200: 32, 404: 6, 500: 2 |
| `http.route` | 20 / 20 |
| syslog messages | 12; severity INFO 8, WARNING 3, ERR 1; `host.name=db-host` on the resource, `syslog.appname=postgres` |

Run: `qa/world/run.sh vector` (about 30 s).
