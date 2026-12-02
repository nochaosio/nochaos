// The overview's ingestion panel: the usage stream (/api/usage/stream) turned
// into what a person wants to know at a glance: how much of each limit is
// used, which signal is close to one, and where the month is heading.

export const SIGNALS = {
  metrics: { name: 'Metrics', unit: 'data points/s', icon: 'metrics' },
  traces: { name: 'Traces', unit: 'spans/s', icon: 'traces' },
  logs: { name: 'Logs', unit: 'logs/s', icon: 'logs' },
  events: { name: 'Events', unit: 'events/s', icon: 'events' },
  sessions: { name: 'Sessions', unit: 'rrweb events/s', icon: 'sessions' },
};

/** Share of a limit (0..1+), or null when either side is unknown. */
export function share(value, limit) {
  if (value == null || !Number.isFinite(value) || !limit || limit <= 0) return null;
  return value / limit;
}

/** ok below 70 %, warn from 70 %, crit from 90 %; idle without a number. */
export function level(p) {
  if (p == null) return 'idle';
  if (p >= 0.9) return 'crit';
  if (p >= 0.7) return 'warn';
  return 'ok';
}

const ORDER = { idle: 0, ok: 1, warn: 2, crit: 3, blocked: 4 };
/** The worse of two levels. */
export const worst = (a, b) => (ORDER[b] > ORDER[a] ? b : a);

/**
 * Month-to-date bytes extended to the whole month at the pace so far
 * (null in the first hour of the month, when there is no pace yet).
 */
export function projectMonth(monthBytes, now = new Date()) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const elapsed = now.getTime() - start;
  if (!monthBytes || elapsed < 3600e3) return null;
  return (monthBytes * (end - start)) / elapsed;
}

/**
 * One row per signal: today's ingestion against the daily ceiling, what is
 * stored against the signal's share (when the platform measured it), the
 * live rate, retention and a status for the badge.
 */
export function signalRows(usage) {
  return (usage?.signals || []).map((s) => {
    const today = s.daily_limit > 0 ? share(s.today_bytes, s.daily_limit) : null;
    const stored = share(s.storage_bytes, s.storage_limit);
    let status = worst(level(today), level(stored));
    const flowing = s.items_per_sec > 0 || s.today_bytes > 0;
    if (s.blocked) status = 'blocked';
    else if (!flowing && status === 'ok') status = 'idle';
    else if (flowing && status === 'idle') status = 'ok'; // no limit to compare with (metrics): data arrives
    return {
      signal: s.signal,
      ...(SIGNALS[s.signal] || { name: s.signal, unit: 'items/s', icon: 'events' }),
      today, stored, status, blocked: s.blocked || null,
      todayBytes: s.today_bytes || 0, dailyLimit: s.daily_limit || 0,
      storedBytes: s.storage_bytes, storageLimit: s.storage_limit,
      rate: s.items_per_sec || 0, bytesRate: s.bytes_per_sec || 0,
      monthBytes: s.month_bytes || 0,
      retention: s.in_pool && s.stored_per_day > 0 && s.effective_days != null ? s.effective_days : s.retention_days,
      inPool: !!s.in_pool,
    };
  });
}

/**
 * The storage pool as ring segments: each pooled signal's share of the pool
 * (its allocation), and how much of it is used when the platform measured it.
 */
export function poolSegments(usage) {
  const pool = usage?.pool;
  if (!pool?.bytes) return null;
  const used = pool.used_bytes > 0 ? pool.used_bytes : null;
  const shares = Object.entries(pool.shares || {}).map(([signal, bytes]) => ({ signal, bytes, part: bytes / pool.bytes }));
  return { total: pool.bytes, used, usedShare: share(used, pool.bytes), shares, mode: pool.mode };
}

/** Overall status of the panel: the worst signal. */
export function overall(rows) {
  return rows.reduce((acc, r) => worst(acc, r.status), 'idle');
}

/** Keeps the last n samples of the live total rate, for the sparkline. */
export function pushRate(history, usage, n = 40) {
  if (!usage?.signals) return history;
  const at = Date.parse(usage.at) || Date.now();
  if (history.length && history[history.length - 1][0] === at) return history;
  const total = usage.signals.reduce((a, s) => a + (s.bytes_per_sec || 0), 0);
  return [...history, [at, total]].slice(-n);
}
