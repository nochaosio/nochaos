// Pixel art in the style of omarchy.org: the scattered "field" of squares
// behind heroes (the wordmark lives in wordmark.js). Pure geometry here; the
// SVG is drawn by build.mjs. Copied from the portal (apps/portal/src/lib/pixel.js).

/** Small deterministic PRNG (mulberry32) so the field is stable between renders. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Scattered squares for a cols x rows grid: denser toward the edges (like
 * the site's field framing its hero), a few bright ones that twinkle.
 */
export function fieldCells(cols, rows, { seed = 7, density = 0.12 } = {}) {
  const rand = prng(seed);
  const out = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const edge = Math.min(x, cols - 1 - x) / Math.max(1, cols / 2);
      const p = density * (1.6 - edge * 1.2);
      const r = rand();
      if (r < p) out.push({ x, y, tone: r < p * 0.08 ? 'lit' : r < p * 0.4 ? 'mid' : 'dim' });
    }
  }
  return out;
}
