// Events > Event explorer, scenario 01: the NDJSON events show up in the list and the row opens the detail.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { QA_ENV } from '../../../../features/lib/qa.mjs';
import { sendEvents, waitEvents } from '../../_data.mjs';

const run = name('ev');
await scenario(import.meta.url, {
  title: 'Events > Event explorer: events listed and detail',
  objetivo: 'The 21 events sent as NDJSON show up with the exact total, title, type, source and environment; clicking the row opens the detail with attributes and JSON.',
  pre: ['Account signed in as admin', 'Key in the scenario environment `QA_ENV` (default `qa-scn`)'],
  passos: ['Send 21 NDJSON events with `run=qa-s-<RUN>-ev`', 'Open Events, type `qa-s-<RUN>-ev` in "Search events" and press Enter (suggestions are open: Enter must search as typed, not pick one)', 'Check "21 events", 21 rows and the URL', 'Click the row of a `payment.failed`', 'Check the panel: Type, Status error, Source mobile, Environment <QA_ENV>, attribute `amount` 99.9'],
  entrada: '- 10 x `checkout.completed`, 6 x `user.signup`, 4 x `payment.failed` (`card declined N`, amount 99.9, source mobile), 1 x `deploy.finished`',
  esperado: ['"21 events" and 21 rows', 'URL `q=qa-s-<RUN>-ev`', 'Panel with the fields and the event JSON'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { t: ty } = await sendEvents(f, c, key, run);
  await waitEvents(f, c, run);
  const t = await f.desk('/events?range=15m');
  await t.type('Search events', run, { enter: true });
  t.expectUrl(new RegExp(`q=${run}`));
  await t.see('21 events', { timeout: 30000 });
  const n = await t.rows();
  f.ui('21 rows in the table', n === 21, `${n}`);
  await t.see([ty('checkout.completed'), 'card declined', QA_ENV]);
  await t.shot('lista-eventos', { selector: '#main table', maxHeight: 700 }, 'The 21 events of the run');
  await t.clickRow('card declined');
  const panel = await t.page.$eval('#main aside.card', (e) => e.innerText).catch(() => '');
  f.ui('clicking the row opens the detail panel', panel.length > 0, panel.slice(0, 80).replace(/\s+/g, ' '));
  f.ui('panel: type, status error, source mobile, environment', panel.includes(ty('payment.failed')) && /error/.test(panel) && /mobile/.test(panel) && panel.includes(QA_ENV), panel.replace(/\s+/g, ' ').slice(0, 200));
  f.ui('panel: attribute amount 99.9 and JSON', /amount\s*99\.9/.test(panel) && panel.includes('"event_type"'), '');
  await t.shot('detalhe-evento', { selector: '#main aside.card' }, 'Detail of a payment.failed');
  await t.click('Close', { within: '#main aside.card' });
  f.ui('closing removes the panel', !(await t.page.$('#main aside.card')));
  t.clean();
});
