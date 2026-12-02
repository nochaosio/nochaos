FROM python:3.15-slim
RUN apt-get update && apt-get install -y --no-install-recommends libpq5 && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir "psycopg==3.2.10" redis==6.4.0 opentelemetry-distro==0.59b0 opentelemetry-exporter-otlp-proto-http==1.38.0 \
    opentelemetry-instrumentation-psycopg==0.59b0 opentelemetry-instrumentation-redis==0.59b0
COPY app.py /app/
WORKDIR /app
