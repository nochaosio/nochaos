// Events > Event explorer, scenario 05: invalid SQL and writes are refused with a clear message on screen.
import { scenario } from '../../../lib/scenario.mjs';

await scenario(import.meta.url, {
  title: 'Events > Event explorer: invalid SQL and refused write',
  objetivo: 'The console is read-only: a syntax error and an INSERT/DROP show up as a readable error message, without breaking the page or deleting data.',
  pre: ['Account `e2e-tests` with a session'],
  passos: ['Open Events > SQL tab', 'Run `SELEC event_type FROM oop.events`', 'Run `INSERT INTO oop.events (event_type) VALUES (\'qa-s\')`', 'Run `DROP TABLE oop.events`', 'Run `SELECT name FROM system.users`', 'Run `SELECT count() FROM oop.events` to check that the table is still there'],
  entrada: '- the queries above',
  esperado: ['Each one: error banner with the message (no "Results")', 'API answers 400 for all 4', 'Final query runs (1 rows)'],
}, async (f) => {
  const c = await f.signIn();
  const bad = [['syntax', 'SELEC event_type FROM oop.events'], ['INSERT', "INSERT INTO oop.events (event_type) VALUES ('qa-s')"], ['DROP', 'DROP TABLE oop.events'], ['system.users', 'SELECT name FROM system.users']];
  for (const [nm, q] of bad) { const r = await c.post('/api/events/sql', { query: q }); f.check(`API: ${nm} refused (400)`, r.status === 400, `HTTP ${r.status} ${String(r.json?.error || '').slice(0, 100)}`); }
  const t = await f.desk('/events?tab=sql&range=15m');
  await t.see('Query');
  for (const [nm, q] of bad) {
    await t.type('#main textarea', q);
    await t.click('Run', { within: '#main' });
    await new Promise((r) => setTimeout(r, 1500));
    const msg = await t.page.$eval('#main .banner, #main [class*="banner"]', (e) => e.innerText).catch(() => '');
    const results = await t.page.$$eval('#main .card-header', (xs) => xs.some((x) => /^Results/.test(x.innerText.trim())));
    f.ui(`${nm}: error message on screen`, msg.trim().length > 0 && !results, msg.replace(/\s+/g, ' ').slice(0, 160));
    const generic = /^(HTTP )?\d{3}$|bad request$/i.test(msg.trim());
    f.uxc(`${nm}: message explains the reason`, !generic, msg.slice(0, 100));
    if (nm === 'INSERT') await t.shot('sql-escrita-recusada', { selector: '#main .banner, #main [class*="banner"]' }, 'INSERT refused');
  }
  await t.type('#main textarea', 'SELECT count() AS n FROM oop.events');
  await t.click('Run', { within: '#main' });
  await t.see(/(^|\s)1 rows,/, { label: 'read query still works (1 rows)' });
  // The 400s from the 4 refused queries are expected in this scenario.
  t.state.failed.splice(0, Infinity, ...t.state.failed.filter((x) => !/^400 POST \/api\/events\/sql/.test(x)));
  t.state.errors.splice(0, Infinity, ...t.state.errors.filter((x) => !/status of 400/.test(x)));
  t.clean();
});
