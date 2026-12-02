// Sends one Discord message for a suite report: verdict, counts, failures
// and up to 4 screenshots. NOTIFY_CMD ("message" files...) or DISCORD_WEBHOOK_URL.
import { readFileSync, existsSync, openAsBlob } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { CFG } from './oop.mjs';

const [reportPath, logTail = ''] = process.argv.slice(2);
if (!existsSync(reportPath)) { console.error(`no report at ${reportPath}`); process.exit(1); }
const r = JSON.parse(readFileSync(reportPath, 'utf8'));
const failed = r.results.filter((x) => !x.ok);
const icon = failed.length ? '❌' : '✅';
const lines = [
  `${icon} **nochaos e2e: ${r.suite}** — ${r.passed}/${r.passed + r.failed} checks${r.skipped ? `, ${r.skipped} pulados` : ''} em ${r.seconds}s`,
  `run \`${r.run}\` contra ${r.url}`,
  ...failed.slice(0, 8).map((f) => `• FALHA ${f.name}${f.detail ? ` — ${f.detail.slice(0, 160)}` : ''}`),
  ...(failed.length > 8 ? [`• … e mais ${failed.length - 8}`] : []),
  ...(r.notes || []).slice(0, 3).map((n) => `ℹ️ ${n.slice(0, 180)}`),
];
const msg = lines.join('\n').slice(0, 1990);
const files = (r.shots || []).filter(existsSync).slice(0, 4);
const cmd = CFG.get('NOTIFY_CMD');
const hook = CFG.get('DISCORD_WEBHOOK_URL');
try {
  if (cmd) {
    execFileSync(cmd, [msg, ...files], { stdio: 'inherit' });
  } else if (hook) {
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ content: msg, attachments: files.map((_, i) => ({ id: i })) }));
    for (const [i, f] of files.entries()) form.append(`files[${i}]`, await openAsBlob(f), basename(f));
    const res = await fetch(hook, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`discord answered ${res.status}`);
    console.log(`notified (${files.length} file(s))`);
  } else {
    console.error('NOTIFY=1 but neither NOTIFY_CMD nor DISCORD_WEBHOOK_URL is set');
    process.exit(1);
  }
} catch (e) {
  console.error(`notify failed: ${e.message}`);
  process.exit(1);
}
