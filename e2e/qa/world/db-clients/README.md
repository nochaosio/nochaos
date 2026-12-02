# DB clients: Postgres and Redis spans with semantic conventions

Cache-aside, the most common data path in an SMB app: Redis in front of
Postgres. Python with `opentelemetry-instrument` and the `psycopg` and
`redis` instrumentations (zero-code); each request is a SERVER span.

| Part | What it does |
| --- | --- |
| `app.py` | 12 `GET /products/{id}` for ids `i % 4` (4 misses: Redis GET + Postgres SELECT + Redis SET; 8 hits: Redis GET) and 1 `GET /reports/sales` querying a missing table (`UndefinedTable`, recorded on the SERVER span, HTTP 500) |
| postgres / redis | `postgres:16-alpine` with `init.sql` (4 products), `redis:8-alpine` |

## Expected (exact)

| Check | Expected |
| --- | --- |
| RED | 13 requests, 1 error |
| traces | 13; spans per trace: 4 x 4 (misses), 9 x 2 (hits and the report) |
| Postgres spans | 5 CLIENT spans, `db.system=postgresql`, SQL text, db `shop`; 1 error |
| Redis spans | 12 GET + 4 SET = 16 |
| error groups | 1 group `UndefinedTable`, 1 occurrence (**fails: counts 2**, the instrumentation records the exception on the DB span and the app on the SERVER span; platform #64) |
| service graph | database edges: `postgresql:shop` 5 calls / 1 error, `redis` 16 / 0 |

Run: `qa/world/run.sh db-clients` (about 2 min).
