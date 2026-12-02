// Telemetry > Schema changes, scenario 01: with the schema module turned off, the /schema route and the menu.
import { scenario } from '../../../lib/scenario.mjs';
import { openOff } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Telemetry > Schema changes: route and menu with the module turned off',
  objetivo: 'Check what the person sees when the `schema` module is turned off for the account: the item disappears from the menu and the `/schema` route should explain that the module is turned off (blocked page/upsell), not silently fall back to the Overview.',
  pre: ['Account `e2e-tests` (Pro) with `modules.schema=false` in `/api/me`'],
  passos: ['Read `modules.schema` in `/api/me`', 'Open `/schema` by URL', 'Check where navigation ends and what the page says', 'Check whether the side menu shows "Schema changes"'],
  entrada: '- None',
  esperado: ['Menu without "Schema changes"', 'Route `/schema`: a page that explains the module is turned off (UX note and defect if it redirects silently)', 'Verdict BLOCKED: module turned off for the account'],
}, async (f) => {
  const c = await f.signIn();
  const on = c.me.modules?.schema;
  f.info('modules.schema', String(on));
  if (on) { f.info('module turned on', 'this scenario only covers the turned-off path'); return; }
  const { t, at, text, menu } = await openOff(f, '/schema', 'Schema changes');
  f.ui('side menu does not show "Schema changes"', !menu, menu ? 'item visible' : 'hidden');
  const silent = at !== '/schema' && !/schema/i.test(text);
  f.info('/schema ends at', `${at}: ${text.replace(/\s+/g, ' ').slice(0, 120)}`);
  f.uxc('route of a turned-off module explains why (blocked page)', !silent, silent ? `redirected to ${at} without a message` : `at ${at}`);
  if (silent) f.bug({ sev: 'medium', title: 'Route of a turned-off module (/schema) silently falls back to the Overview, with no blocked page', known: 'production-readiness "turned-off modules silently fall back"', detail: 'A shared link or bookmark to /schema lands on the Overview without saying that the module is turned off or how to turn it on. Cause: Gate in apps/portal/src/App.jsx:65-67 does <Navigate to="/" replace />. Datadog/New Relic show the page with a notice/upsell.' });
  await t.shot('onde-termina', { selector: '#main', maxHeight: 500 }, 'Where /schema ends with the module turned off');
  t.clean();
  f.block('schema module turned off for the account (modules.schema=false)');
});
