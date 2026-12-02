# "checkout" service: 20 orders, each handled in a SERVER span and published
# to RabbitMQ (pika auto-instrumentation adds the PRODUCER span and the
# traceparent header). Orders 4, 9, 14, 19 carry an invalid card.
import json, os, time, pika
from opentelemetry import trace
from opentelemetry.trace import SpanKind
tracer = trace.get_tracer("checkout")
for attempt in range(60):
    try:
        conn = pika.BlockingConnection(pika.ConnectionParameters("rabbitmq")); break
    except Exception:
        time.sleep(1)
ch = conn.channel()
ch.queue_declare(queue="orders", durable=False)
for i in range(20):
    with tracer.start_as_current_span("POST /orders", kind=SpanKind.SERVER, attributes={"http.request.method": "POST", "http.route": "/orders", "http.response.status_code": 202, "order.id": i}):
        ch.basic_publish(exchange="", routing_key="orders", body=json.dumps({"id": i, "card": "bad" if i % 5 == 4 else "ok"}))
    time.sleep(0.1)
conn.close()
print("published 20 orders", flush=True)
time.sleep(8)  # let the batch span processor flush
