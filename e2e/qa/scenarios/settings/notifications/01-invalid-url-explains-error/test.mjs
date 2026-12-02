// Settings > Notifications, scenario 01: invalid webhook URLs and a duplicate name are refused
// with a message that says what the format should be; nothing is created.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { channels, cleanupByName, fakeSlack, fill, formError, submit } from '../_data.mjs';

const n1 = name('slack-errado'); const n2 = name('discord-http'); const dup = name('duplicado');
await scenario(import.meta.url, {
  title: 'Settings > Notifications: invalid URL explains the error',
  objetivo: 'Someone who pastes the wrong URL (from another site, without https) or repeats a name gets a message right away that says the expected format, the form keeps what was typed and no channel is created.',
  pre: ['Account `e2e-tests` with an admin session'],
  passos: ['Open Settings > Notifications', 'Service Slack, name `slack-errado`, URL `https://example.com/hooks/x`; submit', 'Service Discord, name `discord-http`, URL `http://discord.com/api/webhooks/1/abc`; submit', 'Create a Slack channel `duplicado` through the API and try to create another one with the same name from the UI'],
  entrada: '- Slack with the wrong host: `https://example.com/hooks/x`\n- Discord without https: `http://discord.com/api/webhooks/1/abc`\n- Repeated name: `qa-s-<RUN>-duplicado` (well-formed fake Slack URL)',
  esperado: ['Slack: "a Slack webhook URL looks like https://hooks.slack.com/services/<team>/<bot>/<token>"', 'Discord http: "must be an https URL from the provider"', 'Duplicate: "a channel with this name already exists"', 'The typed values stay in the form; the API has neither `slack-errado` nor `discord-http` and only one `duplicado`'],
}, async (f) => {
  const c = await f.signIn();
  for (const n of [n1, n2, dup]) cleanupByName(f, c, n);
  const t = await f.desk('/notifications');
  await t.see(['Channels', 'New channel']);
  await fill(t, { kind: 'Slack', name: n1, url: 'https://example.com/hooks/x' });
  await submit(t);
  let e = await formError(t);
  f.ui('Slack with the wrong host: message with the expected format', /Slack webhook URL looks like https:\/\/hooks\.slack\.com\/services\//.test(e), e);
  const kept = await t.page.$eval('#main form input.mono', (x) => x.value).catch(() => '');
  f.ui('typed URL stays in the form', kept === 'https://example.com/hooks/x', kept);
  await t.shot('erro-slack', { selector: '#main' , maxHeight: 700 }, 'Slack URL error');
  await fill(t, { kind: 'Discord', name: n2, url: 'http://discord.com/api/webhooks/1/abc' });
  await submit(t);
  e = await formError(t);
  f.ui('Discord without https: asks for the provider\'s https URL', /must be an https URL from the provider/.test(e), e);
  const r = await c.post('/api/notification-channels', { kind: 'slack', name: dup, url: fakeSlack(), min_severity: 'info', environment: '' });
  f.check('create the `duplicado` channel through the API', r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  await fill(t, { kind: 'Slack', name: dup, url: fakeSlack() });
  await submit(t);
  e = await formError(t);
  f.ui('repeated name: "a channel with this name already exists"', /already exists/.test(e), e);
  const all = await channels(c);
  f.check('API: no invalid channel created and only one `duplicado`', !all.some((x) => x.name === n1 || x.name === n2) && all.filter((x) => x.name === dup).length === 1, all.map((x) => x.name).join(', '));
  t.clean();
});
