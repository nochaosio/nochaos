#!/usr/bin/env bash
# Deploys a profile to the current Kubernetes context and runs the smoke test
# against it through port-forwards.
#
#   PROFILE=professional scripts/kind-test.sh
set -euo pipefail

PROFILE=${PROFILE:-basic}
NAMESPACE=nochaos
ROOT=$(cd "$(dirname "$0")/.." && pwd)
GRAFANA_PASSWORD=$(sed -n 's/^password=//p' "$ROOT/deploy/config/grafana/admin.env")
OTLP_PORT=${OTLP_PORT:-34317}
GRAFANA_PORT=${GRAFANA_PORT:-33000}

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*"; }

log "Applying profile $PROFILE"
kubectl apply -k "$ROOT/deploy/kubernetes/overlays/$PROFILE"

log "Waiting for workloads"
kubectl -n "$NAMESPACE" rollout status statefulset --timeout=10m
kubectl -n "$NAMESPACE" rollout status deployment --timeout=10m

if [[ $PROFILE == professional ]]; then
  log "Waiting for the consumer group to settle"
  # One group member per signal (traces, metrics, logs) in each replica.
  replicas=$(kubectl -n "$NAMESPACE" get deployment collector-consumer -o jsonpath='{.spec.replicas}')
  members=$((replicas * 3))
  for _ in $(seq 60); do
    state=$(kubectl -n "$NAMESPACE" exec kafka-0 -- /opt/kafka/bin/kafka-consumer-groups.sh \
      --bootstrap-server kafka:9092 --describe --group nochaos-consumer --state 2>/dev/null | awk 'NR > 1 && NF {print $(NF-1), $NF}' | tail -1)
    [[ $state == "Stable $members" ]] && break
    sleep 5
  done
  log "Consumer group: ${state:-unknown}"
fi

kubectl -n "$NAMESPACE" port-forward svc/collector "$OTLP_PORT:4317" >/dev/null 2>&1 &
forwards=($!)
kubectl -n "$NAMESPACE" port-forward svc/grafana "$GRAFANA_PORT:3000" >/dev/null 2>&1 &
forwards+=($!)
trap 'kill "${forwards[@]}" 2>/dev/null || true' EXIT
sleep 3

PROFILE=$PROFILE \
  OTLP_ENDPOINT=127.0.0.1:$OTLP_PORT \
  GRAFANA_URL=http://127.0.0.1:$GRAFANA_PORT \
  GRAFANA_PASSWORD=$GRAFANA_PASSWORD \
  "$ROOT/scripts/smoke-test.sh"
