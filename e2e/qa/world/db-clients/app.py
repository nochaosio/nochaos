# Catalog service: cache-aside with Redis in front of Postgres. Each request
# is a SERVER span; psycopg and redis are traced by their OTel
# instrumentations (zero-code). 12 requests for products i % 4 (4 misses,
# 8 hits) + 1 request that queries a table that does not exist.
import json, time, psycopg, redis
from opentelemetry import trace
from opentelemetry.trace import SpanKind, Status, StatusCode
tracer = trace.get_tracer("catalog")
for _ in range(60):
    try:
        pg = psycopg.connect("host=postgres dbname=shop user=shop password=shop", autocommit=True); break
    except Exception:
        time.sleep(1)
r = redis.Redis(host="redis")
def get_product(pid):
    with tracer.start_as_current_span("GET /products/{id}", kind=SpanKind.SERVER, attributes={"http.request.method": "GET", "http.route": "/products/{id}"}) as sp:
        hit = r.get(f"product:{pid}")
        if hit is None:
            row = pg.execute("SELECT id, name, price_cents FROM products WHERE id = %s", (pid,)).fetchone()
            r.set(f"product:{pid}", json.dumps(row), ex=60)
        sp.set_attribute("http.response.status_code", 200)
for i in range(12):
    get_product(i % 4)
with tracer.start_as_current_span("GET /reports/sales", kind=SpanKind.SERVER, attributes={"http.request.method": "GET", "http.route": "/reports/sales"}) as sp:
    try:
        pg.execute("SELECT sum(total) FROM sales")
    except psycopg.errors.UndefinedTable as e:
        sp.record_exception(e); sp.set_status(Status(StatusCode.ERROR, "relation sales does not exist"))
        sp.set_attribute("http.response.status_code", 500)
print("13 requests done", flush=True)
time.sleep(8)
