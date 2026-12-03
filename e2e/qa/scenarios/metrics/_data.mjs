// Known metrics for the Metrics scenarios: a gauge with 2 queues, a counter with 2 routes, a gauge in bytes.
import { CFG, ingest, otlpMetrics, until } from '../../../lib/oop.mjs';
export { seeFrame, frameSrc, frameText, showGrafana } from '../logs/_data.mjs';

const p = `s_${CFG.runId}`;
/** Prometheus name of a scenario metric: qa_s_<RUN>_<x>. */
export const metric = (x) => `qa_${p}_${x}`;
export const service = `qa-s-${CFG.runId}-metricas`;

export async function sendMetrics(f, c, key) {
  const times = [240000, 210000, 180000, 150000, 120000, 90000, 60000];
  const ms = [
    { name: `qa.${p}.fila.tamanho`, unit: '{item}', type: 'gauge', points: times.flatMap((agoMs, i) => [{ agoMs, value: 10 + i, attrs: { queue: 'emails' } }, { agoMs, value: 4, attrs: { queue: 'sms' } }]) },
    { name: `qa.${p}.pedidos`, unit: '{request}', type: 'sum', points: times.flatMap((agoMs, i) => [{ agoMs, value: i * 300, attrs: { route: '/api/a' } }, { agoMs, value: i * 150, attrs: { route: '/api/b' } }]) },
    { name: `qa.${p}.payload.tamanho`, unit: 'By', type: 'gauge', points: times.map((agoMs) => ({ agoMs, value: 2048 })) },
  ];
  const r = await ingest(c, key, 'metrics', otlpMetrics({ 'service.name': service, 'cloud.region': 'sa-east-1' }, ms));
  f.check('metrics accepted (HTTP 200)', r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 100)}`);
  // Waits until the last sample of each one reaches VictoriaMetrics.
  const w = await until(async () => {
    const a = await c.promql(`count(last_over_time(${metric('fila_tamanho')}[5m]))`);
    const b = await c.promql(`sum(last_over_time(${metric('pedidos_total')}[5m]))`);
    return { done: Number(a[0]?.value?.[1]) === 2 && Number(b[0]?.value?.[1]) === 2700 };
  }, { timeout: 180000, every: 4000 });
  f.check('API: series in VictoriaMetrics (2 queues, counter 2700)', w.done);
}

/** Instant value via PromQL (Grafana proxy): [{ metric, value }]. */
export async function instant(c, q) { return (await c.promql(q)).map((r) => ({ m: r.metric, v: Number(r.value[1]) })); }

/**
 * Runs a query in the Metrics explorer box "Query A": types it, closes the
 * suggestion list (Enter would pick a suggestion instead) and presses Enter.
 */
export async function runQuery(t, q, label) {
  await t.type('textarea[aria-label="Query A"]', q, { label: label || `type "${q.slice(0, 60)}" into Query A` });
  await t.press('Escape');
  await t.press('Enter');
  await new Promise((r) => setTimeout(r, 1000));
}

/** Suggestions the query box "Query A" offers after typing `prefix` (the autocomplete list). */
export async function suggestions(t, prefix) {
  await t.type('textarea[aria-label="Query A"]', prefix, { label: `type "${prefix}" into Query A` });
  await t.page.waitForSelector('#main [role=listbox] [role=option]', { timeout: 10000 }).catch(() => {});
  const opts = await t.page.$$eval('#main [role=listbox] [role=option]', (xs) => xs.map((o) => o.innerText.trim()));
  await t.press('Escape');
  return opts;
}
