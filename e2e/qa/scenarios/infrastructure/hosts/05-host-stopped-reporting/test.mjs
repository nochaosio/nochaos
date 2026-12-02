// Infrastructure > Hosts, scenario 05: a host whose last point is more than 3 min old
// shows as "Not reporting", at the top of the list, and leaves the count of reporting hosts.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { kpi, rowCells, sendHosts, waitHosts } from '../../_data.mjs';

const vivo = name('vivo'); const morto = name('parado');
const run = vivo.replace(/-vivo$/, '');
await scenario(import.meta.url, {
  title: 'Infrastructure > Hosts: host that stopped reporting',
  objetivo: 'A server that went down has to stand out: the product marks it "Not reporting" when the last point is older than 3 min (telemetry_infra.go), puts the host at the top and removes it from "Hosts reporting", like the Datadog "no data".',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment'],
  passos: ['Send host `vivo` with points up to now', 'Send host `parado` with its newest point 4 min ago (4 points from 4 to 5.5 min)', 'Check `up` in the API', 'Open Infrastructure > Hosts and filter by `<RUN>`', 'Read status, order, "Last seen" and the KPI'],
  entrada: '- `qa-s-<RUN>-vivo`: CPU 0.30, last point 1 s ago\n- `qa-s-<RUN>-parado`: CPU 0.50, last point 240 s ago',
  esperado: ['API: vivo up=true, parado up=false', 'parado with the "Not reporting" badge and in the first row', '"Last seen" of parado = "4 min ago" (or 5, depending on pipeline time)', 'KPI "Hosts reporting" = 1 / 2'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendHosts(f, c, key, { [vivo]: { cpu: 0.3 }, [morto]: { cpu: 0.5, ago: 240000 } });
  await waitHosts(c, [vivo]);
  const r = await until(async () => {
    const x = (await c.get('/api/infra/hosts?range=15m')).json || [];
    const m = x.find((h) => h.host === morto);
    return { done: !!m, m };
  }, { timeout: 120000, every: 5000 });
  const m = r.m || {};
  const age = m.last_seen ? Math.round(Date.now() / 1000 - m.last_seen) : null;
  f.check('API: stopped host listed with up=false', m.host === morto && m.up === false, `up=${m.up}, last point ${age} s ago`);
  f.check('API: last_seen of parado ~240 s ago', age >= 230 && age < 420, `${age} s`);
  const t = await f.desk('/infrastructure/hosts?range=15m');
  await t.type('Filter by host', run);
  await t.see([vivo, morto, 'Not reporting']);
  const row = await rowCells(t.page, morto);
  f.ui('parado: "Not reporting" badge', row?.[1] === 'Not reporting', row?.[1]);
  f.ui('parado: "Last seen" in minutes', /^[4-6] min ago$/.test(row?.at(-1) || ''), row?.at(-1));
  const vrow = await rowCells(t.page, vivo);
  f.ui('vivo: Healthy, seen "just now"', vrow?.[1] === 'Healthy' && vrow?.at(-1) === 'just now', `${vrow?.[1]} / ${vrow?.at(-1)}`);
  const first = await t.page.$eval('#main table tbody tr td b', (x) => x.innerText.trim()).catch(() => '');
  f.ui('parado in the first row (not reporting first)', first === morto, first);
  const k = await kpi(t.page, 'Hosts reporting');
  f.ui('KPI "Hosts reporting" = 1 / 2', k === '1 / 2', k);
  const kc = await kpi(t.page, 'Average CPU');
  f.ui('KPI "Average CPU" counts only the reporting host (30%)', kc === '30%', kc);
  await t.shot('not-reporting', { selector: '#main table' }, 'Stopped host at the top as Not reporting');
  t.clean();
});
