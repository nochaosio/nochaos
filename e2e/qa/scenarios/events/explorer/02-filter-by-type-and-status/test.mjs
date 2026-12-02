// Events > Event explorer, scenario 02: type, status and source facets filter with exact counts.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { sendEvents, waitEvents } from '../../_data.mjs';

const run = name('evf');
await scenario(import.meta.url, {
  title: 'Events > Event explorer: filter by type, status and source',
  objetivo: 'The facets show exact counts per type/status/source; clicking a value filters the list and goes into the URL; "clear" undoes it.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 21 events with `run=qa-s-<RUN>-evf`', 'Open `/events?q=<run>&range=15m`', 'Check the facet counts', 'Click `payment.failed` (Event type)', 'Click "clear" and then `success` (Status) and `mobile` (Source)'],
  entrada: '- types 10/6/4/1; status success 10, error 4, warning 1; source web 12, mobile 8, billing 1',
  esperado: ['Facets with 10/6/4, success 10, error 4, web 12, mobile 8', '`type=` in the URL and 4 rows', 'success + mobile: 4 rows (`status=success&source=mobile`)'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { t: ty } = await sendEvents(f, c, key, run);
  await waitEvents(f, c, run);
  const t = await f.desk(`/events?q=${encodeURIComponent(run)}&range=15m`);
  await t.see('21 events', { timeout: 30000 });
  const facet = (v) => t.page.evaluate((val) => { const b = [...document.querySelectorAll('#main .card button')].find((x) => x.innerText.trim().startsWith(val)); return b ? b.innerText.replace(/\s+/g, ' ') : ''; }, v);
  for (const [v, n] of [[ty('checkout.completed'), 10], [ty('user.signup'), 6], [ty('payment.failed'), 4], ['success', 10], ['error', 4], ['web', 12], ['mobile', 8]]) {
    const txt = await facet(v);
    f.ui(`facet ${v.replace(/^qa\.[^.]+\./, '')} = ${n}`, new RegExp(`\\b${n}$`).test(txt), txt);
  }
  await t.shot('facetas', { text: 'Event type' }, 'Facets with counts');
  await t.click(ty('payment.failed'), { within: '#main' });
  t.expectUrl(new RegExp(`type=${ty('payment.failed').replace(/\./g, '\\.')}`));
  await t.see('4 events');
  f.ui('type payment.failed: 4 rows', (await t.rows()) === 4, `${await t.rows()}`);
  await t.click('clear', { within: '#main' });
  await t.see('21 events');
  await t.click('success', { within: '#main' });
  await t.click('mobile', { within: '#main' });
  t.expectUrl(/status=success.*source=mobile|source=mobile.*status=success/);
  await t.see('4 events');
  const n = await t.rows();
  f.ui('success + mobile: 4 rows', n === 4, `${n}`);
  await t.shot('filtro-status-origem', { selector: '#main table' }, 'Status success + source mobile');
  t.clean();
});
