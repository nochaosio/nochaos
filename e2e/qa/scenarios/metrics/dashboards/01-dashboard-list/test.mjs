// Metrics > Dashboards, scenario 01: the list shows the provisioned dashboards (desktop and phone) and "New dashboard".
import { scenario } from '../../../lib/scenario.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Dashboards: list of provisioned dashboards',
  objetivo: 'Whoever opens Dashboards sees the account\'s ready-made dashboards (like the "out of the box" ones in Datadog/New Relic) on desktop and phone, and has the shortcut to create a new one.',
  pre: ['Account `e2e-tests` with a session'],
  passos: ['List `GET /grafana/api/search?type=dash-db`', 'Open Metrics > Dashboards on desktop and check the "Grafana dashboards" section', 'Check the "New dashboard" button', 'Open on the phone and check the portal\'s own list (title and tags)'],
  entrada: '- None (provisioned dashboards: `oop-red` "RED by service: metrics and logs")',
  esperado: ['Desktop: the "Grafana dashboards" section lists every title from the API, each opening `/dashboards?d=<uid>`', '"New dashboard" button present (not clicked: it creates a dashboard)', 'Phone: same number of items, with tags'],
}, async (f) => {
  const c = await f.signIn();
  const s = await c.get('/grafana/api/search?type=dash-db');
  const dashes = s.json || [];
  f.check('API: provisioned dashboards', s.status === 200 && dashes.length > 0, dashes.map((d) => `${d.uid} ${d.title}`).join(' | '));
  const t = await f.desk('/dashboards');
  await t.see('Dashboards');
  // The portal lists the account's own dashboards and, below them, the provisioned Grafana ones.
  await t.see(['Grafana dashboards', ...dashes.map((d) => d.title)], { label: 'desktop lists every Grafana dashboard from the API' });
  const links = await t.page.$$eval('#main .dl-grafana li a', (as) => as.map((a) => a.getAttribute('href')));
  f.ui('desktop: same count as the API', links.length === dashes.length, `${links.length} of ${dashes.length}`);
  f.ui('each one opens /dashboards?d=<uid>', dashes.every((d) => links.some((h) => h?.includes(`d=${encodeURIComponent(d.uid)}`))), links.join(','));
  const nd = await t.page.$$eval('#main button', (bs) => bs.filter((b) => /New dashboard/.test(b.innerText) && !b.disabled).length);
  f.ui('"New dashboard" button is there', nd > 0, `${nd}`);
  await t.shot('lista-desktop', { selector: '#main .dl-grafana' }, 'Grafana dashboards in the portal list');
  await t.open('/dashboards', { mobile: true });
  await t.see(dashes.map((d) => d.title), { label: 'phone lists the same titles' });
  const n = await t.rows('#main .mx-list > li');
  f.ui('phone: same count as the API', n === dashes.length, `${n} of ${dashes.length}`);
  const tags = dashes[0]?.tags || [];
  if (tags.length) await t.see(tags, { label: 'dashboard tags show up' });
  await t.shot('lista-celular', { selector: '#main .mx' }, 'Dashboard list on the phone');
  t.clean();
});
