// After a qa/scenarios run: revokes the keys of the qa-scn environment, deletes
// what the scenarios created (names with prefix qa-s) and the environment.
import { Client, CFG } from '../../../lib/oop.mjs';
const ENV = process.env.QA_ENV || 'qa-scn';
const c = new Client();
await c.post('/api/auth/login', { login: CFG.login, password: CFG.password });
let n = 0;
const mine = (s) => /^qa-s/.test(s || '');
for (const t of (await c.get('/api/tokens')).json || []) if (!t.revoked_at && (t.environment === ENV || /^qa-s-env-/.test(t.environment))) { await c.del(`/api/tokens/${t.id}`); n++; }
for (const a of (await c.get('/api/alerts')).json || []) if (mine(a.name) || mine(a.config?.heartbeat)) { await c.del(`/api/alerts/${a.id}`); n++; }
for (const s of (await c.get('/api/slos')).json || []) if (mine(s.name)) { await c.del(`/api/slos/${s.id}`); n++; }
for (const p of (await c.get('/api/probes')).json?.probes || []) if (mine(p.name)) { await c.del(`/api/probes/${p.id}`); n++; }
for (const m of (await c.get('/api/probe-modules')).json || []) if (!m.builtin && mine(m.name)) { await c.del(`/api/probe-modules/${m.id}`); n++; }
for (const ch of (await c.get('/api/notification-channels')).json || []) if (mine(ch.name)) { await c.del(`/api/notification-channels/${ch.id}`); n++; }
for (const e of (await c.get('/api/environments')).json || []) if (e.name === ENV || /^qa-s-env-/.test(e.name)) { await c.del(`/api/environments/${e.name}`); n++; }
console.log(`cleanup: ${n} items removed`);
