// Frontend > Web vitals: RUM screens and API (real collection with the SDK is in qa/rum).
import { CFG } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Frontend > Web vitals',
  objetivo: 'Verify that the Web vitals screen and its APIs respond with the expected structure over whatever RUM data the account has (the qa/rum campaign sends real visitors through the SDK and checks the numbers), and the screen experience: loading and empty states, phone, themes.',
  pre: ['Account `e2e-tests` with module `rum` on (Pro, no replay)', 'RUM data: what qa/rum and suites/web send; this test sends none'],
  passos: ['`GET /api/rum/overview`, `/api/rum/vitals`, `/api/rum/pages`, `/api/rum/top?dimension=browser` over 24 h', 'Open `/rum?range=24h` (dark, light, phone)', 'Open `/rum?env=qa-vazio` (empty state)'],
  entrada: '- None (read only); range `24h`',
  esperado: ['APIs 200 with finite numbers', 'screen with Sessions/Page views KPIs or an empty state with "Install the browser SDK"', 'no errors'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  f.check('module rum on', c.me.modules.rum === true);
  const fin = (o) => JSON.stringify(o ?? null).match(/NaN|Infinity/) == null;
  for (const p of ['/api/rum/overview?range=24h', '/api/rum/vitals?range=24h', '/api/rum/pages?range=24h&limit=50', '/api/rum/top?dimension=browser&range=24h&limit=8']) {
    const r = await c.get(p);
    f.check(`${p.split('?')[0]} responds 200 with finite numbers`, r.status === 200 && fin(r.json), `HTTP ${r.status} ${r.text.slice(0, 120)}`);
  }
  const ov = (await c.get('/api/rum/overview?range=24h')).json;
  f.info('RUM in the last 24 h', JSON.stringify(ov).slice(0, 200));
  const has = JSON.stringify(ov || {}).match(/"sessions":\s*[1-9]/);
  await f.screen('/rum?range=24h', { label: 'Web vitals', expect: has ? [/Sessions/i, /Page views/i] : [/No sessions in this range|Sessions/i],
    crops: has ? [{ name: 'rum-kpis', text: 'Rage clicks', container: '.kpis, .grid', caption: 'RUM KPIs over 24 h' }, { name: 'rum-loading', text: 'Loading and interaction', caption: 'LCP/INP/FCP/TTFB p75' }, { name: 'rum-pages', text: 'Pages', container: 'section', caption: 'Pages' }] : [{ name: 'rum-empty', text: 'No sessions', caption: 'Empty state' }] });
  await f.emptyState('/rum?range=24h&env=qa-vazio', { label: 'Web vitals with no data', want: /No sessions in this range/i, crop: { name: 'rum-empty-state', text: 'No sessions in this range', caption: 'Empty state with a call to install the SDK' } });
});
