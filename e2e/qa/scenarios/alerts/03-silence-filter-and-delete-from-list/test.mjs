// Alerts, scenario 03: in the list, filter by state and by text, silence (Mute) one rule and
// delete another with confirmation.
import { scenario } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService, until } from '../../lib/data.mjs';
import { acceptDialogs, apmRule, createRule, waitState } from '../_data.mjs';

const web = name('app'); const api = name('frete'); const hot = name('frete-dispara'); const calm = name('frete-calmo');
const RUN = hot.replace(/-frete-dispara$/, '');
const rowNames = (t) => t.page.$$eval('#main table tbody tr', (rs) => rs.map((r) => r.innerText.replace(/\s+/g, ' ')));
const rowButton = (t, rule, title) => t.page.evaluate((n, ti) => { const r = [...document.querySelectorAll('#main table tbody tr')].find((x) => x.innerText.includes(n)); const b = r && [...r.querySelectorAll('button, a')].find((x) => x.title === ti); b?.click(); return !!b; }, rule, title);
await scenario(import.meta.url, {
  title: 'Alerts: filter, silence and delete from the list',
  objetivo: 'In the rule list, the All/Firing/OK/Muted filters and the text search work; the silence button turns evaluation off (like "Mute" in Datadog) and the delete button asks for confirmation and removes the rule.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send 40 `app -> frete` requests, 10 with an error', 'Create through the API `frete-dispara` (> 10 %) and `frete-calmo` (> 90 %); wait for firing and OK', 'Open Alerts, type `<RUN>` in "Filter"', 'Click "Firing", then "OK", then "All"', 'Click the bell (Mute) of `frete-dispara`; click "Muted"', 'Click Unmute', 'Delete `frete-calmo` with the trash can (confirm)'],
  entrada: '- `qa-s-<RUN>-frete`: 40 x `GET /frete`, 10 with HTTP 500 (25 %)\n- `qa-s-<RUN>-frete-dispara`: error_rate > 0.1; `qa-s-<RUN>-frete-calmo`: error_rate > 0.9',
  esperado: ['Text filter: 2 rows, the firing one first', 'Firing: only frete-dispara; OK: only frete-calmo', 'Mute: "Muted" badge, API enabled=false, shows in the Muted filter', 'Unmute: enabled=true', 'Delete: gone from the list and the API answers 404', 'KPI "Firing" equal to `/api/alerts/summary`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(40, { op: '/frete', errors: 10, durMs: 40, startAgoMs: 120000, spreadMs: 1000 }) });
  await waitService(c, api, { calls: 40 });
  const hid = await createRule(f, c, apmRule(hot, api, 0.1), 'create frete-dispara');
  const cid = await createRule(f, c, apmRule(calm, api, 0.9), 'create frete-calmo');
  f.check('frete-dispara firing', (await waitState(c, hid, 'firing')).done);
  f.check('frete-calmo OK', (await waitState(c, cid, 'ok')).done);
  const t = await f.desk('/alerts');
  acceptDialogs(t.page);
  const by = (await c.get('/api/alerts/summary')).json?.by_state || {};
  const kf = await t.page.$$eval('#main .kpi', (els) => els.find((e) => /^\s*firing\s*$/i.test(e.querySelector('.kpi-label')?.textContent || ''))?.querySelector('.kpi-value')?.textContent.trim()).catch(() => null);
  f.ui('KPI Firing equal to the API', Number(kf) === (by.firing || 0), `screen ${kf} / API ${by.firing}`);
  await t.type('Filter', RUN);
  let rows = await rowNames(t);
  f.ui('text filter: 2 rows, the firing one first', rows.length === 2 && rows[0].includes(hot), rows.join(' || ').slice(0, 220));
  await t.click('Firing', { within: '#main .segmented', exact: true });
  rows = await rowNames(t);
  f.ui('Firing filter: only frete-dispara', rows.length === 1 && rows[0].includes(hot), rows.join(' || ').slice(0, 200));
  await t.click('OK', { within: '#main .segmented', exact: true });
  rows = await rowNames(t);
  f.ui('OK filter: only frete-calmo', rows.length === 1 && rows[0].includes(calm), rows.join(' || ').slice(0, 200));
  await t.click('All', { within: '#main .segmented', exact: true });
  f.ui('click the "Mute" bell of frete-dispara', await rowButton(t, hot, 'Mute'));
  const muted = await until(async () => ({ done: (await c.get(`/api/alerts/${hid}`)).json?.enabled === false }), { timeout: 15000, every: 1000 });
  f.check('API: frete-dispara with enabled=false', muted.done);
  await t.see('Muted', { label: '"Muted" badge on the row' });
  await t.click('Muted', { within: '#main .segmented', exact: true });
  rows = await rowNames(t);
  f.ui('Muted filter: only frete-dispara', rows.length === 1 && rows[0].includes(hot), rows.join(' || ').slice(0, 200));
  await t.shot('muted', { selector: '#main table' }, 'Silenced rule in the Muted filter');
  f.ui('click "Unmute"', await rowButton(t, hot, 'Unmute'));
  const un = await until(async () => ({ done: (await c.get(`/api/alerts/${hid}`)).json?.enabled === true }), { timeout: 15000, every: 1000 });
  f.check('API: Unmute sets enabled=true again', un.done);
  await t.click('All', { within: '#main .segmented', exact: true });
  f.ui('click the trash can of frete-calmo (confirm accepted)', await rowButton(t, calm, 'Delete'));
  await t.notSee(calm, { label: 'frete-calmo disappears from the list' });
  f.check('API: deleted rule answers 404', (await c.get(`/api/alerts/${cid}`)).status === 404);
  t.clean();
});
