import { CFG, Suite, apiKey, ingest, limit as limitOf, otlpLogs, signIn, until } from '../../lib/oop.mjs';
import { requests, sendRequests } from '../../lib/traffic.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('settings').run(async (s) => {
  const c = await signIn(s);
  const run = CFG.runId;
  const { visit, page } = await browser(s, c);

  // --- Get started -------------------------------------------------------------------------
  const methods = { sdk: 'OTEL_EXPORTER_OTLP_ENDPOINT', collector: 'otlphttp/nochaos', k8s: 'kind: Instrumentation', hosts: 'hostmetrics:', kubernetes: 'kubeletstats', test: 'telemetrygen', events: '/v1/events', browser: '/sdk/nochaos.js' };
  for (const [m, needle] of Object.entries(methods)) {
    await visit(`/setup?method=${m}`, { expect: [needle, c.shownIngest], label: `Get started: ${m}`, shot: m === 'sdk' || m === 'browser' });
  }
  await visit('/setup', { expect: [/Receiving data from \d+ service/], label: 'Get started: data arriving check', shot: false });

  // --- Environments ------------------------------------------------------------------------
  let envName = `e2e-${run}`.slice(0, 32);
  const envs0 = (await c.get('/api/environments')).json || [];
  const limit = limitOf(c.me, 'max_environments');
  s.check('environments listed', envs0.some((e) => e.name === 'production'), envs0.map((e) => e.name).join(', '));
  const bad = await c.post('/api/environments', { name: 'Not Valid!' });
  s.check('invalid environment name refused', bad.status === 400, bad.json?.error);
  // An account already at its environment limit is refused with a reason; the rest of the suite then uses the environment the account already has.
  const atLimit = envs0.length >= limit && envs0.some((e) => e.name !== 'production');
  if (atLimit) {
    const full = await c.post('/api/environments', { name: envName });
    s.check(`account at its limit (${limit}): new environment refused with a reason`, full.status === 409 && /limit/.test(full.json?.error || ''), `HTTP ${full.status} ${full.json?.error || ''}`);
    envName = envs0.find((e) => e.name !== 'production').name;
  } else {
    const ce = await c.post('/api/environments', { name: envName });
    s.check('create environment', [200, 201].includes(ce.status), `HTTP ${ce.status} ${ce.json?.error || ''}`);
    s.onCleanup(() => c.del(`/api/environments/${envName}`));
  }
  const fillers = [];
  // With no limit (the default) there is nothing to fill up to.
  for (let n = envs0.length + 1; limit !== Infinity && n < limit; n++) {
    const f = `e2e-fill-${n}-${run}`.slice(0, 32);
    if ((await c.post('/api/environments', { name: f })).status < 300) { fillers.push(f); s.onCleanup(() => c.del(`/api/environments/${f}`)); }
  }
  if (limit !== Infinity) {
    const over = await c.post('/api/environments', { name: `e2e-over-${run}`.slice(0, 32) });
    s.check(`environment limit (${limit})`, over.status >= 400 && over.status < 500, `HTTP ${over.status} ${over.json?.error || ''}`);
  }
  for (const f of fillers) await c.del(`/api/environments/${f}`);

  // Data scoped by the key's environment.
  const ek = await apiKey(s, c, envName);
  const svc = `settings-${run}`;
  const t = await sendRequests(c, ek, { caller: `${svc}-web`, callee: svc, requests: requests(10) });
  s.check('traffic with the environment key', t.ok);
  const inEnv = await until(async () => {
    const r = await c.get(`/api/red/services?range=15m&env=${envName}`);
    return { done: (r.json?.services || []).some((x) => x.service === svc), r };
  });
  s.check('data lands in the key\'s environment', inEnv.done);
  const inProd = await c.get(`/api/red/services?range=15m&env=production`);
  s.check('and not in production', !(inProd.json?.services || []).some((x) => x.service === svc));
  const envRow = ((await c.get('/api/environments')).json || []).find((e) => e.name === envName);
  // At the limit the environment is the customer's own and already has its keys.
  const ownKeys = atLimit ? (envs0.find((e) => e.name === envName)?.active_keys || 0) : 0;
  s.check('environment counts its active key', envRow?.active_keys === ownKeys + 1, `${envRow?.active_keys} (had ${ownKeys})`);

  // --- API keys -----------------------------------------------------------------------------
  const list = (await c.get('/api/tokens')).json || [];
  const row = list.find((x) => x.id === ek.id);
  s.check('key listed masked, never in plain', row && row.display && !JSON.stringify(list).includes(ek.plain), row?.display);
  const extra = [];
  let r = { status: 0 };
  for (let i = 0; i < 3; i++) { r = await c.post('/api/tokens', { environment: envName }); if (r.status === 201) extra.push(r.json.token.id); else break; }
  s.check('key limit per environment (3)', extra.length === 2 - ownKeys && r.status === 409, `${extra.length + 1 + ownKeys} keys, then HTTP ${r.status} ${r.json?.error || ''}`);
  for (const id of extra) await c.del(`/api/tokens/${id}`);
  const noEnv = await c.post('/api/tokens', {});
  s.check('key without environment refused', noEnv.status === 400, noEnv.json?.error);
  const rv = await c.post('/api/tokens', { environment: envName });
  const rvKey = { plain: rv.json?.plain };
  s.check('ingest with a fresh key', (await ingest(c, rvKey, 'logs', otlpLogs({ 'service.name': svc }, [{ body: 'before revoke' }]))).status === 200);
  await c.del(`/api/tokens/${rv.json?.token?.id}`);
  const refused = await until(async () => ({ done: [401, 403].includes((await ingest(c, rvKey, 'logs', otlpLogs({ 'service.name': svc }, [{ body: 'after revoke' }]))).status) }), { timeout: 60000, every: 2000 });
  s.check('revoked key refused at ingestion', refused.done);
  await visit('/api-keys', { expect: [envName, row?.display || 'oop_'] });

  if (!atLimit) {
    const del = await c.del(`/api/environments/${envName}`);
    s.info('delete environment with an active key', `HTTP ${del.status} ${del.json?.error || ''}`);
  }
  await visit('/environments', { expect: ['production'] });

  // --- Members -------------------------------------------------------------------------------
  const mem = (await c.get('/api/members')).json;
  s.check('members: the owner', mem?.members?.some((m) => m.role === 'owner' && m.username === c.me.user.username), JSON.stringify(mem?.members?.map((m) => m.role)));
  const inv = await c.post('/api/members/invitations', { email: `invitee-${run}@example.com`, role: 'member' });
  // max_members 0: no limit (the community edition).
  if (mem?.max_members > 0 && mem.max_members <= (mem?.members?.length || 1)) {
    s.check(`invitation refused at the plan's member limit (${mem?.max_members})`, inv.status >= 400 && inv.status < 500, `HTTP ${inv.status} ${inv.json?.error || ''}`);
  } else {
    s.check('invitation created', [200, 201].includes(inv.status), `HTTP ${inv.status}`);
    const invs = (await c.get('/api/members/invitations')).json || [];
    for (const i of invs.filter((x) => x.email?.includes(run))) await c.del(`/api/members/invitations/${i.id}`);
  }
  // Every plan has seats now (platform #109), personal accounts included: the
  // members table lists the signed-in user, with the invitation form.
  await visit('/members', { expect: [c.me.user.username, /invite/i] });

  // --- Data privacy ----------------------------------------------------------------------------
  const original = (await c.get('/api/privacy')).json;
  s.onCleanup(() => c.put('/api/privacy', original));
  const policy = {
    rules: [
      ...original.rules.map((x) => (['email', 'cpf'].includes(x.name) ? { ...x, enabled: true } : x)),
      { name: 'order_id', detector: 'custom', pattern: 'ORD-[0-9]{6}', action: 'hash', enabled: true },
    ],
    drop_keys: ['user.password'],
  };
  const tst = await c.post('/api/privacy/test', { policy, text: `ana.silva@example.com paid ORD-123456 cpf 123.456.789-09` });
  s.check('policy test: email and cpf masked, order id hashed', tst.json?.changed && /\[REDACTED:email\]/.test(tst.json.text) && /\[REDACTED:cpf\]/.test(tst.json.text) && !tst.json.text.includes('ORD-123456'), tst.json?.text);
  const badRe = await c.post('/api/privacy/test', { policy: { rules: [{ name: 'bad', detector: 'custom', pattern: '(a', action: 'mask', enabled: true }], drop_keys: [] }, text: 'x' });
  s.check('invalid custom pattern refused', badRe.status === 400, badRe.json?.error);
  const sv = await c.put('/api/privacy', policy);
  s.check('policy saved', sv.status === 200 || sv.status === 204, `HTTP ${sv.status} ${sv.json?.error || ''}`);
  const pk = await apiKey(s, c);
  const marker = `privacy-${run}`;
  const applied = await until(async () => {
    await ingest(c, pk, 'logs', otlpLogs({ 'service.name': svc }, [{ body: `${marker} ana.silva@example.com bought ORD-654321`, attrs: { 'user.password': 'hunter2', 'user.email': 'ana.silva@example.com' } }]));
    const rows = await c.logsql(`_time:5m "${marker}"`);
    const last = rows[0];
    return { done: last && !JSON.stringify(rows).includes('ana.silva@example.com'), last, rows };
  }, { timeout: 120000, every: 5000 });
  s.check('ingestion masks the email in the body and attributes', applied.done, JSON.stringify(applied.last || {}).slice(0, 220));
  s.check('ingestion drops user.password', applied.last && !('user.password' in applied.last) && !JSON.stringify(applied.last).includes('hunter2'), Object.keys(applied.last || {}).join(','));
  s.check('ingestion hashes the order id (stable, not the original)', applied.last && !String(applied.last._msg).includes('ORD-654321'), applied.last?._msg);
  await visit('/privacy', { expect: ['order_id', 'user.password'] });
  const er = (await c.get('/api/privacy/erasures')).json;
  s.check('erasure requests listed', Array.isArray(er), `${er?.length} requests`);
  const rs = await c.put('/api/privacy', original);
  s.check('original policy restored', rs.status === 200 || rs.status === 204);

  // --- Appearance --------------------------------------------------------------------------------
  await visit('/appearance', { expect: [/theme/i] });
  const before = await page.evaluate(() => document.documentElement.dataset.omarchy || '');
  const picked = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('button.theme-card')];
    const off = cards.find((b) => b.getAttribute('aria-pressed') !== 'true');
    off?.click();
    return off?.textContent?.trim().split('\n')[0] || '';
  });
  await new Promise((x) => setTimeout(x, 800));
  const after = await page.evaluate(() => document.documentElement.dataset.omarchy || '');
  s.check('appearance: picking a theme applies it', picked && after !== before, `${before} -> ${after} (${picked})`);
  await page.reload({ waitUntil: 'networkidle2' });
  const kept = await page.evaluate(() => document.documentElement.dataset.omarchy || '');
  s.check('appearance: theme kept after reload', kept === after, kept);

  // --- Usage ----------------------------------------------------------------------------------------
  const u0 = (await c.get('/api/usage')).json;
  const logs0 = u0.signals.find((x) => x.signal === 'logs')?.month_items || 0;
  const N = 25;
  s.check('send 25 log records', (await ingest(c, pk, 'logs', otlpLogs({ 'service.name': svc }, Array.from({ length: N }, (_, i) => ({ body: `usage ${run} ${i}` }))))).status === 200);
  // Usage counts come from the stream's usage aggregator.
  const u1 = !CFG.stream ? { n: logs0, j: u0 } : await until(async () => {
    const j = (await c.get('/api/usage')).json;
    const n = j.signals.find((x) => x.signal === 'logs')?.month_items || 0;
    return { done: n - logs0 >= N, j, n };
  }, { timeout: 180000, every: 5000 });
  // Other suites may be sending to the same account: at least N, and exactly N when it is quiet.
  s.checkStream('usage: log records grow by what was sent', u1.n - logs0 >= N, `+${u1.n - logs0} (sent ${N})`);
  // There is no monthly allowance: the month totals are informational, the sum of every signal.
  s.check('usage: totals are the sum of the signals', u1.j.month_items === u1.j.signals.reduce((a, x) => a + x.month_items, 0) && u1.j.month_bytes === u1.j.signals.reduce((a, x) => a + x.month_bytes, 0),
    `items ${u1.j.month_items}, bytes ${u1.j.month_bytes} vs ${u1.j.signals.map((x) => `${x.signal} ${x.month_bytes}`).join(' + ')}`);
  const hist = await c.get('/api/usage/history?days=7');
  s.check('usage history answers per day and signal', hist.status === 200 && Array.isArray(hist.json) && hist.json.every((d) => d.day && d.signal && d.items >= 0), `${hist.json?.length} rows`);
});
