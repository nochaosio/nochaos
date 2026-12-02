// Per-browser UI preferences (sidebar state, collapsed sections). Storage can
// be blocked (private windows, strict settings): reads fall back to the
// default and writes are best effort, so the UI never depends on them.
import { useCallback, useState } from 'react';

export function readPref(key, fallback, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(`oop-ui:${key}`);
    if (raw == null) return fallback;
    const value = JSON.parse(raw);
    return typeof value === typeof fallback ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key, value, storage = globalThis.localStorage) {
  try {
    storage?.setItem(`oop-ui:${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable: the preference lasts for this page only */
  }
}

/** useState backed by a preference. */
export function usePref(key, fallback) {
  const [value, setValue] = useState(() => readPref(key, fallback));
  const set = useCallback(
    (next) => {
      setValue((prev) => {
        const v = typeof next === 'function' ? next(prev) : next;
        writePref(key, v);
        return v;
      });
    },
    [key],
  );
  return [value, set];
}
