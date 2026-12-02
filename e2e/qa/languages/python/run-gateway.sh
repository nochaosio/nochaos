#!/usr/bin/env bash
# Python (auto) -> OpenTelemetry Collector gateway -> nochaos.
# The app does not know the key: it exports plain OTLP/HTTP to ql-gateway:4318.
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
COLLECTOR_IMAGE="${COLLECTOR_IMAGE:-otel/opentelemetry-collector-contrib:0.139.0}"
infra_up
build qa-langs/python-auto auto
docker rm -f ql-gateway >/dev/null 2>&1 || true
docker run -d --name ql-gateway --network "$NET" -e OOP_TOKEN="$OOP_TOKEN" -e OOP_INGEST="$OOP_INGEST" \
  -v "$PWD/collector-gateway/gateway.yaml:/etc/otelcol/gateway.yaml:ro" "$COLLECTOR_IMAGE" --config=/etc/otelcol/gateway.yaml >/dev/null
sleep 3
# No OTEL_EXPORTER_OTLP_HEADERS and with the gateway endpoint (ENV_EXTRA comes later and overrides).
ENV_EXTRA=$'OTEL_EXPORTER_OTLP_ENDPOINT=http://ql-gateway:4318\nOTEL_EXPORTER_OTLP_HEADERS=' \
  run_case python collector-gateway qa-langs/python-auto
docker logs ql-gateway > "$QA_LANGS/python/results/collector-gateway/collector.log" 2>&1
sed -i "s/$OOP_TOKEN/<OOP_TOKEN>/g" "$QA_LANGS/python/results/collector-gateway/collector.log"
docker rm -f ql-gateway >/dev/null
