// Events > Event explorer, scenario 03: free text finds an event by attribute; no results explains the empty state.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { sendEvents, waitEvents } from '../../_data.mjs';

const run = name('evt');
await scenario(import.meta.url, {
  title: 'Events > Event explorer: free-text search',
  objetivo: 'The search finds text in any attribute (message, service) and a nonexistent text shows the empty state.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 21 events with `run=qa-s-<RUN>-evt`', 'Open Events (15 min) and search for `<run>`', 'Filter the type `payment.failed` and search for `card declined 2`', 'Search for `zzz-<run>`'],
  entrada: '- `payment.failed` with `message=card declined 0..3`',
  esperado: ['`card declined 2` with the type: 1 row', '`zzz-<run>`: "No events match" and "0 events"'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { t: ty } = await sendEvents(f, c, key, run);
  await waitEvents(f, c, run);
  const api = await c.get(`/api/events/search?range=15m&type=${encodeURIComponent(ty('payment.failed'))}&q=${encodeURIComponent('card declined 2')}`);
  f.check('API: "card declined 2" in the type = 1', (api.json || []).length === 1, `${api.json?.length}`);
  const t = await f.desk(`/events?range=15m&type=${encodeURIComponent(ty('payment.failed'))}`);
  await t.type('Search events', 'card declined 2', { enter: true });
  await t.see('card declined 2', { timeout: 30000 });
  const n = await t.rows();
  f.ui('1 row', n === 1, `${n}`);
  t.expectUrl(/q=card declined 2|q=card\+declined\+2/);
  await t.shot('texto-livre', { selector: '#main table' }, 'Search "card declined 2"');
  await t.open(`/events?range=15m`);
  await t.type('Search events', `zzz-${run}`, { enter: true });
  await t.see(['No events match', '0 events']);
  await t.shot('sem-resultado', { text: 'No events match' }, 'Search without results');
  t.clean();
});
