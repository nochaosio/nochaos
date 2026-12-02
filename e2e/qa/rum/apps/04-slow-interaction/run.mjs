// 04-slow-interaction: six visitors click "Add" twice:
// four with a trivial handler (INP ~16 ms, good) and two with a 650 ms long
// task (INP ~660 ms, poor). Correct p75 = percentile_cont of all six.
import { App, compareVitals, uiEvidence, sleep } from '../../lib/harness.mjs';

const PLAN = (process.env.PLAN || '0,0,0,0,650,650').split(',').map(Number);
await new App(import.meta.url, { title: 'Slow interaction (INP poor)' }).main(async (a) => {
  await a.serve();
  const oracles = [];
  for (const block of PLAN) {
    oracles.push(await a.visitor({}, async (p) => {
      await p.goto(`${a.url}/?block=${block}`, { waitUntil: 'networkidle2' });
      await sleep(1000);
      await p.click('#add'); await sleep(block + 400);
      await p.click('#add'); await sleep(block + 600);
      const o = { ...(await a.oracle(p)), block };
      await a.stop(p);
      return o;
    }));
  }
  a.note('oracle', oracles);
  for (const o of oracles.filter((x) => x.block)) a.check(`oracle: INP ≥ long task (${o.block} ms)`, o.inp >= o.block && o.inp <= o.block + 250, { expected: `${o.block}..${o.block + 250}`, got: o.inp });
  const list = await a.waitSessions(PLAN.length);
  a.check('sessions recorded', list.ss?.length === PLAN.length, { expected: PLAN.length, got: list.ss?.length });
  await a.waitPageViews(PLAN.length);
  const { summary, perPage } = await compareVitals(a, oracles);
  a.check('INP per slow page: stored ≈ measured (±8 ms)', perPage.filter((r) => r.INP.oracle > 100).every((r) => Math.abs(r.INP.sdk - r.INP.oracle) <= 8), { expected: perPage.map((r) => r.INP.oracle), got: perPage.map((r) => r.INP.sdk) });
  const i = summary.INP;
  a.check('INP: samples include the fast interactions', i.got?.samples === PLAN.length, { expected: PLAN.length, got: i.got?.samples ?? 0, where: 'apps/sdk-browser/src/vitals.ts:141' });
  a.check('INP p75 = percentile_cont of the six interactions', i.got && Math.abs(i.got.p75 - i.expected.p75) <= 8, { expected: `${i.expected.p75} (${i.expected.rating})`, got: i.got && `${i.got.p75} (${i.got.rating})` });
  a.check('INP rating of the p75', i.got?.rating === i.expected.rating, { expected: i.expected.rating, got: i.got?.rating });
  a.check('INP: two poor visits', i.got?.poor === PLAN.filter((b) => b >= 500).length, { expected: PLAN.filter((b) => b >= 500).length, got: i.got?.poor });
  // Derived signals: the long task must not become a dead click or a rage click.
  const ss = list.ss || [];
  a.check('no dead/rage clicks (each click changed the screen)', ss.every((s) => !s.dead_click_count && !s.rage_click_count), { expected: '0/0', got: ss.map((s) => `${s.dead_click_count || 0}/${s.rage_click_count || 0}`).join(' ') });
  const slow = oracles.find((o) => o.block);
  const det = await a.session(slow.sessionId);
  a.check('"slow page" marker for poor INP', (det.markers || []).some((m) => m.type === 'slow_page' && /INP/.test(m.label)), { expected: 'INP 0.6xs', got: (det.markers || []).map((m) => `${m.type}:${m.label}`) });
  await uiEvidence(a, { sessionId: slow.sessionId });
});
