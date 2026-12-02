import { useMemo } from 'react';
import { fieldCells } from '../lib/pixel.js';
import { wordmarkRuns } from '../lib/wordmark.js';

/**
 * The nochaos wordmark, drawn like omarchy.org's: block letters in five
 * theme-colored bands. Size it with CSS (height or width; the other follows
 * the viewBox). mono paints it in a single color (small sizes, e.g. the bar);
 * rise animates its entrance (the login).
 */
export function Wordmark({ text = 'nochaos', mono = false, rise = false, className = '', title }) {
  const { runs, width, height } = useMemo(() => wordmarkRuns(text), [text]);
  // The formal style ([data-style='formal']) shows the plain text wordmark
  // instead of the pixel art: both are rendered, CSS keeps one.
  return (
    <>
    <span className={`wordmark-text ${className}`} aria-hidden="true">{text}</span>
    <svg className={`wordmark ${mono ? 'mono' : ''} ${rise ? 'rise' : ''} ${className}`} viewBox={`0 0 ${width} ${height}`}
      shapeRendering="crispEdges" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {/* 1.08 tall: rows overlap a little, so a fractional scale leaves no seams. */}
      {runs.map((r) => <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.w} height="1.08" className={`wm-${r.band}`}
        style={rise ? { '--x': r.x, '--y': r.y } : undefined} />)}
    </svg>
    </>
  );
}

/** Decorative field of squares behind a hero area. */
export function PixelField({ cols = 64, rows = 14, seed = 7, density = 0.1, className = '' }) {
  const cells = useMemo(() => fieldCells(cols, rows, { seed, density }), [cols, rows, seed, density]);
  return (
    <svg className={`pixel-field ${className}`} viewBox={`0 0 ${cols * 2} ${rows * 2}`} preserveAspectRatio="xMidYMid slice" shapeRendering="crispEdges" aria-hidden="true">
      {cells.map((c, i) => <rect key={i} x={c.x * 2} y={c.y * 2} width="1" height="1" className={`pf-${c.tone}`} style={c.tone === 'lit' ? { animationDelay: `${(i % 9) * 0.7}s` } : undefined} />)}
    </svg>
  );
}
