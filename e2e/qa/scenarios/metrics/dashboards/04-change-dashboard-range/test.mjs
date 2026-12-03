// Metrics > Dashboards, scenario 04: the portal range picker changes the dashboard range and keeps the service.
import { scenario } from '../../../lib/scenario.mjs';
import { frameSrc, showGrafana } from '../../_data.mjs';

await scenario(import.meta.url, {
  title: 'Metrics > Dashboards: change the dashboard range',
  objetivo: 'With the RED dashboard open for a service, changing the range in the portal reloads the dashboard with the new range without losing the service filter.',
  pre: ['Account `e2e-tests` with a session', 'Desktop 1440 px'],
  passos: ['Open `/dashboards?d=oop-red&service=qa-s-<RUN>-x&range=15m`', 'Switch the view to Grafana (Native / Grafana)', 'Open "Past 15 minutes" and pick "Past 6 hours"', 'Check the URL and the iframe'],
  entrada: '- service `qa-s-<RUN>-x` (the filter is URL-only)',
  esperado: ['URL `range=6h` with `service=` kept', 'iframe `from=now-6h` with `var-service` kept'],
}, async (f) => {
  await f.signIn();
  const svc = `qa-s-${process.env.RUN_ID || 'x'}-x`;
  const t = await f.desk(`/dashboards?d=oop-red&service=${svc}&range=15m`);
  await t.see('RED by service');
  await showGrafana(t);
  await t.click('Past 15 minutes', { within: '#main', label: 'open the range picker' });
  await t.click('Past 6 hours', { label: 'pick "Past 6 hours"' });
  t.expectUrl(/range=6h/);
  t.expectUrl(new RegExp(`service=${svc}`), 'URL keeps the service');
  const src = await frameSrc(t.page);
  f.ui('iframe with now-6h and the same var-service', src.includes('from=now-6h') && src.includes(`var-service=${svc}`), src.slice(0, 200));
  await t.shot('red-6h', { selector: '#main iframe', maxHeight: 600 }, 'RED dashboard over 6 hours');
  t.clean();
});
