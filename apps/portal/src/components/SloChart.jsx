import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { PALETTE } from './TimeChart.jsx';

// SLO charts need what TimeChart does not do: a y range that is not pinned
// at zero (an SLI lives between 99% and 100%; a budget goes negative) and
// dashed reference lines (objective, alert thresholds). Same look and
// tooltip as TimeChart.

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const color = (c, i) => (c?.startsWith('--') ? css(c) : c) || css(PALETTE[i % PALETTE.length]);

function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function useThemeVersion() {
  const [v, setV] = useState(0);
  useEffect(() => {
    const mo = new MutationObserver(() => setV((x) => x + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-omarchy'] });
    return () => mo.disconnect();
  }, []);
  return v;
}

/** Shared x axis; with a step, missing buckets become gaps. */
function align(series, step) {
  const xs = new Set();
  for (const s of series) for (const [t] of s.points) xs.add(t);
  let x = [...xs].sort((a, b) => a - b);
  if (step > 0 && x.length > 1 && (x[x.length - 1] - x[0]) / step < 5000) {
    const full = [];
    for (let t = x[0]; t <= x[x.length - 1]; t += step) full.push(t);
    x = [...new Set([...full, ...x])].sort((a, b) => a - b);
  }
  const idx = new Map(x.map((t, i) => [t, i]));
  return [x, ...series.map((s) => {
    const y = new Array(x.length).fill(null);
    for (const [t, v] of s.points) y[idx.get(t)] = v;
    return y;
  })];
}

const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ts, span) => {
  const d = new Date(ts * 1000);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return span > 2 * 86400 ? `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${hm}` : hm;
};

/**
 * series: [{ name, points: [[unixSeconds, value]], color }]
 * lines:  [{ name, value, color }] dashed horizontal references
 * range:  [min, max] of the y axis (extended to include the lines and the data)
 */
export default function SloChart({ series, lines = [], range, format = (v) => String(v), height = 200, step = 0, fill = true }) {
  const wrap = useRef(null);
  const host = useRef(null);
  const tip = useRef(null);
  const width = useWidth(wrap);
  const theme = useThemeVersion();
  const empty = series.every((s) => s.points.length === 0);
  // The range grows to include every reference line and every value, so nothing is clipped.
  const values = series.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite);
  const lo = Math.min(range?.[0] ?? 0, ...lines.map((l) => l.value), ...values);
  const hi = Math.max(range?.[1] ?? 1, ...lines.map((l) => l.value), ...values);
  const key = useMemo(() => JSON.stringify([series, lines]), [series, lines]);

  useEffect(() => {
    if (!width || empty) return undefined;
    const data = align(series, step);
    // Reference lines are constant series over the same x axis.
    for (const l of lines) data.push(data[0].map(() => l.value));
    const all = [...series.map((s, i) => ({ ...s, stroke: color(s.color, i) })), ...lines.map((l, i) => ({ ...l, stroke: color(l.color, i + series.length), ref: true }))];
    const span = data[0].length > 1 ? data[0][data[0].length - 1] - data[0][0] : 0;
    const grid = css('--border');
    const axisText = css('--text-3');
    const font = `11px ${css('--font')}`;
    const margin = (hi - lo) * 0.04 || 0.01;
    const opts = {
      width,
      height,
      padding: [8, 16, 0, 0],
      cursor: { points: { size: 6 }, drag: { x: false, y: false } },
      legend: { show: false },
      scales: { x: { time: true }, y: { range: () => [lo - (lo < 0 ? margin : 0), hi + margin] } },
      axes: [
        { stroke: axisText, font, grid: { show: false }, ticks: { stroke: grid, size: 4 }, values: (u, ticks) => ticks.map((t) => fmtTime(t, span)), space: 90 },
        { stroke: axisText, font, grid: { stroke: grid, width: 1 }, ticks: { show: false }, values: (u, ticks) => ticks.map((t) => format(t)), size: 64, space: 32 },
      ],
      series: [{}, ...all.map((s) => ({
        label: s.name,
        stroke: s.stroke,
        width: s.ref ? 1 : 1.5,
        dash: s.ref ? [5, 4] : undefined,
        fill: fill && !s.ref ? `${s.stroke}22` : undefined,
        points: { show: false },
        spanGaps: false,
      }))],
      hooks: {
        setCursor: [(u) => {
          const el = tip.current;
          const { left, top, idx } = u.cursor;
          if (idx == null || left < 0) {
            el.style.display = 'none';
            return;
          }
          // Names may come from telemetry: text nodes only, never HTML.
          const head = document.createElement('div');
          head.className = 't';
          head.textContent = new Date(u.data[0][idx] * 1000).toLocaleString();
          const nodes = [head];
          all.forEach((s, i) => {
            const v = data[i + 1][idx];
            if (v == null) return;
            const row = document.createElement('div');
            row.className = 'r';
            const label = document.createElement('span');
            const sw = document.createElement('i');
            sw.style.background = s.stroke;
            label.append(sw, document.createTextNode(s.name));
            const val = document.createElement('b');
            val.textContent = format(v);
            row.append(label, val);
            nodes.push(row);
          });
          el.replaceChildren(...nodes);
          el.style.display = 'block';
          el.style.left = `${left + 60 > width - 180 ? left - 170 : left + 70}px`;
          el.style.top = `${Math.max(0, top - 10)}px`;
        }],
      },
    };
    const plot = new uPlot(opts, data, host.current);
    return () => plot.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, width, height, theme, lo, hi, format, empty, step, fill]);

  return (
    <div className="chart" ref={wrap}>
      <div ref={host} style={{ height }} />
      <div className="chart-tooltip" ref={tip} style={{ display: 'none' }} />
      {empty && <div className="chart-empty">No data in this time range</div>}
      <div className="chart-legend" style={{ minHeight: 26 }}>
        {series.map((s, i) => <span key={s.name}><i style={{ background: s.color?.startsWith('#') ? s.color : `var(${s.color || PALETTE[i % PALETTE.length]})` }} />{s.name}</span>)}
        {lines.map((l, i) => (
          <span key={l.name}>
            <i style={{ background: 'transparent', borderTop: `2px dashed var(${l.color || PALETTE[(i + series.length) % PALETTE.length]})`, height: 0 }} />
            {l.name}
          </span>
        ))}
      </div>
    </div>
  );
}
