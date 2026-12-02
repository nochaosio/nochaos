#!/usr/bin/env bash
# Catalog service with Postgres + Redis client spans. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up
docker wait "$(docker compose ps -aq app)" >/dev/null
docker compose logs app 2>&1 | grep -iE 'Traceback|error|requests done' | tail -5
check
