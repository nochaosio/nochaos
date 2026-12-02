// 06-js-errors: one visitor triggers 2 uncaught exceptions (Error and
// TypeError), 1 rejected promise, 2 console.error, 1 console.warn and 1 caught
// error; another visitor browses without errors.
// Expected: errors = 5 (2 exceptions + 1 rejection + 2 console.error), console_errors = 2,
// warn and caught error do not count; window error_rate = 50 %.
import { App, uiEvidence, sleep } from '../../lib/harness.mjs';

await new App(import.meta.url, { title: 'JavaScript errors' }).main(async (a) => {
  await a.serve();
  const bad = await a.visitor({}, async (p) => {
    await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
    await sleep(800);
    for (const id of ['uncaught', 'rejection', 'cerror', 'cwarn', 'caught', 'typeerr']) { await p.click(`#${id}`); await sleep(700); }
    await sleep(1000);
    const o = { ...(await a.oracle(p)), pageErrors: [...p.pageErrors] };
    await a.stop(p);
    return o;
  });
  const good = await a.visitor({}, async (p) => {
    await p.goto(`${a.url}/`, { waitUntil: 'networkidle2' });
    await sleep(1500);
    const o = await a.oracle(p);
    await a.stop(p);
    return o;
  });
  a.note('oracle', { bad, good });
  a.check('browser recorded 3 uncaught errors (pageerror)', bad.pageErrors.length === 3, { expected: 3, got: bad.pageErrors });
  const list = await a.waitSessions(2);
  a.check('two sessions', list.ss?.length === 2, { expected: 2, got: list.ss?.length });
  await sleep(3000);
  const d = await a.session(bad.sessionId);
  a.note('session_detail', { counters: d.counters, markers: d.markers });
  const c = d.counters || {};
  a.check('errors = 5 (2 exceptions + 1 rejection + 2 console.error)', c.errors === 5, { expected: 5, got: c.errors, where: 'apps/services/internal/rum/events.go:356 + apps/sdk-browser/src/index.ts:355' });
  a.check('console_errors = 2 (warn does not count)', c.console_errors === 2, { expected: 2, got: c.console_errors });
  const m = (d.markers || []).filter((x) => x.type !== 'navigation');
  const labels = m.map((x) => `${x.type}:${x.label}`);
  a.check('marker for the uncaught exception', labels.some((l) => /^error:.*qa uncaught exception/.test(l)), { expected: 'error: qa uncaught exception', got: labels });
  a.check('marker for the TypeError', labels.some((l) => /^error:.*(undefined|reading 'x')/.test(l)), { expected: "error: Cannot read properties of undefined (reading 'x')", got: labels });
  a.check('marker for the rejected promise', labels.some((l) => /^error:.*qa unhandled rejection/.test(l)), { expected: 'error: qa unhandled rejection', got: labels });
  a.check('console_error markers (2)', m.filter((x) => x.type === 'console_error').length === 2, { expected: 2, got: m.filter((x) => x.type === 'console_error').map((x) => x.label) });
  a.check('each exception appears only once (no duplicate via the console plugin)', m.filter((x) => /qa uncaught exception/.test(x.label)).length === 1, { expected: 1, got: m.filter((x) => /qa uncaught exception/.test(x.label)).map((x) => `${x.type}:${x.label}`) });
  a.check('caught error and warn do not become markers', !labels.some((l) => /qa caught|qa console warn/.test(l)), { expected: 'absent', got: labels.filter((l) => /qa caught|qa console warn/.test(l)) });
  const ov = (await a.api(`/api/rum/overview?range=1h&${a.A}`)).json || {};
  a.note('api_overview', ov);
  a.check('overview: 1 of 2 sessions with errors (50 %)', ov.error_sessions === 1 && ov.error_rate === 0.5, { expected: '1 / 0.5', got: `${ov.error_sessions} / ${ov.error_rate}` });
  const f = (await a.api(`/api/sessions?range=1h&${a.A}&has_errors=true`)).json?.sessions || [];
  a.check('filter has_errors=true returns only the session with errors', f.length === 1 && f[0].session_id === bad.sessionId, { expected: bad.sessionId.slice(0, 8), got: f.map((x) => x.session_id.slice(0, 8)) });
  const g = (await a.api(`/api/sessions?range=1h&${a.A}&has_errors=false`)).json?.sessions || [];
  a.check('filter has_errors=false returns only the clean one', g.length === 1 && g[0].session_id === good.sessionId, { expected: good.sessionId.slice(0, 8), got: g.map((x) => x.session_id.slice(0, 8)) });
  const srt = (await a.api(`/api/sessions?range=1h&${a.A}&sort=errors`)).json?.sessions || [];
  a.check('"Most errors" sort puts the session with errors first', srt[0]?.session_id === bad.sessionId, { expected: bad.sessionId.slice(0, 8), got: srt.map((x) => `${x.session_id.slice(0, 8)}:${x.error_count}`) });
  await uiEvidence(a, { sessionId: bad.sessionId, inspector: false });
  const page = await a.portal();
  await a.open(page, `/sessions/${bad.sessionId}`, { settle: 3500 });
  await a.shotInspector(page, 'ui-session-markers.png', 'Markers');
  await a.shotInspector(page, 'ui-session-console.png', 'Console');
  const consoleTab = await page.evaluate(() => document.querySelector('.rp-inspector')?.innerText || '');
  a.check('Console tab shows the recorded console.error calls', /qa console error/.test(consoleTab), { expected: 'qa console error 1/2', got: consoleTab.slice(0, 120), soft: true, where: 'apps/portal/src/pages/SessionReplay.jsx:109 (derived only from replay events)' });
  await a.shot(page, 'ui-session-timeline.png', { selector: '.rp-timeline, .rp-activity', pad: 6 });
});
