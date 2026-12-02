#!/usr/bin/env bash
# Fails when versions that must move together have drifted apart:
#   - components in the distribution manifest and the components module set,
#   - the distribution version and the collector image in every deployment,
#   - all upstream collector modules of one kind (core 0.x, core 1.x, contrib).
set -euo pipefail
cd "$(dirname "$0")/.."

manifest=distributions/otelcol-oma/manifest.yaml
errors=0
fail() { echo "version drift: $*" >&2; errors=$((errors + 1)); }

set_version() {
  awk -v set="$1" '$0 ~ "^  "set":" {found=1} found && /version:/ {print $2; exit}' versions.yaml
}

components=$(set_version components)
while read -r module version; do
  [[ $version == "$components" ]] || fail "$module is $version in $manifest, components set is $components"
done < <(grep -E 'gomod: github.com/nochaosio/nochaos/editions/collector/' "$manifest" | awk '{print $3, $4}')

dist=$(awk '/^  version:/ {print $2; exit}' "$manifest")
while IFS= read -r line; do
  file=${line%%:*}
  tag=${line##*otelcol-oma:}
  tag=${tag%%[^0-9.]*}
  [[ $tag == "$dist" ]] || fail "$file uses collector image $tag, distribution is $dist"
done < <(grep -rn 'otelcol-oma:[0-9]' deploy)

check_one_version() {
  local label=$1 pattern=$2
  local versions
  versions=$(grep -E "$pattern" "$manifest" | awk '{print $NF}' | sort -u)
  (($(wc -l <<<"$versions") <= 1)) || fail "$label modules use several versions: $(tr '\n' ' ' <<<"$versions")"
}
check_one_version "core v0" 'gomod: go.opentelemetry.io/collector/.* v0\.'
check_one_version "core v1" 'gomod: go.opentelemetry.io/collector/.* v1\.'
check_one_version "contrib v0" 'gomod: github.com/open-telemetry/opentelemetry-collector-contrib/.* v0\.'

if ((errors > 0)); then
  exit 1
fi
echo "versions are consistent (components $components, distribution $dist)"
