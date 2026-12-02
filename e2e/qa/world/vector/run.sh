#!/usr/bin/env bash
# Vector (file + syslog, VRL to OTLP/JSON) -> OTLP/HTTP logs -> nochaos. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up
docker wait "$(docker compose ps -aq gen)" >/dev/null
sleep 10   # flush 1 s + retries
docker compose logs vector 2>&1 | grep -iE 'error|warn|http_status' | tail -5
check
