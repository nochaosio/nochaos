// Alerts, scenario 03: in the list, filter by state and by text, silence (Mute) one rule and
// delete another with confirmation.
import { scenario, sleep } from '../../lib/scenario.mjs';
import { name, requests, traffic, waitService, until } from '../../lib/data.mjs';
import { acceptDialogs, apmRule, createRule, waitState } from '../_data.mjs';

const web = name('app'); const api = name('frete'); const hot = name('frete-dispara'); const calm = name('frete-calmo');
const RUN = hot.replace(/-frete-dispara$/, '');
const rowNames = (t) => t.page.$$eval('#main .al-list .al-rule', (rs) => rs.map((r) => r.innerText.replace(/\s+/g, ' ')));
const rowText = (t, rule) => t.page.evaluate((n) => [...document.querySelectorAll('#main .al-list .al-rule')].find((x) => x.innerText.includes(n))?.innerText.replace(/\s+/g, ' ') || '', rule);
// Clicks the button of the rule's row whose text, aria-label or title starts with `text`.
const rowButton = (t, rule, text) => t.page.evaluate((n, tx) => { const r = [...document.querySelectorAll('#main .al-list .al-rule')].find((x) => x.innerText.includes(n)); const want = tx.toLowerCase(); const b = r && [...r.querySelectorAll('button, a')].find((x) => [x.innerText, x.getAttribute('aria-label'), x.title].some((v) => (v || '').trim().toLowerCase().startsWith(want))); b?.click(); return !!b; }, rule, text);
const muteOf = (c, id) => c.get(`/api/alerts/${id}`).then((r) => r.json || {});
await scenario(import.meta.url, {
  title: 'Alerts: filter, silence and delete from the list',
  objetivo: 'In the rule list, the Needs attention/OK/Off/All tabs and the text search work; "Mute 1 h" holds the notifications of a firing rule back while it keeps being evaluated (like "Mute" in Datadog), "Unmute" ends that, and "Delete" in the row menu asks for confirmation and removes the rule.',
  pre: ['Account signed in as admin', 'Key in the scenario environment (QA_ENV)'],
  passos: ['Send 40 `app -> frete` requests, 10 with an error', 'Create through the API `frete-dispara` (> 10 %) and `frete-calmo` (> 90 %); wait for firing and OK', 'Open Alerts, type `<RUN>` in "Find a rule"', 'Click the "All" tab, then "Needs attention", then "OK"', 'In "Needs attention", click "Mute 1 h" on `frete-dispara`', 'Click "Unmute"', 'In "All", open the row menu (More actions) of `frete-calmo` and click "Delete" (confirm)'],
  entrada: '- `qa-s-<RUN>-frete`: 40 x `GET /frete`, 10 with HTTP 500 (25 %)\n- `qa-s-<RUN>-frete-dispara`: error_rate > 0.1; `qa-s-<RUN>-frete-calmo`: error_rate > 0.9',
  esperado: ['Summary banner "N alerts firing" equal to `by_state.firing` of `/api/alerts/summary`', 'Text search, All tab: 2 rows, the firing one first', 'Needs attention: only frete-dispara; OK: only frete-calmo', 'Mute 1 h: row says "muted", API muted_until in the future and the rule stays enabled (still evaluated)', 'Unmute: muted_until cleared', 'Delete: gone from the list and the API answers 404'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: api, requests: requests(40, { op: '/frete', errors: 10, durMs: 40, startAgoMs: 120000, spreadMs: 1000 }) });
  await waitService(c, api, { calls: 40 });
  const hid = await createRule(f, c, apmRule(hot, api, 0.1), 'create frete-dispara');
  const cid = await createRule(f, c, apmRule(calm, api, 0.9), 'create frete-calmo');
  f.check('frete-dispara firing', (await waitState(c, hid, 'firing')).done);
  f.check('frete-calmo OK', (await waitState(c, cid, 'ok')).done);
  const t = await f.desk('/alerts');
  acceptDialogs(t.page);
  // The page answers "is anything firing?" in its summary banner; it must agree with the API.
  const fire = await until(async () => {
    const by = (await c.get('/api/alerts/summary')).json?.by_state || {};
    const banner = await t.page.$eval('#main .al-summary b', (b) => b.textContent.trim()).catch(() => '');
    const n = Number((banner.match(/^(\d+) alerts? firing/) || [])[1] || 0);
    return { done: n === (by.firing || 0) && n > 0, banner, api: by.firing };
  }, { timeout: 40000, every: 2000 });
  f.ui('banner "N alerts firing" equal to the API', fire.done, `screen "${fire.banner}" / API ${fire.api}`);
  await t.type('Find a rule', RUN);
  await t.click('All', { within: '#main [role=tablist]' });
  let rows = await rowNames(t);
  f.ui('text search, All tab: 2 rows, the firing one first', rows.length === 2 && rows[0].includes(hot), rows.join(' || ').slice(0, 220));
  await t.click('Needs attention', { within: '#main [role=tablist]' });
  rows = await rowNames(t);
  f.ui('Needs attention tab: only frete-dispara', rows.length === 1 && rows[0].includes(hot), rows.join(' || ').slice(0, 200));
  await t.click('OK', { within: '#main [role=tablist]' });
  rows = await rowNames(t);
  f.ui('OK tab: only frete-calmo', rows.length === 1 && rows[0].includes(calm), rows.join(' || ').slice(0, 200));
  await t.click('Needs attention', { within: '#main [role=tablist]' });
  f.ui('click "Mute 1 h" on frete-dispara', await rowButton(t, hot, 'Mute 1 h'));
  const muted = await until(async () => { const r = await muteOf(c, hid); return { done: !!r.muted_until && new Date(r.muted_until) > new Date(), r }; }, { timeout: 15000, every: 1000 });
  f.check('API: frete-dispara muted_until in the future', muted.done, muted.r?.muted_until || '');
  f.check('API: a muted rule stays enabled (still evaluated)', muted.r?.enabled === true);
  const mutedRow = await until(async () => { const tx = await rowText(t, hot); return { done: /\bmuted\b/i.test(tx) && /unmute/i.test(tx), tx }; }, { timeout: 20000, every: 1000 });
  f.ui('row of frete-dispara says "muted" and offers Unmute', mutedRow.done, mutedRow.tx.slice(0, 200));
  await t.shot('muted', { selector: '#main .al-list' }, 'Muted rule in Needs attention');
  f.ui('click "Unmute"', await rowButton(t, hot, 'Unmute'));
  const un = await until(async () => ({ done: !(await muteOf(c, hid)).muted_until }), { timeout: 15000, every: 1000 });
  f.check('API: Unmute clears muted_until', un.done);
  await t.click('All', { within: '#main [role=tablist]' });
  f.ui('open the row menu of frete-calmo', await rowButton(t, calm, `Actions for ${calm}`) || await rowButton(t, calm, 'More actions'));
  await sleep(500);
  await t.click('Delete', { within: 'body', exact: true, label: 'click "Delete" in the row menu (confirm accepted)' });
  await t.notSee(calm, { label: 'frete-calmo disappears from the list' });
  f.check('API: deleted rule answers 404', (await c.get(`/api/alerts/${cid}`)).status === 404);
  t.clean();
});
