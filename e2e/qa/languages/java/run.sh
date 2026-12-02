#!/usr/bin/env bash
# Java: Java agent (zero-code, Spring Boot) and manual SDK (JDK HttpServer).
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/java-auto auto
build qa-langs/java-manual manual
run_case java auto qa-langs/java-auto
run_case java manual qa-langs/java-manual
