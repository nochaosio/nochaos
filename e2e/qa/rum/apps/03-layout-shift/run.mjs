// 03-layout-shift: six visitors, two with a banner that pushes the content
// (CLS ≈ 0.3125, poor) and four with a stable page (CLS 0). The correct p75
// (Google, CrUX) includes the pages with CLS 0: percentile_cont([0,0,0,0,s,s]) = 0.75 × s.
import { App, compareVitals, uiEvidence, sleep, pcont, rate } from '../../lib/harness.mjs';

const PLAN = (process.env.PLAN || '0,0,0,0,1,1').split(',').map(Number);
await new App(import.meta.url, { title: 'Layout shift (CLS > 0.25)' }).main(async (a) => {
  await a.serve();
  const oracles = [];
  for (const shift of PLAN) {
    oracles.push(await a.visitor({ viewport: { width: 1280, height: 800 } }, async (p) => {
      await p.goto(`${a.url}/?shift=${shift}`, { waitUntil: 'networkidle2' });
      await sleep(2500);
      const o = { ...(await a.oracle(p)), shift };
      await a.stop(p);
      return o;
    }));
  }
  a.note('oracle', oracles);
  const shifted = oracles.filter((o) => o.shift);
  for (const o of shifted) a.check('oracle: banner CLS ≈ 0.3125', Math.abs(o.cls - 0.3125) <= 0.02, { expected: 0.3125, got: o.cls });
  const list = await a.waitSessions(PLAN.length);
  a.check('sessions recorded', list.ss?.length === PLAN.length, { expected: PLAN.length, got: list.ss?.length });
  await a.waitPageViews(PLAN.length);
  const { summary, perPage } = await compareVitals(a, oracles);
  a.check('CLS per page (with shift): stored = measured', perPage.filter((r) => r.CLS.oracle > 0).every((r) => Math.abs(r.CLS.sdk - r.CLS.oracle) <= 0.001), { expected: perPage.map((r) => r.CLS.oracle), got: perPage.map((r) => r.CLS.sdk) });
  const c = summary.CLS;
  a.check('CLS: samples include stable pages (CLS 0)', c.got?.samples === PLAN.length, { expected: PLAN.length, got: c.got?.samples ?? 0, where: 'apps/sdk-browser/src/vitals.ts:128' });
  a.check('CLS p75 = percentile_cont including zeros', c.got && Math.abs(c.got.p75 - c.expected.p75) <= 0.002,
    { expected: `${c.expected.p75?.toFixed(4)} (${c.expected.rating})`, got: c.got && `${c.got.p75} (${c.got.rating})` });
  a.check('CLS rating of the p75', c.got?.rating === c.expected.rating, { expected: c.expected.rating, got: c.got?.rating });
  a.check('CLS: sessions with the banner show as poor', c.got && c.got.poor === shifted.length, { expected: shifted.length, got: c.got?.poor });
  const pages = (await a.api(`/api/rum/pages?range=1h&${a.A}`)).json?.pages || [];
  a.note('api_pages', pages);
  const expCls = pcont(oracles.map((o) => o.cls), 0.75);
  a.check('Pages: cls_p75 and rating of the url (worst vital)', pages[0] && Math.abs(pages[0].cls_p75 - expCls) <= 0.002 && pages[0].rating === rate('CLS', expCls),
    { expected: `${expCls.toFixed(4)} ${rate('CLS', expCls)}`, got: pages[0] && `${pages[0].cls_p75} ${pages[0].rating}` });
  await uiEvidence(a, { sessionId: shifted[0]?.sessionId });
});
