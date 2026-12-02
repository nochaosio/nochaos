import { useMemo, useState } from 'react';
import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight } from '../icons.jsx';
import { arcPath, gaugeShare } from '../../lib/boards.js';
import { barsOfTable, bucketBound, deltaPct, heatmapOf, sortRows, thresholdVar } from '../../lib/panels.js';
import { formatValue } from '../../lib/units.js';
import { PALETTE } from '../TimeChart.jsx';

const pal = (i) => `var(${PALETTE[i % PALETTE.length]})`;

/** Background sparkline of a stat: an area under the points. */
function Spark({ points, color }) {
  const pts = (points || []).filter(([, v]) => Number.isFinite(v));
  if (pts.length < 2) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(0, ...ys);
  const y1 = Math.max(...ys);
  const W = 100;
  const H = 40;
  const sx = (x) => ((x - x0) / (x1 - x0 || 1)) * W;
  const sy = (y) => H - ((y - y0) / (y1 - y0 || 1)) * (H - 4) - 1;
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(2)},${sy(y).toFixed(2)}`).join('');
  return (
    <svg className="ds-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line}L${W},${H}L0,${H}Z`} fill={color} opacity="0.16" />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" opacity="0.8" />
    </svg>
  );
}

/**
 * Single value: a big number sized to the panel, the change against the
 * previous period, a background sparkline and a color from thresholds.
 */
export function Stat({ value, prev, points, panel, fmt }) {
  const o = panel.options || {};
  const color = thresholdVar(value, panel.thresholds);
  const mode = o.color_mode || 'value';
  const delta = o.delta ? deltaPct(value, prev) : null;
  const good = delta === null || Math.abs(delta) < 0.05 ? 'flat' : (delta > 0) === ((o.better || 'up') === 'up') ? 'good' : 'bad';
  const Arrow = delta === null || Math.abs(delta) < 0.05 ? null : delta > 0 ? ArrowUpRight : ArrowDownRight;
  const tint = color && mode === 'background';
  return (
    <div className={`ds-stat${tint ? ' tinted' : ''}`} style={tint ? { '--tint': `var(${color})` } : undefined}>
      {o.sparkline && <Spark points={points} color={color ? `var(${color})` : 'var(--c1)'} />}
      <div className="ds-stat-value" style={color && mode !== 'none' ? { color: `var(${color})` } : undefined} title={value === null ? 'No data in the range' : String(value)}>
        {fmt(value)}
      </div>
      {o.delta && delta !== null && (
        <div className={`ds-delta ${good}`} title="Change against the previous period of the same length">
          {Arrow && <Arrow />}
          {`${delta > 0 ? '+' : ''}${Math.abs(delta) >= 100 ? delta.toFixed(0) : delta.toFixed(1)}%`}
          <span className="subtle">vs previous period</span>
        </div>
      )}
    </div>
  );
}

/** Half-circle gauge with the threshold bands on its rim. */
export function Gauge({ value, panel, fmt }) {
  const unit = panel.unit || '';
  const lo = Number.isFinite(panel.min) ? panel.min : 0;
  const hi = Number.isFinite(panel.max) ? panel.max : unit === 'percentunit' ? 1 : 100;
  const share = gaugeShare(value, panel.min, panel.max, unit);
  const color = thresholdVar(value, panel.thresholds) || '--c1';
  const r = 70;
  const len = Math.PI * r;
  const arc = 'M 10 82 A 70 70 0 0 1 150 82';
  const bands = [...(panel.thresholds || [])].sort((a, b) => a.value - b.value);
  const segs = bands.map((t, i) => {
    const a = Math.max(0, Math.min(1, (t.value - lo) / (hi - lo || 1)));
    const b = i + 1 < bands.length ? Math.max(0, Math.min(1, (bands[i + 1].value - lo) / (hi - lo || 1))) : 1;
    return { a, b, color: thresholdVar(t.value, [t]) };
  }).filter((s) => s.b > s.a && s.color);
  const short = (v) => formatValue(v, unit, { compact: true, suffix: panel.unit_suffix });
  return (
    <div className="ds-gauge" title={share === null ? 'No data in the range' : `${fmt(value)} of ${short(lo)} to ${short(hi)}`}>
      <svg viewBox="0 0 160 96" role="img" aria-label={fmt(value)}>
        <path d={arc} fill="none" stroke="var(--surface-2)" strokeWidth="14" />
        {segs.map((s) => (
          <path key={s.a} d="M 3 82 A 77 77 0 0 1 157 82" fill="none" stroke={`var(${s.color})`} strokeWidth="3"
            strokeDasharray={`0 ${s.a * Math.PI * 77} ${(s.b - s.a) * Math.PI * 77} ${Math.PI * 77}`} />
        ))}
        {share !== null && <path d={arc} fill="none" stroke={`var(${color})`} strokeWidth="14" strokeDasharray={`${share * len} ${len}`} />}
        <text x="80" y="76" textAnchor="middle" className="ds-gauge-text" fill={`var(${color === '--c1' ? '--text' : color})`}>{fmt(value)}</text>
      </svg>
      <div className="ds-gauge-scale subtle small"><span>{short(lo)}</span><span>{short(hi)}</span></div>
    </div>
  );
}

/** Top list: one bar per row, colored by thresholds or the palette. */
export function BarGauge({ table, panel, fmt }) {
  const bars = barsOfTable(table, 50);
  if (!bars) return <Hint>Bars need a number per group: add BY to the query.</Hint>;
  if (!bars.length) return <Hint>No data in the range.</Hint>;
  return (
    <div className="ds-bars">
      {bars.map((b, i) => {
        const c = thresholdVar(b.value, panel.thresholds);
        return (
          <div key={`${b.name}${i}`} className="ds-bar" title={`${b.name}: ${fmt(b.value)}`}>
            <span className="ds-bar-name ellipsis">{b.name}</span>
            <span className="ds-bar-track"><span className="ds-bar-fill" style={{ width: `${Math.max(1.5, b.share * 100)}%`, background: c ? `var(${c})` : pal(panel.thresholds?.length ? 0 : i) }} /></span>
            <span className="ds-bar-value num">{fmt(b.value)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Pie or donut of up to 8 slices and Other, with a legend. */
export function Pie({ table, panel, fmt }) {
  const slices = useMemo(() => {
    const bars = barsOfTable(table, 1000);
    if (!bars) return null;
    const pos = bars.filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
    const head = pos.slice(0, 8);
    const rest = pos.slice(8).reduce((n, b) => n + b.value, 0);
    if (rest > 0) head.push({ name: 'Other', value: rest });
    const total = head.reduce((n, b) => n + b.value, 0);
    return { total, list: head.map((b) => ({ ...b, share: total > 0 ? b.value / total : 0 })) };
  }, [table]);
  if (!slices) return <Hint>A pie needs a number per group: add BY to the query.</Hint>;
  if (!slices.list.length) return <Hint>No data in the range.</Hint>;
  const donut = !!panel.options?.donut;
  let a = 0;
  return (
    <div className="ds-pie">
      <div className="ds-pie-chart">
        <svg viewBox="0 0 120 120" role="img" aria-label="Pie chart">
          {slices.list.map((sl, i) => {
            const a0 = a;
            a += sl.share * Math.PI * 2;
            return <path key={sl.name} d={arcPath(a0, a, 60)} fill={pal(i)} stroke="var(--surface)" strokeWidth="1"><title>{`${sl.name}: ${fmt(sl.value)}`}</title></path>;
          })}
          {donut && <circle cx="60" cy="60" r="38" fill="var(--surface)" />}
          {donut && <text x="60" y="64" textAnchor="middle" className="ds-pie-total">{formatValue(slices.total, panel.unit || '', { compact: true, suffix: panel.unit_suffix })}</text>}
        </svg>
      </div>
      <ul className="ds-pie-legend">
        {slices.list.map((sl, i) => (
          <li key={sl.name} title={sl.name}>
            <i style={{ background: pal(i) }} />
            <span className="ellipsis grow">{sl.name}</span>
            <span className="num small">{fmt(sl.value)}</span>
            <span className="subtle small num">{Math.round(sl.share * 1000) / 10}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const countText = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US'));

/** Sortable table; numbers in the panel unit, colored by thresholds. */
export function DataTable({ table, panel, fmt, list = false }) {
  const [sort, setSort] = useState(null);
  const cols = table.columns || [];
  // Whole-number columns (counts) keep no unit.
  const intCols = useMemo(() => new Set(cols.filter((c) => c.numeric && table.rows.length > 0 && table.rows.every((r) => r[c.key] === null || Number.isInteger(r[c.key]))).map((c) => c.key)), [table, cols]);
  const rows = useMemo(() => (sort ? sortRows(table.rows, sort.key, sort.dir) : table.rows).slice(0, list ? 1000 : 500), [table, sort, list]);
  if (!table.rows.length) return <Hint>No data in the range.</Hint>;
  const colorMode = panel.options?.color_mode || 'value';
  const click = (key) => setSort((s) => (s?.key === key ? (s.dir === 'desc' ? { key, dir: 'asc' } : null) : { key, dir: 'desc' }));
  return (
    <div className="ds-table-wrap">
      <table className={`ds-table${list ? ' list' : ''}`}>
        <thead>
          <tr>{cols.map((c) => (
            <th key={c.key} className={c.numeric ? 'num' : ''} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              <button type="button" onClick={() => click(c.key)}>
                {c.label}
                {sort?.key === c.key && (sort.dir === 'asc' ? <ArrowUp /> : <ArrowDown />)}
              </button>
            </th>
          ))}</tr>
        </thead>
        <tbody>
          {rows.map((r, j) => (
            <tr key={j}>{cols.map((c, i) => {
              const v = r[c.key];
              const color = c.numeric ? thresholdVar(v, panel.thresholds) : null;
              const style = color && colorMode === 'background' ? { background: `color-mix(in srgb, var(${color}) 22%, transparent)` } : color && colorMode !== 'none' ? { color: `var(${color})` } : undefined;
              const level = list && /^(level|severity)$/i.test(c.label) ? String(v || '').toLowerCase() : '';
              return (
                <td key={c.key} style={style} className={`${c.numeric ? 'num' : c.kind === 'time' ? 'subtle nowrap' : i === 0 && !list ? 'strong' : ''}${level ? ` lvl lvl-${level}` : ''}`}>
                  {c.kind === 'time' ? (v ? new Date(v).toLocaleString() : '') : c.numeric ? (intCols.has(c.key) ? countText(v) : fmt(v)) : String(v ?? '')}
                </td>
              );
            })}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A bucket's upper bound in the panel unit, or the series name. */
function bucketLabel(name, fmt) {
  const b = bucketBound(name);
  if (b === Infinity) return '+Inf';
  return Number.isFinite(b) && /[.e]/.test(name) ? `≤ ${fmt(b)}` : name;
}

/** Heatmap: one row per series (buckets ordered by their bound), time across. */
export function Heatmap({ series, fmt }) {
  const h = useMemo(() => heatmapOf(series), [series]);
  if (!h.rows.length || !h.xs.length) return <Hint>No data in the range.</Hint>;
  const cols = h.xs.length;
  const t = (i) => new Date(h.xs[i] * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const labelEvery = Math.max(1, Math.ceil(h.rows.length / 8));
  return (
    <div className="ds-heat">
      <div className="ds-heat-y">
        {h.rows.map((r, i) => <span key={`${r.name}${i}`} className="ellipsis" title={r.name}>{i % labelEvery === 0 ? bucketLabel(r.name, fmt) : ''}</span>)}
      </div>
      <div className="ds-heat-main">
        <svg viewBox={`0 0 ${cols} ${h.rows.length}`} preserveAspectRatio="none" role="img" aria-label="Heatmap">
          {h.rows.map((r, y) => r.values.map((v, x) => (v === null || v <= 0 ? null : (
            <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill="var(--c1)" fillOpacity={0.12 + 0.88 * Math.sqrt(v / (h.max || 1))}>
              <title>{`${r.name}, ${new Date(h.xs[x] * 1000).toLocaleString()}: ${fmt(v)}`}</title>
            </rect>
          ))))}
        </svg>
        <div className="ds-heat-x subtle"><span>{t(0)}</span><span>{t(Math.floor(cols / 2))}</span><span>{t(cols - 1)}</span></div>
      </div>
    </div>
  );
}

/** Funnel steps with the share of the first and the previous step. */
export function Funnel({ bars }) {
  if (bars.every((b) => b.count === 0)) return <Hint>No one reached the first step in the range.</Hint>;
  return (
    <div className="ds-bars">
      {bars.map((b) => (
        <div key={b.step} className="ds-bar funnel" title={`${b.step}: ${countText(b.count)}`}>
          <span className="ds-bar-name ellipsis">{b.step}</span>
          <span className="ds-bar-track"><span className="ds-bar-fill" style={{ width: `${Math.max(1, b.share * 100)}%`, background: 'var(--c1)' }} /></span>
          <span className="ds-bar-value num">{countText(b.count)}{b.ofFirst !== null && b.ofFirst !== undefined ? <span className="subtle"> {b.ofFirst}%</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

export function Hint({ children }) {
  return <div className="ds-hint subtle small">{children}</div>;
}
