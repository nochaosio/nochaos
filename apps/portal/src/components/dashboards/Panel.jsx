import './dashboards.css';
import { useCallback, useMemo } from 'react';
import { CircleAlert } from '../icons.jsx';
import Markdown from '../Markdown.jsx';
import { funnelBars } from '../../lib/gaps.js';
import { applyOverrides, colorVar, isRowsOQL, panelQueries } from '../../lib/panels.js';
import { panelFormatter } from '../../lib/units.js';
import Chart from './Chart.jsx';
import usePanelData, { statValue, tableOf } from './usePanelData.js';
import { BarGauge, DataTable, Funnel, Gauge, Heatmap, Hint, Pie, Stat } from './Viz.jsx';

const NONE = [];

/** Threshold lines for charts: [{value, color: css var}]. */
function lines(thresholds = []) {
  return thresholds.map((t) => ({ value: t.value, color: colorVar(t.color) })).filter((t) => Number.isFinite(t.value) && t.color);
}

/**
 * The body of a panel: its data drawn with its visualization. ctx carries
 * range, env, tick, vars, zoom and the dashboard interactions (sync,
 * onZoom, onZoomOut).
 */
export function PanelBody({ panel, data: res, ctx = {} }) {
  const fmt = useMemo(() => panelFormatter(panel), [panel]);
  const axisFmt = useMemo(() => panelFormatter(panel, true), [panel]);
  const thr = useMemo(() => lines(panel.thresholds), [panel.thresholds]);
  const d = res?.data;
  const o = panel.options || {};
  const series = useMemo(() => (d?.series ? applyOverrides(d.series, panel.overrides) : null), [d, panel.overrides]);
  const query = panelQueries(panel)[0]?.query || '';

  if (panel.viz === 'text' || panel.source === 'text') return <div className="ds-text"><Markdown text={panel.text || ''} /></div>;
  if (!query.trim()) return <Hint>Pick a metric or write a query to see data.</Hint>;
  if (res?.loading && !d) return <div className="ds-loading"><span /><span /><span /></div>;
  if (!d) return res?.error ? <Hint>The query did not answer.</Hint> : null;
  if (d.funnel) return <Funnel bars={funnelBars(d.funnel)} />;

  switch (panel.viz) {
    case 'number': {
      const v = statValue(series ? { series } : d, o.reducer || 'last');
      const prev = d.prev ? statValue(d.prev.series ? { series: d.prev.series } : d.prev, o.reducer || 'last') : null;
      return <Stat value={v} prev={prev} points={series?.[0]?.points} panel={panel} fmt={fmt} />;
    }
    case 'gauge':
      return <Gauge value={statValue(series ? { series } : d, o.reducer || 'last')} panel={panel} fmt={fmt} />;
    case 'bar': {
      const t = tableOf(series ? { series } : d, o.reducer || 'last');
      return t ? <BarGauge table={t} panel={panel} fmt={fmt} /> : <Hint>No data in the range.</Hint>;
    }
    case 'pie': {
      const t = tableOf(series ? { series } : d, o.reducer || 'last');
      return t ? <Pie table={t} panel={panel} fmt={fmt} /> : <Hint>No data in the range.</Hint>;
    }
    case 'table':
    case 'list': {
      const t = d.table || (series ? tableOf({ series }, o.reducer || 'last') : null);
      return t ? <DataTable table={t} panel={panel} fmt={fmt} list={panel.viz === 'list' || isRowsOQL(query)} /> : <Hint>No data in the range.</Hint>;
    }
    case 'heatmap':
      return series ? <Heatmap series={series} fmt={fmt} /> : <Hint>A heatmap needs a time series: add TIMESERIES, or use a histogram metric.</Hint>;
    default:
      if (!series) {
        return <Hint>{d.table ? 'This query answers a table: pick Table, Bar or Pie, or add TIMESERIES to draw it over time.' : 'No data in the range.'}</Hint>;
      }
      return (
        <Chart series={series} step={d.step} format={fmt} axisFormat={axisFmt} thresholds={thr.length ? thr : NONE}
          kind={panel.viz === 'stacked' ? 'stacked' : panel.viz === 'area' ? 'area' : 'line'} stacked={panel.viz === 'area' || !!o.stacked} points={!!o.points}
          yMin={panel.min ?? undefined} yMax={panel.max ?? undefined} legend={o.legend || {}}
          syncKey={ctx.syncKey} syncMode={ctx.syncMode} onZoom={ctx.onZoom} onZoomOut={ctx.onZoomOut} />
      );
  }
}

/**
 * A panel card: header (title, state, menu; the drag handle in edit mode)
 * and its body filling the rest of the box.
 */
export function PanelCard({ panel, ctx, menu, headProps, editing, children, className = '', onMouseEnter }) {
  const res = usePanelData(panel, ctx);
  const isText = panel.viz === 'text' || panel.source === 'text';
  const bare = isText && !panel.title;
  return (
    <div className={`dp${editing ? ' editing' : ''}${bare ? ' bare' : ''} viz-${panel.viz} ${className}`} onMouseEnter={onMouseEnter}>
      <header className="dp-head" {...headProps}>
        <span className="dp-title ellipsis" title={panel.title}>{panel.title || (isText ? '' : 'Untitled panel')}</span>
        {res.loading && res.data && <span className="dp-busy" aria-label="Loading" />}
        {res.error && <span className="dp-err" title={res.error.message}><CircleAlert /></span>}
        <span className="dp-menu">{menu}</span>
      </header>
      <div className="dp-body">
        <PanelBody panel={panel} data={res} ctx={ctx} />
      </div>
      {children}
    </div>
  );
}

/**
 * One panel in a fixed-height box (notebooks and the editor preview).
 * Kept with the old props: panel, range, env, tick, chartHeight, vars.
 */
export function PanelView({ panel, range, env, tick, chartHeight = 190, vars, actions, zoom }) {
  const ctx = useMemo(() => ({ range, env, tick, vars, zoom }), [range, env, tick, vars, zoom]);
  const height = panel.viz === 'number' ? Math.max(130, chartHeight * 0.7) : chartHeight + 70;
  return (
    <div style={{ height }}>
      <PanelCard panel={panel} ctx={ctx} menu={actions} />
    </div>
  );
}

/** Stable zoom callbacks for a dashboard. */
export function useZoom(setZoom) {
  const onZoom = useCallback((from, to) => setZoom({ from, to }), [setZoom]);
  const onZoomOut = useCallback(() => setZoom(null), [setZoom]);
  return { onZoom, onZoomOut };
}
