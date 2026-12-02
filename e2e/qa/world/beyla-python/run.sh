#!/usr/bin/env bash
# Uninstrumented Python app observed by Beyla 3.40 (eBPF). See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up app inventory beyla
for _ in $(seq 60); do docker compose logs beyla 2>&1 | grep -qiE "instrumenting process|new process" && break; sleep 2; done
docker compose logs beyla 2>&1 | grep -iE "instrumenting process|new process" | head -2
sleep 5
docker compose run --rm client
sleep 20   # batch timeouts + metrics interval
check
