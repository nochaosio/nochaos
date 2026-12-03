// Metrics > Dashboards, scenario 03: desktop, the RED link with ?service= opens Grafana filtered and the panel shows the service.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../../lib/data.mjs';
import { seeFrame, frameSrc, showGrafana } from '../../_data.mjs';

const web = name('red-web'); const svc = name('red-api');
await scenario(import.meta.url, {
  title: 'Metrics > Dashboards: service RED on desktop',
  objetivo: 'The link `/dashboards?d=oop-red&service=<svc>` (the one the service detail uses) opens the dashboard already filtered, also in the embedded Grafana (Native / Grafana switch); the breadcrumb goes back to the list.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Desktop 1440 px'],
  passos: ['Send 20 requests `red-web -> red-api`', 'Open `/dashboards?d=oop-red&service=<svc>&range=15m`', 'Switch the view to Grafana', 'Check the title "RED by service", iframe with `var-service` and `now-15m`', 'Check the panels and the service endpoint in the iframe', 'Click "Dashboards" in the breadcrumb'],
  entrada: '- 20 x `GET /api/orders` without errors',
  esperado: ['iframe `/grafana/d/oop-red/?...var-service=<svc>&from=now-15m`', 'Rate/Endpoints panels and `GET /api/orders` in Grafana', 'breadcrumb leads to `/dashboards`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: svc, requests: requests(20, { startAgoMs: 120000, spreadMs: 1000 }) });
  const w = await waitService(c, svc, { calls: 20 });
  f.check('API: 20 calls in RED', w.done, `${w.n}`);
  const t = await f.desk(`/dashboards?d=oop-red&service=${encodeURIComponent(svc)}&range=15m`);
  await t.see('RED by service');
  await showGrafana(t);
  const src = await frameSrc(t.page);
  f.ui('dashboard iframe with var-service and now-15m', src.includes('/grafana/d/oop-red') && src.includes(`var-service=${svc}`) && src.includes('now-15m'), src.slice(0, 200));
  await seeFrame(f, t.page, ['Rate (req/s)', 'Endpoints', 'GET /api/orders'], { timeout: 60000, label: 'Grafana shows the panels and the service endpoint' });
  await t.shot('red-desktop', { selector: '#main iframe', maxHeight: 900 }, `RED dashboard filtered by ${svc}`);
  const crumbs = await t.page.$$eval('nav.crumbs a', (as) => as.map((a) => a.getAttribute('href')));
  f.ui('breadcrumb "Dashboards" links to the list', crumbs.some((h) => h && h.startsWith('/dashboards')), crumbs.join(','));
  await t.page.evaluate(() => [...document.querySelectorAll('nav.crumbs a')].find((a) => a.getAttribute('href')?.startsWith('/dashboards'))?.click());
  await new Promise((r) => setTimeout(r, 2000));
  f.ui('back to the list (/dashboards without d=)', t.url().pathname === '/dashboards' && !t.url().searchParams.get('d'), t.url().href);
  t.clean();
});
