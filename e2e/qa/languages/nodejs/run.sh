#!/usr/bin/env bash
# Node.js (JavaScript): zero-code auto-instrumentation (auto-instrumentations-node/register).
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/nodejs-auto auto
run_case nodejs auto qa-langs/nodejs-auto
