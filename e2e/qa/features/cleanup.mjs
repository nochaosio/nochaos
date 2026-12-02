// After a qa/features run: revokes the keys of the qa-feat/qa-env-* environments, deletes rules/SLOs/heartbeats
// prefixed qa- and the qa-feat environment (and any qa-env-* left over).
import { Client, CFG } from '../../lib/oop.mjs';
const c = new Client();
await c.post('/api/auth/login', { login: CFG.login, password: CFG.password });
let n = 0;
for (const t of (await c.get('/api/tokens')).json || []) if (!t.revoked_at && /^qa-(feat|env-)/.test(t.environment)) { await c.del(`/api/tokens/${t.id}`); n++; }
for (const a of (await c.get('/api/alerts')).json || []) if ((/^qa-/.test(a.name || '') || /^qa-/.test(a.config?.heartbeat || '')) && !/qa-syn-/.test(a.name || '')) { await c.del(`/api/alerts/${a.id}`); n++; }
for (const s of (await c.get('/api/slos')).json || []) if (/^qa-/.test(s.name || '')) { await c.del(`/api/slos/${s.id}`); n++; }
for (const e of (await c.get('/api/environments')).json || []) if (/^qa-(feat|env-)/.test(e.name)) { const d = await c.del(`/api/environments/${e.name}`); console.log(`env ${e.name}: HTTP ${d.status}`); n++; }
console.log(`cleanup: ${n} items removed`);
