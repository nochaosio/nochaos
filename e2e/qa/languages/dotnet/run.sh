#!/usr/bin/env bash
# C# (.NET 9): OpenTelemetry .NET Automatic Instrumentation (zero-code).
source "$(dirname "$0")/../lib/common.sh"
cd "$(dirname "$0")"
infra_up
build qa-langs/dotnet-auto auto
run_case dotnet auto qa-langs/dotnet-auto
