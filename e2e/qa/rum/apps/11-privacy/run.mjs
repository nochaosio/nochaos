// 11-privacy: what leaves the browser at each privacy level, and the
// LGPD erasure. The batches sent to the collector are captured and
// decompressed in the page itself (before any server).
//   balanced (snippet default) + maskSelectors ['.pii'] + blockSelectors ['.secret-block']
//   strict: all text masked
// Typed in all of them: name, e-mail, password, phone, card 4111 1111 1111 1111, notes.
// The page url carries ?token=... (must be removed in the index).
// Then: identify with e-mail, erasure via Data privacy, the data subject's sessions disappear, others stay.
import { App, sleep } from '../../lib/harness.mjs';

const TYPED = { nome: 'Maria QA Nome', email: 'maria.qa@example.com', senha: 'S3nh@QA-secreta', tel: '+55 11 98888-7777', cartao: '4111 1111 1111 1111', obs: 'observacao-livre-QA' };
await new App(import.meta.url, { title: 'Privacy and LGPD' }).main(async (a) => {
  const mode = (url) => url.searchParams.get('privacy') || 'balanced';
  // Replaces the "privacy: 'balanced'," line of the portal snippet with the test options.
  await a.serve({ snippet: (url) => a.snippet().replace("privacy: 'balanced',", `privacy: '${mode(url)}', maskSelectors: ['.pii'], blockSelectors: ['.secret-block'],`) });
  const visit = (privacy, email) => a.visitor({ capture: true }, async (p) => {
    await p.goto(`${a.url}/?privacy=${privacy}&token=tok-QA-11-secreto`, { waitUntil: 'networkidle2' });
    await sleep(800);
    for (const [id, v] of Object.entries(TYPED)) await p.type(`#${id}`, v, { delay: 5 });
    await p.click('h1');
    if (email) await p.evaluate((e) => window.__rec.identify({ email: e, id: `id-${e}` }), email);
    await sleep(6000);
    const sid = await p.evaluate(() => window.__rec.sessionId);
    await p.evaluate(() => window.__rec.stop()); await sleep(2000);
    const sent = await p.evaluate(() => window.__qaSent);
    return { sessionId: sid, privacy, sent };
  });
  const bal = await visit('balanced', 'titular.qa@example.com');
  const strict = await visit('strict', null);
  const other = await visit('balanced', 'outra.pessoa.qa@example.com');
  const payload = (v) => v.sent.map((x) => x.text || '').join('\n');
  const pb = payload(bal); const ps = payload(strict);
  a.note('bytes_sent', { balanced: pb.length, strict: ps.length, batches_balanced: bal.sent.length, batches_strict: strict.sent.length });
  a.check('capture: sent batches were read', pb.length > 1000 && ps.length > 1000, { expected: '> 1 KB', got: `${pb.length} / ${ps.length}` });
  for (const [k, v] of Object.entries(TYPED)) a.check(`balanced: value typed in #${k} does not leave the browser`, !pb.includes(v), { expected: 'absent', got: pb.includes(v) ? 'PRESENT in batch' : 'absent' });
  a.check('balanced: maskSelectors .pii masks the CPF', !pb.includes('123.456.789-09'), { expected: 'absent', got: pb.includes('123.456.789-09') ? 'PRESENT' : 'absent' });
  a.check('balanced: blockSelectors does not send the balance', !pb.includes('98.765,43'), { expected: 'absent', got: pb.includes('98.765,43') ? 'PRESENT' : 'absent' });
  a.check('balanced: public text stays in the batch (useful replay)', pb.includes('QA-PUBLICO'), { expected: 'present', got: pb.includes('QA-PUBLICO') ? 'present' : 'absent' });
  for (const [k, v] of Object.entries(TYPED)) a.check(`strict: value of #${k} does not leave`, !ps.includes(v), { expected: 'absent', got: ps.includes(v) ? 'PRESENT' : 'absent' });
  a.check('strict: page text masked', !ps.includes('QA-PUBLICO') && !ps.includes('Sign up'), { expected: 'absent', got: ps.includes('QA-PUBLICO') ? 'PRESENT' : 'absent' });
  // The query-string token leaves the browser in the rrweb meta href and in network urls.
  const tokenOut = pb.includes('tok-QA-11-secreto');
  a.check('query string with token does not leave the browser', !tokenOut, { expected: 'absent from batch', got: tokenOut ? 'PRESENT in batch (rrweb meta href)' : 'absent', soft: true, where: 'apps/sdk-browser/src/index.ts:89 (rrweb records location.href); vitals.ts:190 only cleans the vitals url' });
  const list = await a.waitSessions(3);
  a.check('3 sessions', list.ss?.length === 3, { expected: 3, got: list.ss?.length });
  const det = await a.session(bal.sessionId);
  a.check('index: token removed from entry_url/urls/page views', !JSON.stringify(det).includes('tok-QA-11-secreto') && !JSON.stringify(list.ss).includes('tok-QA-11-secreto'), { expected: 'absent', got: JSON.stringify(det).includes('tok-QA-11-secreto') ? 'PRESENT' : 'absent' });
  a.check('index: no typed values', !Object.values(TYPED).some((v) => JSON.stringify(det).includes(v)), { expected: 'absent', got: 'ok' });
  a.check('plan without replay: nothing stored in the bucket', (list.ss || []).every((s) => !s.replay && !s.size_bytes), { expected: 'replay=false, 0 bytes', got: (list.ss || []).map((s) => `${s.replay}/${s.size_bytes}`) });
  // LGPD: erase the data subject (e-mail with capitals, as a person would type it).
  const er = await a.c.post('/api/privacy/erase', { value: 'Titular.QA@example.com' });
  a.note('erasure', { status: er.status, body: er.json });
  a.check('erasure request accepted', [200, 202].includes(er.status), { expected: '202', got: `${er.status} ${er.json?.status || ''} ${er.json?.detail || ''}` });
  a.check('response reports 1 session deleted', /1 session/.test(er.json?.detail || ''), { expected: '1 session(s) ... deleted', got: er.json?.detail });
  const after = await a.waitSessions(2, { timeout: 30000 });
  const left = (after.ss || []).map((s) => s.session_id);
  a.check('data subject session is gone', !left.includes(bal.sessionId) && (await a.api(`/api/sessions/${bal.sessionId}`)).status === 404, { expected: '404', got: left.includes(bal.sessionId) ? 'still listed' : 'removed' });
  a.check('other sessions intact', left.includes(other.sessionId) && left.includes(strict.sessionId), { expected: 2, got: left.length });
  const page = await a.portal();
  await a.open(page, '/privacy', { settle: 2500 });
  const ok = await a.shot(page, 'ui-privacy-erasure.png', { text: 'deleted' });
  if (!ok) await a.shot(page, 'ui-privacy-erasure.png', { text: 'rasure' });
});
