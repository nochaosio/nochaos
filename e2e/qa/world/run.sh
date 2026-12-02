#!/usr/bin/env bash
# Runs qa/world scenarios one after the other (one Docker stack at a time),
# with one ingest key for the whole run, revoked at the end.
#   qa/world/run.sh                      # every scenario
#   qa/world/run.sh fluent-bit vector    # some
set -uo pipefail
cd "$(dirname "$0")"
ALL=(fluent-bit vector prometheus-scrape rabbitmq-propagation collector-pipeline llm-genai db-clients cron-heartbeats beyla-python)
sel=("$@"); (( ${#sel[@]} )) || sel=("${ALL[@]}")
export RUN_ID="${RUN_ID:-w$(date +%m%d%H%M)}"
node lib/world.mjs key up
fail=0; summary=()
for s in "${sel[@]}"; do
  echo "################ $s (RUN_ID=$RUN_ID)"
  if (cd "$s" && bash run.sh); then summary+=("PASS  $s"); else summary+=("FAIL  $s"); fail=$((fail+1)); fi
done
node lib/world.mjs key down
printf '%s\n' "${summary[@]}"
exit "$fail"
