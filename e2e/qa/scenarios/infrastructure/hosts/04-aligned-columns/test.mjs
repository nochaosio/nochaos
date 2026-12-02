// Infrastructure > Hosts, scenario 04: each header sits above the values of its column
// (PR #83: fixed-width columns) and Net in / Net out are separate columns.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { heads, measureTable, sendHosts, waitHosts } from '../../_data.mjs';

const a = name('alinha-a'); const b = name('alinha-b-com-um-nome-bem-mais-comprido');
const run = a.replace(/-alinha-a$/, '');
const TOL = 3; // px
await scenario(import.meta.url, {
  title: 'Infrastructure > Hosts: headers aligned with the columns',
  objetivo: 'An inventory table is only readable if each number sits under its header; after PR #83 the columns have a fixed width, CPU/memory/disk have the same width, and network has one column for inbound and another for outbound.',
  pre: ['Account `e2e-tests` with a session', 'Key in the `qa-scn` environment', 'Portal with PR #83 deployed'],
  passos: ['Send 2 hosts (one with a long name, network values of different lengths)', 'Open Infrastructure > Hosts (1440 px) and filter by `<RUN>`', 'For each column, compare the `getBoundingClientRect` of the th with that of the td in the 1st row', 'Compare the edge of the header text with that of the content (left or right depending on the alignment)', 'Repeat in the host detail (Filesystems)'],
  entrada: `- \`qa-s-<RUN>-alinha-a\`: network 14 MB/s inbound and 300 B/s outbound\n- \`qa-s-<RUN>-alinha-b-com-um-nome-bem-mais-comprido\`: network 1000/500 B/s\n- tolerance: ${TOL} px`,
  esperado: ['Headers: Host, Status, CPU, Memory, Disk, Load 1m, Net in, Net out, Last seen', 'Left and right edge of each th = those of the td (within 3 px)', 'Header text aligned with the content (within 3 px)', 'CPU, Memory and Disk with the same width', 'No horizontal page scroll at 1440 px'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  await sendHosts(f, c, key, { [a]: { rx: 14e6, tx: 300 }, [b]: { rx: 1000, tx: 500, cpu: 0.1 } });
  await waitHosts(c, [a, b]);
  const t = await f.desk('/infrastructure/hosts?range=15m');
  await t.type('Filter by host', run);
  await t.see([a, b]);
  const h = await heads(t.page);
  const deployed = h.includes('Net in') && h.includes('Net out');
  f.ui('Net in and Net out are separate columns', deployed, h.join(' | '));
  if (!deployed) f.info('PR #83', 'not deployed yet: the table has the single column "Network in / out"');
  f.ui('headers in the expected order', h.join('|') === 'Host|Status|CPU|Memory|Disk|Load 1m|Net in|Net out|Last seen', h.join(' | '));
  const m = await measureTable(t.page, '#main table');
  for (const col of m || []) {
    f.ui(`column "${col.h}": th and td with the same edges`, col.cellL <= TOL && col.cellR <= TOL, `left ${col.cellL.toFixed(1)} px, right ${col.cellR.toFixed(1)} px`);
    f.ui(`column "${col.h}": header text ${col.align === 'right' ? 'right' : 'left'}-aligned with the value`, col.text <= TOL, `${col.text.toFixed(1)} px`);
  }
  const w = Object.fromEntries((m || []).map((x) => [x.h, x.width]));
  f.ui('CPU, Memory and Disk with the same width', w.CPU && w.CPU === w.Memory && w.Memory === w.Disk, `${w.CPU} / ${w.Memory} / ${w.Disk} px`);
  // Also the 2nd row (host with a long name): the fixed layout must not shift the columns.
  const second = await t.page.evaluate(() => {
    const [r1, r2] = document.querySelectorAll('#main table tbody tr');
    if (!r2) return null;
    return [...r1.children].map((td, i) => Math.abs(td.getBoundingClientRect().left - r2.children[i].getBoundingClientRect().left)).reduce((x, y) => Math.max(x, y), 0);
  });
  f.ui('2nd row (long name) with the same columns as the 1st', second != null && second <= 1, `${second} px`);
  const cut = await t.page.evaluate(() => [...document.querySelectorAll('#main table thead th')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.innerText.trim()));
  f.ui('no header truncated', cut.length === 0, cut.join(', '));
  const ov = await t.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  f.uxc('no horizontal page scroll at 1440 px', ov <= 1, `${ov} px`);
  await t.shot('hosts-colunas', { selector: '#main table' }, 'Columns of the host list');
  await t.clickRow(a);
  await t.see('Mount point');
  const fs = await measureTable(t.page, '#main section:has(th) table');
  for (const col of fs || []) f.ui(`Filesystems "${col.h}": header aligned with the value`, col.cellL <= TOL && col.cellR <= TOL && col.text <= TOL, `cell ${col.cellL.toFixed(1)}/${col.cellR.toFixed(1)} px, text ${col.text.toFixed(1)} px`);
  await t.shot('filesystems-colunas', { text: 'Mount point', container: 'section' }, 'Columns of the filesystems table');
  t.clean();
});
