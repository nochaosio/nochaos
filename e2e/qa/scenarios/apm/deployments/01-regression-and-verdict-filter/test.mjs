// APM > Deployments, scenario 01: a new version with many more errors becomes "Regression" in the list, and the
// verdict filter shows/hides the deployment.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { deploy, waitDeploy } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Deployments: a version with more errors becomes a regression',
  objetivo: 'Like Datadog Deployment Tracking: after a bad deploy, the list says "Regression" without the person comparing charts, and the verdict filter finds the problematic deploys.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment', 'Module deployments on for the account (off by default on community: the scenario reports BLOCKED)', 'Flink deployments job running (verdict 5 min after the first span of the new version, at least 50 samples)'],
  passos: ['Send api `GET /api/items`: 120 req on 1.0.0 without errors (9 to 7 min ago) and 80 req on 2.0.0 with 40 errors (6 min ago until now)', 'Wait for the verdict in the API (up to 8 min)', 'Open APM > Deployments and filter by the api', 'Check `1.0.0 → 2.0.0`, the verdict badge and Regressions 1 / 1', 'Click "Regression" and then "Improvement"'],
  entrada: '- `qa-s-<RUN>-api` v1.0.0: 120 x `GET /api/items`, 20 ms, 0 errors\n- v2.0.0: 80 x `GET /api/items`, 20 ms, 40 with HTTP 500 (`UpstreamError: bad gateway`), 50 %',
  esperado: ['API: deployment 2.0.0, previous 1.0.0, verdict `regression`', 'Row: `1.0.0 → 2.0.0`, Regression badge, Regressions `1 / 1`', 'Regression filter: URL `verdict=regression` and the row stays', 'Improvement filter: the row disappears'],
}, async (f) => {
  const c = await f.signIn();
  // The module is off by default in the community edition (catalog maturity).
  if (c.me.modules?.deployments === false) { f.block('module deployments off for the account (modules.deployments=false)'); return; }
  const key = await f.key();
  const nErr = await deploy(f, c, key, web, api);
  f.info('errors sent on 2.0.0', `${nErr} of 80`);
  const w = await waitDeploy(c, api, '2.0.0', { verdict: true });
  f.check('API: deployment 2.0.0 detected with previous 1.0.0', w.d?.previous_version === '1.0.0', w.d ? `previous ${w.d.previous_version}` : 'not detected');
  f.check('API: verdict regression', w.d?.verdict === 'regression', `${w.d?.verdict} (${w.d?.regressions}/${w.d?.operations} operations, checkpoint ${w.d?.checkpoint_min} min)`);
  const t = await f.desk('/deployments?range=1h');
  await t.type('Filter by service or version', api);
  await t.see([api, '1.0.0', '2.0.0']);
  const row = await t.page.$$eval('#main table tbody tr', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ')));
  f.ui('1 api row with 1.0.0 → 2.0.0', row.length === 1 && row[0].includes('1.0.0 → 2.0.0'), row.join(' || '));
  f.ui('row with Regression badge and Regressions 1 / 1', /Regression/i.test(row[0] || '') && /\b1 \/ 1\b/.test(row[0] || ''), row[0]);
  await t.shot('linha-regressao', { selector: '#main table' }, 'Deploy 1.0.0 → 2.0.0 marked as a regression');
  await t.click('Regression', { within: '#main .segmented', exact: true });
  t.expectUrl(/verdict=regression/);
  await t.see(api, { label: 'Regression filter keeps the api deploy' });
  await t.click('Improvement', { within: '#main .segmented', exact: true });
  t.expectUrl(/verdict=improvement/);
  await t.notSee(api, { label: 'Improvement filter hides the api deploy' });
  t.clean();
});
