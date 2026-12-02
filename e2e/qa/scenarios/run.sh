#!/usr/bin/env bash
# Runs the qa/scenarios scenarios (all of them or the given prefixes), each in its
# own process, PAR at a time, with an API key shared in the qa-scn environment;
# at the end it cleans up the account and regenerates the catalog (README.md).
#
#   qa/scenarios/run.sh                         # everything
#   qa/scenarios/run.sh apm/traces logs         # some menu items
#   qa/scenarios/run.sh apm/traces/03           # one scenario
#   PAR=2 qa/scenarios/run.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
load() { [[ -f "$1" ]] && { set -a; source "$1"; set +a; }; }
saved=$(export -p); load config.env; load .env.local; eval "$saved" 2>/dev/null || true
export QA_ENV="${QA_ENV:-qa-scn}"
TMP="${QA_TMP:-/tmp}/qa-scenarios-$(date +%s)"; mkdir -p "$TMP/logs"
export QA_KEY_FILE="${QA_KEY_FILE:-$TMP/key.json}"
PAR="${PAR:-3}"
mapfile -t all < <(find qa/scenarios -name test.mjs -not -path '*/lib/*' -not -path '*/node_modules/*' | sed 's|/test.mjs$||; s|^qa/scenarios/||' | sort)
sel=()
if (( $# )); then for a in "$@"; do for t in "${all[@]}"; do [[ "$t" == "$a"* ]] && sel+=("$t"); done; done; else sel=("${all[@]}"); fi
[[ -f "$QA_KEY_FILE" ]] || node qa/features/lib/prepare.mjs || exit 1
[[ -n "${KEEP_KEY:-}" ]] || trap 'node qa/scenarios/lib/cleanup.mjs; rm -f "$QA_KEY_FILE"' EXIT
echo "${#sel[@]} scenarios, $PAR in parallel; logs in $TMP/logs"
running=0
i=0
for t in "${sel[@]}"; do
  i=$((i + 1))
  # Unique RUN_ID per scenario (service, log and rule names carry it).
  ( RUN_ID="s$(printf '%x' "$(date +%s)")$(printf '%03d' "$i")" node "qa/scenarios/$t/test.mjs" > "$TMP/logs/${t//\//_}.log" 2>&1; echo "$(tail -n 1 "$TMP/logs/${t//\//_}.log")  <- $t" ) &
  running=$((running + 1))
  if (( running >= PAR )); then wait -n; running=$((running - 1)); fi
done
wait
node qa/scenarios/lib/catalog.mjs
