// Login with a cached session (cookies in $QA_SCRATCH, outside the repository):
// avoids repeated logins, which hit the "too many failed attempts" block
// when another campaign track runs brute force against the same account/IP.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '../../../lib/oop.mjs';
import { SCRATCH, login as freshLogin } from '../../languages/lib/session.mjs';

const jarFile = join(SCRATCH, 'session-jar.json');
export async function login() {
  if (existsSync(jarFile)) {
    const c = new Client('cached');
    c.jar = new Map(JSON.parse(readFileSync(jarFile, 'utf8')));
    const me = await c.get('/api/me');
    if (me.status === 200) { c.me = me.json; c.ingest = me.json.ingest_url || me.json.ingest; return c; }
  }
  const c = await freshLogin();
  writeFileSync(jarFile, JSON.stringify([...c.jar]), { mode: 0o600 });
  return c;
}
