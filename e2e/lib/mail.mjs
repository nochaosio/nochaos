// Transactional e-mail as the suites see it, in either of the platform's two
// modes (read from the api Deployment's SMTP_ADDR):
//
//   mailpit  the in-cluster catcher (kind, staging): every message is read
//            back through a port-forward and its links followed.
//   relay    a real provider (production: Zoho). There is no mailbox to read,
//            so a suite checks what can be checked without one: the API call
//            answered 2xx, the api's oop_api_mail_sent_total grew (summed over
//            every api pod) and no "send mail" error was logged for the
//            address. Checks on the message itself are skipped with the reason,
//            and one-time tokens are planted in Postgres (the hash of a token
//            the suite picks: users.verify_token, users.reset_token,
//            invitations.token_hash) so the links' API side still runs.
//   none     SMTP_ADDR unset: mail is dropped.
//
// Everything goes through AUDIT_KUBECTL (CFG.kubectl).
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { CFG, sleep, until } from './oop.mjs';

const kc = () => (CFG.kubectl || 'kubectl').split(' ');

export function sh(args, input) {
  return new Promise((res) => {
    const k = kc();
    const p = spawn(k[0], [...k.slice(1), ...args]);
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => res({ code, out, err }));
    if (input) p.stdin.end(input); else p.stdin.end();
  });
}

// The api container's plain env values (secretKeyRef values come back empty).
export async function apiEnv() {
  const o = (await sh(['-n', 'oop-platform', 'get', 'deploy', 'api', '-o', 'jsonpath={range .spec.template.spec.containers[0].env[*]}{.name}={.value}{"\\n"}{end}'])).out;
  return Object.fromEntries(o.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

export function modeOf(env) {
  const smtp = env.SMTP_ADDR || '';
  if (!smtp) return 'none';
  return /mailpit/i.test(smtp) ? 'mailpit' : 'relay';
}

// Port-forward a target and wait for a URL on it to answer.
async function forward(target, localPort, remotePort, probe) {
  const k = kc();
  const p = spawn(k[0], [...k.slice(1), '-n', 'oop-platform', 'port-forward', target, `${localPort}:${remotePort}`], { stdio: 'ignore' });
  const ok = await until(async () => ({ done: await fetch(`http://127.0.0.1:${localPort}${probe}`).then((r) => r.ok, () => false) }), { timeout: 20000, every: 300 });
  return { kill: () => p.kill(), ok: !!ok.done };
}

// --- mailpit mode -------------------------------------------------------------
export class Mailpit {
  constructor(port) { this.port = port; this.base = `http://127.0.0.1:${port}`; }
  async start() { this.pf = await forward('svc/mailpit', this.port, 8025, '/api/v1/info'); return this.pf.ok; }
  stop() { this.pf?.kill(); }
  // The newest message to an address (optionally with a subject), waiting for it.
  async mailTo(addr, subject, timeout = 60000) {
    const r = await until(async () => {
      const q = await fetch(`${this.base}/api/v1/search?query=${encodeURIComponent(`to:"${addr}"`)}`).then((x) => x.json(), () => ({}));
      const m = (q.messages || []).find((x) => !subject || x.Subject.includes(subject));
      return { done: !!m, m };
    }, { timeout, every: 1000 });
    if (!r.m) return null;
    const full = await fetch(`${this.base}/api/v1/message/${r.m.ID}`).then((x) => x.json());
    const raw = await fetch(`${this.base}/api/v1/message/${r.m.ID}/raw`).then((x) => x.text());
    return { ...full, raw };
  }
}

// --- relay mode: the api's own counters and logs --------------------------------
const apiPods = async () => (await sh(['-n', 'oop-platform', 'get', 'pods', '-l', 'app=api', '--field-selector=status.phase=Running', '-o', 'jsonpath={.items[*].metadata.name}'])).out.trim().split(/\s+/).filter(Boolean);

// oop_api_mail_sent_total and oop_api_mail_errors_total summed over the api pods.
// A counter appears only after its first increment: absent reads as 0.
export async function mailCounters(port = 28180) {
  let sent = 0, errors = 0;
  const pods = await apiPods();
  for (const pod of pods) {
    const pf = await forward(`pod/${pod}`, port, 8080, '/healthz');
    try {
      const text = await fetch(`http://127.0.0.1:${port}/metrics`).then((r) => r.text(), () => '');
      sent += Number(text.match(/^oop_api_mail_sent_total\s+(\d+)/m)?.[1] || 0);
      errors += Number(text.match(/^oop_api_mail_errors_total\s+(\d+)/m)?.[1] || 0);
    } finally { pf.kill(); await sleep(300); }
  }
  return { sent, errors, pods: pods.join(',') };
}

// Waits until the sent+errors counters grew by n since `before` (sendMail runs
// in a goroutine after the API answers).
export async function waitSends(before, n = 1, timeout = 60000) {
  let now = before;
  await until(async () => {
    now = await mailCounters();
    return { done: (now.sent + now.errors) - (before.sent + before.errors) >= n };
  }, { timeout, every: 4000 });
  return { sent: now.sent - before.sent, errors: now.errors - before.errors, now };
}

// "send mail" warnings the api logged for an address since a time.
export async function sendErrorsFor(addr, sinceSeconds) {
  const lines = [];
  for (const pod of await apiPods()) {
    const o = (await sh(['-n', 'oop-platform', 'logs', pod, `--since=${Math.max(10, Math.ceil(sinceSeconds))}s`])).out;
    lines.push(...o.split('\n').filter((l) => l.includes('send mail') && l.includes(addr)));
  }
  return lines;
}

// --- Postgres (CloudNativePG primary) -------------------------------------------
export async function psql() {
  let primary = (await sh(['-n', 'oop-platform', 'get', 'pod', '-l', 'cnpg.io/instanceRole=primary', '-o', 'jsonpath={.items[0].metadata.name}'])).out.trim();
  if (!primary) primary = (await sh(['-n', 'oop-platform', 'get', 'pod', '-l', 'cnpg.io/cluster=oop-pg,role=primary', '-o', 'jsonpath={.items[0].metadata.name}'])).out.trim();
  return async (q) => {
    const r = await sh(['-n', 'oop-platform', 'exec', '-i', primary, '-c', 'postgres', '--', 'psql', '-U', 'postgres', '-d', 'oop', '-v', 'ON_ERROR_STOP=1', '-At'], q);
    if (r.code !== 0) throw new Error(`psql: ${r.err.trim().slice(0, 200)}`);
    return r.out.trim();
  };
}

// The platform stores one-time tokens as hex sha256 (store.HashSecret); a
// token planted this way works through the real API handlers.
// Verify/reset tokens are 24 random bytes, invitation tokens 32 (the api checks
// the invitation token's shape: 64 hex characters).
export const newToken = (bytes = 24) => randomBytes(bytes).toString('hex');
export const tokenHash = (t) => createHash('sha256').update(t).digest('hex');

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
// Replaces a user's pending verification token; returns the plain token or null.
export async function plantVerifyToken(sql, username) {
  const t = newToken();
  const id = await sql(`UPDATE users SET verify_token=${lit(tokenHash(t))} WHERE username=${lit(username)} AND NOT email_verified RETURNING id`);
  return id ? t : null;
}
// Replaces the reset token that /api/auth/forgot set (keeps its expiry).
export async function plantResetToken(sql, username) {
  const t = newToken();
  const id = await sql(`UPDATE users SET reset_token=${lit(tokenHash(t))} WHERE username=${lit(username)} AND reset_token IS NOT NULL AND reset_expires > now() RETURNING id`);
  return id ? t : null;
}
// Replaces an open invitation's token.
export async function plantInviteToken(sql, email) {
  const t = newToken(32);
  const id = await sql(`UPDATE invitations SET token_hash=${lit(tokenHash(t))} WHERE email=lower(${lit(email)}) AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id`);
  return id ? t : null;
}
