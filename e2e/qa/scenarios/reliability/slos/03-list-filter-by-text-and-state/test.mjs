// Reliability > SLOs, scenario 03: the list filters by text and by state (Breaching / OK) and the
// breached KPI counts correctly.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { createSlo, sloBody, sloTraffic, waitPreview } from '../_data.mjs';

const web = name('web'); const bad = name('estoque'); const good = name('perfil');
const sBad = name('estoque-slo'); const sGood = name('perfil-slo');
const RUN = web.replace(/-web$/, '');
const rowNames = (t) => t.page.$$eval('#main table tbody tr', (rs) => rs.map((r) => r.innerText.replace(/\s+/g, ' ')));
await scenario(import.meta.url, {
  title: 'Reliability > SLOs: filter the list by text and by state',
  objetivo: 'With several SLOs, whoever looks for what is burning uses the search and the state filters; the breached one comes first and each filter shows only what it should.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send 100 requests to estoque (20 errors) and 100 to perfil (no errors)', 'Create a 99 % SLO for each through the API', 'Open `/slos?env=qa-scn&range=1h` and type `<RUN>` into the filter', 'Click "Breaching"', 'Click "OK"', 'Click "All" and type the perfil service name', 'Click the row'],
  entrada: '- `qa-s-<RUN>-estoque`: 100 req, 20 errors (SLI 80 %, budget exhausted)\n- `qa-s-<RUN>-perfil`: 100 req, 0 errors (SLI 100 %)\n- SLOs `qa-s-<RUN>-estoque-slo` and `qa-s-<RUN>-perfil-slo`: availability 99 %, 7 days',
  esperado: ['Search by RUN: 2 rows, estoque first', 'Breaching: only estoque (includes "Budget exhausted")', 'OK: only perfil', 'Search by the perfil service: 1 row', 'Click opens the perfil `/slos/<id>` with 100%'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sloTraffic(f, c, key, web, bad, { n: 100, errors: 20 });
  await sloTraffic(f, c, key, web, good, { n: 100, errors: 0 });
  await waitPreview(f, c, sloBody(sBad, bad), 100);
  await waitPreview(f, c, sloBody(sGood, good), 100);
  const idBad = await createSlo(f, c, sloBody(sBad, bad), 'create the estoque SLO');
  const idGood = await createSlo(f, c, sloBody(sGood, good), 'create the perfil SLO');
  const st = async (id) => (await c.get(`/api/slos/${id}?range=1h`)).json?.status?.state;
  const [a, b] = [await st(idBad), await st(idGood)];
  f.check('API: estoque breaching/exhausted, perfil ok', /breaching|exhausted/.test(a) && b === 'ok', `${a} / ${b}`);
  const t = await f.desk('/slos?env=qa-scn&range=1h');
  await t.type('Filter by name', RUN);
  let rows = await rowNames(t);
  f.ui('search by RUN: 2 rows, estoque first', rows.length === 2 && rows[0].includes(sBad), rows.join(' || ').slice(0, 240));
  await t.see('2 of', { label: 'header "2 of N"' });
  await t.click('Breaching', { within: '#main .segmented', exact: true });
  rows = await rowNames(t);
  f.ui('Breaching filter: only estoque', rows.length === 1 && rows[0].includes(sBad), rows.join(' || ').slice(0, 200));
  await t.click('OK', { within: '#main .segmented', exact: true });
  rows = await rowNames(t);
  f.ui('OK filter: only perfil', rows.length === 1 && rows[0].includes(sGood), rows.join(' || ').slice(0, 200));
  await t.click('All', { within: '#main .segmented', exact: true });
  await t.type('Filter by name', good);
  rows = await rowNames(t);
  f.ui('search by the perfil service: 1 row', rows.length === 1 && rows[0].includes(sGood), rows.join(' || ').slice(0, 200));
  await t.shot('filtro', { selector: '#main table' }, 'Search by the perfil service');
  await t.clickRow(sGood);
  t.expectUrl(new RegExp(`/slos/${idGood}`));
  await t.see([sGood, '100%'], { label: 'perfil detail with SLI 100%' });
  t.clean();
});
