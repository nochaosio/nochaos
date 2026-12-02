// Synthetics > Probes, scenario 05: filter the list by text (name, target, label) and by
// prober; the title says how many out of how many.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { apiProbe, OK_URL } from '../../_data.mjs';

const web = name('web'); const dns = name('dns'); const ping = name('ping');
const run = web.replace(/-web$/, '');
const rows = (t) => t.page.$$eval('#main tbody tr', (xs) => xs.map((x) => x.querySelector('.strong')?.textContent.trim()).filter(Boolean)).catch(() => []);
await scenario(import.meta.url, {
  title: 'Synthetics > Probes: filter the list of probes',
  objetivo: 'With dozens of probes, the user finds the team\'s probes by label, by name or by type (HTTP, DNS, ping); the title says how many out of how many are visible.',
  pre: ['Account `e2e-tests` with a session', 'Synthetics module turned on', '3 probes created through the API'],
  passos: ['Open Synthetics > Probes', 'Type `<RUN>` in the filter', 'Choose "DNS" in Prober', 'Go back to "Any prober" and type `team=<RUN>-web`', 'Type part of the target `1.1.1.1`'],
  entrada: `- \`web\`: HTTP \`${OK_URL}\`, labels team=<RUN>-web\n- \`dns\`: DNS \`nochaos.io\` (dns_a)\n- \`ping\`: ICMP \`1.1.1.1\` (icmp)`,
  esperado: ['`<RUN>`: the 3 rows, title "3 of N probes" (or "3 probes")', 'DNS: only dns', '`team=<RUN>-web`: only web', '`1.1.1.1`: only ping'],
}, async (f) => {
  const c = await f.signIn();
  if ((await c.get('/api/me')).json?.modules?.synthetics !== true) { f.block('synthetics module turned off for the account'); return; }
  await apiProbe(f, c, { name: web, target: OK_URL, labels: { team: `${run}-web` } });
  await apiProbe(f, c, { name: dns, target: 'nochaos.io', module: 'dns_a' });
  await apiProbe(f, c, { name: ping, target: '1.1.1.1', module: 'icmp' });
  const t = await f.desk('/probes');
  await t.type('Name, target or label', run);
  let r = await rows(t);
  f.ui('`<RUN>`: the 3 rows', r.length === 3 && [web, dns, ping].every((x) => r.includes(x)), r.join(', '));
  const title = await t.page.$eval('#main section h2', (x) => x.textContent).catch(() => '');
  f.ui('title says how many out of how many', /^3 (of \d+ )?probes/.test(title), title.slice(0, 80));
  await t.select('Prober', 'DNS');
  r = await rows(t);
  f.ui('Prober DNS: only dns', r.join() === dns, r.join(', '));
  await t.shot('filtro-dns', { selector: '#main section:has(table)' }, 'Filter by the DNS prober');
  await t.select('Prober', 'Any prober');
  await t.type('Name, target or label', `team=${run}-web`);
  r = await rows(t);
  f.ui('label `team=<RUN>-web`: only web', r.join() === web, r.join(', '));
  await t.type('Name, target or label', '1.1.1.1');
  r = await rows(t);
  f.ui('target `1.1.1.1`: ping shows up, the others do not', r.includes(ping) && !r.includes(web) && !r.includes(dns), r.join(', '));
  t.clean();
});
