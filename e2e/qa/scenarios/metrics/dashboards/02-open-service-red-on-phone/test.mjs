// Metrics > Dashboards, scenario 02: on the phone, open the RED dashboard and pick the sent service in the variable.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../../lib/data.mjs';

const web = name('dash-web'); const svc = name('dash-api');
await scenario(import.meta.url, {
  title: 'Metrics > Dashboards: open RED and pick the service (phone)',
  objetivo: 'From the list, tapping the RED dashboard opens the panels drawn by the portal; picking the service in the `service` variable filters the panels and stays in the URL (`var-service`).',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Phone 390 px'],
  passos: ['Send 30 requests `dash-web -> dash-api` (3 with an error)', 'Open Dashboards on the phone and tap "RED by service"', 'Check URL `d=oop-red` and the panels', 'Pick the service `qa-s-<RUN>-dash-api` in the "service" variable', 'Check URL `var-service` and the Endpoints panel with `GET /api/orders`'],
  entrada: '- 30 x `GET /api/orders` 40 ms, 3 with HTTP 500',
  esperado: ['URL `/dashboards?d=oop-red`', 'Panels Rate, Errors, Duration, Endpoints, Logs', 'After picking: `var-service=<svc>` and Endpoints with only that service'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: svc, requests: requests(30, { errors: 3, startAgoMs: 120000, spreadMs: 1000 }) });
  const w = await waitService(c, svc, { calls: 30 });
  f.check('API: service in RED with 30 calls', w.done, `${w.n}`);
  const t = await f.desk('/dashboards?range=15m', { mobile: true });
  await t.click('RED by service', { within: '#main' });
  t.expectUrl(/d=oop-red/);
  await t.see(['Rate (req/s)', 'Errors (%)', 'Endpoints', 'Logs'], { timeout: 45000, label: 'RED panels drawn' });
  const sel = await t.page.evaluate(() => [...document.querySelectorAll('#main .mx-var')].map((l) => l.innerText.split('\n')[0]));
  f.ui('service and env variables as selectors', sel.some((x) => /^service$/i.test(x)) && sel.some((x) => /^env/i.test(x)), sel.join(','));
  // Waits for the service option to show up (label_values).
  let ok = false;
  for (let i = 0; i < 20 && !ok; i++) { ok = await t.page.evaluate((s) => [...document.querySelectorAll('#main .mx-var select')][0]?.querySelector(`option[value="${s}"]`) != null, svc); if (!ok) await new Promise((r) => setTimeout(r, 1500)); }
  f.ui('service variable offers the sent service', ok);
  const h = await t.page.$('#main .mx-var select');
  if (h) { await h.select(svc); await new Promise((r) => setTimeout(r, 2500)); }
  t.expectUrl(new RegExp(`var-service=${svc}`));
  await t.see('GET /api/orders', { timeout: 45000, label: 'Endpoints shows the service\'s GET /api/orders' });
  const tbl = await t.page.$$eval('#main .mx-table tbody tr', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ')));
  f.ui('Endpoints with only the chosen service', tbl.length > 0 && tbl.every((r) => r.includes(svc)), tbl.slice(0, 3).join(' | '));
  await t.shot('red-celular', { selector: '#main .mx', maxHeight: 1400 }, `RED on the phone filtered by ${svc}`);
  t.clean();
});
