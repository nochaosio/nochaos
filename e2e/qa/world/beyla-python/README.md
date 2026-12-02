# eBPF zero-code: Beyla on an uninstrumented Python app

The customer who cannot touch the code: a Python service (stdlib
`http.server`, no OpenTelemetry package at all) observed from outside by
Grafana Beyla 3.40 (eBPF; Beyla 2.x does not run on kernel 7.2) sharing its
PID namespace, exporting OTLP/HTTP straight to nochaos. The Go variant
lives in `qa/languages/go` (ebpf-beyla); this one covers an interpreted runtime.

| Part | What it does |
| --- | --- |
| `app.py` (role api, :8080) | `GET /work` calls `inventory:8081/stock` and answers 200; `GET /error` answers 500 |
| `app.py` (role inventory, :8081) | answers 200 (not observed: Beyla watches port 8080) |
| beyla | `BEYLA_OPEN_PORT=8080`, application metrics every 5 s |
| client | curl: 20 `GET /work` + 5 `GET /error` |

## Expected (exact)

| Check | Expected |
| --- | --- |
| RED | 25 requests, 5 errors |
| traces | 20 `GET /work` + 5 `GET /error`; a `/work` trace has a SERVER span and a CLIENT call to inventory |
| error filter | 5 |
| `http_server_request_duration_seconds_count` | status 200: 20, 500: 5 |
| `http_client_request_duration_seconds_count` | 20 |

Run: `qa/world/run.sh beyla-python` (about 2 min). Needs a privileged container.
