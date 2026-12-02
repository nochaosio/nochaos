// A trace listed by search can miss the id lookup for 12 to 30 s while the
// backend finishes storing it (issue #66). The API answers that miss with
// 404 and pending=true when the trace is young (or the link has no start
// time); the detail page retries it with backoff instead of showing the
// retention message at once.

/** How long the detail page keeps retrying a pending trace. */
export const PENDING_MAX_MS = 40_000;
/** Waits between attempts; the last one repeats until PENDING_MAX_MS. */
export const PENDING_DELAYS_MS = [1000, 2000, 3000, 5000, 8000];

/** Whether an error is the API's "still being stored" answer. */
export function isPendingTrace(e) {
  return e?.status === 404 && e?.body?.pending === true;
}

export const PENDING_GAVE_UP = 'Trace not found. It was not stored within 40 seconds: if it was sent just now, reload in a moment; otherwise it may be older than your retention.';

/**
 * Calls load() until it resolves, retrying only pending misses, for at most
 * maxMs. onPending(true) is called before each wait, onPending(false) once
 * done. A non-pending error is thrown at once; after maxMs the last pending
 * error is thrown with PENDING_GAVE_UP as its message. isCancelled() stops
 * the loop (the page changed trace or unmounted).
 */
export async function loadPendingTrace(load, {
  maxMs = PENDING_MAX_MS,
  delays = PENDING_DELAYS_MS,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  onPending = () => {},
  isCancelled = () => false,
} = {}) {
  const start = now();
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await load();
      onPending(false);
      return data;
    } catch (e) {
      if (!isPendingTrace(e) || isCancelled()) {
        onPending(false);
        throw e;
      }
      const left = maxMs - (now() - start);
      if (left <= 0) {
        onPending(false);
        e.message = PENDING_GAVE_UP;
        throw e;
      }
      onPending(true);
      await sleep(Math.min(delays[Math.min(attempt, delays.length - 1)], left));
      if (isCancelled()) {
        onPending(false);
        throw e;
      }
    }
  }
}
