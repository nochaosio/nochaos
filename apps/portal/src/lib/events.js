// Event status follows the Datadog convention: error, warning, success, info.
export const LEVEL_COLOR = { error: 'var(--error)', warning: 'var(--warn)', success: 'var(--ok)', info: 'var(--info)' };
export const level = (s) => {
  const v = (s || '').toLowerCase();
  if (['error', 'critical', 'fatal', 'emergency', 'alert'].includes(v)) return 'error';
  if (['warn', 'warning'].includes(v)) return 'warning';
  if (['success', 'ok'].includes(v)) return 'success';
  return 'info';
};

/** Flattens nested JSON into dotted keys for the attribute table. */
export function flatten(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out.push([key, Array.isArray(v) ? v.join(', ') : String(v)]);
  }
  return out;
}

