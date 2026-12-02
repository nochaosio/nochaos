// 01-vanilla-fast: light page; good LCP, FCP and TTFB, CLS 0, low INP.
import { App, compareVitals, uiEvidence, sleep } from '../../lib/harness.mjs';

const VISITORS = Number(process.env.VISITORS || 5);
await new App(import.meta.url, { title: 'Fast vanilla (baseline)' }).main(async (a) => {
  await a.serve();
  const oracles = [];
  for (let i = 0; i < VISITORS; i++) {
    oracles.push(await a.visitor({}, async (p) => {
      await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
      await sleep(1200);
      await p.click('#like'); await sleep(250); await p.click('#like');
      await sleep(600);
      const o = await a.oracle(p);
      await a.stop(p);
      return o;
    }));
  }
  a.note('oracle', oracles);
  const ids = oracles.map((o) => o.sessionId);
  const list = await a.waitSessions(VISITORS);
  a.check('sessions: one per visitor, closed', list.ss?.length === VISITORS && list.ss.every((s) => s.status === 'closed'), { expected: `${VISITORS} closed`, got: `${list.ss?.length} ${(list.ss || []).map((s) => s.status).join(',')}` });
  a.check('sessions: ids match the SDK ones', ids.every((id) => list.ss?.some((s) => s.session_id === id)), { expected: ids.length, got: (list.ss || []).filter((s) => ids.includes(s.session_id)).length });
  await a.waitPageViews(VISITORS);
  const ov = (await a.api(`/api/rum/overview?range=1h&${a.A}`)).json || {};
  a.note('api_overview', ov);
  a.check('overview: sessions and page views', ov.sessions === VISITORS && ov.page_views === VISITORS, { expected: `${VISITORS}/${VISITORS}`, got: `${ov.sessions}/${ov.page_views}` });
  a.check('overview: no errors or rage clicks', ov.error_sessions === 0 && ov.rage_sessions === 0, { expected: '0/0', got: `${ov.error_sessions}/${ov.rage_sessions}` });
  const { summary } = await compareVitals(a, oracles);
  for (const m of ['LCP', 'FCP', 'TTFB']) {
    const s = summary[m];
    a.check(`${m}: ${s.expected.samples} samples, p75 and rating`, s.got && s.got.samples === s.expected.samples && Math.abs(s.got.p75 - s.expected.p75) <= 2 && s.got.rating === 'good',
      { expected: `${s.expected.samples} samples, p75 ${s.expected.p75}, good`, got: s.got ? `${s.got.samples} samples, p75 ${s.got.p75}, ${s.got.rating}` : 'no metric' });
  }
  const cls = summary.CLS;
  a.check('CLS: page without shift counts as a 0 sample (good)', cls.got && cls.got.samples === VISITORS && cls.got.p75 === 0,
    { expected: `${VISITORS} samples, p75 0.000`, got: cls.got ? `${cls.got.samples} samples, p75 ${cls.got.p75}` : 'metric missing (SDK only reports CLS > 0)', where: 'apps/sdk-browser/src/vitals.ts:128' });
  const inp = summary.INP;
  a.check('INP: fast click produces a sample (good)', inp.got && inp.got.samples === inp.expected.samples && inp.got.rating === 'good',
    { expected: `${inp.expected.samples} samples, p75 ${inp.expected.p75} ms`, got: inp.got ? `${inp.got.samples} samples, p75 ${inp.got.p75}` : 'metric missing (SDK ignores interactions < 40 ms)', where: 'apps/sdk-browser/src/vitals.ts:141' });
  await uiEvidence(a, { sessionId: ids[0] });
});
