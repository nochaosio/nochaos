FROM python:3.15-slim
RUN pip install --no-cache-dir openai==1.109.1 opentelemetry-distro==0.59b0 opentelemetry-exporter-otlp-proto-http==1.38.0 \
    opentelemetry-instrumentation-openai-v2==2.2b0 opentelemetry-instrumentation-httpx==0.59b0
COPY app.py fake_openai.py /app/
WORKDIR /app
