#!/usr/bin/env bash
# End-to-end check of a running nochaos: sends traces, logs and metrics
# with telemetrygen and reads them back through Grafana's datasources.
#
#   PROFILE=intermediate OTLP_ENDPOINT=127.0.0.1:4317 GRAFANA_URL=http://127.0.0.1:3000 \
#   GRAFANA_PASSWORD=admin scripts/smoke-test.sh
set -euo pipefail

PROFILE=${PROFILE:-basic}
OTLP_ENDPOINT=${OTLP_ENDPOINT:-127.0.0.1:4317}
GRAFANA_URL=${GRAFANA_URL:-http://127.0.0.1:3000}
GRAFANA_USER=${GRAFANA_USER:-admin}
GRAFANA_PASSWORD=${GRAFANA_PASSWORD:-admin}
API_KEY=${API_KEY:-oma_demo000000000000000000000000000000000000000}
TELEMETRYGEN=${TELEMETRYGEN:-ghcr.io/open-telemetry/opentelemetry-collector-contrib/telemetrygen:v0.165.0}
TIMEOUT=${TIMEOUT:-180}

SERVICE="smoke-$(date +%s)"
TRACES=10
failures=0

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*"; }
pass() { log "PASS $*"; }
fail() { log "FAIL $*"; failures=$((failures + 1)); }

telemetrygen() {
  local args=(--otlp-insecure --otlp-endpoint "$OTLP_ENDPOINT" --service "$SERVICE")
  if [[ $PROFILE != basic && ${1:-} != --no-key ]]; then
    args+=(--otlp-header "Authorization=\"Bearer $API_KEY\"")
  fi
  [[ ${1:-} == --no-key ]] && shift
  local signal=$1
  shift
  docker run --rm --network host "$TELEMETRYGEN" "$signal" "${args[@]}" "$@" 2>&1
}

grafana() {
  curl -fsS -u "$GRAFANA_USER:$GRAFANA_PASSWORD" "$GRAFANA_URL$1" "${@:2}"
}

promql() {
  grafana /api/datasources/proxy/uid/victoriametrics/api/v1/query --get --data-urlencode "query=$1" |
    jq -r '.data.result[0].value[1] // empty'
}

logsql() {
  grafana /api/datasources/proxy/uid/victorialogs/select/logsql/query --get \
    --data-urlencode "query=$1" --data-urlencode limit=1
}

# eventually CHECK_NAME COMMAND...: retries COMMAND until it succeeds.
eventually() {
  local name=$1 deadline=$((SECONDS + TIMEOUT))
  shift
  until "$@" >/dev/null 2>&1; do
    if ((SECONDS > deadline)); then
      fail "$name"
      return 0
    fi
    sleep 5
  done
  pass "$name"
}

has_trace_service() {
  grafana /api/datasources/proxy/uid/victoriatraces/api/services | jq -e --arg s "$SERVICE" '.data | index($s)'
}

has_redacted_log() {
  local logs
  logs=$(logsql "service.name:\"$SERVICE\"")
  grep -q '\[REDACTED:credit_card\]' <<<"$logs"
}

has_metric() {
  [[ -n $(promql "$1") ]]
}

cost_matches() {
  # telemetrygen writes a client and a server span per trace; each costs
  # 1000 input and 200 output tokens of gpt-4o-mini, $0.00027.
  local got
  got=$(promql "sum(gen_ai_client_cost_total{service_name=\"$SERVICE\"})")
  awk -v got="${got:-0}" -v want="$(awk -v n=$TRACES 'BEGIN { print n * 2 * 0.00027 }')" \
    'BEGIN { exit !(got > want - 1e-9 && got < want + 1e-9) }'
}

datasources_healthy() {
  local uid
  for uid in victoriametrics victorialogs victoriatraces; do
    grafana "/api/datasources/uid/$uid/health" | jq -e '.status == "OK"' >/dev/null || return 1
  done
}

log "Profile $PROFILE, service $SERVICE"

eventually "Grafana datasources are healthy" datasources_healthy

if [[ $PROFILE != basic ]]; then
  unauthenticated=$(telemetrygen --no-key traces --traces 1)
  if grep -q Unauthenticated <<<"$unauthenticated"; then
    pass "requests without an API key are rejected"
  else
    fail "requests without an API key are rejected"
  fi
fi

telemetrygen traces --traces "$TRACES" --rate 0 \
  --telemetry-attributes 'gen_ai.request.model="gpt-4o-mini"' \
  --telemetry-attributes 'gen_ai.usage.input_tokens=1000' \
  --telemetry-attributes 'gen_ai.usage.output_tokens=200' >/dev/null
telemetrygen logs --logs 5 --body 'paid with card 4111 1111 1111 1111' >/dev/null
telemetrygen metrics --metrics 5 >/dev/null
log "Telemetry sent"

eventually "traces are stored" has_trace_service
eventually "logs are stored with the card number masked" has_redacted_log
eventually "metrics are stored" has_metric "gen{service_name=\"$SERVICE\"}"
eventually "collector reports its own metrics" has_metric 'otelcol_receiver_accepted_spans_total'

if [[ $PROFILE != basic ]]; then
  eventually "RED metrics are derived from spans" has_metric "traces_span_metrics_calls_total{service_name=\"$SERVICE\"}"
  eventually "AI cost matches the price list" cost_matches
  if ! cost_matches; then
    log "AI cost: got $(promql "sum(gen_ai_client_cost_total{service_name=\"$SERVICE\"})"), want $(awk -v n=$TRACES 'BEGIN { print n * 2 * 0.00027 }')"
  fi
  eventually "the environment comes from the API key" has_metric "gen{service_name=\"$SERVICE\",deployment_environment_name=\"demo\"}"
  eventually "HTTP checks run" has_metric 'httpcheck_status_ratio'
fi

if ((failures > 0)); then
  log "$failures check(s) failed"
  exit 1
fi
log "All checks passed"
