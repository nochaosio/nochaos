#!/usr/bin/env bash
# C++: manual SDK opentelemetry-cpp 1.19 (Debian trixie).
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/cpp-manual manual
run_case cpp manual qa-langs/cpp-manual
