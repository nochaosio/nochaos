// Settings > AI / MCP, scenario 01: with the mcp module off, what a person sees when opening /ai and in the Settings menu.
import { scenario } from '../../../lib/scenario.mjs';

await scenario(import.meta.url, {
  title: 'Settings > AI / MCP: module off, what the page shows',
  objetivo: 'Someone looking for "AI / MCP" (or receiving the /ai link) on an account without the module should understand that it is off and how to request it, instead of landing on another page with no explanation.',
  pre: ['Account `e2e-tests` with `modules.mcp=false`'],
  passos: ['Read `modules.mcp` from `/api/me`', 'Open the Settings menu (Get started) and look for "AI / MCP"', 'Open `/ai` directly', 'Check where it ended up and what the page explains'],
  entrada: '- None',
  esperado: ['If on: "AI / MCP" page with "Connect your AI assistant", the "Create key" button and the "MCP keys" list', 'If off: BLOCKED; record whether /ai explains and offers to request access, or redirects silently'],
}, async (f) => {
  const c = await f.signIn();
  const on = !!c.me.modules?.mcp;
  f.info('modules.mcp', String(on));
  const t = await f.desk('/setup');
  const menu = await t.page.evaluate(() => [...document.querySelectorAll('a')].some((a) => /AI \/ MCP/.test(a.innerText)));
  f.info('"AI / MCP" item in the Settings menu', menu ? 'present' : 'absent');
  await t.open('/ai');
  const at = t.url().pathname;
  if (on) {
    await t.see(['AI / MCP', 'Connect your AI assistant', 'Create key', 'MCP keys'], { label: 'module on: AI / MCP page with the key form and the key list' });
    t.clean();
    return;
  }
  f.ui('menu hides the item of a module that is off', !menu, menu ? 'item visible' : 'hidden');
  const text = await t.text();
  const explained = at === '/ai' && /mcp|not (available|enabled)|upgrade|request/i.test(text);
  f.uxc('/ai explains that the module is off and how to request it', explained, `ended at ${at}: ${text.replace(/\s+/g, ' ').slice(0, 100)}`);
  if (!explained) f.bug({ sev: 'low', title: 'AI / MCP off: /ai silently goes back to the Overview', detail: `The /ai link on an account without the module ends at ${at} with no message (App.jsx:65 Gate -> <Navigate to="/" />). Datadog/New Relic show the feature page with "request access/upgrade".` });
  await t.shot('onde-termina', { selector: '#main', maxHeight: 400 }, `Where /ai ends: ${at}`);
  f.block('mcp module off for the account (modules.mcp=false)');
});
