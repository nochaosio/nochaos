// node-orders: Express service of the polyglot test topology.
// Instrumented automatically: the container starts Node with
// --require @opentelemetry/auto-instrumentations-node/register, which
// patches http/express, pg, kafkajs and fetch (undici). No OTel code here.
const express = require('express');
const { Pool } = require('pg');
const { Kafka, logLevel } = require('kafkajs');

const INVENTORY = process.env.INVENTORY_URL || 'http://java-inventory:8080';
const SLOW_MS = Number(process.env.SLOW_MS || 0);
const FAIL_RATE = Number(process.env.FAIL_RATE || 0);

const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://tp:tp@tp-postgres:5432/shop' });
const kafka = new Kafka({ clientId: 'node-orders', brokers: [process.env.KAFKA_BROKERS || 'tp-kafka:9092'], logLevel: logLevel.WARN });
const producer = kafka.producer();
let kafkaReady = false;

async function init() {
  await pool.query('CREATE TABLE IF NOT EXISTS orders (id SERIAL PRIMARY KEY, sku TEXT NOT NULL, qty INT NOT NULL, price NUMERIC, created_at TIMESTAMPTZ DEFAULT now())');
  for (let i = 0; i < 30 && !kafkaReady; i++) {
    try {
      await producer.connect();
      kafkaReady = true;
    } catch (e) {
      console.warn('kafka not ready', e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

const app = express();
app.use(express.json());

app.get('/healthz', (_req, res) => res.send('ok'));

app.post('/orders', async (req, res) => {
  const { sku = 'SKU-1', qty = 1 } = req.body || {};
  try {
    if (SLOW_MS) await new Promise((r) => setTimeout(r, SLOW_MS));
    if (FAIL_RATE && Math.random() < FAIL_RATE) throw new Error(`inventory reservation conflict for ${sku}`);
    const stock = await fetch(`${INVENTORY}/stock/${encodeURIComponent(sku)}`);
    if (!stock.ok) return res.status(502).json({ error: `inventory answered ${stock.status}` });
    const { price } = await stock.json();
    const { rows } = await pool.query('INSERT INTO orders (sku, qty, price) VALUES ($1, $2, $3) RETURNING id', [sku, qty, price]);
    if (kafkaReady) {
      await producer.send({ topic: 'orders', messages: [{ key: sku, value: JSON.stringify({ id: rows[0].id, sku, qty, price }) }] });
    }
    console.log(`order ${rows[0].id} created for ${sku} x${qty}`);
    res.status(201).json({ id: rows[0].id, sku, qty, price });
  } catch (e) {
    console.error(`order failed: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

app.get('/orders/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT id, sku, qty, price FROM orders WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'not found' });
  res.json(rows[0]);
});

init().catch((e) => console.error('init failed', e)).finally(() => app.listen(3000, () => console.log('node-orders on :3000')));
