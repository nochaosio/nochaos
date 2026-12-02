# onboarding/sdk
"OpenTelemetry SDK": takes the env vars the page shows (HTTP and gRPC tabs) and runs real apps with no other exporter configuration: a Python app under `opentelemetry-instrument` (traces, a counter, logs) over HTTP and over gRPC, and a Node.js HTTP server with `@opentelemetry/auto-instrumentations-node` over HTTP. Checks each app's spans, RED, metric and logs in the platform.

`SDK_GRPC=0` skips the gRPC run (it needs gRPC enabled on the proxy in front of the ingestion).
