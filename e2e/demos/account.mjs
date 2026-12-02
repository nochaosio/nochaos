// Prepares the demos: one environment and one API key per demo in the
// organization of OOP_LOGIN/OOP_PASSWORD (the admin of make dev or of your
// installation). Writes results/demos/account.json (gitignored: it has the
// keys). An existing file is reused.
//
//   node demos/account.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, ROOT, login } from '../lib/oop.mjs';

export const ENVS = { production: 'otel-demo', boutique: 'boutique', mltp: 'mltp', petclinic: 'petclinic' };
const dir = join(ROOT, 'results', 'demos');
export const accountPath = join(dir, 'account.json');
export const loadAccount = () => JSON.parse(readFileSync(accountPath, 'utf8'));
const save = (acc) => { mkdirSync(dir, { recursive: true }); writeFileSync(accountPath, JSON.stringify(acc, null, 2), { mode: 0o600 }); };

if (import.meta.url === `file://${process.argv[1]}`) {
  const acc = existsSync(accountPath) ? loadAccount() : { username: CFG.login, password: CFG.password, keys: {} };
  const c = await login(acc.username, acc.password);
  acc.tenant = c.tenant;
  const have = new Set(((await c.get('/api/environments')).json || []).map((e) => e.name));
  for (const env of Object.keys(ENVS)) {
    if (acc.keys[env]) continue;
    if (!have.has(env)) await c.post('/api/environments', { name: env });
    const k = await c.post('/api/tokens', { environment: env });
    if (k.status !== 201) throw new Error(`key for ${env}: HTTP ${k.status} ${k.text.slice(0, 160)}`);
    acc.keys[env] = k.json.plain;
    save(acc);
  }
  acc.ingest = c.ingest;
  save(acc);
  console.log(`${acc.username} (${acc.tenant}): keys for ${Object.keys(acc.keys).join(', ')} -> ${accountPath}`);
}
