// Settings > Data privacy, scenario 03: an attribute in "Drop attributes" is not stored; the other attributes still are.
import { scenario } from '../../../lib/scenario.mjs';
import { keepPrivacy, clickInRow } from '../../_data.mjs';
import { save, sendUntil, RUN } from '../_priv.mjs';

const drop = `qa.s.${RUN}.segredo`; const keep = `qa.s.${RUN}.publico`;
await scenario(import.meta.url, {
  title: 'Settings > Data privacy: drop a sensitive attribute',
  objetivo: 'The admin has an attribute dropped (like an authorization header): it stops being stored, while the other attributes of the same log are kept, and removing it from the list stores it again.',
  pre: ['Account `e2e-tests`; key in the `qa-scn` environment', 'Run alone (account policy, restored at the end)'],
  passos: ['Open Data privacy, type `qa.s.<RUN>.segredo` in "attribute key" and click Add', 'Save', 'Send a log with `qa.s.<RUN>.segredo=hunter2` and `qa.s.<RUN>.publico=ok`', 'Read the stored log', 'Remove the tag (x) and save'],
  entrada: '- Attributes `qa.s.<RUN>.segredo=hunter2`, `qa.s.<RUN>.publico=ok`',
  esperado: ['Attribute tag in "Drop attributes"; active controls counter +1', 'Log stored without `segredo`/`hunter2` and with `publico=ok`', 'After removing: API without the attribute in the list'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await keepPrivacy(f, c);
  const t = await f.desk('/privacy');
  const badge0 = await t.page.evaluate(() => (document.querySelector('#main').innerText.match(/(\d+) active controls/i) || [])[1]);
  await t.type('attribute key', drop);
  await t.click('Add', { within: '#main', exact: true });
  await t.see([drop, 'You have unsaved changes.'], { label: 'attribute tag and unsaved changes warning' });
  const badge1 = await t.page.evaluate(() => (document.querySelector('#main').innerText.match(/(\d+) active controls/i) || [])[1]);
  f.ui('active controls counter +1', Number(badge1) === Number(badge0) + 1, `${badge0} -> ${badge1}`);
  await save(f, t);
  f.check('API: attribute in the drop list', (await c.get('/api/privacy')).json.drop_keys.includes(drop));
  await t.shot('drop', { text: 'Drop attributes' }, 'Attribute in the drop list');
  const r = await sendUntil(f, c, key, { body: 'descartar atributo', attrs: { [drop]: 'hunter2', [keep]: 'ok' }, ok: (row) => !(drop in row) });
  f.check('dropped attribute is not stored', r.done && !JSON.stringify(r.row).includes('hunter2'), `${r.secs} s, ${r.i} send(s)`);
  f.check('the other attributes are still stored', r.row?.[keep] === 'ok', JSON.stringify(r.row?.[keep]));
  await t.page.evaluate((k) => [...document.querySelectorAll('#main .tag')].find((x) => x.innerText.trim().startsWith(k))?.querySelector('button')?.click(), drop);
  await new Promise((r2) => setTimeout(r2, 600));
  await save(f, t);
  f.check('API: attribute out of the list', !(await c.get('/api/privacy')).json.drop_keys.includes(drop));
  t.clean();
});
