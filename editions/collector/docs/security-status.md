# Security status of the images

Trivy scan of every image the deployments run, counting HIGH and CRITICAL
vulnerabilities that have a fixed version upstream. Updated with each release
and by the weekly scan workflow.

Scanned on 2026-11-17 for 0.1.0.

| Image | Findings | Where | Notes |
|---|---|---|---|
| `ghcr.io/nochaosio/nochaos/otelcol-oma:0.1.0` | 0 | | govulncheck on the binary also reports none |
| `victoriametrics/victoria-metrics:v1.156.0` | 0 | | |
| `victoriametrics/victoria-logs:v1.54.0` | 0 | | |
| `victoriametrics/victoria-traces:v0.13.0` | 0 | | |
| `victoriametrics/vmalert:v1.156.0` | 0 | | |
| `grafana/grafana:13.3.1` | 20 | bundled datasource plugins (`stdlib`, `golang.org/x/net`, `grafana/tempo`) | Upstream; waiting for a Grafana release |
| `prom/alertmanager:v0.35.0` | 2 | `golang.org/x/net` in `alertmanager` and `amtool` | Upstream; Alertmanager is internal only |
| `apache/kafka:4.4.0` | 11 | Alpine packages (`musl`, `libexpat`, `brotli`), `lz4-java`, `snappy-java` | Upstream; Kafka is internal only |

The collector pins `golang.org/x/crypto` v0.59.0 in its
[manifest](../distributions/otelcol-oma/manifest.yaml) for GO-2026-5932, until
the upstream collector modules require it.

To reproduce:

```bash
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:0.70.0 \
  image --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed <image>
```
