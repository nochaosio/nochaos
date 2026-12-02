// The portal's theme as the colour tokens of the Telemetry Flow lab
// (apps/flow/public/theme-bridge.js): the lab is framed at /flow and paints
// itself with these. Pure mapping, tested; read() takes computed styles.

/** Lab token <- portal token (first one set wins). */
export const FLOW_TOKENS = {
  '--bg': ['--bg'],
  '--bg-deep': ['--desk', '--bar', '--bg'],
  '--panel': ['--surface', '--bar'],
  '--line': ['--border'],
  '--line-strong': ['--border-strong', '--border'],
  '--text': ['--text'],
  '--muted': ['--text-3', '--text-2'],
  '--blue': ['--c1', '--info'],
  '--violet': ['--c4', '--brand'],
  '--mint': ['--ok', '--c3'],
  '--red': ['--error'],
  '--yellow': ['--warn'],
};

/** Token values for the lab, from a getter of the portal's computed tokens. */
export function flowVars(read) {
  const out = {};
  for (const [lab, from] of Object.entries(FLOW_TOKENS)) {
    for (const t of from) {
      const v = String(read(t) || '').trim();
      if (v) { out[lab] = v; break; }
    }
  }
  return out;
}

/** The message the lab listens for. */
export function flowThemeMessage(el = document.documentElement) {
  const cs = getComputedStyle(el);
  const mono = cs.getPropertyValue('--mono').trim();
  const bg = cs.getPropertyValue('--bg').trim();
  return { type: 'oop-theme', vars: flowVars((t) => cs.getPropertyValue(t)), font: mono || undefined, scheme: isLight(bg) ? 'light' : 'dark' };
}

/** True for a light colour (#rgb, #rrggbb or rgb()). */
export function isLight(color) {
  const s = String(color || '').trim();
  let r, g, b;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const m = s.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (!m) return false;
    [r, g, b] = m.slice(1, 4).map(Number);
  }
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140;
}
