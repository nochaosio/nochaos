#!/usr/bin/env bash
# Short-lived cron jobs: 4 ok runs (each pings the heartbeat) + 1 failing run. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
export HB_URL=$(node setup.mjs)
trap 'node setup.mjs delete; stack_down' EXIT
docker compose build -q job
for n in 1 2 3 4; do JOB_N=$n docker compose run --rm job >/dev/null 2>&1; echo "run $n exit $?"; done
JOB_N=5 JOB_FAIL=1 docker compose run --rm job >/dev/null 2>&1; echo "run 5 exit $?"
check
