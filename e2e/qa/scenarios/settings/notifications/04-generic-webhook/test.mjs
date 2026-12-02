// Settings > Notifications, scenario 04: the "Webhook (any HTTPS endpoint)" channel (PR #84) refuses
// private addresses, http and localhost with a clear message and accepts a public URL with a token.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { channels, cleanupByName, fill, formError, notice, row, submit } from '../_data.mjs';

const priv = name('wh-privado'); const meta = name('wh-metadata'); const plain = name('wh-http'); const local = name('wh-local'); const ok = name('wh-publico');
const okUrl = 'https://httpbin.org/status/204?token=qa-s-segredo';
await scenario(import.meta.url, {
  title: 'Settings > Notifications: generic webhook validates addresses',
  objetivo: 'The generic channel serves PagerDuty, Opsgenie, n8n or an in-house service; it must not become a door into the internal network: private IP, cloud metadata, http and localhost are refused with a clear message, and a public URL with a token in the query is accepted and tested.',
  pre: ['Account `e2e-tests` with an admin session', 'PR #84 deployed ("Webhook" option in the form)'],
  passos: ['Open Settings > Notifications and pick Service "Webhook (any HTTPS endpoint)"', 'URL `https://10.0.0.1/x`; submit', 'URL `https://169.254.169.254/latest/meta-data`; submit', 'URL `http://example.com/hook`; submit', 'URL `https://localhost/hook`; submit', `URL \`${okUrl}\`; submit`],
  entrada: `- Private: \`https://10.0.0.1/x\`\n- Metadata: \`https://169.254.169.254/latest/meta-data\`\n- Without https: \`http://example.com/hook\`\n- Localhost: \`https://localhost/hook\`\n- Public: \`${okUrl}\` (answers 204)`,
  esperado: ['10.0.0.1 and 169.254.169.254: "must not point to a private, loopback or link-local address"', 'http: "must be an https URL"', 'localhost: "must name a public host"', 'Public: saved, notice "A test message was sent", row with the Webhook tag and Active status', 'API without any of the refused ones'],
}, async (f) => {
  const c = await f.signIn();
  for (const n of [priv, meta, plain, local, ok]) cleanupByName(f, c, n);
  const t = await f.desk('/notifications');
  const opts = await t.page.evaluate(() => { const s = [...document.querySelectorAll('#main form select')][0]; return s ? [...s.options].map((o) => o.text) : []; });
  if (!opts.some((o) => /webhook/i.test(o))) {
    f.info('Webhook option missing', `options: ${opts.join(', ')} (PR #84 not deployed yet)`);
    f.uxc('"Webhook (any HTTPS endpoint)" option available', false, 'not deployed to production yet');
    const r = await c.post('/api/notification-channels', { kind: 'webhook', name: priv, url: 'https://10.0.0.1/x' });
    f.info('API with kind webhook', `HTTP ${r.status} ${r.json?.error || ''}`);
    return;
  }
  f.ui('"Webhook (any HTTPS endpoint)" option in the form', true, opts.join(', '));
  const cases = [
    [priv, 'https://10.0.0.1/x', /must not point to a private, loopback or link-local address/, 'private IP 10.0.0.1 refused'],
    [meta, 'https://169.254.169.254/latest/meta-data', /must not point to a private, loopback or link-local address/, 'metadata 169.254.169.254 refused'],
    [plain, 'http://example.com/hook', /must be an https URL/, 'http refused'],
    [local, 'https://localhost/hook', /must name a public host/, 'localhost refused'],
  ];
  for (const [n, u, re, label] of cases) {
    await fill(t, { kind: 'Webhook', name: n, url: u });
    await submit(t);
    const e = await formError(t);
    f.ui(`${label} with a clear message`, re.test(e), e);
    if (n === priv) await t.shot('privado', { selector: '#main', maxHeight: 700 }, 'Webhook to a private IP refused');
  }
  const ph = await t.page.$eval('#main form input.mono', (x) => x.placeholder).catch(() => '');
  f.ui('generic webhook URL placeholder', /example\.com\/hooks/.test(ph), ph);
  await fill(t, { kind: 'Webhook', name: ok, url: okUrl });
  await submit(t);
  await t.see(ok, { timeout: 20000 });
  const n = await notice(t);
  const r = await row(t, ok);
  if (/test message was sent/.test(n)) f.ui('public: saved and test sent', true, n.slice(0, 160));
  else f.info('public webhook test did not pass (httpbin down?)', n.slice(0, 200));
  f.ui('row with the Webhook tag', /Webhook/.test(r), r.slice(0, 200));
  f.info('URL hint shown', r.match(/httpbin\.org\S*/)?.[0] || r.slice(0, 120));
  if (/segredo|gredo|edo\b/.test(r.match(/httpbin\.org\S*/)?.[0] || '')) f.bug({ sev: 'low', title: 'Notifications: the generic webhook URL hint shows the end of the secret token in the query', detail: `notify.Hint shows host + last 4 characters of the URL; with the token in the query (the form recommended in the help) the last 4 belong to the secret: "${r.match(/httpbin\.org\S*/)?.[0]}". Suggestion: for webhooks, show host + path without the query.` });
  await t.shot('publico', { selector: '#main table' }, 'Public webhook saved');
  const all = await channels(c);
  f.check('API: none of the refused ones was created', !all.some((x) => [priv, meta, plain, local].includes(x.name)), all.map((x) => x.name).join(', '));
  f.check('API: public webhook saved with kind webhook', all.some((x) => x.name === ok && x.kind === 'webhook'));
  t.clean();
});
