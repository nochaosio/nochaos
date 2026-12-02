// Consolidation check for a demo: what the demo's own collector says it sent
// to nochaos (its internal counters, read locally on :18888, never from
// the platform) against what production metered and shows for the same
// account (/api/usage month_items, RED, trace search).
//
//   node demos/ledger.mjs key  <account.json>             # creates a key in production, prints it
//   node demos/ledger.mjs snap <account.json> <out.json>  # collector counters + /api/usage now
//   node demos/ledger.mjs diff <a.json> <b.json>          # sent vs metered between two snaps
//
// <account.json> is {"username": ..., "password": ...}. The account must only
// receive the demo's data (usage counts every source of the tenant).
// COLLECTOR_METRICS overrides http://127.0.0.1:18888/metrics.
import { readFileSync, writeFileSync } from 'node:fs';
import { login as loginAs } from '../lib/oop.mjs';
const login = (acc) => loginAs(acc.username, acc.password);

const [cmd, a1, a2] = process.argv.slice(2);
const METRICS = process.env.COLLECTOR_METRICS || 'http://127.0.0.1:18888/metrics';
const EXPORTER = process.env.LEDGER_EXPORTER || 'otlp_http/nochaos';
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));

// otelcol_exporter_{sent,send_failed}_{spans,log_records,metric_points}{exporter="..."}
async function collector() {
  const txt = await (await fetch(METRICS)).text();
  const out = {};
  for (const line of txt.split('\n')) {
    const m = line.match(/^otelcol_exporter_(sent|send_failed)_(spans|log_records|metric_points)(?:_total)?\{([^}]*)\}\s+([0-9.e+]+)/);
    if (!m || !m[3].includes(`exporter="${EXPORTER}"`)) continue;
    const k = `${m[1]}_${m[2]}`;
    out[k] = (out[k] || 0) + Number(m[4]);
  }
  return out;
}

if (cmd === 'key') {
  const c = await login(read(a1));
  const r = await c.post('/api/tokens', { environment: 'production' });
  if (r.status !== 201) throw new Error(`key: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  process.stdout.write(r.json.plain);
} else if (cmd === 'snap') {
  const c = await login(read(a1));
  const usage = Object.fromEntries(((await c.get('/api/usage')).json?.signals || []).map((s) => [s.signal, { month_items: s.month_items, today_bytes: s.today_bytes }]));
  const red = ((await c.get('/api/red/services?range=15m&env=production')).json?.services || [])
    .map((r) => ({ service: r.service, rps: +r.rps.toFixed(3), error_rate: +(r.error_rate * 100).toFixed(2), p95_ms: +(+r.p95_ms).toFixed(1) }));
  const snap = { at: new Date().toISOString(), collector: await collector(), usage, red };
  writeFileSync(a2, JSON.stringify(snap, null, 2));
  console.log(JSON.stringify({ at: snap.at, collector: snap.collector, usage: snap.usage, services: red.length }));
} else if (cmd === 'diff') {
  const A = read(a1); const B = read(a2);
  const secs = (Date.parse(B.at) - Date.parse(A.at)) / 1000;
  const pairs = [['traces', 'spans'], ['logs', 'log_records'], ['metrics', 'metric_points']];
  const rows = pairs.map(([sig, k]) => {
    const sent = (B.collector[`sent_${k}`] || 0) - (A.collector[`sent_${k}`] || 0);
    const failed = (B.collector[`send_failed_${k}`] || 0) - (A.collector[`send_failed_${k}`] || 0);
    const metered = (B.usage[sig]?.month_items || 0) - (A.usage[sig]?.month_items || 0);
    return { signal: sig, sent, failed, metered, ratio: sent ? +(metered / sent).toFixed(4) : null };
  });
  console.log(`window ${Math.round(secs)} s (${A.at} -> ${B.at})`);
  console.log('| signal | collector sent | collector failed | platform metered | metered/sent |');
  console.log('|---|---:|---:|---:|---:|');
  for (const r of rows) console.log(`| ${r.signal} | ${r.sent} | ${r.failed} | ${r.metered} | ${r.ratio ?? '-'} |`);
  console.log(JSON.stringify({ secs, rows }));
} else {
  console.error('usage: ledger.mjs key|snap|diff ...'); process.exit(2);
}
