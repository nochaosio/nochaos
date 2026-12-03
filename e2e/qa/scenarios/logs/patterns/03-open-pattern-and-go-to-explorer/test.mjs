// Logs > Log patterns, scenario 03: open a template and go to the explorer with its lines.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { sendLogs, waitPatterns, seeFrame, frameSrc, searchPatterns, showGrafana } from '../../_data.mjs';

const svc = name('lpdet');
await scenario(import.meta.url, {
  title: 'Logs > Log patterns: open a pattern and go to the Log explorer',
  objetivo: 'Clicking a template opens the detail with count, template, masked example and volume; "Open in Log explorer" shows the real lines of that template.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send the 50 lines to `qa-s-<RUN>-lpdet`', 'Open Log patterns, search for the service', 'Click the row of the payment template', 'Check URL, "Lines in range" 15, Template, Example', 'Click "Open in Log explorer"', 'Check the URL, the query box and the lines in the explorer', 'Switch the explorer to Grafana and check the iframe'],
  entrada: '- 15 x `payment 500NN failed: timeout after NNN ms` (ERROR)',
  esperado: ['URL `/log-patterns/<id>` (id from the API)', 'Lines in range 15, share 30%', 'Example without the raw payment number', 'Explorer `/logs?q=service.name:=... AND "payment"...` with the payment lines', 'Grafana: iframe with the same query and the payment lines'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendLogs(f, c, key, svc);
  const w = await waitPatterns(c, svc, { until });
  f.check('API: payment template with 15', w.pay?.count === 15, `${w.pay?.count} ${w.pay?.template}`);
  const t = await f.desk('/log-patterns?range=15m');
  await searchPatterns(f, t, svc);
  await t.see('payment', { timeout: 30000 });
  await t.clickRow('payment');
  t.expectUrl(new RegExp(`/log-patterns/${w.pay?.id}`));
  await t.see(['Lines in range', 'Template', 'Example', svc]);
  const txt = await t.text();
  f.ui('Lines in range = 15 and share 30%', /Lines in range\s*15\b/i.test(txt) && /30(\.0)?%/.test(txt), (txt.match(/Lines in range[\s\S]{0,20}/i) || [''])[0].replace(/\s+/g, ' '));
  const ex = await t.page.$eval('#main pre, #main code', (e) => e.innerText).catch(() => '');
  f.ui('masked example (no raw 500NN)', ex && !/500\d\d/.test(ex), ex.slice(0, 100));
  await t.shot('detalhe-padrao', { text: 'Template' }, 'Template of the payment pattern');
  await t.click('Open in Log explorer', { within: '#main' });
  t.expectUrl(new RegExp(`/logs\\?q=.*${svc}.*payment`));
  await t.see('Log explorer');
  // Desktop opens the portal's own explorer: the query box carries the pattern query and the list shows its lines.
  const box = await t.page.$eval('#main textarea[aria-label="Query"]', (e) => e.value).catch(() => '');
  f.ui('explorer query box receives the pattern query', box.includes(svc) && box.includes('payment'), box.slice(0, 200));
  await t.see(/payment 500\d\d failed/, { timeout: 60000, label: 'explorer shows the real payment lines' });
  await t.shot('explorer-nativo', { selector: '#main .mx', maxHeight: 700 }, 'Log explorer opened from the pattern');
  // The same query in the embedded Grafana (Native / Grafana switch).
  await showGrafana(t);
  const src = await frameSrc(t.page);
  f.ui('embedded explorer receives the pattern query', src.includes(svc) && src.includes('payment'), src.replace(/.*panes=/, '').slice(0, 200));
  await seeFrame(f, t.page, [/payment 500\d\d failed/], { timeout: 60000, label: 'embedded Grafana shows the real payment lines' });
  await t.shot('explorer-do-padrao', { selector: '#main iframe', maxHeight: 700 }, 'Embedded Grafana opened from the pattern');
  t.clean();
});
