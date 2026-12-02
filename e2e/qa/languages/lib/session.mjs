// Session for the qa/languages campaign: logs into the boutique-k8s account by
// reading the credentials from results/preprod/accounts.json at run time (no
// secret inside qa/), ensures the environment and manages the API keys
// created by this campaign. The ledger (ids only, never the key) lives in
// $QA_SCRATCH, outside the repository.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client, ROOT } from '../../../lib/oop.mjs';

export const SCRATCH = process.env.QA_SCRATCH || '/tmp/claude-1000/-home-apolzek-Workdir-github-com-nochaosio/fce440a7-ebad-43a8-8d79-076d3ce5e19f/scratchpad/langs';
export const ACCOUNT = process.env.QA_ACCOUNT || 'boutique-k8s';
export const ENV = process.env.QA_ENV || 'qa-langs';
mkdirSync(SCRATCH, { recursive: true });

// The session (cookies) is reused across runs: one login per campaign,
// not one per verification (the portal blocks login for 15 min after
// too many attempts; see FINDINGS.md).
const sessFile = () => join(SCRATCH, `session-${ACCOUNT}.json`);
export async function login() {
  const c = new Client(ACCOUNT);
  if (existsSync(sessFile())) {
    for (const [k, v] of JSON.parse(readFileSync(sessFile(), 'utf8'))) c.jar.set(k, v);
    const me = await c.get('/api/me');
    if (me.status === 200) { c.me = me.json; c.ingest = me.json.ingest_url || me.json.ingest; return c; }
    c.jar.clear();
  }
  const a = JSON.parse(readFileSync(join(ROOT, 'results/preprod/accounts.json'), 'utf8'))[ACCOUNT];
  if (!a) throw new Error(`account ${ACCOUNT} does not exist in accounts.json`);
  const r = await c.post('/api/auth/login', { login: a.username || a.email, password: a.password });
  if (r.status !== 200) throw new Error(`login ${ACCOUNT}: HTTP ${r.status} ${r.text.slice(0, 120)}`);
  writeFileSync(sessFile(), JSON.stringify([...c.jar]), { mode: 0o600 });
  const me = await c.get('/api/me');
  c.me = me.json;
  c.ingest = me.json.ingest_url || me.json.ingest;
  return c;
}

const ledgerFile = (env) => join(SCRATCH, `keys-${env}.json`);
const ledger = (env) => (existsSync(ledgerFile(env)) ? JSON.parse(readFileSync(ledgerFile(env), 'utf8')) : []);

export async function ensureEnv(c, env = ENV) {
  const envs = (await c.get('/api/environments')).json || [];
  if (envs.some((e) => e.name === env)) return { created: false };
  const r = await c.post('/api/environments', { name: env });
  if (![200, 201].includes(r.status)) throw new Error(`create environment ${env}: HTTP ${r.status} ${r.text.slice(0, 160)}`);
  writeFileSync(join(SCRATCH, `env-${env}.created`), new Date().toISOString());
  return { created: true };
}

export async function createKey(c, env = ENV) {
  const r = await c.post('/api/tokens', { environment: env });
  if (r.status !== 201) throw new Error(`create key in ${env}: HTTP ${r.status} ${r.text.slice(0, 160)}`);
  const id = r.json.id ?? r.json.token?.id;
  writeFileSync(ledgerFile(env), JSON.stringify([...ledger(env), id]));
  return { id, plain: r.json.plain };
}

export async function revokeKeys(c, env = ENV) {
  const out = [];
  for (const id of ledger(env)) {
    const d = await c.del(`/api/tokens/${id}`);
    out.push({ id, status: d.status });
  }
  writeFileSync(ledgerFile(env), '[]');
  return out;
}

export async function dropEnv(c, env = ENV) {
  if (!existsSync(join(SCRATCH, `env-${env}.created`))) return { status: 'kept (not created by this campaign)' };
  const d = await c.del(`/api/environments/${env}`);
  return { status: d.status, body: d.text.slice(0, 120) };
}
