// Omarchy themes as portal design tokens. Each Omarchy palette (generated
// into omarchy-themes.js) becomes the CSS variables the stylesheet uses.
// Status colors keep their meaning whatever the theme: when a palette's
// "red" is really an orange (Van Gogh) or its "green" a blue, a safe
// fallback replaces it, because an APM must never paint errors in green.
//
// Only the default theme is in the main bundle (omarchy-default.js). The
// full list (omarchy-themes.js, ~30 kB) is a separate chunk that
// loadThemes() fetches on demand: a saved non-default theme is repainted
// from storage by public/theme-init.js before React loads, so nothing waits.
import { DEFAULT_THEME, DEFAULT_THEME_DATA } from './omarchy-default.js';

export { DEFAULT_THEME };
export const STORAGE_KEY = 'oop-omarchy-theme';
export const VARS_KEY = 'oop-omarchy-vars';

/**
 * Themes of the portal's own, outside the Omarchy set: a formal look for
 * teams that want a conventional enterprise UI. `style: 'formal'` also
 * switches typography (sans serif text, monospace only for code and
 * numbers), rounded corners and soft shadows (styles.css, [data-style]).
 */
const signals = { red: '#dc2626', bright_red: '#ef4444', yellow: '#d97706', bright_yellow: '#f59e0b', orange: '#ea580c', green: '#16a34a', bright_green: '#22c55e', cyan: '#0891b2', bright_cyan: '#06b6d4', blue: '#2563eb', bright_blue: '#3b82f6', magenta: '#7c3aed', bright_magenta: '#8b5cf6', brown: '#92400e' };
export const FORMAL_THEMES = [
  {
    id: 'formal-light', name: 'Formal light', mode: 'light', style: 'formal',
    colors: { ...signals, background: '#f5f6f8', dark_background: '#ffffff', darker_background: '#eef0f3', lighter_background: '#e3e6eb', selection: '#dbe7fe', muted: '#c9ced6', foreground: '#3d4451', dark_foreground: '#6b7280', light_foreground: '#1b1f24', bright_foreground: '#1b1f24', accent: '#2563eb' },
    border: { colors: ['#2563eb'], angle: 45 },
    site: { 'bg-deep': '#ffffff', bg: '#f5f6f8', surface: '#ffffff', 'surface-2': '#f0f2f5', 'border-subtle': '#e3e6eb', 'border-strong': '#c9ced6', text: '#1b1f24', 'text-secondary': '#3d4451', 'text-muted': '#6b7280', brand: '#2563eb', 'brand-ink': '#ffffff', selection: '#dbe7fe', 'field-dim': '#dbe1ea', 'field-mid': '#a9b8d3', 'field-lit': '#2563eb' },
  },
  {
    id: 'formal-dark', name: 'Formal dark', mode: 'dark', style: 'formal',
    colors: { ...signals, red: '#f05252', yellow: '#f0a020', green: '#2fb67c', blue: '#4f8cff', background: '#14171c', dark_background: '#0f1115', darker_background: '#0b0d10', lighter_background: '#222730', selection: '#24344f', muted: '#3b4350', foreground: '#c3c8d0', dark_foreground: '#8b93a1', light_foreground: '#e6e8eb', bright_foreground: '#e6e8eb', accent: '#2f6fed' },
    border: { colors: ['#2f6fed'], angle: 45 },
    site: { 'bg-deep': '#0f1115', bg: '#14171c', surface: '#1a1e24', 'surface-2': '#222730', 'border-subtle': '#2a303a', 'border-strong': '#3b4350', text: '#e6e8eb', 'text-secondary': '#c3c8d0', 'text-muted': '#8b93a1', brand: '#2f6fed', 'brand-ink': '#ffffff', selection: '#24344f', 'field-dim': '#26324a', 'field-mid': '#3d5a8f', 'field-lit': '#2f6fed' },
  },
];

let themes = [DEFAULT_THEME_DATA, ...FORMAL_THEMES];
const byId = new Map([[DEFAULT_THEME, DEFAULT_THEME_DATA], ...FORMAL_THEMES.map((t) => [t.id, t])]);
let loading = null;

/** The themes known so far: the default alone until loadThemes() resolves. */
export const knownThemes = () => themes;
export const themeById = (id) => byId.get(id) || byId.get(DEFAULT_THEME);
export const isTheme = (id) => byId.has(id);

/** Registers a full theme list (in its order); the default stays available. */
export function registerThemes(list) {
  if (!Array.isArray(list) || list.length === 0) return themes;
  const base = list.filter((t) => !FORMAL_THEMES.some((f) => f.id === t.id));
  themes = [...FORMAL_THEMES, ...(base.some((t) => t.id === DEFAULT_THEME) ? base : [DEFAULT_THEME_DATA, ...base])];
  byId.clear();
  for (const t of themes) byId.set(t.id, t);
  return themes;
}

/** Loads every Omarchy theme once; resolves to the list (the default alone if the chunk fails). */
export function loadThemes(importer = () => import('./omarchy-themes.js')) {
  if (!loading) {
    loading = Promise.resolve()
      .then(importer)
      .then((m) => registerThemes(m.OMARCHY_THEMES))
      .catch(() => {
        // A failed chunk (a deploy mid-session) is retried by the next call.
        loading = null;
        return themes;
      });
  }
  return loading;
}

export function parseHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const toHex = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** Mix of a and b, `t` of the way from a to b. */
export function mix(a, b, t) {
  const x = parseHex(a);
  const y = parseHex(b);
  if (!x || !y) return a;
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}

export function alpha(hex, a) {
  const c = parseHex(hex);
  return c ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})` : hex;
}

/** WCAG relative luminance. */
export function luminance(hex) {
  const c = parseHex(hex);
  if (!c) return 0;
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** [hue 0-360, saturation 0-1, lightness 0-1]. */
export function hsl(hex) {
  const c = parseHex(hex);
  if (!c) return [0, 0, 0];
  const [r, g, b] = c.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}

const inHue = (h, [from, to]) => (from <= to ? h >= from && h <= to : h >= from || h <= to);

/** Euclidean RGB distance (0..441). */
export function distance(a, b) {
  const x = parseHex(a);
  const y = parseHex(b);
  if (!x || !y) return Infinity;
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/**
 * First candidate that reads as the wanted hue band (and is saturated enough
 * to be a signal color), otherwise the fallback.
 */
export function pickSignal(candidates, band, fallback, avoid = []) {
  for (const c of candidates) {
    if (!parseHex(c)) continue;
    const [h, s, l] = hsl(c);
    // A signal that looks like body text or another signal carries no meaning.
    if (avoid.some((a) => distance(a, c) < 60)) continue;
    if (inHue(h, band) && s >= 0.35 && l >= 0.25 && l <= 0.85) return c;
  }
  return fallback;
}

const SERIES_FALLBACK = ['#4c8dff', '#a371f7', '#2fb6a8', '#e5a50a', '#8bc34a', '#f0743e', '#56c2e6', '#e85d9c', '#c9a227', '#7e9cd8'];

/** Chart series colors: the palette's, minus near-duplicates and background-like ones. */
export function seriesColors(candidates, bg, lift = '#ffffff') {
  const out = [];
  for (const raw of [...candidates, ...SERIES_FALLBACK]) {
    if (out.length === 8) break;
    if (!parseHex(raw)) continue;
    const c = ensureContrast(raw, bg, 2, lift);
    if (out.some((o) => distance(o, c) < 60)) continue;
    out.push(c);
  }
  // Pathological palettes: top up with fallbacks spread apart by index.
  for (let i = 0; out.length < 8; i++) out.push(SERIES_FALLBACK[i % SERIES_FALLBACK.length]);
  return out;
}

/** Moves `fg` toward `toward` until it reaches `min` contrast on `bg`. */
export function ensureContrast(fg, bg, min, toward) {
  let c = fg;
  for (let i = 1; i <= 10 && contrast(c, bg) < min; i++) c = mix(fg, toward, i / 10);
  return c;
}

/**
 * The omarchy.org design tokens of a theme: taken from the site when the
 * generator found them, otherwise derived from the palette the same way.
 */
export function siteTokens(theme) {
  const c = theme.colors;
  const dark = theme.mode !== 'light';
  const bg = c.background;
  const lift = dark ? '#ffffff' : '#000000';
  const derived = {
    'bg-deep': c.dark_background || mix(bg, dark ? '#000000' : '#ffffff', 0.25),
    bg,
    surface: mix(bg, c.lighter_background || mix(bg, lift, 0.08), 0.5),
    'surface-2': c.lighter_background || mix(bg, lift, 0.08),
    'border-subtle': c.lighter_background || mix(bg, lift, 0.1),
    'border-strong': c.muted || mix(bg, lift, 0.3),
    text: c.bright_foreground || c.foreground,
    'text-secondary': c.foreground,
    'text-muted': c.dark_foreground || mix(c.foreground, bg, 0.35),
    brand: c.accent,
    'brand-ink': contrast(c.accent, '#0c0e10') >= contrast(c.accent, '#ffffff') ? '#0c0e10' : '#ffffff',
    selection: c.selection || mix(bg, c.accent, 0.2),
    'field-dim': mix(bg, c.accent, 0.25),
    'field-mid': mix(bg, c.accent, 0.55),
    'field-lit': c.accent,
  };
  return { ...derived, ...(theme.site || {}) };
}

/** CSS custom properties for a theme. */
export function themeVars(theme) {
  const c = theme.colors;
  const t = siteTokens(theme);
  const dark = theme.mode !== 'light';
  const lift = dark ? '#ffffff' : '#000000';
  const surface = t.surface;
  const fg = t.text;
  const text2 = ensureContrast(t['text-secondary'], surface, 4.5, lift);
  const text3 = ensureContrast(t['text-muted'], surface, 3, lift);
  const accent = t.brand;
  const error = ensureContrast(pickSignal([c.red, c.bright_red], [335, 22], '#e5484d', [fg, accent]), surface, 3, lift);
  const warn = ensureContrast(pickSignal([c.yellow, c.bright_yellow, c.orange], [25, 62], '#e5a50a', [fg, error]), surface, 3, lift);
  const ok = ensureContrast(pickSignal([c.green, c.bright_green], [75, 170], '#2fb67c', [fg, warn, error]), surface, 3, lift);
  const info = ensureContrast(pickSignal([c.blue, c.bright_blue, c.cyan], [180, 250], '#4c8dff', [fg, ok]), surface, 3, lift);
  const series = seriesColors([c.blue, c.magenta, c.cyan, c.yellow, c.green, c.orange, c.bright_blue, c.bright_magenta], surface, lift);
  return {
    '--desk': t.bg,
    '--bar': t['bg-deep'],
    '--bg': t.bg,
    '--surface': surface,
    '--surface-2': t['surface-2'],
    '--surface-3': t.selection,
    '--border': t['border-subtle'],
    '--border-strong': t['border-strong'],
    '--text': fg,
    '--text-2': text2,
    '--text-3': text3,
    '--brand': accent,
    '--brand-hover': mix(accent, lift, 0.15),
    '--brand-soft': alpha(accent, dark ? 0.12 : 0.1),
    '--on-brand': t['brand-ink'],
    '--focus': alpha(accent, 0.5),
    '--ok': ok,
    '--ok-soft': alpha(ok, 0.14),
    '--warn': warn,
    '--warn-soft': alpha(warn, 0.14),
    '--error': error,
    '--error-soft': alpha(error, 0.14),
    '--info': info,
    '--info-soft': alpha(info, 0.14),
    '--selection': t.selection,
    '--field-dim': t['field-dim'],
    '--field-mid': t['field-mid'],
    '--field-lit': t['field-lit'],
    '--elevation': `0 0 0 1px ${dark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.07)'}`,
    '--elevation-hover': `0 0 0 1px ${dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.14)'}`,
    ...Object.fromEntries(series.map((s, i) => [`--c${i + 1}`, s])),
  };
}

/** Theme to use: ?theme= wins (shareable links, screenshots), then the saved one. */
export function resolveTheme(search, saved) {
  const fromUrl = new URLSearchParams(search || '').get('theme');
  if (isTheme(fromUrl)) return fromUrl;
  return isTheme(saved) ? saved : DEFAULT_THEME;
}

/**
 * Applies a theme to the document and remembers it, plus its variables so
 * public/theme-init.js can paint the right colors before React loads.
 */
export function applyTheme(id, root = document.documentElement, storage = globalThis.localStorage) {
  const theme = themeById(id);
  const vars = themeVars(theme);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = theme.mode === 'light' ? 'light' : 'dark';
  root.dataset.omarchy = theme.id;
  root.dataset.style = theme.style || 'omarchy';
  try {
    storage?.setItem(STORAGE_KEY, theme.id);
    storage?.setItem(VARS_KEY, JSON.stringify({ mode: root.dataset.theme, style: root.dataset.style, vars }));
  } catch {
    /* storage unavailable: the theme still applies for this page */
  }
  return theme;
}
