// Telemetry > Schema changes, scenario 02: with the schema module turned off, the API refuses and search (Ctrl+K) does not offer the page.
import { scenario } from '../../../lib/scenario.mjs';
import { palette } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Telemetry > Schema changes: API and search with the module turned off',
  objetivo: 'With the `schema` module turned off, the module API answers as if it did not exist (404 with a reason) and the Ctrl+K palette does not offer the page; nothing from the module leaks.',
  pre: ['Account `e2e-tests` (Pro) with `modules.schema=false`'],
  passos: ['Read `modules.schema` in `/api/me`', 'Call `GET /api/schema/changes?range=1h` and `GET /api/schema/attributes?range=1h`', 'Open the Overview, press Ctrl+K and type "schema"'],
  entrada: '- None',
  esperado: ['API: 404 `this module is turned off for this account`', 'Ctrl+K without "Schema changes"', 'Verdict BLOCKED'],
}, async (f) => {
  const c = await f.signIn();
  const on = c.me.modules?.schema;
  f.info('modules.schema', String(on));
  if (on) { f.info('module turned on', 'this scenario only covers the turned-off path'); return; }
  for (const p of ['/api/schema/changes?range=1h', '/api/schema/attributes?range=1h']) { const r = await c.get(p); f.check(`API ${p.split('?')[0]}: 404 with a reason`, r.status === 404 && /turned off/.test(r.text), `HTTP ${r.status} ${r.text.slice(0, 80)}`); }
  const t = await f.desk('/');
  const opts = await palette(t, 'schema');
  f.ui('Ctrl+K palette opens', opts !== null);
  f.ui('Ctrl+K does not offer "Schema changes"', !(opts || []).some((o) => o.startsWith('Schema changes')), (opts || []).join(' | ').slice(0, 200));
  await t.shot('paleta', { selector: '[role=dialog]' }, 'Ctrl+K searching for "schema"');
  await t.press('Escape');
  t.clean();
  f.block('schema module turned off for the account (modules.schema=false)');
});
