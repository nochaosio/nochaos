// Live intake animation (Overview > Data ingestion): how many particles a
// signal emits for its rate, and the easing of the numbers. Pure helpers.

/** Particles per second for a rate: visible for a trickle, capped for a flood (log scale). */
export function particleRate(itemsPerSec, max = 36) {
  if (!(itemsPerSec > 0)) return 0;
  return Math.min(max, 1.5 + Math.log10(1 + itemsPerSec) * 9);
}

/** Moves current towards target, exponentially, for a frame of dt seconds. */
export function approach(current, target, dt, speed = 4) {
  if (!Number.isFinite(current)) return target;
  const k = 1 - Math.exp(-speed * dt);
  const next = current + (target - current) * k;
  return Math.abs(target - next) < Math.max(0.005, Math.abs(target) * 0.001) ? target : next;
}

/** A point on a quadratic curve from a to b bending through c, at t in 0..1. */
export function curve(a, c, b, t) {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
}

/** Ease in-out for the particles' travel. */
export const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Compact count: 1234 -> 1.2k, 4673775 -> 4.67M. */
export function compact(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1000) return v < 10 ? v.toFixed(v % 1 ? 1 : 0) : Math.round(v).toString();
  const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
  for (const [d, u] of units) if (v >= d) { const x = v / d; return `${x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)}${u}`; }
  return String(v);
}
