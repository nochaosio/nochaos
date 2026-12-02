// Metrics > Dashboards, scenario 01: the list shows the provisioned dashboards (desktop and phone) and "New dashboard".
import { scenario } from '../../../lib/scenario.mjs';
import { seeFrame, frameSrc } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Dashboards: list of provisioned dashboards',
  objetivo: 'Whoever opens Dashboards sees the account\'s ready-made dashboards (like the "out of the box" ones in Datadog/New Relic) on desktop and phone, and has the shortcut to create a new one.',
  pre: ['Account `e2e-tests` with a session'],
  passos: ['List `GET /grafana/api/search?type=dash-db`', 'Open Metrics > Dashboards on desktop and check the iframe', 'Check the "New dashboard" button', 'Open on the phone and check the portal\'s own list (title and tags)'],
  entrada: '- None (provisioned dashboards: `oop-red` "RED by service: metrics and logs")',
  esperado: ['Desktop: iframe `/grafana/dashboards` lists every title from the API', '"New dashboard" points to `/grafana/dashboard/new`', 'Phone: same number of items, with tags'],
}, async (f) => {
  const c = await f.signIn();
  const s = await c.get('/grafana/api/search?type=dash-db');
  const dashes = s.json || [];
  f.check('API: provisioned dashboards', s.status === 200 && dashes.length > 0, dashes.map((d) => `${d.uid} ${d.title}`).join(' | '));
  const t = await f.desk('/dashboards');
  await t.see('Dashboards');
  f.ui('iframe points to the Grafana list', (await frameSrc(t.page)).includes('/grafana/dashboards'), await frameSrc(t.page));
  // The provisioned ones live inside a folder (folderTitle): open the folder the way a person would.
  const folders = [...new Set(dashes.map((d) => d.folderTitle).filter(Boolean))];
  await seeFrame(f, t.page, folders.length ? folders : dashes.map((d) => d.title), { timeout: 60000, label: `Grafana list shows the folder ${folders.join(', ')}` });
  for (const fo of folders) {
    const fr = t.page.frames().slice(1).find((x) => x.url().includes('/grafana/'));
    const ok = await fr?.evaluate((name) => { const el = [...document.querySelectorAll('a, button, span')].find((x) => x.innerText?.trim() === name); const row = el?.closest('[role=row]') || el?.parentElement; const btn = row?.querySelector('button[aria-label*="xpand" i], button'); (btn || el)?.click(); return !!el; }, fo).catch(() => false);
    f.ui(`expand the folder ${fo}`, !!ok);
    f.info('UX', `the provisioned dashboards live in the folder "${fo}", collapsed by default: the list opens with no dashboard visible`);
  }
  await seeFrame(f, t.page, dashes.map((d) => d.title), { timeout: 30000, label: 'Grafana list shows every dashboard from the API' });
  const nd = await t.page.$$eval('#main a', (as) => as.filter((a) => /New dashboard/.test(a.innerText)).map((a) => a.getAttribute('href')));
  f.ui('"New dashboard" points to /grafana/dashboard/new', nd[0]?.startsWith('/grafana/dashboard/new'), nd.join(','));
  await t.shot('lista-desktop', { selector: '#main iframe', maxHeight: 600 }, 'Dashboard list (embedded Grafana)');
  await t.open('/dashboards', { mobile: true });
  await t.see(dashes.map((d) => d.title), { label: 'phone lists the same titles' });
  const n = await t.rows('#main .mx-list > li');
  f.ui('phone: same count as the API', n === dashes.length, `${n} of ${dashes.length}`);
  const tags = dashes[0]?.tags || [];
  if (tags.length) await t.see(tags, { label: 'dashboard tags show up' });
  await t.shot('lista-celular', { selector: '#main .mx' }, 'Dashboard list on the phone');
  t.clean();
});
