// Pure helpers of components/TimeChart.jsx (tested in timechart.test.js).

/**
 * xRange(min, max, step) -> [min, max] of the time axis, in seconds. A single
 * timestamp (every point in one bucket, e.g. a new account's first minute)
 * would give uPlot an empty range: open it by a few buckets around the point.
 */
export function xRange(min, max, step) {
  if (min == null || max == null) return [min, max];
  if (max > min) return [min, max];
  const pad = Math.max(step || 0, 60) * 3;
  return [min - pad, max + pad];
}

/** A line needs two points: with fewer than three timestamps, draw the points too. */
export const showPoints = (timestamps) => timestamps < 3;
