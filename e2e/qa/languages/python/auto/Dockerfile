FROM python:3.13-slim
WORKDIR /app
RUN pip install --no-cache-dir flask==3.1.2 requests==2.32.5 redis==6.4.0 \
      opentelemetry-distro==0.59b0 opentelemetry-exporter-otlp==1.38.0 \
 && opentelemetry-bootstrap -a install
COPY app.py .
ENV OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true OTEL_LOGS_EXPORTER=otlp OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp
CMD ["opentelemetry-instrument", "python", "app.py"]
