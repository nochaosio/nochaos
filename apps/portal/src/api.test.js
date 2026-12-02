import { describe, expect, it } from 'vitest';
import { isHeavy } from './api.js';

describe('isHeavy', () => {
  it('matches the concurrency-limited queries only', () => {
    expect(isHeavy('/api/query/metrics?query=up')).toBe(true);
    expect(isHeavy('/api/query/logs?query=*')).toBe(true);
    expect(isHeavy('/api/query/metrics/labels?label=__name__')).toBe(false);
    expect(isHeavy('/api/traces/search?service=a')).toBe(true);
    expect(isHeavy('/api/events/sql')).toBe(true);
    expect(isHeavy('/api/red/services/checkout/logs?range=1h')).toBe(true);
    expect(isHeavy('/api/red/services')).toBe(false);
    expect(isHeavy('/api/me')).toBe(false);
  });
});
