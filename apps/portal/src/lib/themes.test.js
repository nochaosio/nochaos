import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME, FORMAL_THEMES, applyTheme, contrast, distance, hsl, isTheme, knownThemes, loadThemes, mix, parseHex, pickSignal, resolveTheme, siteTokens, themeById, themeVars,
} from './themes.js';
import { DEFAULT_THEME_DATA } from './omarchy-default.js';
import { DEFAULT_THEME as FULL_DEFAULT, OMARCHY_THEMES } from './omarchy-themes.js';

// Runs first: the module starts with the default theme only.
describe('lazy theme list', () => {
  it('knows only the default and the formal themes before loading, and resolves the rest to the default', () => {
    expect(knownThemes().map((t) => t.id)).toEqual([DEFAULT_THEME, 'formal-light', 'formal-dark']);
    expect(isTheme('nord')).toBe(false);
    expect(themeById('nord').id).toBe(DEFAULT_THEME);
    expect(resolveTheme('?theme=nord', 'gruvbox')).toBe(DEFAULT_THEME);
  });

  it('ships the same default theme in the main chunk as in the full list', () => {
    expect(FULL_DEFAULT).toBe(DEFAULT_THEME);
    expect(DEFAULT_THEME_DATA).toEqual(OMARCHY_THEMES[0]);
  });

  it('survives a failed chunk and retries on the next call', async () => {
    const list = await loadThemes(() => Promise.reject(new Error('chunk 404')));
    expect(list.map((t) => t.id)).toEqual([DEFAULT_THEME, 'formal-light', 'formal-dark']);
    let calls = 0;
    const importer = async () => { calls += 1; return { OMARCHY_THEMES }; };
    const [a, b] = await Promise.all([loadThemes(importer), loadThemes(importer)]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
    expect(a.map((t) => t.id)).toEqual([...FORMAL_THEMES.map((t) => t.id), ...OMARCHY_THEMES.map((t) => t.id)]);
    expect(isTheme('nord')).toBe(true);
    expect(knownThemes()).toBe(a);
  });
});

describe('formal themes', () => {
  it('mark the document with their style and keep readable signals', () => {
    const store = new Map();
    const storage = { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) ?? null };
    for (const t of FORMAL_THEMES) {
      const root = { style: { setProperty: () => {} }, dataset: {} };
      applyTheme(t.id, root, storage);
      expect(root.dataset.style).toBe('formal');
      expect(JSON.parse(store.get('oop-omarchy-vars')).style).toBe('formal');
      const v = themeVars(t);
      for (const k of ['--error', '--warn', '--ok', '--info', '--text-2']) expect(contrast(v[k], v['--surface'])).toBeGreaterThanOrEqual(3);
      expect(contrast(v['--on-brand'], v['--brand'])).toBeGreaterThanOrEqual(4.5);
    }
    const root = { style: { setProperty: () => {} }, dataset: {} };
    applyTheme(DEFAULT_THEME, root, storage);
    expect(root.dataset.style).toBe('omarchy');
  });
});

describe('color math', () => {
  it('parses, mixes and measures', () => {
    expect(parseHex('#ff0000')).toEqual([255, 0, 0]);
    expect(parseHex('nope')).toBeNull();
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(Math.round(hsl('#ff0000')[0])).toBe(0);
    expect(Math.round(hsl('#00ff00')[0])).toBe(120);
  });

  it('picks a signal color in the hue band or falls back', () => {
    expect(pickSignal(['#d9822b', '#e5484d'], [335, 22], '#fff000')).toBe('#e5484d');
    expect(pickSignal(['#7fb3d5'], [75, 170], '#2fb67c')).toBe('#2fb67c');
    expect(pickSignal(['#888888'], [335, 22], '#e5484d')).toBe('#e5484d');
  });

  it('takes omarchy.org tokens when present and derives them otherwise', () => {
    const kanagawa = themeById('kanagawa');
    expect(siteTokens(kanagawa).brand).toBe(kanagawa.site.brand);
    const custom = { mode: 'dark', colors: { background: '#101010', foreground: '#dddddd', accent: '#ff8800', red: '#e5484d', green: '#2fb67c', yellow: '#e5a50a', blue: '#4c8dff' } };
    const t = siteTokens(custom);
    expect(t.bg).toBe('#101010');
    expect(t.brand).toBe('#ff8800');
    expect(t['brand-ink']).toBe('#0c0e10');
  });
});

describe('Omarchy themes', () => {
  it('has the default theme first and unique ids', () => {
    expect(OMARCHY_THEMES[0].id).toBe(DEFAULT_THEME);
    const ids = OMARCHY_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // The invariants every theme must hold to be usable in an APM.
  it.each(OMARCHY_THEMES.map((t) => [t.id, t]))('%s keeps text readable and status colors meaningful', (_, t) => {
    const v = themeVars(t);
    expect(contrast(v['--text'], v['--surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v['--text-2'], v['--surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v['--text-3'], v['--surface'])).toBeGreaterThanOrEqual(2.9);
    for (const k of ['--ok', '--warn', '--error']) expect(contrast(v[k], v['--surface'])).toBeGreaterThanOrEqual(2.9);
    const [eh] = hsl(v['--error']);
    const [oh] = hsl(v['--ok']);
    expect(eh >= 320 || eh <= 30).toBe(true);
    expect(oh >= 60 && oh <= 180).toBe(true);
    // Signals differ from body text and from each other.
    for (const k of ['--ok', '--warn', '--error']) expect(distance(v[k], v['--text'])).toBeGreaterThanOrEqual(40);
    // The brand works as a button: its ink is readable on it.
    expect(contrast(v['--on-brand'], v['--brand'])).toBeGreaterThanOrEqual(3);
    expect(distance(v['--ok'], v['--error'])).toBeGreaterThanOrEqual(60);
    expect(distance(v['--warn'], v['--error'])).toBeGreaterThanOrEqual(40);
    // Eight distinct chart series.
    const series = Array.from({ length: 8 }, (_, i) => v[`--c${i + 1}`]);
    expect(new Set(series).size).toBe(8);
  });

  it('resolves from the URL, then storage, then the default', () => {
    expect(resolveTheme('?theme=nord', 'gruvbox')).toBe('nord');
    expect(resolveTheme('?theme=bogus', 'gruvbox')).toBe('gruvbox');
    expect(resolveTheme('', 'bogus')).toBe(DEFAULT_THEME);
    expect(themeById('bogus').id).toBe(DEFAULT_THEME);
  });

  it('applies variables and survives blocked storage', () => {
    const props = {};
    const root = { style: { setProperty: (k, v) => { props[k] = v; } }, dataset: {} };
    const blocked = { setItem: () => { throw new Error('denied'); } };
    const t = applyTheme('catppuccin-latte', root, blocked);
    expect(t.id).toBe('catppuccin-latte');
    expect(root.dataset.theme).toBe('light');
    expect(props['--bg']).toBe(t.site.bg);
    expect(props['--brand']).toBe(t.site.brand);
  });
});
