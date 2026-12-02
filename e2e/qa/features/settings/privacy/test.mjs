// Settings > Data privacy (LGPD): detectors, custom pattern, attribute drop, test and effect on ingestion.
import { CFG, ingest, otlpLogs, until } from '../../../../lib/oop.mjs';
import { Feature, open, typeInto } from '../../lib/qa.mjs';

const R = CFG.runId;
const SPEC = {
  title: 'Settings > Data privacy (LGPD)',
  objetivo: 'Verify that the privacy policy masks email and CPF, hashes a custom pattern and drops sensitive attributes at ingestion, that the screen "Try it" shows the effect, and that the original policy is restored.',
  pre: ['Account `e2e-tests`; key in environment `qa-feat`', 'Note: the policy applies to the whole account for ~2 min (other tests on the same account)'],
  passos: ['Save the current policy', 'Test `POST /api/privacy/test` with email, CPF and `ORD-123456`', 'Invalid pattern `(a`: 400', 'Save the policy; send a log with an email in the body and attribute `user.password`', 'Read the log with LogsQL until it comes back masked', 'Open `/privacy`, type into "Try it" and crop', 'Restore the original policy'],
  entrada: '- Policy: detectors `email` and `cpf` on (mask), pattern `order_id` = `ORD-[0-9]{6}` (hash), drop `user.password`\n- Test text: `ana.silva@example.com paid ORD-123456 cpf 123.456.789-09`\n- Log: `qa-privacy-<RUN> ana.silva@example.com bought ORD-654321`, attributes `user.password=hunter2`, `user.email=ana.silva@example.com`',
  esperado: ['test: `[REDACTED:email]`, `[REDACTED:cpf]`, no `ORD-123456`', 'invalid pattern 400', 'log stored without the email, without `user.password`/`hunter2`, without `ORD-654321`', 'screen shows `order_id` and `user.password`', 'policy restored'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const original = (await c.get('/api/privacy')).json;
  f.onCleanup(() => c.put('/api/privacy', original));
  const policy = { rules: [...original.rules.map((x) => (['email', 'cpf'].includes(x.name) ? { ...x, enabled: true } : x)), { name: 'order_id', detector: 'custom', pattern: 'ORD-[0-9]{6}', action: 'hash', enabled: true }], drop_keys: [...(original.drop_keys || []), 'user.password'] };
  const t = await c.post('/api/privacy/test', { policy, text: 'ana.silva@example.com paid ORD-123456 cpf 123.456.789-09' });
  f.check('test: email and CPF masked, order hashed', /\[REDACTED:email\]/.test(t.json?.text) && /\[REDACTED:cpf\]/.test(t.json?.text) && !t.json.text.includes('ORD-123456'), t.json?.text);
  f.check('invalid pattern rejected (400)', (await c.post('/api/privacy/test', { policy: { rules: [{ name: 'bad', detector: 'custom', pattern: '(a', action: 'mask', enabled: true }], drop_keys: [] }, text: 'x' })).status === 400);
  const sv = await c.put('/api/privacy', policy);
  f.check('policy saved', [200, 204].includes(sv.status), `HTTP ${sv.status}`);
  const marker = `qa-privacy-${R}`;
  const t0 = Date.now();
  const ap = await until(async () => {
    await ingest(c, key, 'logs', otlpLogs({ 'service.name': `qa-priv-${R}` }, [{ body: `${marker} ana.silva@example.com bought ORD-654321`, attrs: { 'user.password': 'hunter2', 'user.email': 'ana.silva@example.com' } }]));
    const rows = await c.logsql(`_time:5m "${marker}"`);
    return { done: rows[0] && !JSON.stringify(rows).includes('ana.silva@example.com'), last: rows[0], rows };
  }, { timeout: 150000, every: 5000 });
  f.check('ingestion masks the email (body and attribute)', ap.done, `${Math.round((Date.now() - t0) / 1000)} s; ${JSON.stringify(ap.last || {}).slice(0, 160)}`);
  f.check('ingestion drops user.password', ap.last && !('user.password' in ap.last) && !JSON.stringify(ap.last).includes('hunter2'));
  f.check('ingestion hashes ORD-654321', ap.last && !String(ap.last._msg).includes('ORD-654321'), ap.last?._msg);
  const leaked = (ap.rows || []).filter((r) => JSON.stringify(r).includes('ana.silva@example.com')).length;
  f.info('lines stored unmasked before the policy took effect', `${leaked} (policy propagation: ${Math.round((Date.now() - t0) / 1000)} s)`);
  const page = await open(f, '/privacy');
  const ta = await page.$('#main textarea');
  if (ta) { await ta.click({ clickCount: 3 }); await ta.type('customer ana.silva@example.com order ORD-123456'); await new Promise((r) => setTimeout(r, 1500)); }
  await f.crop(page, 'privacy-try-it', { text: 'Try it' }, '"Try it" with the email masked and the order hashed');
  await f.crop(page, 'privacy-detectors', { text: 'Sensitive data detectors' }, 'Detectors on and the order_id pattern');
  await f.screen('/privacy', { label: 'Data privacy', expect: ['order_id', 'user.password'], crops: [{ name: 'privacy-drop', text: 'Drop attributes', caption: 'Attribute user.password dropped' }] });
  const rs = await c.put('/api/privacy', original);
  f.check('original policy restored', [200, 204].includes(rs.status));
  const unl = await f.browser();
  const unlabeled = await unl.page.evaluate(() => [...document.querySelectorAll('#main input, #main textarea, #main select')].filter((e) => e.offsetParent && !e.getAttribute('aria-label') && !e.closest('label') && !e.placeholder && !e.id).length);
  f.uxc('all fields have a label', unlabeled === 0, `${unlabeled} without a label`);
  if (unlabeled) f.bug({ sev: 'low', title: 'Data privacy: fields without an accessible label', known: 'production-readiness "Fields without a label: sample in Data privacy"', detail: `${unlabeled} field(s) without label/aria-label/placeholder.` });
});
