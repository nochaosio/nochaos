#!/usr/bin/env bash
# Ruby: instrumentation-all (use_all) + logs/metrics SDK.
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/ruby-auto auto
run_case ruby auto qa-langs/ruby-auto
