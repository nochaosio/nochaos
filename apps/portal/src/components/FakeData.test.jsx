import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

vi.mock('../api.js', () => ({ api: { fakeData: () => new Promise(() => {}), environments: () => new Promise(() => {}) } }));
vi.mock('./Popover.jsx', () => ({ default: ({ trigger, children }) => <div>{trigger({})}{children}</div> }));

const { default: FakeData, remaining, RATES, DURATIONS, estimate, compact, defaultEnvironment } = await import('./FakeData.jsx');

describe('fake data', () => {
  it('says how long a run has left', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(remaining('2026-12-01T12:42:00Z', now)).toBe('42 min');
    expect(remaining('2026-12-01T15:05:00Z', now)).toBe('3 h 5 min');
    expect(remaining('2026-12-01T14:00:00Z', now)).toBe('2 h');
    expect(remaining('2026-12-01T11:00:00Z', now)).toBe('0 min');
  });

  it('offers the volumes and durations the API accepts', () => {
    expect(RATES.map(([id]) => id)).toEqual(['low', 'medium', 'high']);
    expect(DURATIONS.map(([m]) => m)).toEqual([15, 60, 240, 0]); // 0: until turned off
    expect(RATES.map(([, label]) => label)).toEqual(['Low', 'Medium', 'High']);
  });

  it('shows nothing until the API says fake data is offered', () => {
    expect(renderToString(<FakeData me={{ role: 'owner' }} />)).toBe('');
  });
});

describe('fake data environment', () => {
  it('preselects synthetic, then any environment with room for a key', () => {
    const env = (name, keys = 0) => ({ name, active_keys: keys });
    expect(defaultEnvironment([env('production'), env('synthetic')])).toBe('synthetic');
    expect(defaultEnvironment([env('production'), env('synthetic', 3)])).toBe('production');
    expect(defaultEnvironment([env('production'), env('staging')])).toBe('production');
    expect(defaultEnvironment([env('production', 3)])).toBe('production');
    expect(defaultEnvironment([])).toBe('');
  });
});

describe('fake data estimate', () => {
  it('formats large counts', () => {
    expect(compact(30.4)).toBe('30.4');
    expect(compact(108000)).toBe('108k');
    expect(compact(3737000)).toBe('3.7M');
  });

  it('says per signal a second and the total for the run', () => {
    expect(estimate('low', 60)).toBe('About 9 spans, 1 log, 20 metric points and 0.4 events a second: about 109.4k items in 1 hour.');
    expect(estimate('high', 15)).toContain('893 spans');
    expect(estimate('high', 0)).toMatch(/items in a day\.$/);
    expect(estimate('nope', 15)).toBe('');
  });
});
