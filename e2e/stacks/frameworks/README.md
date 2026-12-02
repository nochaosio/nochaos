# stacks/frameworks: the language and framework matrix

Five applications, one per language and web framework, each talking to **Redis,
PostgreSQL and MongoDB** and able to call any other one over HTTP, so every
combination the cases need (framework alone, + Redis, + PostgreSQL, + MongoDB,
cross-language chains) is one request away. They all implement the same contract
on port 8080:

| Endpoint | Does | Checks |
|---|---|---|
| `GET /ok` | nothing | server span, RED |
| `GET /redis` | SET + GET | Redis client span, map edge |
| `GET /db` | INSERT + SELECT on PostgreSQL | DB client spans with statement, map node `postgresql:shop` |
| `GET /mongo` | insertOne + countDocuments | MongoDB spans, map node `mongodb:shop` |
| `GET /all` | the three above | one trace with every backend |
| `GET /error` | throws | 500, exception event, error group |
| `GET /slow?ms=` | sleeps | latency percentiles |
| `GET /log?level=&msg=` | logs a line | log with trace_id of the request |
| `GET /chain?to=` | calls another app | one trace across languages (W3C) |
| `GET /metric?n=` | custom counter `tf_custom_total` | custom metrics |

| App | Service | Framework | Instrumentation |
|---|---|---|---|
| `java-spring` | `tf-java-spring` | Spring Boot 3.5 (MVC, JDBC, Lettuce, Spring Data MongoDB, RestClient) | Java agent 2.32 (zero-code) |
| `python-fastapi` | `tf-python-fastapi` | FastAPI + uvicorn (redis-py, psycopg 3, pymongo, httpx) | `opentelemetry-instrument` (zero-code) |
| `go-chi` | `tf-go-chi` | chi (go-redis, pgx via database/sql, mongo-driver v2) | manual SDK: otelhttp, redisotel, otelsql, otelmongo, otelslog |
| `node-fastify` | `tf-node-fastify` | Fastify 5 (ioredis, pg, mongodb, pino) | `auto-instrumentations-node/register` (zero-code, ESM) |
| `dotnet-minimal` | `tf-dotnet-minimal` | ASP.NET Core 9 minimal API (Npgsql, StackExchange.Redis, MongoDB.Driver 3) | OpenTelemetry .NET packages |

```sh
OOP_TOKEN=<ingest API key> docker compose -f compose.yaml -p tf up -d --build
```

