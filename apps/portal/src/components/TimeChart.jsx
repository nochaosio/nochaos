import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { showPoints, xRange } from '../lib/timechart.js';

export const PALETTE = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6', '--c7', '--c8'];

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

let measureCtx;
/** Width of the y axis: the widest tick label plus room for the gap, so "12.5 MB/s" is never cut. */
function yAxisSize(font) {
  return (u, values) => {
    if (!values?.length) return 56;
    measureCtx ??= document.createElement('canvas').getContext('2d');
    measureCtx.font = font;
    const widest = Math.max(...values.map((v) => measureCtx.measureText(String(v)).width));
    return Math.max(40, Math.ceil(widest) + 14);
  };
}

/** Re-renders when the light/dark theme flips, so canvas colors follow. */
function useThemeVersion() {
  const [v, setV] = useState(0);
  useEffect(() => {
    const mo = new MutationObserver(() => setV((x) => x + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-omarchy'] });
    return () => mo.disconnect();
  }, []);
  return v;
}

function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/**
 * Aligns series of [ts, value] points on one shared, sorted x axis. With the
 * query step known, missing steps become nulls so gaps render as gaps
 * instead of a straight line across them.
 */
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
  const ys = series.map((s) => {
    const y = new Array(x.length).fill(null);
    for (const [t, v] of s.points) y[idx.get(t)] = v;
    return y;
  });
  return [x, ...ys];
}

const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ts, span) => {
  const d = new Date(ts * 1000);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (span > 2 * 86400) return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${hm}`;
  // Short ranges can tick more than once a minute: seconds only where they
  // are not zero, so labels never repeat and whole minutes stay short.
  if (span <= 3600 && d.getSeconds()) return `${hm}:${pad(d.getSeconds())}`;
  return hm;
};

const NO_MARKERS = [];

/**
 * Time series chart on uPlot (the engine Grafana uses): crosshair, shared
 * tooltip, theme-aware colors, optional stacking and fill.
 * series: [{ name, points: [[unixSeconds, value]], color?: '--c1' | '#hex' }]
 * markers: [{ t: unixSeconds, label, color?: '--c5' }] — vertical dashed lines (deployments).
 * thresholds: [{ value, color: '--warn' }] — horizontal dashed lines; bars draws bars over time.
 */
// onPick(unixSeconds): called when a point of the chart is clicked (e.g. open
// the traces of that moment); the cursor turns into a pointer.
export default function TimeChart({ series, format = (v) => String(v), axisFormat, height = 200, stacked = false, fill = true, yMin, yMax, legend = true, maxSeries = 8, step = 0, markers = NO_MARKERS, thresholds = NO_MARKERS, bars = false, onPick, pickHint }) {
  const wrap = useRef(null);
  const host = useRef(null);
  const tip = useRef(null);
  const width = useWidth(wrap);
  const theme = useThemeVersion();
  const shown = useMemo(() => series.slice(0, maxSeries), [series, maxSeries]);
  const empty = shown.every((s) => s.points.length === 0);

  useEffect(() => {
    if (!width || empty) return undefined;
    const colors = shown.map((s, i) => (s.color?.startsWith('--') ? css(s.color) : s.color) || css(PALETTE[i % PALETTE.length]));
    const raw = align(shown, step); // unstacked values for the tooltip
    let data = raw;
    if (stacked) {
      // Cumulative values per x, drawn back to front so each band is visible.
      const acc = new Array(data[0].length).fill(0);
      data = [data[0], ...data.slice(1).map((ys) => ys.map((v, i) => (acc[i] += v ?? 0)))];
    }
    const [x0, x1] = xRange(data[0][0], data[0][data[0].length - 1], step);
    const span = x1 - x0;
    const dots = showPoints(data[0].length);
    const grid = css('--border');
    const axisText = css('--text-3');
    const font = `11px ${css('--mono')}`;
    const opts = {
      width,
      height,
      padding: [8, 24, 0, 0],
      cursor: { points: { size: 6 }, drag: { x: false, y: false } },
      legend: { show: false },
      scales: { x: { time: true, range: () => [x0, x1] }, y: { range: (u, min, max) => [yMin ?? Math.min(0, min < 0 ? min * 1.1 : 0), yMax ?? (max > 0 ? max * 1.1 : 1)] } },
      axes: [
        { stroke: axisText, font, grid: { show: false }, ticks: { stroke: grid, size: 4 }, values: (u, ticks) => ticks.map((t) => fmtTime(t, span)), space: 90 },
        { stroke: axisText, font, grid: { stroke: grid, width: 1 }, ticks: { show: false }, values: (u, ticks) => ticks.map((t) => (axisFormat || format)(t)), size: yAxisSize(font), space: 32 },
      ],
      series: [
        {},
        ...shown.map((s, i) => ({
          label: s.name,
          stroke: colors[i],
          width: 1.5,
          fill: fill ? colors[i] + (stacked ? '55' : '22') : undefined,
          points: { show: dots && !bars, size: 6 },
          spanGaps: false,
          ...(bars ? { paths: uPlot.paths.bars({ size: [0.7, 40] }), fill: colors[i] + 'cc' } : {}),
        })),
      ],
      hooks: {
        ready: [
          (u) => {
            if (!onPick) return;
            u.over.style.cursor = 'pointer';
            u.over.addEventListener('click', () => {
              const { idx } = u.cursor;
              if (idx != null) onPick(u.data[0][idx]);
            });
          },
        ],
        draw: [
          (u) => {
            const { ctx, bbox } = u;
            // Thresholds: horizontal dashed lines in their color.
            for (const th of thresholds) {
              const y = u.valToPos(th.value, 'y', true);
              if (!Number.isFinite(y) || y < bbox.top || y > bbox.top + bbox.height) continue;
              ctx.save();
              ctx.strokeStyle = css(th.color);
              ctx.lineWidth = 1 * devicePixelRatio;
              ctx.setLineDash([6 * devicePixelRatio, 4 * devicePixelRatio]);
              ctx.beginPath();
              ctx.moveTo(bbox.left, y);
              ctx.lineTo(bbox.left + bbox.width, y);
              ctx.stroke();
              ctx.restore();
            }
            for (const m of markers) {
              const x = u.valToPos(m.t, 'x', true);
              if (!Number.isFinite(x) || x < bbox.left || x > bbox.left + bbox.width) continue;
              ctx.save();
              ctx.strokeStyle = css(m.color || '--c5');
              ctx.lineWidth = 1.5 * devicePixelRatio;
              ctx.setLineDash([4 * devicePixelRatio, 3 * devicePixelRatio]);
              ctx.beginPath();
              ctx.moveTo(x, bbox.top);
              ctx.lineTo(x, bbox.top + bbox.height);
              ctx.stroke();
              ctx.restore();
            }
          },
        ],
        setCursor: [
          (u) => {
            const el = tip.current;
            // uPlot can fire a last cursor event after the chart unmounted.
            if (!el) return;
            const { left, top, idx } = u.cursor;
            if (idx == null || left < 0) {
              el.style.display = 'none';
              return;
            }
            const ts = u.data[0][idx];
            // Series names come from customer telemetry (service.name): build
            // the tooltip with text nodes only, never HTML.
            const head = document.createElement('div');
            head.className = 't';
            head.textContent = new Date(ts * 1000).toLocaleString();
            const nodes = [head];
            shown.forEach((s, i) => {
              const v = raw[i + 1][idx];
              if (v == null) return;
              const row = document.createElement('div');
              row.className = 'r';
              const label = document.createElement('span');
              const sw = document.createElement('i');
              sw.style.background = colors[i];
              label.append(sw, document.createTextNode(s.name || '(unnamed)'));
              const val = document.createElement('b');
              val.textContent = format(v);
              row.append(label, val);
              nodes.push(row);
            });
            if (onPick && pickHint) {
              const hint = document.createElement('div');
              hint.className = 't';
              hint.textContent = pickHint;
              nodes.push(hint);
            }
            el.replaceChildren(...nodes);
            el.style.display = 'block';
            const x = left + 60 > width - 180 ? left - 170 : left + 70;
            el.style.left = `${x}px`;
            el.style.top = `${Math.max(0, top - 10)}px`;
          },
        ],
      },
    };
    // Stacked bands are drawn back to front.
    if (stacked) {
      opts.series = [opts.series[0], ...opts.series.slice(1).reverse()];
      data = [data[0], ...data.slice(1).reverse()];
    }
    const plot = new uPlot(opts, data, host.current);
    return () => plot.destroy();
  }, [shown, width, height, theme, stacked, fill, yMin, yMax, format, empty, step, markers, thresholds, bars, onPick, pickHint]);

  return (
    <div className="chart" ref={wrap}>
      <div ref={host} style={{ height }} />
      <div className="chart-tooltip" ref={tip} style={{ display: 'none' }} />
      {empty && <div className="chart-empty">No data in this time range</div>}
      {legend && (
        <div className="chart-legend" style={{ minHeight: 26 }}>
          {shown.map((s, i) => (
            <span key={s.name}>
              <i style={{ background: s.color?.startsWith('#') ? s.color : `var(${s.color || PALETTE[i % PALETTE.length]})` }} />
              {s.name || '(unnamed)'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tiny inline trend line for tables and KPI tiles. */
export function Sparkline({ points, width = 96, height = 24, color = 'var(--c1)' }) {
  if (!points || points.length < 2) return <svg width={width} height={height} />;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y1 = Math.max(...ys) || 1;
  const pts = points.map(([x, y]) => [((x - x0) / (x1 - x0 || 1)) * width, height - 2 - (y / y1) * (height - 4)]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={`${line}L${width},${height}L0,${height}Z`} fill={color} opacity="0.12" />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/** Latency distribution: one bar per histogram bucket. */
export function Histogram({ buckets, height = 200, format }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((a, b) => a + b.count, 0);
  const label = (b, i) => {
    const lo = i === 0 ? 0 : buckets[i - 1].le;
    return b.le < 0 ? `> ${format(lo)}` : `${format(lo)}–${format(b.le)}`;
  };
  if (total === 0) return <div className="chart" style={{ height }}><div className="chart-empty">No data in this time range</div></div>;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: height - 46, borderBottom: '1px solid var(--border)' }}>
        {buckets.map((b, i) => (
          <div key={i} title={`${label(b, i)}: ${b.count.toLocaleString()} requests (${((b.count / total) * 100).toFixed(1)}%)`}
            style={{ flex: 1, height: `${Math.max(1, (b.count / max) * 100)}%`, background: b.le >= 0 && b.le <= 500 ? 'var(--c1)' : b.le > 0 && b.le <= 2500 ? 'var(--c7)' : 'var(--error)', borderRadius: '3px 3px 0 0', opacity: b.count ? 0.9 : 0.25 }} />
        ))}
      </div>
      <div className="hist-labels" style={{ display: 'flex', gap: 6, paddingTop: 6 }}>
        {buckets.map((b, i) => (
          <div key={i} className="subtle num" style={{ flex: 1, minWidth: 0, fontSize: 11, textAlign: 'center', whiteSpace: 'nowrap' }}>{b.le < 0 ? '> ' + format(buckets[i - 1]?.le || 0) : '≤ ' + format(b.le)}</div>
        ))}
      </div>
      <div className="chart-legend">
        <span><i style={{ background: 'var(--c1)' }} />Satisfied (≤ 500 ms)</span>
        <span><i style={{ background: 'var(--c7)' }} />Tolerating (≤ 2.5 s)</span>
        <span><i style={{ background: 'var(--error)' }} />Frustrated</span>
      </div>
    </div>
  );
}

/** Stacked daily bars (usage per signal). series: [{ name, color, points: [[unixSeconds, value]] }]. */
export function DailyBars({ series, format, height = 200, days = 30 }) {
  const dayKey = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
  const end = new Date();
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(new Date(end.getTime() - i * 86400000).toISOString().slice(0, 10));
  const totals = keys.map((k) => series.map((s) => s.points.filter(([t]) => dayKey(t) === k).reduce((a, [, v]) => a + v, 0)));
  const max = Math.max(1, ...totals.map((t) => t.reduce((a, b) => a + b, 0)));
  const label = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: '56px 1fr', height }}>
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', paddingBottom: 22 }}>
          {[1, 0.5, 0].map((f) => <span key={f} className="subtle num" style={{ fontSize: 11, textAlign: 'right', paddingRight: 8 }}>{format(max * f)}</span>)}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', gap: 3, borderBottom: '1px solid var(--border)', backgroundImage: 'linear-gradient(var(--border) 1px, transparent 1px)', backgroundSize: '100% 50%' }}>
            {keys.map((k, i) => (
              <div key={k} style={{ flex: 1, display: 'flex', flexDirection: 'column-reverse', height: '100%', justifyContent: 'flex-start' }}
                title={`${label(k)}\n${series.map((s, j) => `${s.name}: ${format(totals[i][j])}`).join('\n')}`}>
                {series.map((s, j) => totals[i][j] > 0 && (
                  <div key={s.name} style={{ height: `${(totals[i][j] / max) * 100}%`, minHeight: 2, background: `var(${s.color})`, opacity: 0.9, borderRadius: j === series.length - 1 ? '2px 2px 0 0' : 0 }} />
                ))}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 3, height: 22, alignItems: 'center' }}>
            {keys.map((k, i) => (
              <div key={k} className="subtle num" style={{ flex: 1, fontSize: 10, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'visible' }}>{i % 5 === 4 || i === keys.length - 1 ? label(k) : ''}</div>
            ))}
          </div>
        </div>
      </div>
      <div className="chart-legend">
        {series.map((s) => <span key={s.name}><i style={{ background: `var(${s.color})` }} />{s.name}</span>)}
      </div>
    </div>
  );
}
