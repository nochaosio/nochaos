"""py-gateway: Flask edge of the polyglot test topology.

Instrumented with ZERO code: the container runs `opentelemetry-instrument`
(Python auto-instrumentation), so Flask, requests, redis and pika spans and
the logging bridge come from the agent only. Nothing here imports OpenTelemetry.
"""
import json
import logging
import os
import random
import time

import pika
import redis
import requests
from flask import Flask, jsonify, request

app = Flask(__name__)
log = logging.getLogger("py-gateway")
logging.basicConfig(level=logging.INFO)

ORDERS = os.environ.get("ORDERS_URL", "http://node-orders:3000")
EXTERNAL = os.environ.get("EXTERNAL_URL", "http://portal:8080/healthz")
cache = redis.Redis(host=os.environ.get("REDIS_HOST", "redis"), port=6379, socket_timeout=2)


def rabbit():
    params = pika.ConnectionParameters(host=os.environ.get("RABBIT_HOST", "rabbitmq"), connection_attempts=3, retry_delay=1)
    return pika.BlockingConnection(params)


@app.get("/healthz")
def healthz():
    return "ok"


@app.get("/checkout")
def checkout():
    """app -> app -> app -> backend: gateway -> orders -> inventory -> pricing (+ Postgres, Redis, Kafka)."""
    sku = request.args.get("sku", f"SKU-{random.randint(1, 50)}")
    r = requests.post(f"{ORDERS}/orders", json={"sku": sku, "qty": random.randint(1, 3)}, timeout=10)
    log.info("checkout for %s answered %s", sku, r.status_code)
    return (r.text, r.status_code, {"Content-Type": "application/json"})


@app.get("/cart")
def cart():
    """Redis read-through cache."""
    user = request.args.get("user", str(random.randint(1, 20)))
    key = f"cart:{user}"
    hit = cache.get(key)
    if hit is None:
        cache.set(key, json.dumps({"items": random.randint(0, 5)}), ex=30)
        log.info("cart cache miss for user %s", user)
    return jsonify(user=user, hit=hit is not None)


@app.get("/publish")
def publish():
    """RabbitMQ producer: the consumer (py-worker) continues the trace."""
    conn = rabbit()
    try:
        ch = conn.channel()
        ch.queue_declare(queue="notifications", durable=False)
        body = json.dumps({"to": f"user{random.randint(1, 99)}@example.com", "kind": "order-confirmed"})
        ch.basic_publish(exchange="", routing_key="notifications", body=body)
    finally:
        conn.close()
    log.info("notification queued")
    return jsonify(queued=True)


@app.get("/fail")
def fail():
    """An unhandled exception: HTTP 500, span status ERROR, exception event."""
    raise RuntimeError(f"payment gateway timeout after {random.randint(3, 9)}s for order A-{random.randint(10000, 99999)}")


@app.get("/slow")
def slow():
    time.sleep(float(os.environ.get("SLOW_SECONDS", "1.2")))
    return jsonify(slow=True)


@app.get("/pii")
def pii():
    """Personal data in a log line: the platform's privacy masking must hide it."""
    log.info("password reset for maria.silva@example.com cpf 123.456.789-09 card 4111 1111 1111 1111")
    return jsonify(logged=True)


@app.get("/external")
def external():
    """Call to an uninstrumented peer: shows up as an external node on the map."""
    r = requests.get(EXTERNAL, timeout=5)
    return jsonify(status=r.status_code)


@app.errorhandler(404)
def not_found(_e):
    return jsonify(error="not found"), 404


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
