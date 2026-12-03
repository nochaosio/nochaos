// APM > Deployments, scenario 02: the detail of a deploy compares the previous and new versions with the
// numbers sent (requests, error rate per operation).
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { deploy, waitDeploy } from '../_data.mjs';

const web = name('web'); const api = name('api');
const kpis = (t) => t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#main .kpi')].map((k) => [k.querySelector('.kpi-label')?.textContent.trim(), k.querySelector('.kpi-value')?.textContent.replace(/\s+/g, ' ').trim()])));
await scenario(import.meta.url, {
  title: 'APM > Deployments: the detail compares the previous version with the new one',
  objetivo: 'When opening a deploy, the person sees before vs after: how many requests on each version, the error rate per operation and the reason for the verdict.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment', 'Module deployments on for the account (off by default on community: the scenario reports BLOCKED)', 'Flink deployments job running'],
  passos: ['Send 120 req on 1.0.0 without errors and 80 req on 2.0.0 with 40 errors (`GET /api/items`)', 'Wait for the verdict in the API', 'Open APM > Deployments, filter by the api and click the row', 'Check URL, title, KPIs and the Operations table', 'Click "Service <api>"'],
  entrada: '- `qa-s-<RUN>-api` v1.0.0: 120 x `GET /api/items` 20 ms without errors\n- v2.0.0: 80 x `GET /api/items` 20 ms, 40 with errors (50 %)',
  esperado: ['URL `/deployments/<id>`', 'Title with `1.0.0 → 2.0.0`', 'KPI "Requests, previous → new" = `120 → 80`', 'Operations: `GET /api/items` with error rate 0% → 50% and a reason', 'The service button leads to `/services/<api>`'],
}, async (f) => {
  const c = await f.signIn();
  // The module is off by default in the community edition (catalog maturity).
  if (c.me.modules?.deployments === false) { f.block('module deployments off for the account (modules.deployments=false)'); return; }
  const key = await f.key();
  await deploy(f, c, key, web, api);
  const w = await waitDeploy(c, api, '2.0.0', { verdict: true });
  f.check('API: deployment 2.0.0 with a verdict', !!w.d && w.d.verdict !== 'pending', w.d ? `${w.d.verdict}` : 'not detected');
  const t = await f.desk('/deployments?range=1h');
  await t.type('Filter by service or version', api);
  await t.clickRow(api);
  t.expectUrl(new RegExp(`/deployments/${w.d?.id ?? '.+'}`));
  await t.see(['1.0.0 → 2.0.0', 'Compared with', 'Operations'], { label: 'detail with the transition and the comparison' });
  const k = await kpis(t);
  f.ui('KPI Requests, previous → new = 120 → 80', k['Requests, previous → new'] === '120 → 80', JSON.stringify(k));
  const op = await t.page.evaluate(() => {
    const tr = [...document.querySelectorAll('#main table tbody tr')].find((x) => x.innerText.includes('GET /api/items'));
    return tr ? [...tr.querySelectorAll('td')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()) : null;
  });
  f.ui('Operations: GET /api/items row', !!op, op ? op.join(' | ') : 'missing');
  f.ui('Operations: requests 120 → 80', /120\s*→\s*80/.test(op?.[3] || ''), op?.[3]);
  f.ui('Operations: error rate 0% → 50%', /0(\.0)?%.*50(\.0)?%/.test(op?.[4] || ''), op?.[4]);
  f.ui('Operations: verdict reason filled in', !!op?.[7] && op[7] !== '—', op?.[7]);
  await t.shot('detalhe-operacoes', { text: 'Operations' }, 'Operations: GET /api/items before vs after');
  await t.shot('detalhe-kpis', { text: 'Compared with', container: '.grid' }, 'Verdict and requests 120 → 80');
  await t.click(`Service ${api}`, { within: '#main' });
  t.expectUrl(new RegExp(`/services/${api}`));
  t.clean();
});
