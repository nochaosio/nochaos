// Frontend > Web vitals, scenario 03: clicking a page in the Pages table opens Sessions filtered
// by that url, with the sessions that went through it.
import { scenario } from '../../../lib/scenario.mjs';
import { RUN, html, pageRow, serve, sleep, snippet, visitor, waitPages, waitSessions } from '../../_rum.mjs';

const PROD = `/produto-${RUN}`; const OTHER = `/outra-${RUN}`;
await scenario(import.meta.url, {
  title: 'Frontend > Web vitals: from the slow page to the sessions that went through it',
  objetivo: 'From the aggregate number to the concrete case: from a row of the Pages table the user reaches the sessions of that url (the standard Datadog/New Relic RUM drill-down) to see what the visitors experienced.',
  pre: ['Account `e2e-tests` with a session, `rum` module turned on', 'Browser snippet with the key of the `qa-scn` environment'],
  passos: ['3 visitors on `/produto-<RUN>` and 1 on `/outra-<RUN>`', 'Open Frontend > Web vitals, qa-scn environment, 15 min', 'Click the `/produto-<RUN>` row of the Pages table', 'Check the URL `/sessions?url=...`, the title "3 sessions", the hint "on <url>" and the rows', 'Go back and click the "Sessions" button of the Pages card'],
  entrada: '- 3 sessions on `http://127.0.0.1:<port>/produto-<RUN>`\n- 1 session on `http://127.0.0.1:<port>/outra-<RUN>`',
  esperado: ['Pages: `/produto` with 3 views and 3 sessions', 'Click: `/sessions?url=<full url>` keeping range and env, "3 sessions", only sessions with an entry on `/produto`', '"Sessions" button: opens Sessions with range and env, without a url filter'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const base = await serve(f, snippet(c, key), { [PROD]: html('Produto', '<h1>Produto</h1><p>Detalhe do produto.</p>'), [OTHER]: html('Outra', '<h1>Outra</h1>') });
  for (let i = 0; i < 3; i++) await visitor(f, {}, async (p) => { await p.goto(`${base}${PROD}`, { waitUntil: 'load' }); await sleep(1500); });
  await visitor(f, {}, async (p) => { await p.goto(`${base}${OTHER}`, { waitUntil: 'load' }); await sleep(1500); });
  const ws = await waitSessions(c, 4);
  f.check('4 sessions of the run recorded', ws.ss?.length === 4, `${ws.ss?.length}`);
  const env = key.environment;
  const wp = await waitPages(c, (ps) => ps.find((x) => x.url.endsWith(PROD))?.views === 3, { env });
  f.check('API: /produto with 3 views and 3 sessions', wp.pages?.find((x) => x.url.endsWith(PROD))?.sessions === 3, JSON.stringify(wp.pages?.map((x) => [x.url.slice(-22), x.views, x.sessions])));
  const api = (await c.get(`/api/sessions?range=15m&env=${env}&url=${encodeURIComponent(base + PROD)}`)).json;
  f.check('API /api/sessions?url=: 3 sessions', api?.total === 3, `${api?.total}`);

  const t = await f.desk(`/rum?range=15m&env=${env}`);
  await t.see(PROD);
  const r = await pageRow(t.page, PROD);
  f.ui('row /produto: 3 views, 3 sessions', r && r[7] === '3' && r[8] === '3', JSON.stringify(r));
  await t.clickRow(PROD, { selector: '#main table.grid-metrics tbody tr' });
  t.expectUrl(new RegExp(`/sessions\\?url=${(base + PROD).replace(/[.?]/g, '\\$&')}`));
  t.expectUrl(/range=15m/, 'URL keeps range=15m');
  t.expectUrl(new RegExp(`env=${env}`), 'URL keeps the environment');
  await t.see(['3 sessions', `on ${base}${PROD}`], { label: 'title "3 sessions" and hint "on <url>"' });
  const n = await t.rows();
  f.ui('3 rows in the list', n === 3, `${n} rows`);
  await t.notSee(OTHER, { label: 'session of the other page not in the list' });
  await t.shot('sessoes-da-pagina', { text: '3 sessions' }, 'Sessions filtered by the page url');
  await t.open(`/rum?range=15m&env=${env}`);
  await t.click('Sessions', { within: '#main', exact: true });
  t.expectUrl(/\/sessions\?range=15m&env=/, '"Sessions" button opens the list with range and env');
  f.ui('no url filter on the button', !/url=/.test(decodeURIComponent(t.page.url())), t.page.url().replace(/^https?:\/\/[^/]+/, ''));
  t.clean();
});
