import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CFG, Suite, apiKey, signIn, until } from '../../../lib/oop.mjs';
import { run, snippet } from '../../../lib/onboard.mjs';

await new Suite('onboarding/business-events').run(async (s) => {
  const c = await signIn(s);
  const key = await apiKey(s, c);
  const code = await snippet(s, c, 'events', key, { host: true }); // curl, run here
  // Only this run's events: the key's environment, since this run started
  // (by the store's own clock). The snippet's event names are common ones
  // (fake data sends them too), so counting by name alone over a sliding
  // window miscounted.
  const t0 = Date.now();
  const env = CFG.environment.replace(/[^a-z0-9-]/g, '');
  const since = () => `environment = '${env}' AND timestamp > now() - INTERVAL ${Math.ceil((Date.now() - t0) / 1000) + 5} SECOND`;
  const count = async () => {
    const r = await c.post('/api/events/sql', { query: `SELECT event_type, count() n FROM oop.events WHERE ${since()} AND event_type IN ('checkout.completed','user.registered') GROUP BY event_type` });
    return Object.fromEntries((r.json?.rows || []).map((x) => [x.event_type, Number(x.n)]));
  };
  const before = await count();
  const dir = mkdtempSync(join(tmpdir(), 'nochaos-events-'));
  const r = await run(s, 'snippet-run', 'bash', ['-euo', 'pipefail', '-c', code], { cwd: dir });
  s.check('snippet runs without errors', r.code === 0, r.text.slice(-300));
  s.check('curl got no error body', !/error|denied|invalid/i.test(r.text), r.text.slice(-200));
  const after = await until(async () => {
    const n = await count();
    return { done: (n['checkout.completed'] || 0) > (before['checkout.completed'] || 0) && (n['user.registered'] || 0) > (before['user.registered'] || 0), n };
  });
  s.check('checkout.completed arrived once', (after.n?.['checkout.completed'] || 0) - (before['checkout.completed'] || 0) === 1, JSON.stringify({ before, after: after.n }));
  s.check('user.registered arrived once', (after.n?.['user.registered'] || 0) - (before['user.registered'] || 0) === 1);
  const f = await c.post('/api/events/sql', { query: `SELECT toFloat64(body.amount) a, toInt64(body.items) i FROM oop.events WHERE ${since()} AND event_type='checkout.completed' ORDER BY timestamp DESC LIMIT 1` });
  s.check('fields kept typed (amount 129.9, items 3)', f.json?.rows?.[0]?.a === 129.9 && Number(f.json?.rows?.[0]?.i) === 3, JSON.stringify(f.json?.rows || f.json));
});
