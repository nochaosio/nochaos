#!/usr/bin/env bash
# TypeScript: NodeSDK configured in code (manual) + manual spans and metrics.
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/typescript-manual manual
run_case typescript manual qa-langs/typescript-manual
