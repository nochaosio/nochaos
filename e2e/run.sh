#!/usr/bin/env bash
# Runs the suites (all, or the ones named) one after the other, each into
# results/<suite>/, and optionally notifies Discord after each one.
#
#   ./run.sh                       # every suite, in order
#   ./run.sh apm logs              # only these
#   ./run.sh onboarding/sdk        # one onboarding method
#   ./run.sh --list                # what exists
#   OOP_URL=https://... NOTIFY=1 ./run.sh settings
#
# Variables: config.env (defaults) < .env.local (secrets) < environment.
# Exit code: number of suites that failed.
set -uo pipefail
cd "$(dirname "$0")"

load() { [[ -f "$1" ]] && { set -a; source "$1"; set +a; }; }
# Environment wins over files: remember it, load files, restore it.
saved=$(export -p)
load config.env
load .env.local
eval "$saved" 2>/dev/null || true

ORDER=(home apm slo infra logs metrics events beats members settings web schema
  onboarding/test-data onboarding/business-events onboarding/sdk onboarding/collector
  onboarding/linux-hosts onboarding/browser-rum onboarding/kubernetes-cluster onboarding/k8s-operator ui mcp llm flow dashboards)

entry() { # suite dir -> command
  local d="suites/$1"
  if [[ -x "$d/run.sh" ]]; then echo "$d/run.sh"; elif [[ -f "$d/test.mjs" ]]; then echo "node $d/test.mjs"; fi
}

if [[ "${1:-}" == "--list" ]]; then
  for s in "${ORDER[@]}"; do printf '%-30s %s\n' "$s" "$(head -3 "suites/$s/README.md" 2>/dev/null | tail -1)"; done
  exit 0
fi

[[ -d node_modules ]] || npm install --silent
export RUN_ID="${RUN_ID:-r$(date +%s | xargs printf '%x')}"
OUT_DIR="${OUT_DIR:-results}"
suites=("$@"); (( ${#suites[@]} )) || suites=("${ORDER[@]}")

failed=0; summary=()
for s in "${suites[@]}"; do
  s="${s%/}"; s="${s#suites/}"
  cmd=$(entry "$s")
  if [[ -z "$cmd" ]]; then echo "unknown suite: $s (./run.sh --list)"; failed=$((failed + 1)); continue; fi
  mkdir -p "$OUT_DIR/$s"
  echo; echo "════════ $s ════════"
  start=$(date +%s)
  $cmd 2>&1 | tee "$OUT_DIR/$s/output.log"
  code=${PIPESTATUS[0]}
  took=$(( $(date +%s) - start ))
  if (( code == 0 )); then summary+=("PASS  $s (${took}s)"); else summary+=("FAIL  $s (${took}s)"); failed=$((failed + 1)); fi
  if [[ "${NOTIFY:-0}" == "1" ]]; then
    node lib/notify.mjs "$OUT_DIR/$s/report.json" || echo "notification for $s failed"
  fi
done

echo; echo "════════ summary (run $RUN_ID) ════════"
printf '%s\n' "${summary[@]}"
exit "$failed"
