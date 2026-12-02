"""py-worker: Python consumer with MANUAL OpenTelemetry instrumentation.

No agent: the SDK is configured in code, and every span is created by hand.
It consumes RabbitMQ (queue "notifications") and Kafka (topic "orders"),
continues the producer's trace from the W3C traceparent in the message
headers (CONSUMER span, parent = producer span) and writes to MongoDB with a
manual CLIENT span carrying db.system.name, so the platform can draw
queue -> worker -> database on the service map.
"""
import json
import logging
import os
import threading
import time

import pika
from confluent_kafka import Consumer
from opentelemetry import propagate, trace
from opentelemetry._logs import set_logger_provider
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.trace import SpanKind, Status, StatusCode
from pymongo import MongoClient

resource = Resource.create()  # service.name etc. from OTEL_SERVICE_NAME / OTEL_RESOURCE_ATTRIBUTES
provider = TracerProvider(resource=resource)
provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))  # endpoint/headers from OTEL_EXPORTER_OTLP_*
trace.set_tracer_provider(provider)
logs = LoggerProvider(resource=resource)
logs.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter()))
set_logger_provider(logs)
logging.basicConfig(level=logging.INFO)
logging.getLogger().addHandler(LoggingHandler(level=logging.INFO, logger_provider=logs))
log = logging.getLogger('py-worker')
tracer = trace.get_tracer('py-worker')

mongo = MongoClient(os.environ.get('MONGO_URL', 'mongodb://mongo:27017'), serverSelectionTimeoutMS=5000)
events = mongo['shop']['events']


def store(kind, doc):
    with tracer.start_as_current_span('insert shop.events', kind=SpanKind.CLIENT, attributes={
        'db.system.name': 'mongodb', 'db.namespace': 'shop', 'db.collection.name': 'events',
        'db.operation.name': 'insert', 'server.address': 'mongo', 'server.port': 27017,
    }) as span:
        try:
            events.insert_one({'kind': kind, **doc, 'at': time.time()})
        except Exception as e:  # noqa: BLE001 - recorded on the span, the worker keeps going
            span.record_exception(e)
            span.set_status(Status(StatusCode.ERROR, str(e)))
            raise


def handle(system, destination, headers, body):
    ctx = propagate.extract(headers or {})
    attrs = {'messaging.system': system, 'messaging.destination.name': destination, 'messaging.operation.type': 'process'}
    with tracer.start_as_current_span(f'process {destination}', context=ctx, kind=SpanKind.CONSUMER, attributes=attrs) as span:
        try:
            doc = json.loads(body)
            store(destination, doc)
            log.info('processed %s message from %s', system, destination)
        except Exception as e:  # noqa: BLE001
            span.record_exception(e)
            span.set_status(Status(StatusCode.ERROR, str(e)))
            log.error('failed to process %s message: %s', system, e)


def rabbit_loop():
    while True:
        try:
            conn = pika.BlockingConnection(pika.ConnectionParameters(host=os.environ.get('RABBIT_HOST', 'rabbitmq')))
            ch = conn.channel()
            ch.queue_declare(queue='notifications', durable=False)
            for method, props, body in ch.consume('notifications', auto_ack=True):
                handle('rabbitmq', 'notifications', (props.headers or {}), body)
        except Exception as e:  # noqa: BLE001 - reconnect
            log.warning('rabbitmq: %s', e)
            time.sleep(3)


def kafka_loop():
    c = Consumer({'bootstrap.servers': os.environ.get('KAFKA_BROKERS', 'kafka:9092'), 'group.id': 'py-worker', 'auto.offset.reset': 'latest'})
    c.subscribe(['orders'])
    while True:
        msg = c.poll(1.0)
        if msg is None or msg.error():
            continue
        headers = {k: (v.decode() if isinstance(v, bytes) else v) for k, v in (msg.headers() or [])}
        handle('kafka', 'orders', headers, msg.value())


if __name__ == '__main__':
    threading.Thread(target=rabbit_loop, daemon=True).start()
    kafka_loop()
