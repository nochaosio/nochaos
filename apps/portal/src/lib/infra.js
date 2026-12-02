// Helpers for the Infrastructure pages (hosts and Kubernetes).
import { bytes } from '../format.js';

/** Health level of a utilization ratio (0..1). */
export function level(ratio, warn = 0.75, crit = 0.9) {
  if (!Number.isFinite(ratio)) return 'ok';
  if (ratio >= crit) return 'error';
  if (ratio >= warn) return 'warn';
  return 'ok';
}

export const bytesRate = (v) => `${bytes(v)}/s`;

/** CPU in cores: 0.25 -> "250m", 1.5 -> "1.50". */
export function cores(v) {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v < 1) return `${Math.round(v * 1000)}m`;
  return v.toFixed(2);
}

export const PHASE_KIND = { Running: 'ok', Succeeded: '', Pending: 'warn', Failed: 'error', Unknown: 'warn' };

/** Case-insensitive match of a free-text filter against some fields. */
export function matches(q, ...fields) {
  const s = q.trim().toLowerCase();
  return !s || fields.some((f) => String(f ?? '').toLowerCase().includes(s));
}

/** Short status of a host for the list. */
export function hostStatus(h) {
  if (!h.up) return ['error', 'Not reporting'];
  const worst = Math.max(h.cpu, h.memory, h.disk);
  const l = level(worst);
  return [l, l === 'ok' ? 'Healthy' : l === 'warn' ? 'High usage' : 'Critical usage'];
}
