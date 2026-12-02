FROM python:3.15-slim
RUN pip install --no-cache-dir pika==1.3.2 opentelemetry-distro==0.59b0 opentelemetry-exporter-otlp-proto-http==1.38.0 \
    opentelemetry-instrumentation-pika==0.59b0 opentelemetry-instrumentation-logging==0.59b0
COPY producer.py consumer.py /app/
WORKDIR /app
