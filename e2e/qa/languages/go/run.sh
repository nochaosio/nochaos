#!/usr/bin/env bash
# Go: manual SDK (otelhttp, redisotel, otelslog).
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/go-manual manual
run_case go manual qa-langs/go-manual
