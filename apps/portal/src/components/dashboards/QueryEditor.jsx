import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAsync } from '../../lib/hooks.js';
import { AGGS, builderFor, builderLegend, buildPromQL, FUNCS, OPS, parsePromQL, WINDOWS } from '../../lib/promql.js';
import { buildOQL, FIELDS, newBuilder, OQL_AGGS, OQL_OPS, parseOQL, STEPS, VALUES } from '../../lib/oqlbuild.js';
import { Eye, Plus, Trash2, X } from '../icons.jsx';
import Combo from './Combo.jsx';

/** Builder / Code switch of one query. */
function ModeSwitch({ mode, onMode, canBuild }) {
  return (
    <div className="segmented" role="group" aria-label="Editor mode">
      <button type="button" className={mode === 'builder' ? 'on' : ''} disabled={!canBuild} title={canBuild ? 'Build the query with pickers' : 'This query uses syntax the builder cannot show'} onClick={() => onMode('builder')}>Builder</button>
      <button type="button" className={mode === 'code' ? 'on' : ''} onClick={() => onMode('code')}>Code</button>
    </div>
  );
}

/** Chips of labels or fields with a picker to add one. */
function Chips({ values, onChange, options, placeholder, max = 8 }) {
  return (
    <div className="qb-chips">
      {values.map((v) => (
        <span key={v} className="qb-chip">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X /></button></span>
      ))}
      {values.length < max && (
        <Combo value="" options={options.filter((o) => !values.includes(o))} placeholder={placeholder} width={150}
          onChange={(v) => v.trim() && !values.includes(v.trim()) && onChange([...values, v.trim()])} />
      )}
    </div>
  );
}

/** Values of a label for the filter value picker. */
function LabelValue({ metric, label, value, onChange, range }) {
  const vals = useAsync(() => (metric && label ? api.metricLabels({ label, match: metric, range }) : Promise.resolve({ values: [] })), [metric, label, range]);
  return <Combo value={value} options={vals.data?.values || []} placeholder="value" onChange={onChange} />;
}

/** The PromQL builder of one query. */
function PromBuilder({ b, onChange, names, range }) {
  const labels = useAsync(() => (b.metric ? api.metricLabels({ label: '*', match: b.metric, range }) : Promise.resolve({ values: [] })), [b.metric, range]);
  const labelNames = (labels.data?.values || []).filter((l) => l !== '__name__');
  const set = (patch) => onChange({ ...b, ...patch });
  const filters = b.filters || [];
  const setFilter = (i, patch) => set({ filters: filters.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  return (
    <div className="qb">
      <div className="qb-row">
        <span className="qb-label">Metric</span>
        <Combo value={b.metric} options={names} placeholder="Search metrics" mono className="grow" ariaLabel="Metric"
          onChange={(m) => onChange(m === b.metric ? b : { ...builderFor(m), filters: b.filters, by: b.by })} />
      </div>
      <div className="qb-row">
        <span className="qb-label">Filter</span>
        <div className="qb-list">
          {filters.map((f, i) => (
            <div key={i} className="qb-cond">
              <Combo value={f.label} options={labelNames} placeholder="label" onChange={(v) => setFilter(i, { label: v })} />
              <select className="input op" value={f.op} onChange={(e) => setFilter(i, { op: e.target.value })}>{OPS.map((o) => <option key={o}>{o}</option>)}</select>
              <LabelValue metric={b.metric} label={f.label} value={f.value} range={range} onChange={(v) => setFilter(i, { value: v })} />
              <button type="button" className="btn icon sm" aria-label="Remove filter" onClick={() => set({ filters: filters.filter((_, j) => j !== i) })}><X /></button>
            </div>
          ))}
          <button type="button" className="btn sm ghost" disabled={!b.metric} onClick={() => set({ filters: [...filters, { label: '', op: '=', value: '' }] })}><Plus />Filter</button>
        </div>
      </div>
      <div className="qb-row">
        <span className="qb-label">Function</span>
        <select className="input" value={b.fn} onChange={(e) => set({ fn: e.target.value })}>{FUNCS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {b.fn && <select className="input" aria-label="Window" value={b.window} onChange={(e) => set({ window: e.target.value })}>{WINDOWS.map((w) => <option key={w} value={w}>{w === '$__range' ? 'whole range' : `over ${w}`}</option>)}</select>}
        <span className="qb-label inline">Aggregate</span>
        <select className="input" value={b.agg} onChange={(e) => set({ agg: e.target.value })}>{AGGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      {b.agg && (
        <div className="qb-row">
          <span className="qb-label">By</span>
          <Chips values={b.by || []} onChange={(by) => set({ by })} options={labelNames} placeholder="label" />
        </div>
      )}
    </div>
  );
}

/** The builder of a logs, spans or events query. */
function OqlBuilder({ b, onChange }) {
  const fields = FIELDS[b.source] || [];
  const set = (patch) => onChange({ ...b, ...patch });
  const setAgg = (i, patch) => set({ aggs: b.aggs.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const setCond = (i, patch) => set({ where: b.where.map((w, j) => (j === i ? { ...w, ...patch } : w)) });
  return (
    <div className="qb">
      <div className="qb-row">
        <span className="qb-label">Show</span>
        <div className="qb-list">
          {b.aggs.map((a, i) => (
            <div key={i} className="qb-cond">
              <select className="input" value={a.fn} onChange={(e) => setAgg(i, { fn: e.target.value, field: e.target.value === 'count' ? '' : a.field || (b.source === 'spans' ? 'duration' : '') })}>
                {OQL_AGGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              {a.fn !== 'count' && <Combo value={a.field} options={fields} placeholder="field" onChange={(v) => setAgg(i, { field: v })} />}
              <input className="input alias" placeholder="as (name)" value={a.alias || ''} onChange={(e) => setAgg(i, { alias: e.target.value })} />
              {b.aggs.length > 1 && <button type="button" className="btn icon sm" aria-label="Remove" onClick={() => set({ aggs: b.aggs.filter((_, j) => j !== i) })}><X /></button>}
            </div>
          ))}
          {b.aggs.length < 4 && <button type="button" className="btn sm ghost" onClick={() => set({ aggs: [...b.aggs, { fn: 'count', field: '', alias: '' }] })}><Plus />Aggregation</button>}
        </div>
      </div>
      <div className="qb-row">
        <span className="qb-label">From</span>
        <span className="qb-static">{b.source}</span>
      </div>
      <div className="qb-row">
        <span className="qb-label">Where</span>
        <div className="qb-list">
          {b.where.map((w, i) => (
            <div key={i} className="qb-cond">
              <Combo value={w.field} options={fields} placeholder="field" onChange={(v) => setCond(i, { field: v })} />
              <select className="input op" value={w.op} onChange={(e) => setCond(i, { op: e.target.value })}>{OQL_OPS.map((o) => <option key={o}>{o}</option>)}</select>
              <Combo value={w.value} options={VALUES[w.field] || []} placeholder="value" onChange={(v) => setCond(i, { value: v })} />
              <button type="button" className="btn icon sm" aria-label="Remove condition" onClick={() => set({ where: b.where.filter((_, j) => j !== i) })}><X /></button>
            </div>
          ))}
          <button type="button" className="btn sm ghost" onClick={() => set({ where: [...b.where, { field: b.source === 'logs' ? 'level' : b.source === 'events' ? 'type' : 'service', op: '=', value: '' }] })}><Plus />Condition</button>
        </div>
      </div>
      <div className="qb-row">
        <span className="qb-label">By</span>
        <Chips values={b.by} onChange={(by) => set({ by })} options={fields} placeholder="field" max={2} />
      </div>
      <div className="qb-row">
        <span className="qb-label">Over time</span>
        <label className="qb-check"><input type="checkbox" checked={b.timeseries} onChange={(e) => set({ timeseries: e.target.checked })} />Time series</label>
        {b.timeseries ? (
          <select className="input" aria-label="Bucket" value={b.step} onChange={(e) => set({ step: e.target.value })}>{STEPS.map((s) => <option key={s} value={s}>{s ? `every ${s}` : 'automatic buckets'}</option>)}</select>
        ) : (
          <input className="input" type="number" min="1" max="1000" placeholder="limit" style={{ width: 90 }} value={b.limit} onChange={(e) => set({ limit: e.target.value })} />
        )}
      </div>
    </div>
  );
}

/**
 * One query of a panel (A, B, C...): builder or code, its legend, hide and
 * remove. metricNames is the account's metric list (metrics source).
 */
export function QueryRow({ source, q, onChange, onRemove, canRemove, metricNames, range, onRun }) {
  const isMetrics = source === 'metrics';
  const parsed = isMetrics ? parsePromQL(q.query) : parseOQL(q.query);
  const [mode, setMode] = useState(() => (!q.query.trim() || parsed ? 'builder' : 'code'));
  const [b, setB] = useState(() => parsed || (isMetrics ? builderFor('') : newBuilder(source)));
  // A new source (or an example) resets the builder from the text.
  useEffect(() => {
    const p = isMetrics ? parsePromQL(q.query) : parseOQL(q.query);
    if (p) setB(p);
    else if (!q.query.trim()) setB(isMetrics ? builderFor('') : newBuilder(source));
    else setMode('code');
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromBuilder = (nb) => {
    setB(nb);
    const text = isMetrics ? buildPromQL(nb) : buildOQL(nb);
    const patch = { query: text };
    // The legend follows the builder's by labels until someone writes one.
    if (isMetrics && (!q.legend || q.legend === builderLegend(b))) patch.legend = builderLegend(nb);
    onChange({ ...q, ...patch });
  };
  const switchMode = (m) => {
    if (m === 'builder') {
      const p = isMetrics ? parsePromQL(q.query) : parseOQL(q.query);
      if (!p && q.query.trim()) return;
      if (p) setB(p);
    }
    setMode(m);
  };
  return (
    <div className={`qr${q.hidden ? ' hidden' : ''}`}>
      <div className="qr-head">
        <span className="qr-ref">{q.ref}</span>
        <ModeSwitch mode={mode} onMode={switchMode} canBuild={!q.query.trim() || !!parsed} />
        {isMetrics && (
          <input className="input mono qr-legend" placeholder="Legend, e.g. {{service_name}}" value={q.legend || ''} onChange={(e) => onChange({ ...q, legend: e.target.value })} aria-label="Legend" />
        )}
        <span className="grow" />
        <button type="button" className={`btn icon sm${q.hidden ? ' on' : ''}`} title={q.hidden ? 'Show this query on the panel' : 'Hide this query (keep it for a formula)'} onClick={() => onChange({ ...q, hidden: !q.hidden })}><Eye /></button>
        {canRemove && <button type="button" className="btn icon sm" title="Remove query" onClick={onRemove}><Trash2 /></button>}
      </div>
      {mode === 'builder'
        ? (isMetrics ? <PromBuilder b={b} onChange={fromBuilder} names={metricNames} range={range} /> : <OqlBuilder b={b} onChange={fromBuilder} />)
        : (
          <textarea className="input mono qr-code" rows={Math.min(8, Math.max(3, q.query.split('\n').length + 1))} spellCheck={false} value={q.query}
            placeholder={isMetrics ? 'PromQL, e.g. sum by (service_name) (rate(http_server_requests_total[5m]))' : `count() FROM ${source} BY service TIMESERIES`}
            onChange={(e) => onChange({ ...q, query: e.target.value })}
            onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); onRun?.(); } }} />
        )}
    </div>
  );
}
