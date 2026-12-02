import { useCallback, useEffect, useSyncExternalStore } from 'react';

// One request shared by every component that polls the same endpoint (the
// alert summary is shown by the shell, the overview and the alerts page at
// once). Each subscriber asks for an interval; the store polls at the
// fastest one requested, only while the tab is visible, like usePoll.

/** A mount within this long of the last answer reuses it instead of refetching. */
export const FRESH_MS = 2000;

/**
 * @param fetcher () => Promise<data>
 * @param env injected in tests: { now, setInterval, clearInterval, visible }
 */
export function createSharedPoll(fetcher, env = {}) {
  const now = env.now || (() => Date.now());
  const every = env.setInterval || ((fn, ms) => setInterval(fn, ms));
  const stop = env.clearInterval || ((t) => clearInterval(t));
  const visible = env.visible || (() => typeof document === 'undefined' || document.visibilityState === 'visible');

  let state = { data: null, error: null, loading: true };
  let inflight = null;
  let lastAt = -Infinity;
  let seq = 0;
  let timer = null;
  let timerMs = 0;
  const subscribers = new Map(); // id -> ms
  const listeners = new Set();

  const set = (next) => {
    state = next;
    for (const l of listeners) l();
  };

  function refresh() {
    if (inflight) return inflight;
    const id = ++seq;
    if (!state.loading) set({ ...state, loading: true });
    inflight = Promise.resolve()
      .then(fetcher)
      .then(
        (data) => { if (id === seq) set({ data, error: null, loading: false }); },
        (error) => { if (id === seq) set({ ...state, error, loading: false }); },
      )
      .finally(() => {
        lastAt = now();
        inflight = null;
      });
    return inflight;
  }

  function reschedule() {
    const ms = subscribers.size ? Math.min(...subscribers.values()) : 0;
    if (ms === timerMs) return;
    if (timer !== null) stop(timer);
    timer = null;
    timerMs = ms;
    if (ms > 0) timer = every(() => visible() && refresh(), ms);
  }

  let nextId = 0;
  /** Starts polling at `ms` for one consumer; returns its unsubscribe. */
  function poll(ms) {
    const id = ++nextId;
    subscribers.set(id, ms);
    reschedule();
    if (!inflight && now() - lastAt > FRESH_MS) refresh();
    return () => {
      subscribers.delete(id);
      reschedule();
    };
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    poll,
    refresh,
    /** Current polling interval (0 when nobody polls). */
    interval: () => timerMs,
  };
}

const DISABLED = { data: null, error: null, loading: false };
const noop = () => () => {};

/**
 * usePoll's shape ({ data, error, loading, reload }) over a shared store.
 * With `enabled` false nothing is fetched and data is null.
 */
export function useSharedPoll(store, ms, enabled = true) {
  const state = useSyncExternalStore(enabled ? store.subscribe : noop, enabled ? store.getState : () => DISABLED);
  useEffect(() => (enabled ? store.poll(ms) : undefined), [store, ms, enabled]);
  const reload = useCallback(() => { if (enabled) store.refresh(); }, [store, enabled]);
  return { ...state, reload };
}
