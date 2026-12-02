import { afterEach, describe, expect, it, vi } from 'vitest';
import { reloadForNewVersion } from './lazyPage.js';

describe('reloadForNewVersion', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('reloads once, then not again within the window (no reload loop)', () => {
    const store = new Map();
    vi.stubGlobal('sessionStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    expect(reloadForNewVersion()).toBe(true);
    expect(reloadForNewVersion()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
