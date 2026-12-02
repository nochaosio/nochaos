# "fulfillment" service: consumes the orders queue (pika auto-instrumentation:
# CONSUMER span, child of the producer's span through the message headers),
# charges the card in an INTERNAL span; an invalid card fails the span with an
# exception (recorded once, on the charge span; the CONSUMER span gets the
# error status). Exits after 20 messages.
import json, logging, time, pika
from opentelemetry import trace
from opentelemetry.trace import Status, StatusCode
tracer = trace.get_tracer("fulfillment")
log = logging.getLogger("fulfillment")
logging.basicConfig(level=logging.INFO)
for attempt in range(60):
    try:
        conn = pika.BlockingConnection(pika.ConnectionParameters("rabbitmq")); break
    except Exception:
        time.sleep(1)
ch = conn.channel()
ch.queue_declare(queue="orders", durable=False)
seen = 0
class CardDeclined(Exception): pass
def on_msg(chan, method, props, body):
    global seen
    o = json.loads(body)
    cur = trace.get_current_span()
    with tracer.start_as_current_span("charge card", attributes={"order.id": o["id"]}) as sp:
        if o["card"] == "bad":
            e = CardDeclined(f"card declined for order {o['id']}")
            sp.record_exception(e); sp.set_status(Status(StatusCode.ERROR, str(e)))
            cur.set_status(Status(StatusCode.ERROR, str(e)))
            log.error("tw-mq order %s declined", o["id"])
        else:
            log.info("tw-mq order %s fulfilled", o["id"])
    chan.basic_ack(method.delivery_tag)
    seen += 1
    if seen == 20:
        chan.stop_consuming()
ch.basic_consume(queue="orders", on_message_callback=on_msg)
ch.start_consuming()
conn.close()
print("consumed 20 orders", flush=True)
time.sleep(8)
