// 21 known events (same design as suites/events).
import { ingest, ndjson } from '../../../lib/oop.mjs';
export function rows(run) {
  const t = (x) => `qa.${run}.${x}`;
  return { t, list: [
    ...Array.from({ length: 10 }, (_, i) => ({ event_type: t('checkout.completed'), run, amount: 10 * (i + 1), items: i % 3 + 1, status: 'success', source: i < 6 ? 'web' : 'mobile', customer: { country: i < 4 ? 'BR' : 'US', tier: 'gold' } })),
    ...Array.from({ length: 6 }, (_, i) => ({ event_type: t('user.signup'), run, plan: i < 2 ? 'pro' : 'free', source: 'web', title: `signup ${i}` })),
    ...Array.from({ length: 4 }, (_, i) => ({ event_type: t('payment.failed'), run, status: 'error', source: 'mobile', message: `card declined ${i}`, amount: 99.9 })),
    { event_type: t('deploy.finished'), run, level: 'WARNING', service: 'billing', message: 'deploy took 9 minutes' },
  ] };
}
export async function sendEvents(f, c, key, run) {
  const r = rows(run);
  const res = await ingest(c, key, 'events', ndjson(r.list));
  f.check('21 NDJSON events accepted (HTTP 200)', res.status === 200, `HTTP ${res.status} ${res.text.slice(0, 100)}`);
  return r;
}
