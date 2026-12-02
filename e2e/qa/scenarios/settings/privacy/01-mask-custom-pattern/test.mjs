// Settings > Data privacy, scenario 01: a custom pattern with the Mask action, created from the UI, masks the value in stored logs.
import { scenario } from '../../../lib/scenario.mjs';
import { keepPrivacy } from '../../_data.mjs';
import { addPattern, save, tryIt, sendUntil, removeRuleViaUI, rule, marker, pattern } from '../_priv.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Data privacy: mask a custom pattern',
  objetivo: 'The admin registers the format of an internal identifier (like an account number), sees the effect in "Try it" before saving and, after saving, the value no longer reaches storage: neither in the body nor in the log attributes.',
  pre: ['Account `e2e-tests`; key in the `qa-scn` environment', 'Run alone: the policy applies to the whole account (restored to the original at the end)'],
  passos: ['Open Data privacy', 'In "rule_name" type `qa_s_<RUN>`, pattern `QAS<RUN>-[0-9]{4}`, action Mask; "Add pattern"', 'Type in "Try it" a text with `QAS<RUN>-1234`', 'Click "Save changes"', 'Send a log with the value in the body and in the `qa.conta` attribute', 'Read the stored log (LogsQL)', 'Remove the rule with the trash button and save'],
  entrada: `- Rule \`qa_s_<RUN>\` = \`${pattern.replace(/qas[a-z0-9]+/i, 'QAS<RUN>')}\`, Mask\n- Log: body \`conta QAS<RUN>-1234 aprovada\`, attribute \`qa.conta=QAS<RUN>-1234\``,
  esperado: ['"Try it" shows `[REDACTED:qa_s_<RUN>]`', '"Saved." banner; API with the rule enabled', 'Stored log with `[REDACTED:qa_s_<RUN>]` in the body and the attribute, without the original value', 'After removing: rule gone from the API'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await keepPrivacy(f, c);
  const t = await f.desk('/privacy');
  await addPattern(f, t, 'mask');
  const out = await tryIt(t, `cliente com conta ${marker()} pagou`);
  f.ui('"Try it" masks before saving', out.includes(`[REDACTED:${rule}]`) && !out.includes(marker()), out);
  await t.shot('try-it', { text: 'Try it' }, '"Try it" with the pattern masked');
  await save(f, t);
  const pol = (await c.get('/api/privacy')).json;
  f.check('API: rule saved and enabled', pol.rules.some((r) => r.name === rule && r.enabled && r.action === 'mask'));
  const r = await sendUntil(f, c, key, { body: `conta ${marker()} aprovada`, attrs: { 'qa.conta': marker() }, ok: (row) => !JSON.stringify(row).includes(marker()) });
  f.check('log stored without the original value (body and attribute)', r.done, `${r.secs} s, ${r.i} send(s); ${JSON.stringify({ msg: r.row?._msg, attr: r.row?.['qa.conta'] })}`);
  f.check('body and attribute with [REDACTED:<rule>]', r.done && String(r.row._msg).includes(`[REDACTED:${rule}]`) && String(r.row['qa.conta']).includes(`[REDACTED:${rule}]`), `${r.row?._msg} | ${r.row?.['qa.conta']}`);
  if (r.i > 1) f.info('propagation', `${r.i - 1} log(s) stored unmasked before the policy took effect (${r.secs} s); the page promises "within seconds"`);
  await t.shot('regra', { text: 'Sensitive data detectors' }, 'Custom rule in the table');
  await removeRuleViaUI(f, t);
  f.check('API: rule removed', !(await c.get('/api/privacy')).json.rules.some((x) => x.name === rule));
  t.clean();
});
