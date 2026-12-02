// Trace search helpers.

// What the API accepts (Go's time.ParseDuration): one or more number+unit
// pairs such as 250ms, 1.5s or 1m30s.
const DURATION = /^(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h))+$/;

/**
 * The minDuration parameter for what was typed: '' when empty, the duration
 * itself, a bare number as milliseconds (300 -> 300ms), or null while it is
 * not a duration (yet): the search then keeps the last valid value.
 */
export function durationParam(text) {
  const s = String(text || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  if (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return `${s}ms`;
  return DURATION.test(s) ? s : null;
}
