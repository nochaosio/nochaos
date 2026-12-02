// Extra screenshots: logs of a frontend trace (correlation) and the petclinic
// error trace (since the error group did not show up).
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CFG, sleep } from '../../../lib/oop.mjs';
import { browser, goto } from '../../../lib/ui.mjs';
import { crop } from '../../lib/shot.mjs';
import { login } from './session.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'results');
const c = await login();
const stub = { cleanups: [], onCleanup(fn) { this.cleanups.push(fn); } };
const { page } = await browser(stub, c);
const rows = await c.logsql('_time:30m service.name:="frontend" "qa-op checkout failed"', 10);
const tid = rows[0]?.trace_id;
console.log('trace', tid);
if (tid) {
  await goto(page, `${CFG.url}/logs?env=qa-k8sop&q=${encodeURIComponent(`trace_id:="${tid}"`)}`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await sleep(9000);
  console.log('logs', await crop(page, join(OUT, '06-trace-logs.png'), { selector: 'iframe', maxHeight: 600 }));
  await goto(page, `${CFG.url}/traces/${tid}?env=qa-k8sop`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await sleep(3000);
  console.log('err trace', await crop(page, join(OUT, '04-trace-error-petclinic.png'), { selector: '#main', maxHeight: 700 }));
}
for (const fn of stub.cleanups) await fn();
