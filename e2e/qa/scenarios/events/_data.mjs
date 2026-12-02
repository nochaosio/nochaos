// Events helpers: the 21 known events (qa/features/events/_data.mjs) and the wait for the facets.
import { until } from '../../../lib/oop.mjs';
export { sendEvents, rows } from '../../features/events/_data.mjs';

/** Waits for the run's 21 events in the facets. */
export async function waitEvents(f, c, run) {
  const r = await until(async () => { const x = await c.get(`/api/events/facets?range=15m&q=${encodeURIComponent(run)}`); return { done: Number(x.json?.total) >= 21, x }; }, { timeout: 180000 });
  f.check('API: 21 events in the facets', Number(r.x?.json?.total) === 21, r.x?.json?.total);
  return r.x?.json || {};
}
