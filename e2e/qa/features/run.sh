#!/usr/bin/env bash
# Runs the qa/features tests (all, or the named folders) against OOP_URL,
# PAR at a time, with one shared API key; at the end it cleans the account and
# regenerates the matrix (README.md).
#
#   qa/features/run.sh                       # everything
#   qa/features/run.sh apm/traces logs       # some folders (prefix)
#   PAR=6 qa/features/run.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
load() { [[ -f "$1" ]] && { set -a; source "$1"; set +a; }; }
saved=$(export -p); load config.env; load .env.local; eval "$saved" 2>/dev/null || true
export RUN_ID="${RUN_ID:-q$(date +%s | xargs printf '%x')}"
# QA_TMP, not TMPDIR: Chromium creates its profile and socket in TMPDIR (a long path breaks the socket).
TMP="${QA_TMP:-/tmp}/qa-features-$RUN_ID"; mkdir -p "$TMP/logs"
export QA_KEY_FILE="$TMP/key.json"
PAR="${PAR:-5}"
mapfile -t all < <(find qa/features -name test.mjs -not -path '*/node_modules/*' | sed 's|/test.mjs$||; s|^qa/features/||' | sort)
sel=()
if (( $# )); then for a in "$@"; do for t in "${all[@]}"; do [[ "$t" == "$a"* ]] && sel+=("$t"); done; done; else sel=("${all[@]}"); fi
node qa/features/lib/prepare.mjs || exit 1
trap 'node qa/features/cleanup.mjs; rm -f "$QA_KEY_FILE"' EXIT
echo "run $RUN_ID: ${#sel[@]} tests, $PAR in parallel; logs in $TMP/logs"
running=0
for t in "${sel[@]}"; do
  ( node "qa/features/$t/test.mjs" > "$TMP/logs/${t//\//_}.log" 2>&1; echo "$(tail -n 1 "$TMP/logs/${t//\//_}.log")  <- $t" ) &
  running=$((running + 1))
  if (( running >= PAR )); then wait -n; running=$((running - 1)); fi
done
wait
node qa/features/lib/matrix.mjs
