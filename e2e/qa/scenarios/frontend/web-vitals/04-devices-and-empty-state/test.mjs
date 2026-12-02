// Frontend > Web vitals, scenario 04: the Devices card separates phone and desktop and leads to the
// device's sessions; the page does not filter vitals by device/page; an environment without data shows the empty state.
import { scenario } from '../../../lib/scenario.mjs';
import { RUN, UA, html, serve, sleep, snippet, visitor, waitSessions } from '../../_rum.mjs';

const PAGE = `/loja-${RUN}`;
await scenario(import.meta.url, {
  title: 'Frontend > Web vitals: devices, drill-down to sessions and empty state',
  objetivo: 'Phone and desktop LCP are different worlds: the user expects to see the split by device, filter the vitals by it (as in Datadog RUM or New Relic Browser) and reach the sessions of a device. Without data, the page says how to install the SDK.',
  pre: ['Account `e2e-tests` with a session, `rum` module turned on', 'Browser snippet with the key of the `qa-scn` environment'],
  passos: ['2 iPhone visitors (390x844, touch) and 1 desktop visitor on `/loja-<RUN>`', 'Check `/api/rum/top?dimension=device_type` with `attr.run`', 'Open Frontend > Web vitals, qa-scn environment, 15 min; check the Devices card', 'Click "mobile" in the Devices card and search for `<RUN>`', 'Look on the page for a filter by device or page for the vitals; check `/api/rum/vitals?device_type=mobile`', 'Open `/rum?env=qa-s-<RUN>-vazio`'],
  entrada: '- 2 sessions with an iPhone user agent (iOS 18.5, Safari), 1 with Chrome desktop Linux\n- all with attribute `run=<RUN>`',
  esperado: ['API: mobile 2 sessions, desktop 1', 'Devices card with the mobile and desktop rows', 'Click: `/sessions?device_type=mobile`, and with the `<RUN>` search 2 sessions', 'Vitals filterable by device (known gap RUM-15 if not)', 'Empty: "No sessions in this range" and "Install the browser SDK" leading to `/setup?method=browser`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const base = await serve(f, snippet(c, key), { [PAGE]: html('Loja', '<h1>Loja</h1><p>Vitrine.</p>') });
  for (let i = 0; i < 2; i++) await visitor(f, { ua: UA.iphone, mobile: true }, async (p) => { await p.goto(`${base}${PAGE}`, { waitUntil: 'load' }); await sleep(1500); });
  await visitor(f, {}, async (p) => { await p.goto(`${base}${PAGE}`, { waitUntil: 'load' }); await sleep(1500); });
  const ws = await waitSessions(c, 3);
  f.check('3 sessions of the run recorded', ws.ss?.length === 3, `${ws.ss?.length}`);
  const env = key.environment;
  const top = (await c.get(`/api/rum/top?dimension=device_type&range=15m&env=${env}&attr.run=${RUN}`)).json?.rows || [];
  const dev = Object.fromEntries(top.map((r) => [r.value, r.sessions]));
  f.check('API top device_type: mobile 2, desktop 1', dev.mobile === 2 && dev.desktop === 1, JSON.stringify(dev));

  const t = await f.desk(`/rum?range=15m&env=${env}`);
  await t.see('Devices');
  const devRows = await t.page.evaluate(() => { const s = [...document.querySelectorAll('#main section')].find((x) => x.querySelector('h2')?.innerText.trim() === 'Devices'); return s ? [...s.querySelectorAll('tbody tr')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()) : []; });
  f.ui('Devices card lists mobile and desktop', devRows.some((x) => /^mobile/i.test(x)) && devRows.some((x) => /^desktop/i.test(x)), JSON.stringify(devRows));
  await t.shot('devices', { text: 'Devices' }, 'Devices card (sessions in the period)');
  const hasFilter = await t.page.evaluate(() => [...document.querySelectorAll('#main select, #main input, #main [role=combobox]')].length);
  const all = (await c.get(`/api/rum/vitals?range=15m&env=${env}`)).json;
  const mob = (await c.get(`/api/rum/vitals?range=15m&env=${env}&device_type=mobile`)).json;
  const ignored = mob?.page_views === all?.page_views;
  f.info('filter controls in the main area of Web vitals', String(hasFilter));
  f.info('page_views: no filter vs. device_type=mobile', `${all?.page_views} vs. ${mob?.page_views}`);
  if (hasFilter === 0 || ignored) {
    f.uxc('Web vitals filters by device/page', false, `${hasFilter} controls; device_type=mobile ${ignored ? 'ignored by the API' : 'accepted by the API'}`);
    f.bug({ sev: 'medium', known: 'RUM-15 (qa/rum/FINDINGS.md)', title: 'Web vitals has no filter by device, page or attribute', detail: `The page only has environment and period (WebVitals.jsx calls api.rumVitals(range, env)); you cannot see phone vs. desktop LCP, nor the LCP of a page/release. In the API, /api/rum/vitals?device_type=mobile ${ignored ? `answers 200 with all page views (${all?.page_views}): the parameter is silently ignored (apps/services/internal/api/rum.go rumWindow only reads range, env, attr.* and bots)` : 'filters'}.` });
  }
  await t.clickRow('mobile', { selector: '#main section tbody tr' });
  t.expectUrl(/\/sessions\?device_type=mobile/);
  await t.type('user, url, attribute', RUN, { enter: true });
  await t.see('2 sessions', { label: 'mobile sessions of the run: 2' });
  const n = await t.rows();
  f.ui('2 rows, all iOS mobile', n === 2 && (await t.page.$$eval('#main tbody tr', (trs) => trs.every((r) => /iOS/.test(r.innerText) && /mobile/i.test(r.innerText)))), `${n} rows`);
  await t.shot('sessoes-mobile', { text: '2 sessions' }, 'Mobile sessions of the scenario');

  await t.open(`/rum?range=15m&env=qa-s-${RUN}-vazio`);
  await t.see(['No sessions in this range', 'Install the browser SDK'], { label: 'empty state with a call to install the SDK' });
  const href = await t.page.evaluate(() => [...document.querySelectorAll('#main a')].find((a) => a.innerText.includes('Install the browser SDK'))?.getAttribute('href'));
  f.ui('"Install the browser SDK" leads to /setup?method=browser', href === '/setup?method=browser', href);
  await t.shot('vazio', { text: 'No sessions in this range' }, 'Web vitals empty state');
  t.clean();
});
