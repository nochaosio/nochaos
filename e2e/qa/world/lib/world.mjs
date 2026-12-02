// Shared helpers for qa/world: the account session, one ingest key per run,
// a Suite whose report goes to results/world/<scenario>/, polling helpers on
// the platform API and screenshots of the portal pages that show the data.
//
// Account: results/world/account.txt (output of `admin create-account`, made
// by qa/world/account.sh up; gitignored) or WORLD_LOGIN / WORLD_PASSWORD.
//
//   node qa/world/lib/world.mjs key up     # prints OOP_KEY=... OOP_INGEST=... (to results/world/key.env)
//   node qa/world/lib/world.mjs key down   # revokes it
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Client, ROOT, Suite, sleep, until } from '../../../lib/oop.mjs';

export const DIR = join(ROOT, 'results', 'world');
export const SHOTS = process.env.WORLD_SHOTS || join(DIR, 'shots');
mkdirSync(DIR, { recursive: true });

function creds() {
  if (process.env.WORLD_LOGIN) return { login: process.env.WORLD_LOGIN, password: process.env.WORLD_PASSWORD };
  const f = join(DIR, 'account.txt');
  if (!existsSync(f)) throw new Error('no account: run qa/world/account.sh up (or set WORLD_LOGIN/WORLD_PASSWORD)');
  const t = readFileSync(f, 'utf8');
  return { login: t.match(/^username\s+(\S+)/m)[1], password: t.match(/^password\s+(\S+)/m)[1], tenant: t.match(/^account\s+(\S+)/m)?.[1] };
}

// One login per campaign: the session cookies are reused (the portal locks
// an IP out after repeated logins).
export async function login() {
  const c = new Client('world');
  const sf = join(DIR, 'session.json');
  if (existsSync(sf)) {
    for (const [k, v] of JSON.parse(readFileSync(sf, 'utf8'))) c.jar.set(k, v);
    const me = await c.get('/api/me');
    if (me.status === 200) return finish(c, me.json);
    c.jar.clear();
  }
  const a = creds();
  const r = await c.post('/api/auth/login', { login: a.login, password: a.password });
  if (r.status !== 200) throw new Error(`login ${a.login}: HTTP ${r.status} ${r.text.slice(0, 120)}`);
  writeFileSync(sf, JSON.stringify([...c.jar]), { mode: 0o600 });
  return finish(c, (await c.get('/api/me')).json);
}
function finish(c, me) {
  c.me = me; c.tenant = me.tenant.id; c.ingest = CFG.ingest || me.ingest_url; c.mode = 'login';
  return c;
}

export const suite = (name) => { CFG.out = DIR; return new Suite(name); };

// Waits until fn() returns a value for which ok(value) is true; returns the last value.
export async function poll(fn, ok, { timeout = 240000, every = 5000 } = {}) {
  const r = await until(async () => { const v = await fn(); return { done: ok(v), v }; }, { timeout, every });
  return r.v;
}

export const red = async (c, svc, range = '15m') => ((await c.get(`/api/red/services?range=${range}`)).json?.services || []).find((x) => x.service === svc);
export const traces = async (c, q, range = '15m') => (await c.get(`/api/traces/search?range=${range}&limit=500&${q}`)).json || [];
export const trace = async (c, id) => (await c.get(`/api/traces/${id}`)).json?.trace;
export const spanTag = (s, k) => (s.tags || []).find((t) => t.key === k)?.value;

// Screenshots of portal pages (viewport, after the data rendered) into SHOTS/<scenario>/.
export async function shots(c, scenario, pages) {
  const { default: puppeteer } = await import('puppeteer-core');
  const out = join(SHOTS, scenario);
  mkdirSync(out, { recursive: true });
  const b = await puppeteer.launch({ executablePath: CFG.chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'], defaultViewport: { width: 1440, height: 900 } });
  const files = [];
  try {
    const page = await b.newPage();
    const host = new URL(CFG.url).hostname;
    await page.setCookie(...[...c.jar].map(([name, value]) => ({ name, value, domain: host, path: '/', secure: true, httpOnly: true })));
    await page.evaluateOnNewDocument(() => { try { localStorage.setItem('oop-ui:theme-hint-seen', 'true'); } catch { /* */ } });
    for (const [i, p] of pages.entries()) {
      const { path, wait, settle = 3000, name } = typeof p === 'string' ? { path: p } : p;
      try {
        await page.goto(CFG.url + path, { waitUntil: 'networkidle2', timeout: 60000 });
        if (wait) await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 30000 }, wait).catch(() => {});
        await sleep(settle);
        const f = join(out, `${String(i + 1).padStart(2, '0')}-${name || path.split('?')[0].replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-') || 'home'}.png`);
        await page.screenshot({ path: f });
        files.push(f);
      } catch (e) { console.log(`shot ${path}: ${e.message}`); }
    }
  } finally { await b.close(); }
  return files;
}

// --- key up/down for run.sh -------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === 'key') {
  const c = await login();
  const kf = join(DIR, 'key.env');
  if (process.argv[3] === 'up') {
    const r = await c.post('/api/tokens', { environment: 'production' });
    if (r.status !== 201) throw new Error(`key: HTTP ${r.status} ${r.text.slice(0, 160)}`);
    writeFileSync(kf, `OOP_KEY=${r.json.plain}\nOOP_KEY_ID=${r.json.id ?? r.json.token?.id}\nOOP_INGEST=${c.ingest}\n`, { mode: 0o600 });
    console.log(`key ${r.json.token?.display || ''} for ${c.tenant}, ingest ${c.ingest}`);
  } else {
    const id = existsSync(kf) && readFileSync(kf, 'utf8').match(/^OOP_KEY_ID=(\S+)/m)?.[1];
    if (id) console.log(`revoke ${id}: HTTP ${(await c.del(`/api/tokens/${id}`)).status}`);
    rmSync(kf, { force: true });
  }
}
