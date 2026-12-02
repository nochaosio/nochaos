# RabbitMQ: trace context across a queue (producer -> consumer)

Async order processing, the usual SMB backend: `checkout` publishes orders to
RabbitMQ, `fulfillment` consumes them. Both are Python with
`opentelemetry-instrument` (zero-code) and `opentelemetry-instrumentation-pika`,
which writes `traceparent` into the message headers and continues the trace
on the consumer side.

| Part | What it does |
| --- | --- |
| `producer.py` | 20 orders: a SERVER span `POST /orders` each, publishing to queue `orders`; orders 4, 9, 14, 19 carry an invalid card |
| `consumer.py` | consumes the 20 messages; an INTERNAL span `charge card` per order; invalid cards record a `CardDeclined` exception on that span and set ERROR on the CONSUMER span; one log line per order (16 INFO, 4 ERROR) |
| rabbitmq | `rabbitmq:4.1-alpine` |

## Expected (exact)

| Check | Expected |
| --- | --- |
| RED `checkout` | 20 requests, 0 errors |
| RED `fulfillment` (CONSUMER spans count as requests) | 20 requests, 4 errors |
| traces | 20, each with spans of both services; CONSUMER span is a child of a checkout PRODUCER span |
| error filter | 4 traces |
| error groups | 1 group `CardDeclined` x4 on `charge card` |
| logs | 20 lines, 16 INFO / 4 ERROR, every `trace_id` is one of the 20 order traces |
| service graph | edge checkout -> fulfillment, `messaging_system`, 20 calls, 4 errors |

Known: the platform also opens a status-only `Error` group (x4) for the
CONSUMER span (platform #64, same defect as D2 in `qa/languages/FINDINGS.md`).
The pika instrumentation 0.59b0 nests two `orders send` PRODUCER spans per
publish (instrumentation behaviour, reported as info).

Run: `qa/world/run.sh rabbitmq-propagation` (about 2 min).
