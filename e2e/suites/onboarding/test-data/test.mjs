import { CFG, Suite, apiKey, signIn, until } from '../../../lib/oop.mjs';
import { run, snippet } from '../../../lib/onboard.mjs';
import { browser } from '../../../lib/ui.mjs';

await new Suite('onboarding/test-data').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const raw = await snippet(s, c, 'test', key);
  const svc = `testdata-${CFG.runId}`;
  const duration = CFG.get('TESTDATA_DURATION', '30s');
  s.check('snippet runs telemetrygen for service checkout, 20/s', /--service checkout --rate 20 --duration 2m --child-spans 2/.test(raw), raw.split('\n').pop());
  const code = raw.replace('--service checkout', `--service ${svc}`).replace('--duration 2m', `--duration ${duration}`)
    .replace(/ghcr\.io\/open-telemetry\/opentelemetry-collector-contrib\/telemetrygen:latest/, CFG.telemetrygenImage);
  const r = await run(s, 'telemetrygen', 'bash', ['-euo', 'pipefail', '-c', code], { timeout: 300000 });
  s.check('telemetrygen exits 0', r.code === 0, r.text.slice(-300));
  s.check('telemetrygen reports no export errors', !/failed to export|rpc error|Unauthenticated|PermissionDenied/i.test(r.text), (r.text.match(/.*(error|fail).*/i) || [''])[0].slice(0, 200));
  const secs = parseInt(duration, 10) * (duration.endsWith('m') ? 60 : 1);
  // telemetrygen over HTTP exports synchronously and may not reach --rate:
  // what it reports as generated is what must arrive.
  const generated = [...r.text.matchAll(/"traces": (\d+)/g)].reduce((n, m) => Math.max(n, Number(m[1])), 0);
  s.info('telemetrygen generated', `${generated} traces in ${secs} s (asked ${20 * secs})`);
  const red = await until(async () => {
    const x = await c.get('/api/red/services?range=15m');
    const row = (x.json?.services || []).find((y) => y.service === svc);
    return { done: row && row.rps * 900 >= generated, row };
  });
  const calls = (red.row?.rps || 0) * 900;
  s.check('telemetrygen generated traces', generated > 0, generated);
  s.check('service in APM with every generated trace', red.row && calls >= generated - 0.5, `${calls.toFixed(0)} SERVER spans for ${generated} traces`);
  const tr = await c.get(`/api/traces/search?service=${svc}&range=15m&limit=5`);
  const t0 = tr.json?.[0];
  s.check('traces have the root and 2 child spans', t0 && t0.spans === 3, `${t0?.spans} spans`);
  const { visit } = await browser(s, c);
  await visit('/setup?method=test', { expect: [/Receiving data from \d+ service/], label: 'Get started verifies arrival' });
  await visit(`/services/${svc}`, { expect: [svc] });
});
