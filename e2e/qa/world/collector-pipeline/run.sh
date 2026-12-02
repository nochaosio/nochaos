#!/usr/bin/env bash
# Collector pipeline: tail sampling, attribute hygiene, redaction, retry through an outage. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up proxy collector
sleep 5
docker compose run --rm gen traces
sleep 15                                   # decision_wait + batch
echo "== outage: proxy stopped"
docker compose stop proxy
docker compose run --rm gen logs
sleep 30
docker compose logs collector 2>&1 | grep -ciE 'retry|Exporting failed' | xargs echo "collector retry lines during the outage:"
echo "== proxy back"
docker compose start proxy
sleep 30
docker compose logs collector 2>&1 | grep -iE 'dropp|rejected' | tail -3
check
