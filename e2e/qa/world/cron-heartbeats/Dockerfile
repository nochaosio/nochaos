FROM python:3.15-slim
RUN pip install --no-cache-dir opentelemetry-distro==0.59b0 opentelemetry-exporter-otlp-proto-http==1.38.0 opentelemetry-instrumentation-logging==0.59b0
COPY job.py /app/
WORKDIR /app
