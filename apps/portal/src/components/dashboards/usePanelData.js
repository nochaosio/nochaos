import { api } from '../../api.js';
import { useAsync } from '../../lib/hooks.js';
import { substituteVars } from '../../lib/gaps.js';
import { evalFormula } from '../../lib/formula.js';
import { rangeSeconds } from '../../lib/explore.js';
import { panelQueries, promToSeries, reduce, seriesTable } from '../../lib/panels.js';

const INSTANT_VIZ = new Set(['table', 'bar', 'pie']);

/** Whether a metrics panel reads one value per series (instant query). */
export function wantsInstant(panel) {
  const o = panel.options || {};
  if (panel.formula) return false;
  if (INSTANT_VIZ.has(panel.viz)) return true;
  if (panel.viz === 'number' || panel.viz === 'gauge') return !o.sparkline && (!o.reducer || o.reducer === 'last');
  return false;
}

/** Step of a metrics range query over span seconds (what the API caps too). */
const stepFor = (span) => Math.max(60, Math.ceil(span / 300));

/** One query of a panel over a window; answers { series, table, funnel, rows, step, echoed }. */
async function runOne(panel, query, legend, { range, env, from, to, instant }) {
  if (panel.source === 'metrics') {
    const span = from && to ? to - from : rangeSeconds(range);
    const r = await api.queryMetrics({ query, range, env: env || undefined, step: instant ? undefined : stepFor(span), instant: instant ? 'true' : undefined, from, to });
    return { series: promToSeries(r.result || [], legend, instant), step: r.step_seconds || stepFor(span), echoed: r.to != null };
  }
  const r = await api.oql({ query, range, env, from, to });
  const echoed = r.to != null;
  if (r.kind === 'funnel') return { funnel: r, echoed };
  if (r.kind === 'timeseries') return { series: (r.series || []).map((s) => ({ name: s.name, points: s.points })), step: r.step_seconds, compiled: r.compiled, echoed };
  return { table: { columns: r.columns || [], rows: r.rows || [] }, compiled: r.compiled, echoed };
}

/** All queries of a panel over a window, with the formula applied. */
async function runPanel(panel, queries, opts) {
  const instant = panel.source === 'metrics' && wantsInstant(panel);
  const answers = await Promise.all(queries.map((q) => runOne(panel, q.text, q.legend, { ...opts, instant })));
  const byRef = Object.fromEntries(queries.map((q, i) => [q.ref, answers[i]]));
  const first = answers.find((a, i) => !queries[i].hidden) || answers[0];
  let series = null;
  if (panel.formula?.trim() && answers.every((a) => a.series)) {
    series = evalFormula(panel.formula, Object.fromEntries(queries.map((q) => [q.ref, byRef[q.ref].series])), panel.formula_legend || '');
    // Queries not hidden are drawn next to the formula.
    for (const q of queries) if (!q.hidden) series = [...byRef[q.ref].series.map((s) => ({ ...s, name: queries.length > 1 ? `${q.ref}: ${s.name}` : s.name })), ...series];
  } else if (answers.some((a) => a.series)) {
    const visible = queries.filter((q) => !q.hidden && byRef[q.ref].series);
    series = visible.flatMap((q) => byRef[q.ref].series.map((s) => ({ ...s, name: visible.length > 1 ? `${q.ref}: ${s.name}` : s.name })));
  }
  return {
    series,
    table: first?.table || null,
    funnel: first?.funnel || null,
    step: first?.step || 0,
    compiled: first?.compiled || '',
    instant,
    echoed: answers.some((a) => a.echoed),
  };
}

/** The value a stat or gauge shows: reduced first series, or the first number of a table. */
export function statValue(d, reducer = 'last') {
  if (!d) return null;
  if (d.series?.length) return reduce(d.series[0].points, reducer);
  const t = d.table;
  const col = t?.columns?.find((c) => c.numeric);
  const v = col ? t.rows?.[0]?.[col.key] : null;
  return typeof v === 'number' ? v : null;
}

/** Table of an answer: the OQL table, or the series reduced per label set. */
export function tableOf(d, reducer = 'last') {
  if (!d) return null;
  if (d.table) return d.table;
  if (d.series) return seriesTable(d.series, reducer);
  return null;
}

/**
 * Runs a panel's queries for the dashboard window: range (key), env, the
 * zoom window {from, to} when set, the variables, and the refresh tick.
 * With options.delta the same queries run over the previous period too.
 */
export default function usePanelData(panel, { range, env, tick = 0, vars, zoom }) {
  const isText = panel.viz === 'text' || panel.source === 'text';
  const queries = isText ? [] : panelQueries(panel)
    .map((q, i) => ({ ref: q.ref || String.fromCharCode(65 + i), legend: q.legend || '', hidden: !!q.hidden, text: vars?.variables?.length ? substituteVars(q.query || '', panel.source, vars.variables, vars.values, range) : (q.query || '') }))
    .filter((q) => q.text.trim());
  const wantDelta = !!panel.options?.delta && (panel.viz === 'number' || panel.viz === 'gauge');
  const key = JSON.stringify([panel.source, panel.viz, queries, panel.formula, panel.formula_legend, wantsInstant(panel), range, env, tick, zoom, wantDelta]);
  return useAsync(async () => {
    if (isText || queries.length === 0) return null;
    const cur = await runPanel(panel, queries, { range, env, from: zoom?.from, to: zoom?.to });
    if (wantDelta) {
      const now = Math.floor(Date.now() / 1000);
      const to = zoom?.to ?? now;
      const span = zoom ? zoom.to - zoom.from : rangeSeconds(range);
      try {
        const prev = await runPanel(panel, queries, { range, env, from: to - 2 * span, to: to - span });
        // An API without windows answers the current period again: no delta then.
        cur.prev = prev.echoed ? prev : null;
      } catch {
        cur.prev = null;
      }
    }
    return cur;
  }, [key]);
}
