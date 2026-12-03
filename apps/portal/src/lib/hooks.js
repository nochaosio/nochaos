import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { captureRequests, recentData } from '../api.js';

/**
 * State kept in the URL query (?key=value), so a reload or a shared link
 * opens the same view. The default value is left out of the URL.
 */
export function useParamState(key, initial = '', allowed = null) {
  const [params, setParams] = useSearchParams();
  // Hand-edited or stale links: a value outside `allowed` falls back to the default.
  const raw = params.get(key) ?? initial;
  const fromUrl = allowed && !allowed.includes(raw) ? initial : raw;
  // The router commits a URL change in a transition, so the URL lags a
  // render or more behind a set(), and a render can still read an older URL.
  // A text box bound to the URL value then snaps back and drops the keys
  // typed in between (seen under load: "s6b10" became "s610"). So the value
  // lives in local state; the URL follows it, and only a URL change this
  // hook did not write (back button, a link) replaces it, checked after commit.
  const [value, setValue] = useState(fromUrl);
  const written = useRef([]);
  useEffect(() => {
    const r = syncParam(written.current, fromUrl);
    written.current = r.written;
    if (r.external) setValue(fromUrl);
  }, [fromUrl]);
  const set = useCallback((v) => {
    const norm = v == null || v === '' ? initial : String(v);
    setValue(norm);
    written.current = [...written.current, norm];
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (norm === initial) next.delete(key); else next.set(key, norm);
      return next;
    }, { replace: true });
  }, [key, initial, setParams]);
  return [value, set];
}

/**
 * useParamState after the URL committed `fromUrl`, given the values it wrote
 * and the URL has not shown yet (oldest first): a value it wrote drops that
 * one and the older ones; any other value is an outside change (external).
 */
export function syncParam(written, fromUrl) {
  const i = written.lastIndexOf(fromUrl);
  if (i >= 0) return { written: written.slice(i + 1), external: false };
  return { written: [], external: true };
}

/**
 * Runs fn on mount and when deps change; keeps the last data while reloading.
 * With { keep: true } (only for a fn that returns one GET's answer as is),
 * an answer to the same request from less than a minute ago (api.js) is
 * shown at once with stale: true until the fresh one replaces it; an error
 * already shown stays until then.
 */
export function useAsync(fn, deps = [], { keep = false } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true, stale: false });
  const seq = useRef(0);
  const run = useCallback(() => {
    const id = ++seq.current;
    const { result, paths } = captureRequests(fn);
    const kept = keep && paths.length === 1 ? recentData(paths[0]) : null;
    setState((s) => (kept ? { ...s, data: kept.data, loading: true, stale: true, staleAt: kept.at } : { ...s, loading: true }));
    Promise.resolve(result)
      .then((data) => id === seq.current && setState({ data, error: null, loading: false, stale: false, staleAt: null }))
      .catch((error) => id === seq.current && setState((s) => ({ ...s, error, loading: false, stale: false })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  return { ...state, reload: run };
}

/** Debounced value, so typing in a field does not query on every key. */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** useAsync plus a refresh every `ms` while the tab is visible. */
export function usePoll(fn, ms, deps = [], opts = {}) {
  const res = useAsync(fn, deps, opts);
  const { reload } = res;
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), ms);
    return () => clearInterval(t);
  }, [reload, ms]);
  return res;
}

/** Usage snapshots pushed by the BFF over Server-Sent Events every 5 s. */
export function useUsageStream() {
  const [usage, setUsage] = useState(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const es = new EventSource('/api/usage/stream');
    es.addEventListener('usage', (e) => {
      setUsage(JSON.parse(e.data));
      setLive(true);
    });
    es.onerror = () => setLive(false);
    return () => es.close();
  }, []);
  return { usage, live };
}

/** Closes a popover when clicking outside of ref. */
export function useOutside(ref, onOutside) {
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && onOutside();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOutside]);
}
