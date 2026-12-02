// node lib/key.mjs up [env]    -> ensures the environment, creates a key and writes
//                                 $QA_SCRATCH/<env>.env (OOP_TOKEN, OOP_INGEST)
// node lib/key.mjs down [env]  -> revokes the keys created by this campaign
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV, SCRATCH, createKey, dropEnv, ensureEnv, login, revokeKeys } from './session.mjs';

const [cmd, env = ENV] = process.argv.slice(2);
const c = await login();
if (cmd === 'up') {
  const e = await ensureEnv(c, env);
  const k = await createKey(c, env);
  const file = join(SCRATCH, `${env}.env`);
  writeFileSync(file, `OOP_TOKEN=${k.plain}\nOOP_INGEST=${c.ingest}\nOOP_ENV=${env}\n`, { mode: 0o600 });
  console.log(JSON.stringify({ env, envCreated: e.created, keyId: k.id, ingest: c.ingest, file }));
} else if (cmd === 'down') {
  console.log(JSON.stringify({ revoked: await revokeKeys(c, env), env: process.argv.includes('--drop-env') ? await dropEnv(c, env) : 'kept' }));
} else {
  console.error('usage: key.mjs up|down [env] [--drop-env]');
  process.exit(2);
}
