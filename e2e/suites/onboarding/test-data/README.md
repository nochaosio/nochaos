# onboarding/test-data
"Send test data": runs the page's telemetrygen command (Docker) with the run's service name and `TESTDATA_DURATION` (default 30s instead of 2m), then checks the service in APM with the expected rate and trace shape.
