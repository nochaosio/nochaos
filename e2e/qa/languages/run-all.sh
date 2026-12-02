#!/usr/bin/env bash
# Runs the whole languages campaign: creates the key (environment qa-langs),
# runs each case, builds the matrix and revokes the key at the end.
#   ./run-all.sh                 # everything
#   ./run-all.sh python java     # only some folders
#   KEEP_KEY=1 ./run-all.sh      # does not revoke the key at the end
set -uo pipefail
cd "$(dirname "$0")"
export RUN_ID="${RUN_ID:-$(date +%m%d%H%M)}"
export QA_SCRATCH="${QA_SCRATCH:-/tmp/claude-1000/-home-apolzek-Workdir-github-com-nochaosio/fce440a7-ebad-43a8-8d79-076d3ce5e19f/scratchpad/langs}"
mkdir -p "$QA_SCRATCH"
CASES=(python/run.sh python/run-gateway.sh nodejs/run.sh typescript/run.sh java/run.sh dotnet/run.sh go/run.sh go/run-ebpf.sh php/run.sh ruby/run.sh rust/run.sh cpp/run.sh)
if [ $# -gt 0 ]; then
  sel=(); for a in "$@"; do for c in "${CASES[@]}"; do [[ $c == "$a"/* ]] && sel+=("$c"); done; done; CASES=("${sel[@]}")
fi
[ -f "$QA_SCRATCH/qa-langs.env" ] || node lib/key.mjs up qa-langs
fail=0
for c in "${CASES[@]}"; do
  echo "################ $c (RUN_ID=$RUN_ID)"
  bash "$c" || { echo "!! $c failed"; fail=$((fail+1)); }
done
node lib/matrix.mjs > results-matrix.md
source lib/common.sh >/dev/null 2>&1 || true
infra_down
if [ "${KEEP_KEY:-0}" != 1 ]; then node lib/key.mjs down qa-langs && rm -f "$QA_SCRATCH/qa-langs.env"; fi
echo "cases with a run error: $fail"
exit "$fail"
