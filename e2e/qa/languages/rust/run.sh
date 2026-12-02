#!/usr/bin/env bash
# Rust: manual SDK (opentelemetry 0.33 + appender-tracing).
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/rust-manual manual
run_case rust manual qa-langs/rust-manual
