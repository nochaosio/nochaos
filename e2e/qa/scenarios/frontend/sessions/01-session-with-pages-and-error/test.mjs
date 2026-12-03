// Frontend > Sessions, scenario 01: the session of an identified visitor who went through 3 pages
// and hit a JavaScript error is found by email, with pages and error in the list and in the detail.
import { scenario } from '../../../lib/scenario.mjs';
import { RUN, html, serve, sleep, snippet, visitor, waitSessions } from '../../_rum.mjs';

const EMAIL = `qa-s-${RUN}@example.com`;
const ERR = `qa-s-${RUN} falha no carrinho`;
const PAGES = [`/inicio-${RUN}`, `/carrinho-${RUN}`, `/pagamento-${RUN}`];
await scenario(import.meta.url, {
  title: 'Frontend > Sessions: session listed with pages, error and identified visitor',
  objetivo: 'Support gets "the cart broke" from a customer: searches by email, finds the session, sees how many pages it went through and the error, and opens the detail with the pages and the error marker (the basic Datadog Session Replay/LogRocket flow).',
  pre: ['Account signed in as admin, `rum` module turned on', 'Browser snippet with the key of the scenario environment `QA_ENV` (default `qa-scn`)'],
  passos: ['A visitor opens `/inicio-<RUN>`, calls `identify({ id, email })`, goes to `/carrinho-<RUN>` (throws an unhandled error) and to `/pagamento-<RUN>` (full navigation)', 'Open Frontend > Sessions (scenario environment, 15 min) and search for the email', 'Check the row: email, entry `/inicio`, `+2`, badge with 1 error, and the last column (play icon when the session has a replay, "signals only" otherwise)', 'Click the row', 'Check the header (3 pages, 1 errors), the Markers tab (error) and the Pages tab (3 urls)'],
  entrada: `- visitor \`cliente-${RUN}\` / \`${EMAIL}\`\n- error: \`throw new Error('${ERR}')\` 300 ms after the load of \`/carrinho\`\n- 3 pages, Chrome desktop`,
  esperado: ['API: 1 session with page_count 3, error_count 1, user with the email', 'List: title "1 session" with the search, row with email, `+2` and badge 1; last column agrees with the API `replay` flag', 'Detail: URL `/sessions/<id>`, "3 pages", "1 errors", Error marker with the message, Pages tab with the 3 urls'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const pg = (p, extra = '') => html(p, `<nav>${PAGES.map((x) => `<a href="${x}">${x}</a> `).join('')}</nav><h1>${p}</h1>${extra}`);
  const base = await serve(f, snippet(c, key), {
    [PAGES[0]]: pg('Início'),
    [PAGES[1]]: pg('Carrinho', `<script>setTimeout(() => { throw new Error(${JSON.stringify(ERR)}); }, 300);</script>`),
    [PAGES[2]]: pg('Pagamento'),
  });
  const v = await visitor(f, {}, async (p) => {
    await p.goto(`${base}${PAGES[0]}`, { waitUntil: 'load' });
    await p.evaluate((id, email) => window.__rec.identify({ id, email }), `cliente-${RUN}`, EMAIL);
    await sleep(6000);
    await p.goto(`${base}${PAGES[1]}`, { waitUntil: 'load' }); await sleep(3000);
    await p.goto(`${base}${PAGES[2]}`, { waitUntil: 'load' }); await sleep(3000);
    return { errors: p.pageErrors.slice() };
  });
  f.check('the error happened in the browser', v.errors.some((e) => e.includes(ERR)), JSON.stringify(v.errors));
  const ws = await waitSessions(c, 1);
  const s = ws.ss?.[0];
  f.check('API: 1 session, 3 pages, visitor email', s?.page_count === 3 && (s.user_email || s.user?.email) === EMAIL, JSON.stringify(s && { page_count: s.page_count, email: s.user_email || s.user?.email, errors: s.error_count }));
  if (!f.check('API: error_count = 1 (one error thrown)', s?.error_count === 1, String(s?.error_count))) {
    f.bug({ sev: 'medium', known: 'RUM-03 (qa/rum/FINDINGS.md)', title: 'Sessions: one JavaScript error counted more than once', detail: `A single unhandled throw became error_count ${s?.error_count} in the session.` });
  }

  const t = await f.desk(`/sessions?range=15m&env=${key.environment}`);
  await t.type('user, url, attribute', EMAIL, { enter: true });
  t.expectUrl(new RegExp(`q=${EMAIL.replace(/[.+]/g, '\\$&')}`), 'the search goes into the URL (q=)');
  await t.see(/\b1 session(?!s)/, { label: 'title "1 session" with the search' });
  const row = await t.page.evaluate(() => { const tr = document.querySelector('#main tbody tr'); return tr ? [...tr.querySelectorAll('td')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()) : null; });
  // Columns: Visitor, When, Duration, Pages, Client, LCP, Signals, (replay)
  f.ui('row: email, entry /inicio with +2, error badge', row && row[0].includes(EMAIL) && row[3].startsWith(PAGES[0]) && row[3].includes('+2') && row[6].includes(String(s?.error_count ?? 1)), JSON.stringify(row));
  // The last column shows a play icon when the session has a replay (and the replay module is on), "signals only" otherwise.
  const replay = !!s?.replay && c.me?.modules?.replay !== false;
  const lastIcon = await t.page.evaluate(() => !!document.querySelector('#main tbody tr td:last-child svg'));
  f.ui(`last column: ${replay ? 'play icon (session with replay)' : '"signals only"'}`, row && (replay ? lastIcon && row[7] === '' : row[7] === 'signals only'), `${row?.[7] || (lastIcon ? 'icon' : '')} / API replay ${s?.replay}`);
  await t.shot('lista', { selector: '#main table' }, 'Session found by email');
  await t.clickRow(EMAIL, { selector: '#main tbody tr' });
  t.expectUrl(new RegExp(`/sessions/${s?.session_id}`));
  await t.see([EMAIL, '3 pages', `${s?.error_count ?? 1} errors`], { label: 'header: visitor, 3 pages and the error' });
  await t.click('Markers', { within: '.rp-tabs' });
  await t.see(ERR, { label: 'Markers tab lists the error with the message' });
  await t.shot('markers', { selector: '.rp-inspector' }, 'Error marker');
  await t.click('Pages', { within: '.rp-tabs' });
  await t.see(PAGES, { label: 'Pages tab lists the 3 urls' });
  await t.shot('pages', { selector: '.rp-inspector' }, 'Session pages with their Web Vitals');
  t.clean();
});
