// Settings > Notifications, scenario 02: a Slack channel with a well-formed but fake URL is saved, the
// automatic test fails and the page explains why (notice and "Failing" status).
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { channels, cleanupByName, fakeSlack, fill, notice, row, rowClick, submit } from '../_data.mjs';

const ch = name('slack-falso'); const url = fakeSlack();
await scenario(import.meta.url, {
  title: 'Settings > Notifications: Slack channel with a failing test is explained',
  objetivo: 'Someone who pastes a revoked or nonexistent Slack webhook finds out right away: the channel is saved, the automatic test fails, the notice carries Slack\'s answer, the row turns "Failing" with the error, and the URL (a credential) never comes back in full to the page.',
  pre: ['Account `e2e-tests` with an admin session', 'Fake URL in the Slack format (Slack answers 4xx; expected)'],
  passos: ['Open Settings > Notifications', 'Service Slack, name, fake URL, "Critical only", environment qa-scn', 'Click "Add channel and send a test"', 'Read the notice and the channel row', 'Click "Send test" on the row'],
  entrada: '- Name `qa-s-<RUN>-slack-falso`\n- URL `https://hooks.slack.com/services/TQAS…/BQAS…/<24 hex>` (does not exist in Slack)\n- Alerts to send: Critical only; Environment: qa-scn',
  esperado: ['Notice: "saved, but the test message failed: slack answered 4xx: ..."', 'Row: Failing badge, Slack error, "Critical only", "Environment qa-scn", hint `hooks.slack.com/…<last 4>`', 'Full URL does not appear anywhere on the page', '"Send test": notice "Test to ... failed"', 'API: channel with last_error filled in, min_severity critical, environment qa-scn'],
}, async (f) => {
  const c = await f.signIn();
  cleanupByName(f, c, ch);
  const t = await f.desk('/notifications');
  await fill(t, { kind: 'Slack', name: ch, url, severity: 'Critical only', env: 'qa-scn' });
  await submit(t);
  await t.see(ch, { timeout: 20000 });
  const n = await notice(t);
  const okMsg = /saved, but the test message failed: slack answered 4\d\d/.test(n);
  f.ui('notice: saved, but the test failed with Slack\'s answer', okMsg, n.slice(0, 200));
  if (!okMsg && /HTTP 502/.test(n)) f.bug({ sev: 'medium', title: 'Notifications: a failing channel test shows only "HTTP 502", without the provider\'s reason', detail: 'POST /api/notification-channels/{id}/test answers 502 with {"ok":false,"error":"slack answered 404: no_team"} (apps/services/internal/api/notifications.go:157), but Cloudflare in front of nochaos.io replaces the body of any 502 with its own HTML page; the portal (api.js:26) falls back to `HTTP 502` and the notice says "the test message failed: HTTP 502". The real reason only shows on the row (last_error) after reloading. Fix: answer 200 (or 422) with ok:false for a provider failure.' });
  const r = await row(t, ch);
  f.ui('row: Failing with the Slack error', /Failing/.test(r) && /slack answered 4\d\d/.test(r), r.slice(0, 220));
  f.ui('row: "Critical only" and "Environment qa-scn"', /Critical only/.test(r) && /Environment qa-scn/.test(r), r.slice(0, 220));
  f.ui('row: URL hint with host and last 4 characters', r.includes(`hooks.slack.com/…${url.slice(-4)}`), r.slice(0, 220));
  const full = await t.page.evaluate((u) => document.body.innerText.includes(u) || [...document.querySelectorAll('input')].some((i) => i.value === u), url);
  f.ui('full URL (credential) does not appear on the page', !full);
  await t.shot('falhando', { selector: '#main table' }, 'Slack channel saved with a failing test');
  f.ui('click "Send test" on the row', await rowClick(t, ch, 'Send test'));
  await new Promise((r2) => setTimeout(r2, 3000));
  const n2 = await notice(t);
  f.ui('notice: "Test to ... failed" with the reason', new RegExp(`Test to "${ch}" failed: slack answered 4\\d\\d`).test(n2), n2.slice(0, 200));
  const api = (await channels(c)).find((x) => x.name === ch) || {};
  f.check('API: kind slack, critical, qa-scn, last_error filled in', api.kind === 'slack' && api.min_severity === 'critical' && api.environment === 'qa-scn' && !!api.last_error, `${api.kind} ${api.min_severity} ${api.environment} ${api.last_error}`);
  f.info('Slack answer', api.last_error);
  t.clean();
});
