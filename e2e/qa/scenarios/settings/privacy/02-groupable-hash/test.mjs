// Settings > Data privacy, scenario 02: the Hash action replaces the value with a stable hash (same value -> same hash), which still allows grouping.
import { scenario } from '../../../lib/scenario.mjs';
import { keepPrivacy } from '../../_data.mjs';
import { addPattern, save, tryIt, sendUntil, removeRuleViaUI, rule, marker } from '../_priv.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Data privacy: groupable hash of a custom pattern',
  objetivo: 'With "Hash (groupable)" the data is gone, but the same customer can still be counted: the same value always becomes the same hash and different values become different hashes, in the test panel and in the stored data.',
  pre: ['Account `e2e-tests`; key in the `qa-scn` environment', 'Run alone (account policy, restored at the end)'],
  passos: ['Open Data privacy and add `qa_s_<RUN>` = `QAS<RUN>-[0-9]{4}` with the Hash action', '"Try it" with `QAS<RUN>-1234` twice and `QAS<RUN>-9999`', 'Save', 'Send a log with the three values in the body', 'Read the stored log', 'Remove the rule and save'],
  entrada: '- Body `a=QAS<RUN>-1234 b=QAS<RUN>-1234 c=QAS<RUN>-9999`',
  esperado: ['Try it: `hash:...` equal for a and b, different for c', 'Stored log with the same hashes as the test panel and without the values', 'Rule removed at the end'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await keepPrivacy(f, c);
  const t = await f.desk('/privacy');
  await addPattern(f, t, 'hash');
  const text = `a=${marker('1234')} b=${marker('1234')} c=${marker('9999')}`;
  const out = await tryIt(t, text);
  const h = [...out.matchAll(/hash:([0-9a-f]{16})/g)].map((m) => m[1]);
  f.ui('"Try it": same value -> same hash, other value -> other hash', h.length === 3 && h[0] === h[1] && h[0] !== h[2], out);
  await t.shot('try-it-hash', { text: 'Try it' }, '"Try it" with hash');
  await save(f, t);
  const r = await sendUntil(f, c, key, { body: text, ok: (row) => !String(row._msg).includes(marker('1234')) });
  const g = [...String(r.row?._msg || '').matchAll(/hash:([0-9a-f]{16})/g)].map((m) => m[1]);
  f.check('log stored with hashes, without the values', r.done && g.length === 3, `${r.secs} s; ${r.row?._msg}`);
  f.check('stored hashes == "Try it" hashes (stable)', g.join() === h.join(), `${g.join()} vs ${h.join()}`);
  await removeRuleViaUI(f, t);
  f.check('API: rule removed', !(await c.get('/api/privacy')).json.rules.some((x) => x.name === rule));
  t.clean();
});
