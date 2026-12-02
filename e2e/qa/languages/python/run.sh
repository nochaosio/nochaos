#!/usr/bin/env bash
# Python: auto-instrumentation (opentelemetry-instrument) and manual SDK.
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/python-auto auto
build qa-langs/python-manual manual
run_case python auto qa-langs/python-auto
run_case python manual qa-langs/python-manual
