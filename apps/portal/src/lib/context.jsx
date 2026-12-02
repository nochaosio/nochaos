import { DEFAULT_THEME, STORAGE_KEY, VARS_KEY, applyTheme, isTheme, knownThemes, loadThemes, resolveTheme, themeById } from './themes.js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

// Session data from /api/me: user, tenant, limits, namespace, ingest URL.
export const MeContext = createContext(null);
export const useMe = () => useContext(MeContext);

// Active Omarchy theme and its setter, provided at the app root.
export const ThemeContext = createContext(null);

/**
 * Holds the Omarchy theme for the whole app (login included) and applies it.
 * Only the default theme ships in the main chunk; the rest load on demand.
 * A saved (or ?theme=) theme that is not loaded yet keeps the colors
 * public/theme-init.js painted from storage until the list arrives, then
 * resolves exactly as before: URL, then storage, then the default.
 */
export function ThemeProvider({ children }) {
  const [boot] = useState(() => {
    const search = window.location.search;
    const saved = safeGet(STORAGE_KEY);
    const wanted = new URLSearchParams(search || '').get('theme') || saved;
    return { search, saved, wanted, waiting: !!wanted && !isTheme(wanted) };
  });
  const [themes, setThemes] = useState(knownThemes);
  const [id, setId] = useState(() => (boot.waiting ? boot.wanted : resolveTheme(boot.search, boot.saved)));
  const [waiting, setWaiting] = useState(boot.waiting);

  useEffect(() => {
    let off = false;
    const load = () => loadThemes().then((all) => {
      if (off) return;
      setThemes(all);
      if (boot.waiting) {
        setId(resolveTheme(boot.search, boot.saved));
        setWaiting(false);
      }
    });
    // A theme to restore loads now; otherwise the list (menus, palette, the
    // t shortcut) loads once the page is idle, off the critical path.
    if (boot.waiting) { load(); return () => { off = true; }; }
    const idle = typeof requestIdleCallback === 'function' ? requestIdleCallback(load, { timeout: 3000 }) : setTimeout(load, 1500);
    return () => {
      off = true;
      if (typeof cancelIdleCallback === 'function') cancelIdleCallback(idle); else clearTimeout(idle);
    };
  }, [boot]);

  useEffect(() => {
    if (!waiting) applyTheme(id);
  }, [id, waiting]);

  const setTheme = useCallback((next) => {
    const pick = () => {
      if (!isTheme(next)) return;
      setId(next);
      setWaiting(false);
    };
    if (isTheme(next)) pick();
    else loadThemes().then((all) => { setThemes(all); pick(); });
  }, []);

  /** Next (step 1) or previous (-1) theme in list order. */
  const cycleTheme = useCallback((step) => {
    loadThemes().then((all) => {
      setThemes(all);
      setId((cur) => {
        const n = all.length;
        const i = all.findIndex((t) => t.id === cur);
        return all[(((i + step) % n) + n) % n].id;
      });
      setWaiting(false);
    });
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ensureThemes = useCallback(() => loadThemes().then((all) => { setThemes(all); return all; }), []);
  const theme = useMemo(() => (waiting ? pendingTheme(id) : themeById(id)), [waiting, id, themes]);
  const value = useMemo(() => ({ theme, themes, setTheme, cycleTheme, ensureThemes }), [theme, themes, setTheme, cycleTheme, ensureThemes]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Stand-in while a saved theme loads: its id, and the mode theme-init.js painted. */
function pendingTheme(id) {
  let mode = 'dark';
  try { mode = JSON.parse(safeGet(VARS_KEY) || 'null')?.mode === 'light' ? 'light' : 'dark'; } catch { /* default */ }
  return { ...themeById(DEFAULT_THEME), id, name: id, mode };
}

/** { theme, themes, setTheme, cycleTheme, ensureThemes } of the Omarchy themes. */
export const useOmarchy = () => useContext(ThemeContext);

export const RANGES = [
  { id: '15m', label: 'Past 15 minutes', short: '15m', days: 0 },
  { id: '1h', label: 'Past 1 hour', short: '1h', days: 0 },
  { id: '6h', label: 'Past 6 hours', short: '6h', days: 0 },
  { id: '24h', label: 'Past 24 hours', short: '24h', days: 1 },
  { id: '3d', label: 'Past 3 days', short: '3d', days: 3 },
  { id: '7d', label: 'Past 7 days', short: '7d', days: 7 },
  { id: '15d', label: 'Past 15 days', short: '15d', days: 15 },
  { id: '30d', label: 'Past 30 days', short: '30d', days: 30 },
];

/**
 * Global time range and environment live in the URL (?range=&env=) so every
 * page, link and reload keeps them, like the time picker in APM tools.
 */
export function useFilters() {
  const [params, setParams] = useSearchParams();
  const range = params.get('range') || '1h';
  const env = params.get('env') || '';
  const update = useCallback(
    (patch) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  return { range, env, setRange: (r) => update({ range: r }), setEnv: (e) => update({ env: e }), params };
}

/** Appends the current range/env to an internal link. */
export function useLinkWithFilters() {
  const { range, env } = useFilters();
  return useCallback(
    (path) => {
      const q = new URLSearchParams();
      if (range && range !== '1h') q.set('range', range);
      if (env) q.set('env', env);
      const s = q.toString();
      return s ? `${path}${path.includes('?') ? '&' : '?'}${s}` : path;
    },
    [range, env],
  );
}

function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** [mode] of the active theme ("dark" | "light"), for embedded tools like Grafana. */
export function useTheme() {
  const ctx = useContext(ThemeContext);
  return [ctx?.theme.mode === 'light' ? 'light' : 'dark'];
}

/**
 * Page frame shared between Page (Shell.jsx) and PageHeader (ui.jsx): the
 * page's filters/actions, rendered by the header when the page has one.
 */
export const PageContext = createContext({ actions: null, register: () => () => {} });
export const usePage = () => useContext(PageContext);
