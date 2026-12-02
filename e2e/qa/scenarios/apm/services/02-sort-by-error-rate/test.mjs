// APM > Services, scenario 02: clicking the "Error rate" header sorts from worst to best
// and clicking again reverses it.
import { scenario } from '../../../lib/scenario.mjs';
import { name, requests, traffic, waitService } from '../../../lib/data.mjs';

const web = name('front'); const bad = name('pagamentos'); const good = name('catalogo');
const firstRow = (t) => t.page.$eval('#main table tbody tr td', (td) => td.innerText.trim()).catch(() => '');
await scenario(import.meta.url, {
  title: 'APM > Services: sort by error rate',
  objetivo: 'The on-call engineer sorts by error rate to find the sick service; the order must follow the numbers sent.',
  pre: ['Account `e2e-tests` signed in', 'Key in the `qa-scn` environment'],
  passos: ['Send `front -> pagamentos` (30 req, 12 with errors) and `front -> catalogo` (30 req, 0 errors)', 'Open APM > Services and filter by `<RUN>`', 'Click the "Error rate" header', 'Check the first row', 'Click again and check the reversed order'],
  entrada: '- `pagamentos`: 30 x `POST /pagar`, 12 with HTTP 500 (40 %)\n- `catalogo`: 30 x `GET /itens`, no errors (0 %)',
  esperado: ['API: pagamentos with error_rate 0.40 and catalogo 0', 'First click: pagamentos in the first row, 40% visible', 'Second click: pagamentos leaves the first row'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await traffic(f, c, key, { caller: web, callee: bad, requests: requests(30, { op: '/pagar', method: 'POST', errors: 12, durMs: 80, startAgoMs: 150000, spreadMs: 1000 }) }, 'pagamentos traffic');
  await traffic(f, c, key, { caller: web, callee: good, requests: requests(30, { op: '/itens', durMs: 20, startAgoMs: 150000, spreadMs: 1000 }) }, 'catalogo traffic');
  const b = await waitService(c, bad, { calls: 30 }); const g = await waitService(c, good, { calls: 30 });
  f.check('API: pagamentos with error rate 0.40', b.done && Math.abs(b.s.error_rate - 0.4) < 0.01, `${b.s?.error_rate}`);
  f.check('API: catalogo with error rate 0', g.done && g.s.error_rate === 0, `${g.s?.error_rate}`);
  const t = await f.desk('/services?range=15m');
  await t.type('Filter services', web.replace(/-front$/, ''));
  await t.see([bad, good]);
  await t.click('Error rate', { within: '#main thead' });
  const a = await firstRow(t);
  f.ui('1st click: pagamentos on top', a.includes(bad), a);
  await t.see('40%', { label: '40% rate on screen' });
  await t.shot('ordem-erro-desc', { selector: '#main table' }, 'Sorted by error rate (worst first)');
  await t.click('Error rate', { within: '#main thead' });
  const z = await firstRow(t);
  f.ui('2nd click: reversed order (pagamentos leaves the top)', !z.includes(bad), z);
  t.clean();
});
