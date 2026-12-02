// Before a qa/features run: the qa-feat environment and ONE API key for all tests
// (written outside the repository, to QA_KEY_FILE). cleanup.mjs revokes and deletes it all.
import { writeFileSync } from 'node:fs';
import { Client, CFG } from '../../../lib/oop.mjs';
import { QA_ENV } from './qa.mjs';

const file = process.env.QA_KEY_FILE;
if (!file) { console.error('QA_KEY_FILE not set'); process.exit(2); }
const c = new Client();
const l = await c.post('/api/auth/login', { login: CFG.login, password: CFG.password });
if (l.status !== 200) { console.error(`login HTTP ${l.status}`); process.exit(1); }
const envs = (await c.get('/api/environments')).json || [];
if (!envs.some((e) => e.name === QA_ENV)) console.log('create env', (await c.post('/api/environments', { name: QA_ENV })).status);
let r = await c.post('/api/tokens', { environment: QA_ENV });
if (r.status === 409) {
  // Old keys in this environment belong only to this campaign: revoke the oldest.
  const old = ((await c.get('/api/tokens')).json || []).filter((t) => t.environment === QA_ENV && !t.revoked_at).sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (old[0]) await c.del(`/api/tokens/${old[0].id}`);
  r = await c.post('/api/tokens', { environment: QA_ENV });
}
if (r.status !== 201) { console.error(`token HTTP ${r.status} ${r.text}`); process.exit(1); }
writeFileSync(file, JSON.stringify({ plain: r.json.plain, id: r.json.token?.id ?? r.json.id, display: r.json.token?.display, environment: QA_ENV }), { mode: 0o600 });
console.log(`key ${r.json.token?.display} in ${QA_ENV}`);
