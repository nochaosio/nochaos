FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
# opentelemetry-bootstrap installs the instrumentation for every library found.
RUN pip install --no-cache-dir -r requirements.txt && opentelemetry-bootstrap -a install
COPY app.py .
# Zero-code: the agent wraps the unmodified app (one worker: forks would lose the SDK).
CMD ["opentelemetry-instrument", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
