import { lazy } from 'react';

// After a deploy, an open tab still runs the old index: the hashed chunk of a
// page it has not loaded yet is gone (the server answers the SPA's HTML), so
// the dynamic import fails and the page would wait on its fallback forever.
// Load the new version instead: reload once. The timestamp keeps a real
// outage (chunk missing after the reload too) from becoming a reload loop.
const KEY = 'oop-chunk-reload-at';
const WINDOW_MS = 30_000;

export function reloadForNewVersion() {
  let last = 0;
  try { last = Number(sessionStorage.getItem(KEY) || 0); } catch { /* private mode */ }
  if (Date.now() - last < WINDOW_MS) return false;
  try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* private mode */ }
  window.location.reload();
  return true;
}

/** React.lazy for a route page, reloading once when its chunk is gone. */
export function lazyPage(load) {
  return lazy(() => load().catch((err) => {
    if (reloadForNewVersion()) return new Promise(() => {}); // the reload takes over
    throw err;
  }));
}
