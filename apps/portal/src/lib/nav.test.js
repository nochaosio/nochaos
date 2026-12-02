import { describe, expect, it } from 'vitest';
import { NAV, SETTINGS_NAV, WORKSPACES, activeSection, flattenNav, mergeNav, isActive, isSettingsPath, pathLabel } from './nav.js';
import { readPref, writePref } from './prefs.js';
import { rank, score } from './search.js';

describe('nav', () => {
  it('matches the current page and its children only', () => {
    expect(isActive('/', '/')).toBe(true);
    expect(isActive('/', '/services')).toBe(false);
    expect(isActive('/services', '/services/checkout')).toBe(true);
    expect(isActive('/services', '/service-map')).toBe(false);
  });

  it('finds the section of the current page', () => {
    expect(activeSection(NAV, '/services/checkout')).toBe('apm');
    expect(activeSection(NAV, '/infrastructure/hosts/db-01')).toBe('infrastructure');
    expect(activeSection(NAV, '/')).toBe('home');
    expect(activeSection(NAV, '/api-keys')).toBeNull();
  });

  it('groups pages by what people come for', () => {
    expect(activeSection(NAV, '/alerts/42')).toBe('respond');
    expect(activeSection(NAV, '/incidents')).toBe('respond');
    expect(activeSection(NAV, '/logs')).toBe('explore');
    expect(activeSection(NAV, '/metrics')).toBe('explore');
    expect(activeSection(NAV, '/events')).toBe('explore');
    expect(activeSection(NAV, '/flow')).toBe('explore');
    // Every section has a title and a workspace entry, and fits the g 1-9 keys.
    expect(NAV.length).toBeLessThanOrEqual(9);
    for (const [id, title] of NAV) {
      expect(title).toBeTruthy();
      expect(WORKSPACES[id]?.short).toBeTruthy();
    }
  });

  it('tells settings pages apart', () => {
    expect(isSettingsPath('/api-keys')).toBe(true);
    expect(isSettingsPath('/security')).toBe(true);
    expect(isSettingsPath('/services')).toBe(false);
  });

  it('flattens every page and honours the filter', () => {
    const all = flattenNav();
    const total = NAV.reduce((n, s) => n + s[2].length, 0) + SETTINGS_NAV.reduce((n, s) => n + s[1].length, 0);
    expect(all).toHaveLength(total);
    expect(all.find((p) => p.path === '/api-keys').section).toBe('Settings');
    expect(all.find((p) => p.path === '/').section).toBe('Home');
    expect(flattenNav((p) => !p.startsWith('/logs')).some((p) => p.path === '/logs')).toBe(false);
  });

  it('has unique paths', () => {
    const paths = flattenNav().map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('search', () => {
  it('prefers exact, prefix, word and substring matches in that order', () => {
    expect(score('Traces', 'traces')).toBeGreaterThan(score('Traces explorer', 'traces'));
    expect(score('Service map', 'serv')).toBeGreaterThan(score('Log patterns', 'pat'));
    expect(score('Log patterns', 'pat')).toBeGreaterThan(score('repattern', 'pat'));
  });

  it('matches words in any order and loose subsequences', () => {
    expect(score('Service map', 'map serv')).toBeGreaterThan(0);
    expect(score('checkout', 'chk')).toBeGreaterThan(0);
    expect(score('checkout', 'xyz')).toBe(-1);
  });

  it('ranks, keeps ties stable and limits', () => {
    const items = [{ label: 'Log explorer' }, { label: 'Log patterns' }, { label: 'Services' }, { label: 'API keys', keywords: 'tokens ingest' }];
    expect(rank(items, 'log').map((i) => i.label)).toEqual(['Log explorer', 'Log patterns']);
    expect(rank(items, 'token').map((i) => i.label)).toEqual(['API keys']);
    expect(rank(items, '')).toHaveLength(4);
    expect(rank(items, '', 2)).toHaveLength(2);
    expect(rank(items, 'zzz')).toEqual([]);
  });

  it('survives odd input', () => {
    expect(score(null, 'a')).toBe(-1);
    expect(score('abc', undefined)).toBe(0);
    expect(rank([{ label: 'a.b' }], '.')).toHaveLength(1);
  });
});

describe('prefs', () => {
  const mem = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
  };

  it('round-trips values and falls back on type mismatch', () => {
    const s = mem();
    writePref('nav', true, s);
    expect(readPref('nav', false, s)).toBe(true);
    writePref('nav', 'x', s);
    expect(readPref('nav', false, s)).toBe(false);
    expect(readPref('missing', 3, s)).toBe(3);
  });

  it('never throws when storage is blocked or corrupt', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readPref('nav', false, blocked)).toBe(false);
    expect(() => writePref('nav', true, blocked)).not.toThrow();
    const corrupt = { getItem: () => '{not json', setItem: () => {} };
    expect(readPref('nav', false, corrupt)).toBe(false);
  });
});

describe('workspaces and path labels', () => {
  it('has a workspace for every section', () => {
    for (const [id] of NAV) expect(WORKSPACES[id]).toBeDefined();
  });

  it('turns page names into path segments and leaves ids alone', () => {
    expect(pathLabel('Service map')).toBe('service-map');
    expect(pathLabel('Logs & traces')).toBe('logs-and-traces');
    expect(pathLabel('APM')).toBe('apm');
    expect(pathLabel('checkout')).toBe('checkout');
    expect(pathLabel('1.757.0 → 1.758.0')).toBe('1.757.0 → 1.758.0');
    expect(pathLabel(null)).toBe('');
  });
});

describe('mergeNav (extension entries)', () => {
  it('appends items to a known section and adds new ones at the end, without touching the base', () => {
    const base = [['Organization', [['/setup', 'Get started', 'setup']]], ['Data', [['/privacy', 'Data privacy', 'privacy']]]];
    const out = mergeNav(base, [['Organization', [['/extra', 'Extra', 'x']]], ['More', [['/more', 'More', 'y']]], ['bad']]);
    expect(out.map(([g]) => g)).toEqual(['Organization', 'Data', 'More']);
    expect(out[0][1].map(([p]) => p)).toEqual(['/setup', '/extra']);
    expect(base[0][1]).toHaveLength(1);
  });

  it('adds nothing in the community build', () => {
    expect(SETTINGS_NAV.map(([g]) => g)).toEqual(['Organization', 'Data', 'Preferences']);
  });
});
