import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

let answer;
vi.mock('../api.js', () => ({ api: { boot: () => answer() } }));

const { default: Starting, bootState } = await import('./Starting.jsx');

describe('startup screen', () => {
  it('is ready at once in an edition without it (404)', async () => {
    answer = () => Promise.reject(Object.assign(new Error('not found'), { status: 404 }));
    expect(await bootState()).toEqual({ ready: true, components: [] });
  });

  it('says the API is starting while it does not answer', async () => {
    answer = () => Promise.reject(Object.assign(new Error('HTTP 503'), { status: 503 }));
    const s = await bootState();
    expect(s.ready).toBe(false);
    expect(s.components).toEqual([{ component: 'api', status: 'starting' }]);
    const html = renderToString(<Starting initial={s} onReady={() => {}} />);
    expect(html).toContain('nochaos is starting');
    expect(html).toContain('0 of 9 ready');
    expect(html).not.toContain('Continue without waiting');
  });

  it('lists each component and lets people continue once the core is up', async () => {
    answer = () => Promise.resolve({ ready: false, components: [
      { component: 'database', status: 'ok' }, { component: 'cache', status: 'ok' },
      { component: 'metrics', status: 'starting' }, { component: 'events', status: 'disabled' },
    ] });
    const s = await bootState();
    const html = renderToString(<Starting initial={s} onReady={() => {}} />);
    expect(html).toContain('VictoriaMetrics');
    expect(html).not.toContain('ClickHouse'); // not installed
    expect(html).toContain('3 of 8 ready');
    expect(html).toContain('Continue without waiting');
  });
});
