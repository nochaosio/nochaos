// Value formatting of native dashboard panels (units, decimals, suffixes).
// Pure, tested in units.test.js.

export const UNIT_GROUPS = [
  ['Misc', [['', 'None'], ['short', 'Short (1.2k)'], ['suffix', 'Custom suffix']]],
  ['Percent', [['percent', 'Percent (0-100)'], ['percentunit', 'Percent (0.0-1.0)']]],
  ['Time', [['ns', 'Nanoseconds'], ['us', 'Microseconds'], ['ms', 'Milliseconds'], ['s', 'Seconds']]],
  ['Data', [['bytes', 'Bytes'], ['Bps', 'Bytes/s'], ['bps', 'Bits/s']]],
  ['Throughput', [['reqps', 'Requests/s'], ['ops', 'Operations/s']]],
  ['Money', [['currency', 'Currency']]],
];

export const UNITS = UNIT_GROUPS.flatMap(([, list]) => list);

const SI = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'k']];

/** A number with d decimals, or automatic decimals (more for small values). */
function fixed(x, d) {
  if (Number.isInteger(d)) return x.toFixed(d);
  const a = Math.abs(x);
  if (a === 0) return '0';
  if (a >= 100) return x.toFixed(0);
  if (a >= 10) return trim(x.toFixed(1));
  if (a >= 1) return trim(x.toFixed(2));
  if (a >= 0.01) return trim(x.toFixed(3));
  return x.toPrecision(2);
}

const trim = (s) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

/** 1234 -> 1.23k, 2500000 -> 2.5M. */
function short(x, d) {
  const a = Math.abs(x);
  for (const [n, s] of SI) if (a >= n) return `${fixed(x / n, d)}${s}`;
  return fixed(x, d);
}

/** Scales through a ladder of [factor, suffix] (ascending factors). */
function ladder(x, steps, d, sep = ' ') {
  let pick = steps[0];
  for (const st of steps) if (Math.abs(x) >= st[0]) pick = st;
  return `${fixed(x / pick[0], d)}${sep}${pick[1]}`;
}

const BYTES = [[1, 'B'], [1024, 'KiB'], [1024 ** 2, 'MiB'], [1024 ** 3, 'GiB'], [1024 ** 4, 'TiB'], [1024 ** 5, 'PiB']];
const BITS = [[1, 'b/s'], [1e3, 'kb/s'], [1e6, 'Mb/s'], [1e9, 'Gb/s'], [1e12, 'Tb/s']];
const TIME_NS = [[1, 'ns'], [1e3, 'µs'], [1e6, 'ms'], [1e9, 's'], [60e9, 'min'], [3600e9, 'h'], [86400e9, 'd']];

/** A duration in nanoseconds as the largest unit that keeps it >= 1. */
function duration(ns, d) {
  if (ns === 0) return '0';
  return ladder(ns, TIME_NS, d);
}

/**
 * Formats v in a unit. opts: { decimals, suffix (custom suffix or currency
 * symbol), compact (axis labels: drop long words), noValue }.
 */
export function formatValue(v, unit = '', opts = {}) {
  const { decimals, suffix = '', compact = false, noValue = '—' } = opts;
  if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) return noValue || '—';
  const d = Number.isInteger(decimals) ? decimals : undefined;
  switch (unit) {
    case 'short': return short(v, d);
    case 'percent': return `${fixed(v, d)}%`;
    case 'percentunit': return `${fixed(v * 100, d)}%`;
    case 'ns': return duration(v, d);
    case 'us': return duration(v * 1e3, d);
    case 'ms': return duration(v * 1e6, d);
    case 's': return duration(v * 1e9, d);
    case 'bytes': case 'decbytes': return ladder(v, BYTES, d);
    case 'Bps': return `${ladder(v, BYTES, d)}/s`;
    case 'bps': return ladder(v, BITS, d);
    case 'reqps': return compact ? short(v, d) : `${short(v, d)} req/s`;
    case 'ops': return compact ? short(v, d) : `${short(v, d)} ops/s`;
    case 'currency': {
      const sym = suffix || '';
      const a = Math.abs(v);
      const body = a >= 1e4 ? short(v, d) : v.toLocaleString('en-US', { minimumFractionDigits: d ?? 2, maximumFractionDigits: d ?? 2 });
      return `${sym}${body}`;
    }
    case 'suffix': return suffix ? `${short(v, d)} ${suffix}` : short(v, d);
    default: return Number.isInteger(v) && d === undefined && Math.abs(v) < 1e6 ? v.toLocaleString('en-US') : short(v, d);
  }
}

/** A formatter bound to a panel's unit options. */
export function panelFormatter(panel = {}, compact = false) {
  return (v) => formatValue(v, panel.unit || '', { decimals: panel.decimals ?? undefined, suffix: panel.unit_suffix || '', compact, noValue: panel.no_value || '—' });
}
