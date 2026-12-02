// APM > Service map, scenario 02: clicking a node opens the side panel with numbers and neighbors,
// and the "Service" button leads to the service detail.
import { scenario, sleep } from '../../../lib/scenario.mjs';
import { name, requests, traffic } from '../../../lib/data.mjs';
import { waitEdge, clickNode } from '../_data.mjs';

const web = name('web'); const api = name('api');
await scenario(import.meta.url, {
  title: 'APM > Service map: clicking a node opens the service panel',
  objetivo: 'As in the Datadog/Dynatrace Service Map, clicking a node shows who calls, who is called and shortcuts to the service, traces and errors.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send 20 `web -> api` requests (no errors, with a PostgreSQL span)', 'Open APM > Service map focused on the api', 'Click the api node', 'Check the panel: title, "1 callers", Inbound with the web, Service/Traces/Errors/Focus buttons', 'Click "Service"'],
  entrada: '- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 20 x `GET /api/items`, 25 ms, no errors, current time',
  esperado: ['Panel with the full api name and "1 callers"', 'Inbound table lists the web', 'Error rate 0%', '"Service" leads to `/services/qa-s-<RUN>-api` keeping the range'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(20, { op: '/api/items', durMs: 25, startAgoMs: 15000, spreadMs: 300 }) });
  const w = await waitEdge(c, web, api, { calls: 20 });
  f.check('API: edge web -> api with 20 calls', w.e?.calls === 20, `${w.e?.calls} of 20`);
  const t = await f.desk(`/service-map?range=15m&service=${encodeURIComponent(api)}&depth=1`);
  let ok = false;
  for (let i = 0; i < 15 && !ok; i++) { ok = await clickNode(t, api); if (!ok) await sleep(1000); }
  f.ui('click the api node on the map', ok);
  await sleep(800);
  await t.see([api, '1 callers', 'Inbound', web], { label: 'panel shows the api, 1 caller and the web in Inbound' });
  await t.see('0%', { label: 'panel shows error rate 0%' });
  const btns = await t.page.$$eval('#main aside a, #main aside button', (xs) => xs.map((x) => x.innerText.trim()).filter(Boolean));
  f.ui('panel has Service, Traces, Errors and Focus shortcuts', ['Service', 'Traces', 'Errors', 'Focus'].every((b) => btns.includes(b)), btns.join(', '));
  await t.shot('painel-no', { selector: '#main aside' }, 'api node panel: numbers, caller and shortcuts');
  await t.click('Service', { within: '#main aside', exact: true });
  t.expectUrl(new RegExp(`/services/${api}`));
  t.expectUrl(/range=15m/, 'panel link keeps the 15m range');
  await t.see(['Requests', 'GET /api/items'], { label: 'service detail opens with the endpoint sent', timeout: 45000 });
  t.clean();
});
