import { describe, expect, it } from 'vitest';
import { serviceDashboard } from './dashboards.js';

describe('serviceDashboard', () => {
  it('scopes the RED dashboard to a service and environment', () => {
    const u = new URL(serviceDashboard({ service: 'checkout', env: 'production', range: '6h' }), 'http://x');
    expect(u.pathname).toBe('/grafana/d/oop-red/');
    expect(u.searchParams.get('var-service')).toBe('checkout');
    expect(u.searchParams.get('var-env')).toBe('production');
    expect(u.searchParams.get('from')).toBe('now-6h');
  });

  it('falls back to all environments and a safe range, and encodes names', () => {
    const u = new URL(serviceDashboard({ service: 'a&b c', range: 'bogus' }), 'http://x');
    expect(u.searchParams.get('var-env')).toBe('$__all');
    expect(u.searchParams.get('from')).toBe('now-1h');
    expect(u.searchParams.get('var-service')).toBe('a&b c');
  });
});
