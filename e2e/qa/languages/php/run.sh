#!/usr/bin/env bash
# PHP: opentelemetry extension + auto-slim/auto-guzzle (zero-code) + Monolog handler.
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/php-auto auto
run_case php auto qa-langs/php-auto
