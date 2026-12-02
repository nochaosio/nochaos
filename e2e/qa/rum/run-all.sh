#!/usr/bin/env bash
# Runs the RUM apps one by one (in order), then the UI sweep, and prints
# the app → verdict matrix from each results/result.json.
#
#   ./run-all.sh                 # all
#   ./run-all.sh 02 06           # only the apps whose name starts with 02 and 06
#   VISITORS=200 ./run-all.sh 12 # high volume with 200 visitors
#
# Requirements: Node 22+, Chromium in CHROME (default /usr/bin/chromium),
# `npm install` in e2e/, indie-rum account in
# results/preprod/accounts.json (read at runtime).
# Exit code = number of apps that FAILED or were BLOCKED.
set -u
cd "$(dirname "$0")"
export CHROME="${CHROME:-/usr/bin/chromium}"
export RUM_TMP="${RUM_TMP:-${TMPDIR:-/tmp}/nochaos-qa-rum}"
mkdir -p "$RUM_TMP/logs"
[ -d ../../node_modules/puppeteer-core ] || (cd ../.. && npm install --silent)

targets=()
for d in apps/*/ ui-sweep/; do
  name=$(basename "$d")
  if [ $# -eq 0 ]; then targets+=("$d"); else
    for f in "$@"; do [[ "$name" == "$f"* ]] && targets+=("$d"); done
  fi
done

bad=0
for d in "${targets[@]}"; do
  name=$(basename "$d")
  echo "=== $name"
  node "$d/run.mjs" > "$RUM_TMP/logs/$name.log" 2>&1
  code=$?
  grep -E '^(FAIL|WARN)|: (PASSED|FAILED|BLOCKED)' "$RUM_TMP/logs/$name.log" | sed 's/^/  /'
  [ $code -ne 0 ] && bad=$((bad + 1))
done

echo
echo "| App | Verdict | ok | failures | caveats |"
echo "| --- | --- | --- | --- | --- |"
for d in "${targets[@]}"; do
  f="$d/results/result.json"
  [ -f "$f" ] && node -e "const r=require('./$f');console.log('| '+r.app+' | '+r.verdict+' | '+r.passed+' | '+r.failed+' | '+r.warnings+' |')"
done
echo "logs in $RUM_TMP/logs"
exit $bad
