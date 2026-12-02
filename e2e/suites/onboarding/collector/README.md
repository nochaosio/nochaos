# onboarding/collector
"OpenTelemetry Collector": saves the page's otelcol-contrib config as is, runs the collector in Docker, sends traces, metrics and logs to it with telemetrygen over OTLP gRPC and HTTP (what the apps of a customer would do), and checks that all three signals reach the platform through the collector with the exact counts.
