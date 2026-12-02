// Known data for the AI scenarios: GenAI spans (OpenTelemetry GenAI
// semantic conventions) with exact tokens, under a scenario service
// (qa-s-<RUN>-...), and the expected cost computed with the price table the
// API itself returns (price per million tokens).
import { CFG, ingest, otlpTraces, randHex, until } from '../../../lib/oop.mjs';

export { randHex };

/** One model call: { model, input, output, error?, durMs?, provider?, attrs? }. */
export function chat(m, { traceId, parent, startMs }) {
  return {
    traceId, spanId: randHex(16), ...(parent ? { parentSpanId: parent } : {}), name: `chat ${m.model}`, kind: 3,
    startMs, durMs: m.durMs ?? 1200, error: m.error,
    attrs: {
      'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': m.provider || 'anthropic',
      'gen_ai.request.model': m.model, 'gen_ai.response.model': m.model,
      'gen_ai.usage.input_tokens': m.input, 'gen_ai.usage.output_tokens': m.output, ...(m.attrs || {}),
    },
  };
}

/** A tool span (execute_tool). */
export function tool(name, { traceId, parent, startMs, durMs = 80 }) {
  return { traceId, spanId: randHex(16), parentSpanId: parent, name: `execute_tool ${name}`, kind: 1, startMs, durMs, attrs: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': name } };
}

/** An invoke_agent root span; returns { traceId, root, span }. */
export function agent(name, { startMs = 90000, durMs = 30000 } = {}) {
  const traceId = randHex(32); const root = randHex(16);
  return { traceId, root, span: { traceId, spanId: root, name: `invoke_agent ${name}`, kind: 2, startMs, durMs, attrs: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': name, 'gen_ai.provider.name': 'anthropic' } } };
}

/** Standalone calls (one trace each) from a list of models. */
export function calls(list, startMs = 80000) {
  return list.map((m, i) => chat(m, { traceId: randHex(32), startMs: startMs - i * 1500 }));
}

/** Sends the service's spans and checks the 200. */
export async function send(f, c, key, svc, spans, label = 'GenAI spans') {
  const r = await ingest(c, key, 'traces', otlpTraces({ 'service.name': svc, 'deployment.environment.name': key.environment || CFG.environment }, spans));
  f.check(`${label} ingestion accepted (HTTP 200)`, r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 100)}`);
  return r;
}

/** The account's price table (catalog + custom prices). */
export async function prices(c) {
  return (await c.get('/api/llm/settings')).json?.prices || [];
}

/** Price that applies to a model: a custom entry wins; otherwise the longest prefix. */
export function priceOf(catalog, model) {
  const m = model.toLowerCase();
  const hits = catalog.filter((p) => m.startsWith(p.model));
  const pick = (xs) => xs.sort((a, b) => b.model.length - a.model.length)[0];
  return pick(hits.filter((p) => p.custom)) || pick(hits.filter((p) => !p.custom)) || null;
}

/** Cost of a call without cache: input x input price + output x output price. */
export function cost(catalog, m) {
  const p = priceOf(catalog, m.model);
  return p ? (m.input * p.input + m.output * p.output) / 1e6 : 0;
}

/** Waits until the filtered overview has `calls` model calls. */
export async function waitOverview(c, q, n, { timeout = 200000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/llm/overview?${q}`);
    const ov = r.json?.overview;
    return { done: ov?.totals?.calls >= n, ov, j: r.json, status: r.status };
  }, { timeout, every: 5000 });
}

/** Waits until the run (trace) shows up in /api/llm/runs. */
export async function waitRun(c, q, traceId, test = () => true, { timeout = 200000 } = {}) {
  return until(async () => {
    const r = await c.get(`/api/llm/runs?${q}`);
    const run = (r.json?.runs || []).find((x) => x.trace_id === traceId);
    return { done: !!run && test(run, r.json), run, j: r.json };
  }, { timeout, every: 5000 });
}

/** Money formatting identical to the portal's (apps/portal/src/lib/alerts.js usd). */
export function usd(v) {
  if (!Number.isFinite(v)) return '—';
  if (v !== 0 && Math.abs(v) < 0.01) return `$${Number(v.toPrecision(2))}`;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }).format(v);
}
export function count(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}
export const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/** Cell texts of a row (table inside the card whose title is `card`) that contains `text`. */
export async function rowCells(page, text, card) {
  return page.evaluate((txt, cardTitle) => {
    const cards = [...document.querySelectorAll('#main section, #main .card')];
    const scope = cardTitle ? cards.filter((s) => (s.querySelector('h2,h3,.card-header')?.innerText || '').trim().toLowerCase().startsWith(cardTitle.toLowerCase())) : [document.querySelector('#main')];
    for (const s of scope) {
      const tr = [...s.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(txt));
      if (tr) return [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim());
    }
    return null;
  }, text, card);
}

/** Value of a KPI by its label. */
export async function kpi(page, label) {
  return page.evaluate((l) => {
    const k = [...document.querySelectorAll('#main .kpi')].find((x) => (x.querySelector('.kpi-label')?.innerText || '').trim().toLowerCase().startsWith(l.toLowerCase()));
    return k ? { value: (k.querySelector('.kpi-value')?.innerText || '').replace(/\s+/g, ' ').trim(), all: k.innerText.replace(/\s+/g, ' ').trim() } : null;
  }, label);
}

/**
 * After clicking a run: the trace page must show the steps. The runs come
 * from spans indexed as logs (LogsQL), the trace comes from the trace
 * store, which can lag behind: measures the lag and records it.
 */
export async function traceSteps(f, t, c, traceId, sentAt, texts) {
  const end = Date.now() + 20000; let tx = '';
  const all = () => texts.every((x) => tx.includes(x));
  while (Date.now() < end) { tx = await t.text(); if (all()) break; await new Promise((r) => setTimeout(r, 700)); }
  const first = f.uxc('trace shows the steps right after the click (20 s)', all(), all() ? '' : 'trace not available yet');
  if (first) return;
  const shown = (await t.text()).replace(/\s+/g, ' ').slice(0, 160);
  await t.shot('trace-404', { selector: '#main' }, 'Trace still not found right after clicking the run');
  const w = await until(async () => ({ done: (await c.get(`/api/traces/${traceId}`)).status === 200 }), { timeout: 240000, every: 5000 });
  const lag = Math.round((Date.now() - sentAt) / 1000);
  f.info('trace available in /api/traces', `${w.done ? `${lag} s` : 'not'} after sending`);
  f.bug({ sev: 'low', title: 'Agent runs lists the run before the trace exists: the click opens a "not found" trace', detail: `The run shows up in /api/llm/runs (spans read via LogsQL) within seconds, but /api/traces/${traceId} answers 404 until ~${lag} s after sending; the trace page showed: "${shown}". Suggestion: a trace page saying "still indexing, try again in a moment" with an automatic retry, or open the spans from the same index the list uses.` });
  await t.open(`/traces/${traceId}`);
  await t.see(texts, { label: 'trace shows the steps once it is available', timeout: 45000 });
}

/** State of a button by its text: 'missing' | 'disabled' | 'enabled'. */
export async function buttonState(page, text) {
  return page.evaluate((txt) => {
    const b = [...document.querySelectorAll('#main button')].find((x) => x.innerText.trim().toLowerCase().startsWith(txt.toLowerCase()));
    return !b ? 'missing' : b.disabled ? 'disabled' : 'enabled';
  }, text);
}
