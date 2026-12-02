// Browser check of the dashboard freedom work (docs/dashboards.md) on make
// dev: a board with every panel kind (text, number with threshold, gauge,
// pie, bars over time, line with a threshold line, computed table, lists of
// spans and logs) renders with data and without console errors or failed
// API calls; the editor offers Spans and Text and previews a spans query;
// the phone width has no horizontal scroll. Screenshots go to the directory
// given as the first argument.
//   OOP_URL=http://localhost:18080 node tests/dashboards-freedom-ui.mjs /tmp/shots
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const base = process.env.OOP_URL || 'http://localhost:18080';
const out = process.argv[2] || '.dev/dashboards-freedom-ui';
const login = process.env.OOP_LOGIN || 'alice';
const password = process.env.OOP_PASSWORD || 'alice-password-123';
await mkdir(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) problems.push(`console: ${m.text()}`); });
// The login page asks /api/me before signing in (401 is expected there).
page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !r.url().endsWith('/api/me')) problems.push(`${r.status()} ${r.url()}`); });
page.on('pageerror', (e) => problems.push(`page: ${e.message}`));

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  -> ${detail}`}`);
};
const api = (method, path, body) => page.evaluate(async (m, p, b) => {
  const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
}, method, path, body);
const settle = (ms = 3500) => new Promise((r) => setTimeout(r, ms));

const board = {
  title: `Freedom check ${Date.now().toString(36)}`, description: 'Every panel kind', tags: ['e2e'], panels: [
    { title: 'About', source: 'text', viz: 'text', width: 3, text: '## Checkout on-call\n- Owner: **payments team**\n- Runbook: [wiki](https://example.com/runbook)' },
    { title: 'Spans per minute', source: 'spans', viz: 'number', width: 3, query: 'rate(count(), 1 minute) FROM spans', thresholds: [{ value: 1, color: 'warn' }] },
    { title: 'Checkout p95', source: 'spans', viz: 'gauge', width: 3, unit: 'ms', min: 0, max: 1500, query: "p95(duration) FROM spans WHERE service = 'checkout'", thresholds: [{ value: 500, color: 'warn' }, { value: 1000, color: 'crit' }] },
    { title: 'Spans by service', source: 'spans', viz: 'pie', width: 1, query: 'count() FROM spans BY service LIMIT 20' },
    { title: 'Errors per minute', source: 'spans', viz: 'stacked', width: 1, query: 'rate(count(), 1 minute) FROM spans WHERE error = true BY service TIMESERIES 5m' },
    { title: 'p95 with SLO line', source: 'spans', viz: 'line', width: 2, unit: 'ms', query: "p95(duration) FROM spans WHERE kind = 'server' BY service TIMESERIES", thresholds: [{ value: 600, color: 'crit' }] },
    { title: 'Average ticket', source: 'events', viz: 'table', width: 1, query: "sum(amount) / count() AS ticket, count() AS orders FROM events WHERE type = 'checkout.completed' BY country LIMIT 10" },
    { title: 'Slowest spans', source: 'spans', viz: 'list', width: 1, query: 'service, name, duration, error, trace_id FROM spans WHERE duration > 100 LIMIT 30' },
    { title: 'Latest logs', source: 'logs', viz: 'list', width: 2, query: '* FROM logs LIMIT 40' },
  ],
};

await page.goto(`${base}/login`, { waitUntil: 'networkidle2' });
const res = await api('POST', '/api/auth/login', { login, password });
check('login', res.status === 200, res.status);
const created = await api('POST', '/api/dashboards', board);
check('board with every panel kind is accepted', created.status === 201 || created.status === 200, JSON.stringify(created.body));
const id = created.body?.id;

await page.goto(`${base}/dashboards/${id}`, { waitUntil: 'networkidle2' });
await settle();
await page.screenshot({ path: `${out}/board.png`, fullPage: true });
const facts = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.dg-cell')];
  const card = (title) => cards.find((c) => c.querySelector('.dp-title')?.innerText?.includes(title)) || cards.find((c) => c.innerText.includes(title));
  const num = card('Spans per minute')?.querySelector('.ds-stat-value');
  const grid = document.querySelector('.dg')?.getBoundingClientRect().width || 1;
  return {
    cells: cards.length,
    // Old boards (width 3 = a third) land on the 24-column grid as 8 columns.
    thirds: cards.filter((c) => Math.abs(c.getBoundingClientRect().width - (grid - 20) / 3) < 4).length,
    textH2: card('About')?.querySelector('.nb-md h2')?.innerText || '',
    link: card('About')?.querySelector('a')?.getAttribute('href') || '',
    number: num?.innerText || '',
    numberColored: !!num?.style.color,
    gauge: !!card('Checkout p95')?.querySelector('.ds-gauge svg path[stroke-dasharray]'),
    gaugeValue: card('Checkout p95')?.querySelector('.ds-gauge-text')?.textContent || '',
    pieSlices: card('Spans by service')?.querySelectorAll('.ds-pie svg path').length || 0,
    stacked: !!card('Errors per minute')?.querySelector('canvas'),
    line: !!card('p95 with SLO line')?.querySelector('canvas'),
    ticketRows: card('Average ticket')?.querySelectorAll('tbody tr').length || 0,
    ticketHead: card('Average ticket')?.querySelector('thead')?.innerText || '',
    spanRows: card('Slowest spans')?.querySelectorAll('tbody tr').length || 0,
    spanHead: card('Slowest spans')?.querySelector('thead')?.innerText || '',
    logRows: card('Latest logs')?.querySelectorAll('tbody tr').length || 0,
    errors: [...document.querySelectorAll('.dp .error, .dp [role=alert], .dp-err')].map((e) => e.innerText || e.title).filter(Boolean),
  };
});
check('9 panels on the grid, 3 of them a third wide', facts.cells === 9 && facts.thirds === 3, JSON.stringify([facts.cells, facts.thirds]));
check('text panel renders markdown with a safe link', facts.textH2 === 'Checkout on-call' && facts.link === 'https://example.com/runbook', JSON.stringify([facts.textH2, facts.link]));
check('number from rate() is colored by its threshold', /\d/.test(facts.number) && facts.numberColored, facts.number);
check('gauge draws its arc and value', facts.gauge && /ms|s/.test(facts.gaugeValue), facts.gaugeValue);
check('pie has slices', facts.pieSlices >= 2, facts.pieSlices);
check('bars over time and line charts draw', facts.stacked && facts.line);
check('computed column (sum / count) in a table', facts.ticketRows > 0 && /ticket/i.test(facts.ticketHead), JSON.stringify([facts.ticketRows, facts.ticketHead]));
check('list of slow spans with duration in ms', facts.spanRows > 0 && /duration \(ms\)/i.test(facts.spanHead), JSON.stringify([facts.spanRows, facts.spanHead]));
check('list of logs (* = default columns)', facts.logRows > 0, facts.logRows);
check('no panel shows an error', facts.errors.length === 0, facts.errors.join(' | '));

// Editor: Spans and Text sources, a spans example previews data.
await page.goto(`${base}/dashboards/${id}?edit=1`, { waitUntil: 'networkidle2' });
await settle(1500);
const clickText = (sel, txt) => page.evaluate((s, t) => {
  const el = [...document.querySelectorAll(s)].find((e) => e.innerText.trim().split('\n')[0].trim() === t);
  if (el) el.click();
  return !!el;
}, sel, txt);
await clickText('button', 'Add');
await settle(300);
check('editor opens a new panel', await clickText('.menu button', 'Panel'));
await settle(800);
check('Spans source is offered', await clickText('button', 'Spans'));
await settle(800);
await clickText('button', 'Examples');
await settle(300);
check('a spans example is offered', await clickText('.menu button', 'Latency p95 by operation'));
await settle(3000);
const preview = await page.evaluate(() => document.querySelector('.pe-preview')?.innerText || '');
check('preview of the spans example has rows', /p95_ms/i.test(preview) && !/failed|unreachable/i.test(preview), preview.slice(0, 200));
await page.screenshot({ path: `${out}/editor-spans.png`, fullPage: false });
check('Text visualization is offered', await clickText('.vp button', 'Text'));
await settle(500);
const textArea = await page.evaluate(() => !!document.querySelector('.pe textarea[maxlength="8000"]'));
check('text panel editor shows a markdown box', textArea);

await page.keyboard.press('Escape');
await settle(300);
await clickText('button', 'Exit edit');

// Phone width.
await page.setViewport({ width: 390, height: 844 });
await page.goto(`${base}/dashboards/${id}`, { waitUntil: 'networkidle2' });
await settle();
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check('no horizontal scroll at phone width', overflow <= 1, overflow);
await page.screenshot({ path: `${out}/phone.png`, fullPage: true });

const del = await api('DELETE', `/api/dashboards/${id}`);
check('board deleted', del.status === 204 || del.status === 200, del.status);
check('no console errors or failed API calls', problems.length === 0, problems.slice(0, 5).join(' | '));

await browser.close();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
