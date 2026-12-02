// Frontend > Web vitals, scenario 02: CLS (layout shift) and INP (slow click) per page match
// what the browser measured, in the API and in the columns of the Pages table.
import { scenario } from '../../../lib/scenario.mjs';
import { RATING_LABEL, RUN, fmtVital, html, oracle, pageRow, pcont, rate, serve, sleep, snippet, visitor, waitPages, waitSessions } from '../../_rum.mjs';

const SHIFT = `/layout-${RUN}`; const CLICK = `/botao-${RUN}`;
const PLAN = [0, 0, 1, 1];
await scenario(import.meta.url, {
  title: 'Frontend > Web vitals: CLS and INP per page match what the browser measured',
  objetivo: 'A banner without reserved space (CLS) and a button that blocks the main thread (INP) are the problems the front-end team looks for in the Pages table; the p75 values have to reflect the real visits, including the visits without a problem.',
  pre: ['Account `e2e-tests` with a session, `rum` module turned on', 'Browser snippet with the key of the `qa-scn` environment'],
  passos: ['Serve `/layout-<RUN>` (with `?shift=1` a 400 px banner enters at the top 800 ms later) and `/botao-<RUN>` (a click runs 300 ms of synchronous JavaScript)', '4 visitors on `/layout` (2 without and 2 with the banner), viewport 1280x800', '3 visitors on `/botao`, each one clicks the button', 'Check stored values vs. oracle and the p75 values from the API', 'Open Frontend > Web vitals and check the CLS and INP columns of the two rows'],
  entrada: '- banner CLS: impact fraction 1 x distance 400/1280 = 0.3125 (poor); pages without the banner: CLS 0\n- expected CLS p75 = percentile_cont(0.75) of [0, 0, s, s] = s\n- INP: click with 300 ms of synchronous work (≈ 300 to 350 ms, needs improvement)',
  esperado: ['Stored CLS = oracle (±0.001), 4 samples (the stable ones count as 0)', 'API `/layout`: cls_p75 = p75 of the 4 visits, rating poor', 'Stored INP ≈ oracle (±24 ms), API `/botao` inp_p75 = p75 of the stored values', 'Screen: CLS and INP columns = API formatted, rating Poor on `/layout`'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const layout = (u) => html('Layout', `<div style="height:600px;background:#ccc"><p style="margin:0;padding:24px;font-size:22px">Conteúdo principal.</p></div><div style="height:900px"></div>
<script>if (new URLSearchParams(location.search).get('shift') === '1') setTimeout(() => { const b = document.createElement('div'); b.style.cssText = 'height:400px;background:#c33;color:#fff'; b.textContent = 'Anúncio'; document.body.insertBefore(b, document.body.firstChild); }, 800);</script>`).replace('padding:16px', 'padding:0');
  const button = html('Botão', `<h1>Comprar</h1><button id="b" style="font-size:20px;padding:12px">Adicionar ao carrinho</button><p id="o"></p>
<script>document.getElementById('b').addEventListener('click', () => { const t = performance.now(); while (performance.now() - t < 300) {} document.getElementById('o').textContent = 'Adicionado'; });</script>`);
  const base = await serve(f, snippet(c, key), { [SHIFT]: layout, [CLICK]: button });
  const shifts = [];
  for (const s of PLAN) shifts.push(await visitor(f, {}, async (p) => { await p.goto(`${base}${SHIFT}?shift=${s}`, { waitUntil: 'networkidle2' }); await sleep(2500); return { ...(await oracle(p)), s }; }));
  const clicks = [];
  for (let i = 0; i < 3; i++) clicks.push(await visitor(f, {}, async (p) => { await p.goto(`${base}${CLICK}`, { waitUntil: 'networkidle2' }); await sleep(1000); await p.click('#b'); await sleep(1500); return oracle(p); }));
  f.info('oracle', JSON.stringify({ cls: shifts.map((o) => o.cls), inp: clicks.map((o) => o.inp) }));
  f.check('oracle: CLS ≈ 0.3125 with the banner and 0 without', shifts.every((o) => (o.s ? Math.abs(o.cls - 0.3125) <= 0.02 : o.cls === 0)), JSON.stringify(shifts.map((o) => o.cls)));
  const ws = await waitSessions(c, 7);
  f.check('7 sessions of the run recorded', ws.ss?.length === 7, `${ws.ss?.length}`);
  const env = key.environment;
  const wp = await waitPages(c, (ps) => ps.find((x) => x.url.endsWith(SHIFT))?.views === 4 && ps.find((x) => x.url.endsWith(CLICK))?.views === 3 && ps.find((x) => x.url.endsWith(CLICK))?.inp_p75 != null, { env });
  const pS = wp.pages?.find((x) => x.url === `${base}${SHIFT}`); const pC = wp.pages?.find((x) => x.url === `${base}${CLICK}`);
  const stored = async (list, url, k) => { const out = []; for (const o of list) { const s = (await c.get(`/api/sessions/${o.sessionId}`)).json; out.push(s?.page_views?.find((x) => x.url === url)?.vitals?.[k] ?? null); } return out; };
  const cls = await stored(shifts, `${base}${SHIFT}`, 'cls');
  const inp = await stored(clicks, `${base}${CLICK}`, 'inp_ms');
  f.check('stored CLS = oracle (±0.001), including the zeros', cls.every((v, i) => v != null && Math.abs(v - shifts[i].cls) <= 0.001), JSON.stringify({ stored: cls, oracle: shifts.map((o) => o.cls) }));
  f.check('stored INP ≈ oracle (±24 ms)', inp.every((v, i) => v != null && clicks[i].inp != null && Math.abs(v - clicks[i].inp) <= 24), JSON.stringify({ stored: inp, oracle: clicks.map((o) => o.inp) }));
  const wantCls = pcont(cls.filter((v) => v != null), 0.75); const wantInp = pcont(inp.filter((v) => v != null), 0.75);
  f.check(`API /layout: cls_p75 = ${wantCls}, rating poor`, pS && Math.abs(pS.cls_p75 - wantCls) <= 0.002 && pS.rating === 'poor', JSON.stringify(pS && { cls_p75: pS.cls_p75, rating: pS.rating }));
  f.check(`API /botao: inp_p75 = ${wantInp} (${rate('INP', wantInp)})`, pC && Math.abs(pC.inp_p75 - wantInp) <= 1, JSON.stringify(pC && { inp_p75: pC.inp_p75, rating: pC.rating }));

  const t = await f.desk(`/rum?range=15m&env=${env}`);
  await t.see([SHIFT, CLICK]);
  const rS = await pageRow(t.page, SHIFT); const rC = await pageRow(t.page, CLICK);
  f.ui(`row /layout: CLS ${fmtVital('CLS', pS?.cls_p75)}, rating Poor`, rS && rS[4] === fmtVital('CLS', pS?.cls_p75) && rS[1] === 'Poor', JSON.stringify(rS));
  f.ui(`row /botao: INP ${fmtVital('INP', pC?.inp_p75)}, rating ${RATING_LABEL[pC?.rating]}`, rC && rC[3] === fmtVital('INP', pC?.inp_p75) && rC[1] === RATING_LABEL[pC?.rating], JSON.stringify(rC));
  await t.shot('pages', { selector: '#main table.grid-metrics' }, 'Pages: CLS of the page with the banner and INP of the slow button');
  t.clean();
});
