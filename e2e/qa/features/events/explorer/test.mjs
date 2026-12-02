// Events > Event explorer: search, facets, histogram by level and conventional fields.
import { CFG, ingest, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { sendEvents } from '../_data.mjs';

const run = `qaev-${CFG.runId}`;
const SPEC = {
  title: 'Events > Event explorer',
  objetivo: 'Verify search, filters, facets, the histogram by level and the conventional fields (title, status and source with fallback) of the business events sent as NDJSON.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-feat` environment'],
  passos: ['Send 21 NDJSON events and test invalid NDJSON', 'Fetch facets, search with type/status/source filters, free text, limit and order', 'Fetch the histogram by level', 'Open `/events?q=<run>` and the detail of an event (click on the row); empty state'],
  entrada: '- `run=qaev-<RUN>`\n- 10 x `qa.<run>.checkout.completed` (status success, source web 6 / mobile 4, amount 10..100)\n- 6 x `user.signup` (source web, title `signup N`)\n- 4 x `payment.failed` (status error, source mobile, message `card declined N`, amount 99.9)\n- 1 x `deploy.finished` with `level=WARNING`, `service=billing`, `message`\n- Broken NDJSON `{"event_type": "x", broken`',
  esperado: ['total 21', 'facets type 10/6/4, status success 10 / error 4, source web 12 / mobile 8', 'type=payment.failed: 4 with title = message', 'checkout: title = event_type', 'deploy: status warning, source billing', 'status=success&source=mobile: 4', 'text "card declined 2": 1', 'limit 5', 'newest first', 'histogram success 10, error 4, warning 1', 'invalid NDJSON: 400', 'screen lists the events; clicking the row opens the detail'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { t } = await sendEvents(f, c, key, run);
  const bad = await ingest(c, key, 'events', '{"event_type": "x", broken\n');
  f.check('invalid NDJSON refused (400)', bad.status === 400, `HTTP ${bad.status}`);
  const q = (p, extra = '') => c.get(`${p}?range=15m&q=${encodeURIComponent(run)}${extra}`);
  const all = await until(async () => { const x = await q('/api/events/facets'); return { done: Number(x.json?.total) >= 21, x }; }, { timeout: 180000 });
  const fac = all.x?.json || {};
  const val = (k, v) => Number((fac[k] || []).find((x) => x.value === v)?.n || 0);
  f.check('facets: total 21', Number(fac.total) === 21, fac.total);
  f.check('facets: type 10/6/4', val('type', t('checkout.completed')) === 10 && val('type', t('user.signup')) === 6 && val('type', t('payment.failed')) === 4);
  f.check('facets: status success 10, error 4', val('status', 'success') === 10 && val('status', 'error') === 4, JSON.stringify(fac.status));
  f.check('facets: source web 12, mobile 8', val('source', 'web') === 12 && val('source', 'mobile') === 8, JSON.stringify(fac.source));
  f.check('facets: environment qa-feat (from the key)', val('env', 'qa-feat') === 21, JSON.stringify(fac.env));
  const pf = await q('/api/events/search', `&type=${t('payment.failed')}`);
  f.check('search by type: 4, title = message', pf.json?.length === 4 && pf.json.every((e) => /card declined/.test(e.title)), `${pf.json?.length} ${pf.json?.[0]?.title}`);
  const co = await q('/api/events/search', `&type=${t('checkout.completed')}&limit=1`);
  f.check('title falls back to event_type', co.json?.[0]?.title === t('checkout.completed'), co.json?.[0]?.title);
  const dep = await q('/api/events/search', `&type=${t('deploy.finished')}`);
  f.check('status from level, source from service', dep.json?.[0]?.status === 'warning' && dep.json?.[0]?.source === 'billing', `${dep.json?.[0]?.status} / ${dep.json?.[0]?.source}`);
  f.check('status=success & source=mobile: 4', (await q('/api/events/search', '&status=success&source=mobile')).json?.length === 4);
  const txt = await c.get(`/api/events/search?range=15m&q=${encodeURIComponent('card declined 2')}`);
  f.check('free text "card declined 2": 1', (txt.json || []).filter((e) => e.event_type === t('payment.failed')).length === 1, `${txt.json?.length}`);
  f.check('limit 5', (await q('/api/events/search', '&limit=5')).json?.length === 5);
  const ts = (pf.json || []).map((e) => e.ts);
  f.check('newest first', ts.every((v, i) => i === 0 || ts[i - 1] >= v));
  const lv = {}; for (const b of (await q('/api/events/histogram')).json?.buckets || []) lv[b.level] = (lv[b.level] || 0) + Number(b.n);
  f.check('histogram: success 10, error 4, warning 1', lv.success === 10 && lv.error === 4 && lv.warning === 1, JSON.stringify(lv));
  await f.screen(`/events?q=${encodeURIComponent(run)}&range=15m`, { label: 'Event explorer', expect: [t('checkout.completed'), 'card declined'],
    crops: [{ name: 'events-table', selector: '#main table', maxHeight: 700, caption: 'Events of the run' }, { name: 'events-facets-status', text: 'Event type', caption: 'Facets (status, type, source, environment)' }] });
  // Click on a row: does it open a detail? (known: "Events rows do not open a detail")
  const { page } = await f.browser();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${CFG.url}/events?q=${encodeURIComponent(run)}&type=${encodeURIComponent(t('payment.failed'))}&range=15m&theme=kanagawa`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  const before = await page.evaluate(() => document.body.innerText.length);
  await page.evaluate(() => document.querySelector('#main tbody tr td')?.click());
  await new Promise((r) => setTimeout(r, 1500));
  const opened = await page.evaluate(() => !!document.querySelector('aside.card, [role=dialog]'));
  f.uxc('clicking a row opens the event detail', opened, opened ? 'panel opened' : `no panel (text ${before} -> ${await page.evaluate(() => document.body.innerText.length)})`);
  if (opened) await f.crop(page, 'events-detail', { selector: 'aside.card, [role=dialog]' }, 'Detail of a payment.failed event');
  else f.bug({ sev: 'low', title: 'Event explorer: clicking a row does not open the event detail', known: 'production-readiness "Events rows do not open a detail"', detail: 'Clicking the first cell neither opens a panel nor navigates.' });
  await f.emptyState(`/events?q=${encodeURIComponent('zzz-qa-none-' + run)}&range=15m`, { label: 'Events with no result', want: /No events match/i, crop: { name: 'events-empty', text: 'No events match', caption: 'Empty state' } });
});
