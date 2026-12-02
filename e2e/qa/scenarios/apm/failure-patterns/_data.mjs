// APM > Failure patterns data: retry storm (from qa/features/apm/_send.mjs) and the wait for its detection.
import { until } from '../../lib/data.mjs';
export { retryStorm } from '../../../features/apm/_send.mjs';

export async function waitPattern(c, web, api, kind = 'retry_storm', { timeout = 420000 } = {}) {
  return until(async () => {
    const r = await c.get('/api/failure-patterns?range=1h');
    const p = (r.json?.patterns || []).find((x) => x.callee === api && x.caller === web && x.kind === kind);
    return { done: !!p, p };
  }, { timeout, every: 10000 });
}
