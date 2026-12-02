// Reliability > SLOs, scenario 04: edit the objective through the form (it becomes version 2 and the budget
// changes right away) and delete from the detail with confirmation.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { acceptDialogs, createSlo, near, sloBody, sloTraffic, waitPreview } from '../_data.mjs';

const web = name('web'); const svc = name('login'); const slo = name('login-slo');
await scenario(import.meta.url, {
  title: 'Reliability > SLOs: edit the objective and delete',
  objetivo: 'Relaxing the objective from 99 % to 90 % in the editor recalculates the budget over the history (from -400 % to 50 %), records version 2, and the Delete button in the detail asks for confirmation and removes the SLO.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send 200 requests to login, 10 with an error', 'Create the 99 % SLO (7 days) through the API', 'Open the detail and click "Edit"', 'Check objective 99 and the version 2 notice', 'Type 90 into "Objective (%)" and click "Save"', 'Check the detail', 'Click "Delete" and confirm'],
  entrada: '- `qa-s-<RUN>-login`: 200 req, 10 errors (SLI 0.95)\n- Objective 0.99 (remaining -4) -> 0.90 (budget 20 errors, 10 spent: remaining 0.5)',
  esperado: ['Editor with objective 99 and "Saving creates version 2"', 'After saving: detail with budget 50% and "version 2"; API objective 0.9, version 2', 'Delete: goes back to `/slos`, the SLO disappears and the API answers 404'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sloTraffic(f, c, key, web, svc, { errors: 10 });
  await waitPreview(f, c, sloBody(slo, svc), 200);
  const id = await createSlo(f, c, sloBody(slo, svc));
  const t = await f.desk(`/slos/${id}?range=1h`);
  acceptDialogs(t.page);
  await t.see([slo, '-400%'], { timeout: 45000, label: 'detail before: budget -400%' });
  await t.click('Edit', { within: '#main', exact: true });
  t.expectUrl(new RegExp(`/slos/${id}/edit`));
  const obj = await t.page.$eval('#main input[list=slo-objectives]', (e) => e.value).catch(() => null);
  f.ui('editor loads objective 99', obj === '99', obj);
  await t.see('Saving creates version 2', { label: 'new version notice' });
  await t.type('#main input[list=slo-objectives]', '90', { label: 'type 90 into "Objective (%)"' });
  await t.see('50%', { timeout: 30000, label: 'preview recalculates: budget 50%' });
  await t.click('Save', { within: '#main form', exact: true });
  await new Promise((r) => setTimeout(r, 2000));
  t.expectUrl(new RegExp(`/slos/${id}(\\?|$)`), 'back to the detail');
  await t.see(['50%', 'version 2'], { timeout: 45000, label: 'detail: budget 50% and version 2' });
  const r = (await c.get(`/api/slos/${id}?range=1h`)).json || {};
  f.check('API: objective 0.9, version 2, remaining 0.5', near(r.objective, 0.9) && r.version === 2 && near(r.status?.error_budget_remaining, 0.5), `${r.objective} v${r.version} ${r.status?.error_budget_remaining}`);
  await t.shot('editado', { selector: '#main .grid.g4' }, 'After relaxing the objective to 90%');
  await t.click('Delete', { within: '#main', exact: true });
  await new Promise((r2) => setTimeout(r2, 2000));
  t.expectUrl(/\/slos(\?|$)/, 'back to the list');
  f.check('API: deleted SLO answers 404', (await c.get(`/api/slos/${id}`)).status === 404);
  await t.notSee(slo, { label: 'SLO disappears from the list' });
  t.clean();
});
