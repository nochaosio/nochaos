// Frontend (Node + Express) without OpenTelemetry code: the Operator injects
// @opentelemetry/auto-instrumentations-node via NODE_OPTIONS.
const express = require('express');
const pino = require('pino')();
const app = express();
const call = async (url) => { const r = await fetch(url); await r.text(); return r.status; };

app.get('/checkout', async (req, res) => {
  const i = req.query.i || '0';
  const st = await Promise.all([
    call('http://inventory:8080/stock?sku=42'),
    call('http://petclinic:8080/owners/list'),
    call('http://aspnetapp:8080/Privacy'),
    call('http://pricing:8080/price?sku=42'),
  ]);
  pino.info({ i, st }, `qa-op checkout ok i=${i}`);
  res.json({ ok: true, st });
});

app.get('/fail', async (req, res) => {
  const i = req.query.i || '0';
  const s = await call('http://petclinic:8080/owners/1/pets/99999');
  pino.error({ i, s }, `qa-op checkout failed i=${i}`);
  res.status(500).json({ ok: false, petclinic: s });
});

app.listen(8080, () => pino.info('frontend on :8080'));
