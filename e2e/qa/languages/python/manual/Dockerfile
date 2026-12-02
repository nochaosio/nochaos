FROM python:3.13-slim
WORKDIR /app
RUN pip install --no-cache-dir requests==2.32.5 opentelemetry-sdk==1.38.0 opentelemetry-exporter-otlp-proto-http==1.38.0
COPY app.py .
STOPSIGNAL SIGINT
CMD ["python", "app.py"]
