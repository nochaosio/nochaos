// Telemetry > Telemetry flow, scenario 02: with the flow module turned off, the API refuses and search (Ctrl+K) does not offer the page.
import { scenario } from '../../../lib/scenario.mjs';
import { palette } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Telemetry > Telemetry flow: API and search with the module turned off',
  objetivo: 'With the `flow` module turned off, the module API answers as if it did not exist (404 with a reason) and the Ctrl+K palette does not offer the page; nothing from the module leaks.',
  pre: ['Account `e2e-tests` (Pro) with `modules.flow=false`'],
  passos: ['Read `modules.flow` in `/api/me`', 'Call `GET /flow/` (lab proxy)', 'Open the Overview, press Ctrl+K and type "flow"'],
  entrada: '- None',
  esperado: ['API: 404 `this module is turned off for this account`', 'Ctrl+K without "Telemetry flow"', 'Verdict BLOCKED'],
}, async (f) => {
  const c = await f.signIn();
  const on = c.me.modules?.flow;
  f.info('modules.flow', String(on));
  if (on) { f.info('module turned on', 'this scenario only covers the turned-off path'); return; }
  const r = await c.get('/flow/api/health'); const spa = /<title>nochaos<\/title>/.test(r.text); f.info('GET /flow/api/health', `HTTP ${r.status} ${r.headers.get('content-type')} ${spa ? '(portal index.html)' : r.text.slice(0, 80)}`); f.check('/flow/ does not serve the lab to an account without the module', r.status === 404 || spa, `HTTP ${r.status}`); if (spa) f.info('note', '/flow/* answers the portal index.html (200), not the BFF 404 "module turned off": at the edge /flow/ does not reach the BFF (telemetry_routes.go:37); the lab cannot be checked with the module turned off');
  const t = await f.desk('/');
  const opts = await palette(t, 'flow');
  f.ui('Ctrl+K palette opens', opts !== null);
  f.ui('Ctrl+K does not offer "Telemetry flow"', !(opts || []).some((o) => o.startsWith('Telemetry flow')), (opts || []).join(' | ').slice(0, 200));
  await t.shot('paleta', { selector: '[role=dialog]' }, 'Ctrl+K searching for "flow"');
  await t.press('Escape');
  t.clean();
  f.block('flow module turned off for the account (modules.flow=false)');
});
