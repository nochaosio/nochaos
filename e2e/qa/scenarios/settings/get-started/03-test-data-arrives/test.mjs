// Settings > Get started, scenario 03: the "Send test data" snippet (telemetrygen) run as is, with only the key and the service name swapped, produces a service in APM.
import { spawnSync } from 'node:child_process';
import { scenario } from '../../../lib/scenario.mjs';
import { name, waitService } from '../../../lib/data.mjs';
import { CFG } from '../../../../../lib/oop.mjs';

const svc = name('checkout');
await scenario(import.meta.url, {
  title: 'Settings > Get started: "Send test data" produces data that shows up in APM',
  objetivo: 'The shortest onboarding path: copy the test command, paste the key and see a service arrive, like the "send sample data" of competitors.',
  pre: ['Account `e2e-tests`; shared key in the `qa-scn` environment', 'Docker on the test machine'],
  passos: ['Open Get started and click "Send test data"', 'Copy the command from the page', 'Replace `<YOUR_API_KEY>` with the key, `checkout` with `qa-s-<RUN>-checkout`, `--duration 2m` with `20s` and the `:latest` image with the version pinned in the repository', 'Run the command', 'Wait for the service in RED and go back to the page: "Receiving data from N service(s)" and "Open services"'],
  entrada: '- Service `qa-s-<RUN>-checkout`, 20 traces/s for 20 s, 2 child spans',
  esperado: ['telemetrygen exits with code 0', 'Service appears in `/api/red/services`', 'Page shows "Receiving data from" and the "Open services" button leads to /services'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const t = await f.desk('/setup');
  await t.click('Send test data', { within: '#main' });
  const snippet = await t.page.evaluate(() => document.querySelector('#main .codeblock pre')?.innerText || '');
  f.ui('telemetrygen snippet with --otlp-http and key placeholder', /telemetrygen/.test(snippet) && /--otlp-http/.test(snippet) && snippet.includes('<YOUR_API_KEY>'), snippet.split('\n')[1]);
  const cmd = snippet.replace('<YOUR_API_KEY>', key.plain).replace('--service checkout', `--service ${svc}`).replace('--duration 2m', '--duration 20s')
    .replace(/ghcr\.io\/\S+telemetrygen:latest/, CFG.telemetrygenImage);
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) { f.block('docker unavailable on the test machine'); return; }
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8', timeout: 240000 });
  const out = `${r.stdout}\n${r.stderr}`.replaceAll(key.plain, 'oop_***');
  f.check('telemetrygen finished with code 0', r.status === 0, out.trim().split('\n').slice(-2).join(' | ').slice(0, 250));
  const w = await waitService(c, svc);
  f.check('test service appears in RED', w.done, w.s ? `${w.n} calls in 15 min` : 'did not appear');
  await t.open('/setup');
  await t.click('Send test data', { within: '#main' });
  await t.see(/Receiving data from \d+ service/, { label: 'step 2 shows "Receiving data from N service(s)"' });
  await t.shot('verificacao', { text: '2. Verify data is arriving' }, 'Check that data is arriving');
  await t.click('Open services', { within: '#main' });
  t.expectUrl(/\/services/);
  await t.type('Filter services', svc);
  await t.see(svc, { label: 'the test service is in the Services list' });
  t.clean();
});
