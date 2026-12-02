// APM > Failure patterns, scenario 03: the empty states tell "there are no patterns" apart from "the filter does not
// match", and the service filter that came from a link can be cleared.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';

const svc = name('nada');
await scenario(import.meta.url, {
  title: 'APM > Failure patterns: empty states and service filter',
  objetivo: 'Whoever arrives through a link to a service without episodes, or types a filter that does not match, must understand why and be able to go back to the full list.',
  pre: ['Account `e2e-tests` signed in'],
  passos: ['Open `/failure-patterns?env=qa-vazio` (environment without data)', 'Open `/failure-patterns?service=<svc without episodes>`', 'Check the service chip and click "Clear"', 'Type `zzz-<RUN>` in "Filter by service or text"'],
  entrada: '- No data sent; `qa-s-<RUN>-nada` does not exist',
  esperado: ['Empty environment: "No failure patterns in this range" with the explanation of how patterns are found', 'With service: chip with the name and a Clear button; Clear removes `service=` from the URL', 'Text filter with no results: "Nothing matches these filters"'],
}, async (f) => {
  const c = await f.signIn();
  const api = await c.get(`/api/failure-patterns?range=1h&service=${encodeURIComponent(svc)}`);
  f.check('API: no pattern for the nonexistent service', api.status === 200 && (api.json?.patterns || []).length === 0, `HTTP ${api.status}, ${(api.json?.patterns || []).length}`);
  const t = await f.desk('/failure-patterns?range=1h&env=qa-vazio');
  await t.see(['No failure patterns in this range', 'retries are'], { label: 'empty environment: empty state with an explanation' });
  await t.shot('vazio-env', { text: 'No failure patterns in this range' }, 'Environment without patterns');
  await t.open(`/failure-patterns?range=1h&service=${encodeURIComponent(svc)}`);
  await t.see([svc, 'Clear'], { label: 'service chip with Clear' });
  await t.see(`involving ${svc}`, { label: 'Timeline says "involving <svc>"' });
  await t.shot('chip-servico', { text: 'Clear' }, 'Service filter that came from the link');
  await t.click('Clear', { within: '#main', exact: true });
  f.ui('Clear removes service= from the URL', !/service=/.test(t.page.url()), decodeURIComponent(t.page.url()).replace(/^https?:\/\/[^/]+/, ''));
  await t.notSee(`involving ${svc}`, { label: 'Timeline goes back to "episodes per caller → callee"' });
  await t.type('Filter by service or text', `zzz-${svc}`);
  await t.see('Nothing matches these filters', { label: 'filter with no results: "Nothing matches these filters"' });
  f.ui('filter with no results: no rows', (await t.rows()) === 0);
  t.clean();
});
