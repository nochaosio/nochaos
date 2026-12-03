// Overview, scenario 03: a firing alert shows up in the health strip ("N firing") and the link
// leads to the alert list, where the rule shows as Firing.
import { scenario } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService, until } from '../../lib/data.mjs';
import { ENV } from '../_data.mjs';

const web = name('app'); const api = name('pix'); const rule = name('pix-erro');
await scenario(import.meta.url, {
  title: 'Overview: firing alert shows up in the health strip',
  objetivo: 'On the Overview, the count of firing alerts ("firing" bell) is the same as in the API and leads to the alert list with the rule that fired, like "Triggered monitors" in Datadog.',
  pre: ['Account signed in as admin (alerts module on)', 'Key in the scenario environment `QA_ENV` (default `qa-scn`)'],
  passos: ['Send 40 requests `app -> pix` with 20 errors', 'Create the APM rule `qa-s-<RUN>-pix-erro` through the API: error_rate > 10 % over 15 min, fires immediately', 'Wait for the rule to be firing', 'Open `/?env=<QA_ENV>&range=15m` and read the "firing" counter', 'Compare with `/api/alerts/summary`', 'Click the counter, type the rule name in "Find a rule" and check it in the list'],
  entrada: '- `qa-s-<RUN>-pix`: 40 x `POST /pix`, 20 with HTTP 500 (50 %)\n- Rule: `{ kind: apm, config: { service: pix, metric: error_rate }, op: ">", threshold: 0.1, window_s: 900, for_s: 0 }`',
  esperado: ['Rule firing with value 0.5', '"firing" counter equal to the number of firing rules in the API (>= 1)', 'Health strip in error state', 'Click leads to `/alerts` ("Needs attention" tab) and the rule shows as Firing'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(40, { op: '/pix', method: 'POST', errors: 20, durMs: 60, startAgoMs: 120000, spreadMs: 1000 }) });
  await waitService(c, api, { calls: 40 });
  const cr = await c.post('/api/alerts', { name: rule, kind: 'apm', op: '>', threshold: 0.1, window_s: 900, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { service: api, metric: 'error_rate' } });
  const id = cr.json?.id;
  f.check('create the rule through the API', [200, 201].includes(cr.status) && id, `HTTP ${cr.status} ${cr.json?.error || ''}`);
  if (id) f.onCleanup(() => c.del(`/api/alerts/${id}`));
  const fire = await until(async () => { const r = await c.get(`/api/alerts/${id}`); return { done: r.json?.status?.state === 'firing', st: r.json?.status }; }, { timeout: 240000, every: 5000 });
  f.check('rule fires with value 0.5', fire.done && Math.abs(fire.st.value - 0.5) < 0.01, `${fire.st?.state} ${fire.st?.value}`);
  const t = await f.desk(`/?env=${ENV}&range=15m`);
  await t.see('firing');
  const firing = ((await c.get('/api/alerts/summary')).json?.firing || []);
  const stat = await t.page.$eval('#main a.health-stat[href="/alerts"]', (e) => e.innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
  f.ui('"firing" counter equals the API', Number((stat.match(/\d+/) || [])[0]) === firing.length && firing.length >= 1, `screen "${stat}" / API ${firing.length}`);
  f.check('API: the scenario rule is in the firing summary', firing.some((x) => x.id === id));
  const cls = await t.page.$eval('#main .health-strip', (e) => e.className).catch(() => '');
  f.ui('health strip in error state', /\berror\b/.test(cls), cls);
  await t.shot('faixa-firing', { selector: '#main .health-strip' }, 'Health strip with firing alerts');
  const clicked = await t.page.evaluate(() => { const a = document.querySelector('#main a.health-stat[href="/alerts"]'); a?.click(); return !!a; });
  f.ui('click the "firing" counter', clicked);
  await t.see('Needs attention', { label: 'alert list opens on its tabs' });
  t.expectUrl(/\/alerts$|\/alerts\?/);
  await t.type('Find a rule', rule);
  await t.see([rule, 'Firing'], { label: 'list shows the rule as Firing' });
  await t.shot('lista-firing', { selector: '#main .al-list' }, 'The scenario rule firing in the list');
  t.clean();
});
