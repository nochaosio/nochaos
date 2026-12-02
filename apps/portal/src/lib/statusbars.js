// Status-page bars for an alert rule (Heartbeats): the window split in
// slots, each painted by the worst state the rule was in during it, from the
// rule's recorded transitions (alert_history). Pure, tested.

const RANK = { firing: 4, error: 3, nodata: 2, pending: 1, ok: 0 };
export const SLOT_CLASS = { firing: 'down', error: 'unknown', nodata: 'unknown', pending: 'late', ok: 'up' };

/**
 * slots: [{ from, to, state }] oldest first, state null before the rule
 * existed. transitions: [{ from, to, at }] in any order. current: the
 * state now. uptime: share of the armed time (ok, pending, firing) spent ok, null
 * when the rule was never armed in the window.
 */
export function statusBars(transitions, current, { from, to, n = 48, createdAt = null, historyLimit = 500, keepDays = 30 }) {
  const ts = [...(transitions || [])].map((t) => ({ ...t, t: Date.parse(t.at) })).filter((t) => Number.isFinite(t.t)).sort((a, b) => a.t - b.t);
  const born = createdAt ? Date.parse(createdAt) : -Infinity;
  // state in force at a time: the last transition before it, or the state
  // the first one left, or the current one when nothing changed
  // Before the first recorded change: when the whole history since the rule
  // was created is here, that first "from" is the evaluator's default at
  // creation (ok before any check), not a measurement, so it is unknown.
  // The alerter keeps 30 days of history (cmd/alerter): an older rule's
  // history may start after its creation, so its first "from" is real.
  const whole = createdAt && ts.length < historyLimit && Date.now() - Date.parse(createdAt) < keepDays * 86400e3;
  const at = (time) => {
    let s = ts.length ? (whole ? null : ts[0].from) : current;
    for (const t of ts) { if (t.t <= time) s = t.to; else break; }
    return s || null;
  };
  const step = (to - from) / n;
  const slots = [];
  let okMs = 0;
  let knownMs = 0;
  for (let i = 0; i < n; i++) {
    const a = from + i * step;
    const b = a + step;
    if (b <= born) { slots.push({ from: a, to: b, state: null }); continue; }
    const start = Math.max(a, born);
    // pieces of the slot between transitions
    const cuts = [start, ...ts.filter((t) => t.t > start && t.t < b).map((t) => t.t), b];
    let worst = null;
    for (let k = 0; k < cuts.length - 1; k++) {
      const s = at(cuts[k]);
      const len = cuts[k + 1] - cuts[k];
      if (s && RANK[s] != null) {
        // on time = share of the armed time (ok, late or firing); time
        // without data (never pinged, evaluation errors) counts for neither
        if (s === 'ok' || s === 'pending' || s === 'firing') knownMs += len;
        if (s === 'ok') okMs += len;
        if (worst == null || RANK[s] > RANK[worst]) worst = s;
      }
    }
    slots.push({ from: a, to: b, state: worst });
  }
  return { slots, uptime: knownMs ? okMs / knownMs : null };
}
