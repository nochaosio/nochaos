// The common endpoint contract of the framework test apps (stacks/frameworks/README.md).
// Zero-code instrumentation: --import @opentelemetry/auto-instrumentations-node/register
// covers http, ioredis, pg, mongodb and pino (logs with the trace context). Fastify 5
// itself is covered by @fastify/otel (the old instrumentation-fastify is retired), which
// names the server span after the route and needs this one line of registration.
import { metrics, trace } from '@opentelemetry/api';
import { FastifyOtelInstrumentation } from '@fastify/otel';
import Fastify from 'fastify';

const fastifyOtel = new FastifyOtelInstrumentation({ registerOnInitialization: true });
fastifyOtel.setTracerProvider(trace.getTracerProvider());
import { createRequire } from 'node:module';
import { MongoClient } from 'mongodb';
import pg from 'pg';

// ioredis and pino are loaded through require: the ESM loader hook does not wrap their default exports.
const Redis = createRequire(import.meta.url)('ioredis');
const pino = createRequire(import.meta.url)('pino');
const NAME = 'tf-node-fastify';
const log = pino({ level: 'info' });
const app = Fastify({ logger: false });
const redis = new Redis({ host: process.env.REDIS_HOST || 'tf-redis' });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://tf:tf@tf-postgres:5432/shop' });
await db.query('CREATE TABLE IF NOT EXISTS visits (id SERIAL PRIMARY KEY, app TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())');
const mongo = (await new MongoClient(process.env.MONGO_URL || 'mongodb://tf-mongo:27017').connect()).db('shop');
const counter = metrics.getMeter(NAME).createCounter('tf_custom_total');
let custom = 0;

const redisHit = async () => { await redis.set(`tf:${NAME}`, 'hit'); return redis.get(`tf:${NAME}`); };
const dbHit = async () => { await db.query('INSERT INTO visits(app) VALUES ($1)', [NAME]); return Number((await db.query('SELECT count(*) FROM visits WHERE app = $1', [NAME])).rows[0].count); };
const mongoHit = async () => { await mongo.collection('visits').insertOne({ app: NAME }); return mongo.collection('visits').countDocuments({ app: NAME }); };

app.setErrorHandler((err, _req, reply) => { trace.getActiveSpan()?.recordException(err); reply.status(500).send({ error: err.message }); });
app.get('/ok', async () => ({ ok: true, app: NAME }));
app.get('/redis', async () => ({ value: await redisHit() }));
app.get('/db', async () => ({ count: await dbHit() }));
app.get('/mongo', async () => ({ count: await mongoHit() }));
app.get('/all', async () => ({ redis: await redisHit(), db: await dbHit(), mongo: await mongoHit() }));
app.get('/error', async () => { throw new Error('tf: injected failure'); });
app.get('/slow', async (req) => { const ms = Number(req.query.ms ?? 500); await new Promise((r) => setTimeout(r, ms)); return { slept_ms: ms }; });
app.get('/log', async (req) => { const level = ['error', 'warn', 'info'].includes(req.query.level) ? req.query.level : 'info'; log[level](req.query.msg || 'tf log line'); return { logged: level }; });
app.get('/chain', async (req) => ({ downstream: (await fetch(req.query.to)).status }));
app.get('/metric', async (req) => { const n = Number(req.query.n ?? 1); counter.add(n); custom += n; return { custom }; });

await app.listen({ port: 8080, host: '0.0.0.0' });
