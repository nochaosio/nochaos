// The MCP suites' organization. Community installs have one organization:
// the suites sign in as its admin (OOP_LOGIN/OOP_PASSWORD) and keep their
// data apart with run-unique names. module.mcp is off by default; when it is,
// the suites turn it on with the admin CLI of the installation (ADMIN_CMD):
//
//   make dev (default)  docker compose -p nochaos-dev exec -T api admin
//   Helm chart          kubectl -n nochaos exec deploy/nochaos-api -- admin
import { execFileSync } from 'node:child_process';
import { CFG, Client, until } from '../../lib/oop.mjs';

const adminCmd = CFG.get('ADMIN_CMD', 'docker compose -p nochaos-dev exec -T api admin').split(' ');
export const admin = (...args) => execFileSync(adminCmd[0], [...adminCmd.slice(1), ...args], { encoding: 'utf8' });

export async function login(acc) {
  const c = new Client(acc.username);
  const r = await c.post('/api/auth/login', { login: acc.username, password: acc.password });
  if (r.status !== 200) throw new Error(`login ${acc.username}: HTTP ${r.status} ${r.text.slice(0, 120)}`);
  const me = await c.get('/api/me');
  c.me = me.json;
  c.tenant = me.json.tenant.id;
  c.ingest = CFG.ingest || me.json.ingest_url;
  c.mode = 'login';
  return c;
}

// The organization's admin, with module.mcp on. beforeOptIn(c) runs while the
// module is still off (the flag check of test.mjs); it is skipped when the
// module was already on. Returns the signed-in client with c.username set.
export async function tempAccount(s, prefix, { beforeOptIn } = {}) {
  let c = await login({ username: CFG.login, password: CFG.password });
  c.username = CFG.login;
  if (c.me?.modules?.mcp !== true) {
    if (beforeOptIn) await beforeOptIn(c);
    admin('module-optin', '-tenant', c.tenant, '-module', 'mcp');
    const on = await until(async () => ({ done: (await c.get('/api/features')).json?.modules?.mcp === true }), { timeout: 60000, every: 3000 });
    s.check('module.mcp on through admin module-optin', on.done);
    c = await login({ username: CFG.login, password: CFG.password });
    c.username = CFG.login;
  } else s.info('module.mcp', 'already on for the organization');
  return c;
}
