// Settings > AI / MCP: mcp module (off for almost every account).
import { CFG } from '../../../lib/oop.mjs';
import { Feature, open } from '../lib/qa.mjs';

const SPEC = {
  title: 'Settings > AI / MCP',
  objetivo: 'Verify whether AI / MCP is available for the account; if it is off, how the route and the menu behave and whether the customer has a way to ask for access. The full flow with an MCP key and an AI client is in suites/mcp (own account).',
  pre: ['Account `e2e-tests`'],
  passos: ['Read `modules.mcp` in `/api/me`', '`GET /api/mcp/tokens` and `POST /mcp` without a key', 'Open `/ai` and check where it ends up', 'Check the "AI / MCP" item in the Settings menu'],
  entrada: '- None',
  esperado: ['If on: MCP keys screen', 'If off: an explanation and a way to ask for access (no silent redirect)'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  f.info('modules.mcp', String(c.me.modules.mcp));
  const t = await c.get('/api/mcp/tokens');
  f.info('GET /api/mcp/tokens', `HTTP ${t.status} ${t.text.slice(0, 100)}`);
  const m = await fetch(`${CFG.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  f.check('POST /mcp without a key is refused (401/403/404)', [401, 403, 404].includes(m.status), `HTTP ${m.status}`);
  const page = await open(f, '/ai');
  const at = new URL(page.url()).pathname;
  const menu = await page.evaluate(() => [...document.querySelectorAll('a')].some((a) => /AI \/ MCP/.test(a.innerText)));
  f.info('/ai ends up at', `${at}; menu item: ${menu}`);
  if (!c.me.modules.mcp) {
    f.block('mcp module off for the account (modules.mcp=false)');
    f.uxc('disabled route explains and offers to ask for access', at === '/ai', `ended up at ${at}`);
    if (at !== '/ai') f.bug({ sev: 'medium', title: 'AI / MCP off: /ai silently goes back to the Overview, with no way to ask for access', known: 'production-readiness "AI/MCP off for almost everyone, with no way for the customer to ask"', detail: `Confirmed: /ai -> ${at}; menu item: ${menu}.` });
    await f.crop(page, 'ai-redirect', { selector: '#main header, #main h1' }, 'Where /ai ends up');
  } else {
    await f.screen('/ai', { label: 'AI / MCP', crops: [{ name: 'ai-mcp', text: 'MCP keys', caption: 'MCP keys' }] });
  }
});
