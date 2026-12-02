# Prometheus scrape: /metrics targets through the collector's prometheus receiver

The SMB that "already has Prometheus": an app exposing `/metrics` and a
node_exporter, scraped by otelcol-contrib's `prometheus` receiver (copy of
their `scrape_configs`) and exported as OTLP/HTTP. No code change in the app.

| Part | What it does |
| --- | --- |
| `app.py` | static `/metrics` on :9110: `shop_orders_total{status=paid} 42`, `{status=failed} 3`, gauge `shop_queue_depth 7`, histogram `shop_checkout_seconds` (buckets 0.1:2, 0.5:6, 1:9, +Inf:10; sum 4.5; count 10), `shop_build_info{version="3.2.1",commit="abc123"} 1` |
| node-exporter | v1.9.1 with the host rootfs; `metric_relabel_configs` keeps 6 `node_*` names only |
| `collector.yaml` | otelcol-contrib 0.139, two jobs (`tw-prom-<run>-app`, `-node`), 10 s interval, `otlphttp` with the key header |

## Expected (exact, PromQL through the platform)

| Check | Expected |
| --- | --- |
| `shop_orders_total` | name unchanged (no `_total_total`), paid 42, failed 3 |
| `shop_queue_depth` | 7 |
| histogram | count 10, sum 4.5, buckets 2/6/9/10, `histogram_quantile(0.5)` = 0.4 |
| `shop_build_info` | labels `version`, `commit` kept |
| `up` | 1 for the app job (job name becomes `service_name`) |
| `node_memory_MemTotal_bytes` | equals the host's `/proc/meminfo` MemTotal x 1024 |
| `node_cpu_seconds_total` | one `cpu` label value per host CPU (`nproc`) |
| relabel keep-list | no other `node_*` series stored |

Run: `qa/world/run.sh prometheus-scrape` (about 2 min).
