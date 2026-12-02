// APM > Errors: error groups (type + normalized message), occurrences, stack trace.
import { CFG, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { send, requests } from '../_send.mjs';

const R = CFG.runId;
const web = `qa-err-${R}-web`; const api = `qa-err-${R}-api`;
const SPEC = {
  title: 'APM > Errors',
  objetivo: 'Verify that identical exceptions become one group with the exact count, that different messages become different groups, and that the detail shows the stack trace and sample traces.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment'],
  passos: ['Send 20 requests: 6 with `PaymentDeclined: card declined by issuer`, 3 with `InventoryError: sku 123 out of stock` (normalized number), the rest ok', 'Poll `GET /api/errors?range=1h` until both groups show up', 'Fetch the detail of the PaymentDeclined group', 'Open `/errors` (checking the KPIs while loading) and `/errors/<fingerprint>`', 'Empty state at `/errors?env=qa-vazio`'],
  entrada: '- `qa-err-<RUN>-web` -> `qa-err-<RUN>-api`, `POST /api/pay`\n- 6 x `PaymentDeclined` / `card declined by issuer`\n- 3 x `InventoryError` / `sku 12345 out of stock` (does the number change per call? no: the same)\n- 11 x success',
  esperado: ['PaymentDeclined group with 6 occurrences in the range', 'InventoryError group with 3', 'Detail with a stack trace containing `app.js:42` and sample traces', 'Screen lists both groups; KPIs do not show 0 while loading (known issue)'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await send(f, c, key, { caller: web, callee: api, requests: [
    ...requests(6, { op: '/api/pay', method: 'POST', errors: 6, errorType: 'PaymentDeclined', errorMessage: 'card declined by issuer', startAgoMs: 120000, spreadMs: 2000 }),
    ...requests(3, { op: '/api/pay', method: 'POST', errors: 3, errorType: 'InventoryError', errorMessage: 'sku 12345 out of stock', startAgoMs: 100000, spreadMs: 2000 }),
    ...requests(11, { op: '/api/pay', method: 'POST', startAgoMs: 90000, spreadMs: 2000 }),
  ] });
  const eg = await until(async () => {
    const r = await c.get('/api/errors?range=1h');
    const gs = (r.json?.groups || r.json || []).filter?.((x) => x.service === api) || [];
    const p = gs.find((g) => /PaymentDeclined/.test(g.type)); const i = gs.find((g) => /InventoryError/.test(g.type));
    return { done: p?.in_range >= 6 && i?.in_range >= 3, p, i, gs };
  }, { timeout: 240000, every: 5000 });
  f.check('PaymentDeclined group: 6 occurrences', eg.p?.in_range === 6, `${eg.p?.in_range} of 6 (${eg.p?.message})`);
  f.check('InventoryError group: 3 occurrences', eg.i?.in_range === 3, `${eg.i?.in_range} of 3 (${eg.i?.message})`);
  f.check('exactly 2 groups for api', eg.gs?.length === 2, `${eg.gs?.length}`);
  if (eg.p) {
    const d = await c.get(`/api/errors/${eg.p.fingerprint}`);
    f.check('detail: stack trace with app.js:42', d.status === 200 && /app\.js:42/.test(d.json?.stacktrace || ''), `HTTP ${d.status}`);
    f.check('detail: sample traces', (d.json?.sample_traces || []).length > 0, `${d.json?.sample_traces?.length}`);
  }
  const r = await f.screen(`/errors?range=1h`, { label: 'Errors', expect: ['PaymentDeclined', 'InventoryError'],
    before: async (p) => { await p.evaluate(() => { const el = document.querySelector('input[placeholder^="Filter by service"]'); return !!el; }); },
    crops: [{ name: 'errors-kpis', text: 'Occurrences in range', container: '.kpis, .grid', caption: 'Errors KPIs' }, { name: 'errors-groups', text: 'PaymentDeclined', container: 'tr', caption: 'PaymentDeclined group with 6 occurrences' }] });
  // Known issue: KPIs show "0" while loading (Errors.jsx:28).
  const early = f.ux.find((u) => u.path.startsWith('/errors') && u.variant === 'dark')?.early_text || '';
  f.info('Errors text in the first frame', early.replace(/\s+/g, ' ').slice(0, 160));
  if (/Occurrences in range\s*0\b/i.test(early)) f.bug({ sev: 'low', title: 'Errors: KPIs show 0 while loading', known: 'production-readiness "Errors KPIs show 0"', detail: `First frame: "${early.replace(/\s+/g, ' ').slice(0, 120)}"` });
  if (eg.p) await f.screen(`/errors/${eg.p.fingerprint}`, { label: 'Error detail', expect: ['card declined by issuer', 'Stack trace'],
    crops: [{ name: 'error-stack', text: 'Stack trace', caption: 'Stack trace of the group' }, { name: 'error-kpis', text: 'Total occurrences', container: '.kpis, .grid', caption: 'Occurrences, service/operation, first/last seen' }] });
  await f.emptyState('/errors?range=1h&env=qa-vazio', { label: 'Errors with no data', want: /No errors in this range/i, crop: { name: 'errors-empty', text: 'No errors in this range', caption: 'Errors empty state' } });
});
