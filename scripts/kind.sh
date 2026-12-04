#!/usr/bin/env bash
# The community edition on a one-node kind cluster, installed with the Helm
# charts of nochaos-helm-charts (a checkout next to this one, or GHCR) and the images of this checkout (built by make dev,
# or here when missing).
#
#   scripts/kind.sh up        # cluster "nochaos": install, check every signal end to end, keep it running
#   STREAM=0 scripts/kind.sh up  # without Kafka + Flink (on by default, as in the chart)
#   BUILD=1 scripts/kind.sh up   # rebuild the images from this checkout first
#   scripts/kind.sh down
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
deploy="$root/deploy"
cluster="${CLUSTER:-nochaos}"
case "${1:-up}" in
  up)
    imgs=(services portal); [ "${STREAM:-1}" != 0 ] && imgs+=(flink-jobs)
    for i in "${imgs[@]}"; do
      [ "${BUILD:-0}" != 1 ] && docker image inspect "oop/$i:dev" >/dev/null 2>&1 && continue
      echo "building oop/$i:dev"
      case "$i" in
        services) docker build -q -t oop/services:dev "$root/apps/services" >/dev/null ;;
        portal) docker build -q -t oop/portal:dev -f "$root/apps/portal/Dockerfile" "$root/apps" >/dev/null ;;
        flink-jobs) docker build -q -t oop/flink-jobs:dev "$root/apps/flink-jobs" >/dev/null ;;
      esac
    done
    # helm on the PATH, or through mise when only its shim is there.
    if [ -z "${HELM:-}" ] && ! helm version >/dev/null 2>&1 && command -v mise >/dev/null; then export HELM="mise x helm@4.3.2 -- helm"; fi
    KEEP=1 IMAGES=local CLUSTER="$cluster" "$deploy/scripts/e2e.sh"
    echo
    echo "portal: kubectl --context kind-$cluster -n nochaos port-forward svc/nochaos-edge 18180:8080 14318:4318"
    ;;
  down) kind delete cluster --name "$cluster" ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
