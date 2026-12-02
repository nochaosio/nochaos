// Creates the heartbeat (window 60 s) and prints its ping URL; `setup.mjs delete` removes it.
import { CFG } from '../../../lib/oop.mjs';
import { login } from '../lib/world.mjs';
const c = await login();
const slug = `tw-cron-${process.env.RUN_ID}`.toLowerCase();
if (process.argv[2] === 'delete') {
  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.name?.includes(slug));
  if (hb) console.error(`deleted heartbeat: HTTP ${(await c.del(`/api/alerts/${hb.id}`)).status}`);
} else {
  const r = await c.post('/api/alerts', { name: `${slug} nightly backup`, kind: 'heartbeat', op: '<', threshold: 1, window_s: 60, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { heartbeat: slug } });
  if (![200, 201].includes(r.status)) throw new Error(`heartbeat: HTTP ${r.status} ${r.text}`);
  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === r.json.id);
  console.log(`${CFG.url}/api/heartbeats/${hb.token}/ping`);
}
