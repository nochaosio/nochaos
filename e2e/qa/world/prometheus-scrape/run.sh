#!/usr/bin/env bash
# Prometheus targets -> collector prometheus receiver -> OTLP -> nochaos. See README.md.
cd "$(dirname "$0")" && . ../lib/common.sh
stack_up
sleep 75   # a few scrapes (10 s) and the ~30 s instant-query offset
docker compose logs collector 2>&1 | grep -iE '"error"|error' | tail -5
# ground truth from the host for node_exporter
export HOST_MEMTOTAL=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) * 1024 ))
export HOST_CPUS=$(nproc --all)
check
