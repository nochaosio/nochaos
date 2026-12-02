import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { showPoints, xRange } from '../../lib/timechart.js';
import { seriesStats } from '../../lib/panels.js';
import { PALETTE } from '../TimeChart.jsx';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const colorOf = (s, i) => (s.color?.startsWith('--') ? s.color : PALETTE[i % PALETTE.length]);

/** Re-renders when the theme changes, so canvas colors follow. */
function useThemeVersion() {
  const [v, setV] = useState(0);
  useEffect(() => {
    const mo = new MutationObserver(() => setV((x) => x + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-omarchy', 'style', 'class'] });
    return () => mo.disconnect();
  }, []);
  return v;
}

function useSize(ref) {
  const [s, setS] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setS({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return s;
}

/** Series on one sorted x axis; missing steps become gaps. */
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
  if (span > 2 * 86400) return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  if (span > 86400) return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${hm}`;
  return hm;
};

let measureCtx;
function yAxisSize(font) {
  return (u, values) => {
    if (!values?.length) return 48;
    measureCtx ??= document.createElement('canvas').getContext('2d');
    measureCtx.font = font;
    return Math.max(36, Math.ceil(Math.max(...values.map((v) => measureCtx.measureText(String(v)).width))) + 12);
  };
}

const LEGEND_LABEL = { last: 'Last', avg: 'Mean', max: 'Max', min: 'Min', sum: 'Total' };
const NONE = [];

/**
 * Time series chart of a dashboard panel on uPlot: fills its box, draws
 * lines, areas or bars (stacked or not), threshold lines, a shared
 * crosshair (syncKey), drag-to-zoom (onZoom(from, to)), double click to zoom
 * out, and a legend (list or table, bottom or right) where a click isolates
 * a series and Ctrl/Cmd+click adds or removes one.
 */
export default function Chart({
  series, step = 0, kind = 'line', stacked = false, points = false, format = String, axisFormat,
  thresholds = NONE, yMin, yMax, legend = {}, syncKey, syncMode = 'off', onZoom, onZoomOut, maxSeries = 20,
}) {
  const box = useRef(null);
  const host = useRef(null);
  const tip = useRef(null);
  const hovering = useRef(false);
  const { w, h } = useSize(host);
  const theme = useThemeVersion();
  const [hidden, setHidden] = useState(() => new Set());
  const shown = useMemo(() => series.slice(0, maxSeries), [series, maxSeries]);
  const empty = shown.every((s) => s.points.length === 0);
  const mode = legend.mode || 'list';
  const place = legend.placement || 'bottom';
  const values = legend.values || NONE;

  // Forget isolated series that are gone.
  useEffect(() => {
    setHidden((hd) => {
      const names = new Set(shown.map((s) => s.name));
      const next = new Set([...hd].filter((n) => names.has(n)));
      return next.size === hd.size ? hd : next;
    });
  }, [shown]);

  useEffect(() => {
    if (!w || !h || empty) return undefined;
    const colors = shown.map((s, i) => css(colorOf(s, i)));
    const raw = align(shown, step);
    let data = raw;
    const stack = stacked || kind === 'stacked';
    if (stack) {
      const acc = new Array(data[0].length).fill(0);
      data = [data[0], ...data.slice(1).map((ys, si) => ys.map((v, i) => (hidden.has(shown[si].name) ? acc[i] : (acc[i] += v ?? 0))))];
    }
    const [x0, x1] = xRange(data[0][0], data[0][data[0].length - 1], step);
    const span = x1 - x0;
    const dots = points || showPoints(data[0].length);
    const grid = css('--border');
    const axisText = css('--text-3');
    const font = `11px ${css('--mono')}`;
    const bars = kind === 'stacked' || kind === 'bars';
    const fillAlpha = kind === 'area' ? (stack ? '66' : '2e') : stack ? '55' : '';
    const opts = {
      width: w,
      height: h,
      padding: [6, 12, 0, 0],
      legend: { show: false },
      cursor: {
        points: { size: 6 },
        drag: { x: !!onZoom, y: false, setScale: false },
        sync: syncKey && syncMode !== 'off' ? { key: syncKey, setSeries: false } : undefined,
      },
      select: { show: !!onZoom },
      scales: {
        x: { time: true, range: () => [x0, x1] },
        y: { range: (u, min, max) => [yMin ?? Math.min(0, min < 0 ? min * 1.1 : 0), yMax ?? (max > 0 ? max * 1.1 : 1)] },
      },
      axes: [
        { stroke: axisText, font, grid: { show: false }, ticks: { stroke: grid, size: 4 }, values: (u, ticks) => ticks.map((t) => fmtTime(t, span)), space: 70 },
        { stroke: axisText, font, grid: { stroke: grid, width: 1 }, ticks: { show: false }, values: (u, ticks) => ticks.map((t) => (axisFormat || format)(t)), size: yAxisSize(font), space: 28 },
      ],
      series: [
        {},
        ...shown.map((s, i) => ({
          label: s.name,
          show: !hidden.has(s.name),
          stroke: colors[i],
          width: 1.5,
          fill: fillAlpha ? colors[i] + fillAlpha : undefined,
          points: { show: dots && !bars, size: 5 },
          spanGaps: false,
          ...(bars ? { paths: uPlot.paths.bars({ size: [0.75, 40] }), fill: colors[i] + 'cc', width: 0 } : {}),
        })),
      ],
      hooks: {
        ready: [(u) => {
          u.over.addEventListener('mouseenter', () => { hovering.current = true; });
          u.over.addEventListener('mouseleave', () => { hovering.current = false; });
          if (onZoomOut) u.over.addEventListener('dblclick', () => onZoomOut());
        }],
        setSelect: [(u) => {
          if (!onZoom) return;
          const { left, width } = u.select;
          if (width > 4) {
            const from = Math.floor(u.posToVal(left, 'x'));
            const to = Math.ceil(u.posToVal(left + width, 'x'));
            if (to - from >= 60) onZoom(from, to);
          }
          u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
        }],
        draw: [(u) => {
          const { ctx, bbox } = u;
          for (const th of thresholds) {
            const y = u.valToPos(th.value, 'y', true);
            if (!Number.isFinite(y) || y < bbox.top || y > bbox.top + bbox.height) continue;
            ctx.save();
            ctx.strokeStyle = css(th.color);
            ctx.lineWidth = devicePixelRatio;
            ctx.setLineDash([6 * devicePixelRatio, 4 * devicePixelRatio]);
            ctx.beginPath();
            ctx.moveTo(bbox.left, y);
            ctx.lineTo(bbox.left + bbox.width, y);
            ctx.stroke();
            ctx.restore();
          }
        }],
        setCursor: [(u) => {
          const el = tip.current;
          if (!el) return;
          const { left, top, idx } = u.cursor;
          const showTip = hovering.current || syncMode === 'tooltip';
          if (idx == null || left < 0 || !showTip) {
            el.style.display = 'none';
            return;
          }
          const head = document.createElement('div');
          head.className = 't';
          head.textContent = new Date(u.data[0][idx] * 1000).toLocaleString();
          const rows = shown.map((s, i) => ({ s, i, v: raw[i + 1][idx] })).filter((r) => r.v != null && !hidden.has(r.s.name)).sort((a, b) => b.v - a.v).slice(0, 12);
          // Series names come from telemetry: text nodes only, never HTML.
          const nodes = [head, ...rows.map(({ s, i, v }) => {
            const row = document.createElement('div');
            row.className = 'r';
            const label = document.createElement('span');
            const sw = document.createElement('i');
            sw.style.background = colors[i];
            label.append(sw, document.createTextNode(s.name || '(unnamed)'));
            const val = document.createElement('b');
            val.textContent = format(v);
            row.append(label, val);
            return row;
          })];
          el.replaceChildren(...nodes);
          el.style.display = 'block';
          const tw = el.offsetWidth || 180;
          const x = left + 16 + tw > w ? Math.max(0, left - tw - 12) : left + 16;
          el.style.left = `${x}px`;
          el.style.top = `${Math.max(0, Math.min(top - 10, h - el.offsetHeight))}px`;
        }],
      },
    };
    if (stack) {
      opts.series = [opts.series[0], ...opts.series.slice(1).reverse()];
      data = [data[0], ...data.slice(1).reverse()];
    }
    const plot = new uPlot(opts, data, host.current);
    return () => plot.destroy();
  }, [shown, w, h, theme, kind, stacked, points, yMin, yMax, format, axisFormat, empty, step, thresholds, hidden, syncKey, syncMode, onZoom, onZoomOut]);

  const toggle = (name, add) => {
    setHidden((hd) => {
      const names = shown.map((s) => s.name);
      if (add) {
        const next = new Set(hd);
        if (next.has(name)) next.delete(name); else next.add(name);
        return next.size >= names.length ? new Set() : next;
      }
      const isolated = hd.size === names.length - 1 && !hd.has(name);
      return isolated ? new Set() : new Set(names.filter((n) => n !== name));
    });
  };

  const stats = useMemo(() => (mode === 'table' || values.length ? shown.map((s) => seriesStats(s.points)) : []), [shown, mode, values]);
  const cols = mode === 'table' && values.length === 0 ? ['last'] : values;

  const legendEl = mode === 'hidden' || shown.length === 0 ? null : mode === 'table' ? (
    <div className={`dc-legend-table ${place}`}>
      <table>
        <thead><tr><th>Series</th>{cols.map((c) => <th key={c} className="num">{LEGEND_LABEL[c]}</th>)}</tr></thead>
        <tbody>
          {shown.map((s, i) => (
            <tr key={s.name} className={hidden.has(s.name) ? 'off' : ''} onClick={(e) => toggle(s.name, e.ctrlKey || e.metaKey)} title="Click to isolate, Ctrl or Cmd+click to add or remove">
              <td><span className="dc-sw" style={{ background: `var(${colorOf(s, i)})` }} /><span className="ellipsis">{s.name || '(unnamed)'}</span></td>
              {cols.map((c) => <td key={c} className="num">{format(stats[i]?.[c])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <div className={`dc-legend ${place}`}>
      {shown.map((s, i) => (
        <button type="button" key={s.name} className={hidden.has(s.name) ? 'off' : ''} onClick={(e) => toggle(s.name, e.ctrlKey || e.metaKey)} title="Click to isolate, Ctrl or Cmd+click to add or remove">
          <span className="dc-sw" style={{ background: `var(${colorOf(s, i)})` }} />
          <span className="ellipsis">{s.name || '(unnamed)'}</span>
          {values.map((c) => <span key={c} className="dc-lv">{LEGEND_LABEL[c]} <b>{format(stats[i]?.[c])}</b></span>)}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`dc ${place === 'right' && legendEl ? 'right' : ''}`} ref={box}>
      <div className="dc-plot">
        <div className="dc-host" ref={host} />
        <div className="chart-tooltip" ref={tip} style={{ display: 'none' }} />
        {empty && <div className="chart-empty">No data in this time range</div>}
      </div>
      {legendEl}
    </div>
  );
}
