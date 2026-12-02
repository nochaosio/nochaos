// Settings > AI / MCP, scenario 02: with the module off, the MCP keys API and the /mcp endpoint refuse (fail-closed).
import { scenario } from '../../../lib/scenario.mjs';
import { CFG } from '../../../../../lib/oop.mjs';

await scenario(import.meta.url, {
  title: 'Settings > AI / MCP: keys API and /mcp refuse with the module off',
  objetivo: 'Turning the module off must hold on the server, not only in the menu: creating an MCP key and calling /mcp must be refused.',
  pre: ['Account `e2e-tests` with `modules.mcp=false`'],
  passos: ['`GET /api/mcp/tokens`', '`POST /api/mcp/tokens {"name":"qa-s-<RUN>"}`', '`POST /mcp` without a key and with a made-up key'],
  entrada: '- Key name `qa-s-<RUN>`; made-up key `mcp_qa_s_invalida`',
  esperado: ['Creation refused (403/404) without creating anything', '/mcp 401/403/404 in both cases', 'BLOCKED: module off'],
}, async (f) => {
  const c = await f.signIn();
  if (c.me.modules?.mcp) { f.info('modules.mcp', 'on: scenario does not apply'); return; }
  const l = await c.get('/api/mcp/tokens');
  f.info('GET /api/mcp/tokens', `HTTP ${l.status} ${l.text.slice(0, 80)}`);
  const cr = await c.post('/api/mcp/tokens', { name: `qa-s-${CFG.runId}` });
  if (cr.status === 201) f.onCleanup(() => c.del(`/api/mcp/tokens/${cr.json?.token?.id}`));
  f.check('creating an MCP key refused with the module off', [403, 404].includes(cr.status), `HTTP ${cr.status} ${cr.json?.error || ''}`);
  const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
  const a = await fetch(`${CFG.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  f.check('/mcp without a key refused', [401, 403, 404].includes(a.status), `HTTP ${a.status}`);
  const b = await fetch(`${CFG.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer mcp_qa_s_invalida' }, body });
  f.check('/mcp with a made-up key refused', [401, 403, 404].includes(b.status), `HTTP ${b.status}`);
  f.block('mcp module off for the account (modules.mcp=false)');
});
