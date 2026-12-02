import { execFileSync } from 'node:child_process';
import { CFG, Suite, signIn, until } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';

await new Suite('beats').run(async (s) => {
  const c = await signIn(s);
  const slug = `e2e-${CFG.runId}`;
  const rule = { name: `${slug} nightly backup`, kind: 'heartbeat', op: '<', threshold: 1, window_s: 60, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { heartbeat: slug } };
  const cr = await c.post('/api/alerts', rule);
  const id = cr.json?.id;
  s.check('heartbeat created', [200, 201].includes(cr.status) && id, `HTTP ${cr.status} ${cr.json?.error || ''}`);
  s.onCleanup(() => id && c.del(`/api/alerts/${id}`));
  s.check('comparison is fixed: silence > window', cr.json?.op === '>' && cr.json?.threshold === 60, `${cr.json?.op} ${cr.json?.threshold}`);
  const dup = await c.post('/api/alerts', rule);
  s.check('duplicate slug refused', dup.status === 400, dup.json?.error);
  const badSlug = await c.post('/api/alerts', { ...rule, config: { heartbeat: 'Bad Slug!' } });
  s.check('invalid slug refused', badSlug.status === 400, badSlug.json?.error);

  const hb = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === id);
  s.check('listed with a minted token', /^hb_[0-9a-f]{32,}$/.test(hb?.token || ''), hb?.token?.slice(0, 8));
  s.check('never pinged: no last ping', hb && hb.last_ping_at == null);
  const nd = await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'nodata' }), { timeout: 60000, every: 5000 });
  s.check('never pinged evaluates as nodata', nd.done);

  const url = `${CFG.url}/api/heartbeats/${hb?.token}/ping`;
  // Exactly what a cron line does: curl, no key, no body, no content type.
  const curl = (...a) => execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', ...a], { encoding: 'utf8' });
  s.check('ping: curl POST, no body', curl('-X', 'POST', url) === '200');
  s.check('ping: curl GET', curl(url) === '200');
  s.check('ping: unknown token 404', curl('-X', 'POST', `${CFG.url}/api/heartbeats/hb_${'0'.repeat(64)}/ping`) === '404');
  s.check('ping: malformed token 404', curl(`${CFG.url}/api/heartbeats/nope/ping`) === '404');
  const last = ((await c.get('/api/heartbeats')).json || []).find((h) => h.id === id)?.last_ping_at;
  s.check('ping recorded', last && Date.now() - Date.parse(last) < 60000, last);

  const ok = await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 });
  s.check('ok while pinged', ok.done);
  const { visit } = await browser(s, c);
  await visit('/heartbeats', { expect: [rule.name, slug] });

  const fired = await until(async () => {
    const r = await c.get(`/api/alerts/${id}`);
    return { done: r.json?.status?.state === 'firing', st: r.json?.status };
  }, { timeout: 180000, every: 5000 });
  s.check('fires after 60 s of silence', fired.done, `silence ${Math.round(fired.st?.value || 0)} s`);
  const sum = await c.get('/api/alerts/summary');
  s.check('firing heartbeat in the alerts summary', (sum.json?.firing || []).some((f) => f.id === id));
  await visit('/heartbeats', { expect: [rule.name], label: 'UI /heartbeats (firing)' });

  s.check('ping again', curl(url) === '200');
  const rec = await until(async () => ({ done: (await c.get(`/api/alerts/${id}`)).json?.status?.state === 'ok' }), { timeout: 90000, every: 5000 });
  s.check('recovers on the next ping', rec.done);
  const hist = ((await c.get(`/api/alerts/${id}/history`)).json || []).map((t) => `${t.from}->${t.to}`);
  s.check('history: firing and recovery', hist.includes('ok->firing') && hist.includes('firing->ok'), hist.join(' '));

  const del = await c.del(`/api/alerts/${id}`);
  s.check('heartbeat deleted', [200, 204].includes(del.status));
  s.check('deleted heartbeat token stops pinging', curl(url) === '404');
});
