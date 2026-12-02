// Express sem código OpenTelemetry: --require @opentelemetry/auto-instrumentations-node/register.
// Logs via pino: a instrumentação de pino injeta trace_id/span_id e envia por OTLP.
const express = require('express');
const pino = require('pino');
const { createClient } = require('redis');
const log = pino();
const redis = createClient({ url: 'redis://qa-langs-redis:6379' });
redis.connect().catch((e) => log.error(e));
const app = express();
app.get('/work', async (req, res) => {
  await fetch('http://qa-langs-downstream/').then((r) => r.text());
  await redis.incr('qa:node:auto');
  log.info(`qa-work ok i=${req.query.i}`);
  res.json({ ok: true });
});
app.get('/error', (req) => {
  log.error(`qa-work failed i=${req.query.i}`);
  throw new Error(`qa boom node i=${req.query.i}`);
});
const srv = app.listen(8080);
process.on('SIGTERM', () => srv.close(() => process.exit(0)));
