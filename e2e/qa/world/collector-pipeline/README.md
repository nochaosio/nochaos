# Collector pipeline: tail sampling, attribute hygiene, redaction, retry through an outage

The collector features SMB customers turn on to cut cost and keep personal
data out: tail sampling, `attributes` (delete/hash), `redaction`, and the
exporter's retry + sending queue while the backend is unreachable. The
exporter goes through an nginx proxy in front of the ingest endpoint, which
the runner stops and starts to simulate an outage.

| Part | What it does |
| --- | --- |
| `gen.py traces` | 30 one-span traces (OTLP/JSON to the local collector): orders 0-9 ERROR, 10-14 OK with `sample.keep=true`, 15-29 OK; every span has `user.email`, `http.request.header.authorization: Bearer sk_live_secret`, `payment.card: 4111111111111111` |
| `gen.py logs` | 40 log records sent **while the proxy is stopped** (30 s outage, then the proxy starts again) |
| `collector.yaml` | otelcol-contrib 0.139: `tail_sampling` (status ERROR or `sample.keep=true`, 5 s decision wait), `attributes` (delete the header, hash the e-mail), `redaction` (block `4[0-9]{12}(?:[0-9]{3})?`), `otlphttp` with `retry_on_failure` (up to 600 s) and `sending_queue` |

## Expected (exact)

| Check | Expected |
| --- | --- |
| traces kept | 15 of 30: 10 errors + 5 flagged, exactly orders 0..14 |
| Authorization attribute | absent on every span |
| `user.email` | SHA-256 hex of the address (no `@` stored) |
| `payment.card` | `****` |
| `sk_live_secret` in the account's logs | 0 hits |
| logs sent during the outage | 40 of 40 after the endpoint is back, records 0..39 once (no loss, no duplicate) |

Run: `qa/world/run.sh collector-pipeline` (about 2 min).
