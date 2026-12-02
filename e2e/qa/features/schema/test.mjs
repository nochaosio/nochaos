// Telemetry > Schema changes: module off in production.
import { CFG } from '../../../lib/oop.mjs';
import { Feature, open } from '../lib/qa.mjs';

const SPEC = {
  title: 'Telemetry > Schema changes',
  objetivo: 'Check whether the Schema changes feature is available to the account; if off, how the portal behaves when the route is opened (known issue: it silently falls back to the Overview).',
  pre: ['Account `e2e-tests`'],
  passos: ['Read `modules.schema` from `/api/me`', '`GET /api/schema/changes?range=1h`', 'Open `/schema` and check where navigation ends up and what the person sees', 'Check whether the menu shows "Schema changes"'],
  entrada: '- None',
  esperado: ['If on: list or empty state', 'If off: a message explaining it (no silent redirect)'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  const on = c.me.modules.schema;
  f.info('modules.schema', String(on));
  const r = await c.get('/api/schema/changes?range=1h');
  f.info('GET /api/schema/changes', `HTTP ${r.status} ${r.text.slice(0, 100)}`);
  const page = await open(f, '/schema');
  const at = new URL(page.url()).pathname;
  const text = await page.evaluate(() => document.querySelector('#main')?.innerText || '');
  f.info('/schema ends up at', at);
  const menu = await page.evaluate(() => [...document.querySelectorAll('a')].some((a) => a.innerText.trim() === 'Schema changes'));
  f.info('menu shows "Schema changes"', String(menu));
  if (!on) {
    f.block('module schema off for the account (modules.schema=false)');
    const silent = at === '/' && !/schema/i.test(text);
    f.uxc('route of a disabled module explains why', !silent, silent ? 'redirected to / with no message' : `at ${at}`);
    if (silent) f.bug({ sev: 'medium', title: 'Route of a disabled module (/schema) silently falls back to the Overview', known: 'production-readiness "No 404 page; disabled modules silently fall back"', detail: 'Confirmed: /schema -> / with no notice; README and docs describe the feature.' });
    await f.crop(page, 'schema-redirect', { selector: '.crumbs, nav[aria-label="Breadcrumb"], #main header, #main h1' }, 'Where /schema ends up (Overview)');
  } else {
    await f.screen('/schema?range=1h', { label: 'Schema changes', crops: [{ name: 'schema', selector: '#main', caption: 'Schema changes' }] });
  }
});
