#!/usr/bin/env bash
# Scans every image the deployments run for HIGH and CRITICAL vulnerabilities
# that have a fix. Fails only for images this project builds; third-party
# findings are reported (see SECURITY.md).
set -euo pipefail
cd "$(dirname "$0")/.."

TRIVY=${TRIVY:-aquasec/trivy:0.70.0}
CACHE_DIR=${TRIVY_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/trivy}
mkdir -p "$CACHE_DIR"
OWN_IMAGE_PREFIX=ghcr.io/nochaosio/nochaos/

images=$(grep -rhoE --exclude=kind.yaml 'image: *"?[^ "$]+:[A-Za-z0-9._-]+' deploy | sed -E 's/image: *"?//' | sort -u)
own=$(grep -rhoE 'otelcol-oma:[0-9.]+' deploy | head -1)
images=$(printf '%s\n%s\n' "$images" "$OWN_IMAGE_PREFIX$own" | sort -u)

failed=0
for image in $images; do
  count=$(docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v "$CACHE_DIR:/root/.cache/trivy" "$TRIVY" image -q \
    --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --format json "$image" |
    jq '[.Results[]?.Vulnerabilities[]?] | length')
  printf '%-64s %s\n' "$image" "$count"
  if [[ $image == "$OWN_IMAGE_PREFIX"* && $count -gt 0 ]]; then
    failed=1
  fi
done
exit "$failed"
