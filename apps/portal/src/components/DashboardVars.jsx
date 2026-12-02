import { Plus, Trash2 } from './icons.jsx';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ALL, defaultValue, newVariable, varOptions } from '../lib/gaps.js';
import { Card, Field, Segmented } from './ui.jsx';

/**
 * The variable pickers above a dashboard (module templates). Values live in
 * the URL as ?var-name=value, so a link opens the board on the same choice.
 */
export function VariablesBar({ variables = [], values, onChange, range, env }) {
  if (!variables.length) return null;
  return (
    <div className="row db-vars" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
      {variables.map((v) => (
        <VariablePicker key={v.name} v={v} value={values[v.name] ?? defaultValue(v)} range={range} env={env}
          onChange={(val) => onChange({ ...values, [v.name]: val })} />
      ))}
    </div>
  );
}

function VariablePicker({ v, value, onChange, range, env }) {
  const [fetched, setFetched] = useState([]);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (v.kind !== 'query') return undefined;
    let live = true;
    api.variableValues({ variable: v, range, env })
      .then((r) => { if (live) { setFetched(r.values || []); setError(null); } })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [v.kind, v.source, v.query, v.field, range, env]); // eslint-disable-line react-hooks/exhaustive-deps
  const opts = varOptions(v, fetched);
  const known = opts.some(([x]) => x === value);
  return (
    <label className="row" style={{ gap: 6 }} title={error || `$${v.name}`}>
      <span className="subtle small">{v.label || v.name}</span>
      <select className="input sm" style={{ minWidth: 140 }} value={value} onChange={(e) => onChange(e.target.value)}>
        {!known && <option value={value}>{value === ALL ? 'All' : value}</option>}
        {opts.map(([x, label]) => <option key={x} value={x}>{label}</option>)}
      </select>
    </label>
  );
}

/** Editor of a dashboard's variables, inside the dashboard edit card. */
export function VariablesEditor({ variables = [], onChange }) {
  const set = (i, patch) => onChange(variables.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  return (
    <Card title="Variables" tip="Panels say $name (or ${name}) in their query; the dashboard shows a picker per variable. All keeps every value: use =~ in PromQL, field = '$name' in logs and events. $__range is the time range."
      style={{ marginBottom: 16 }}
      actions={<span className="row" style={{ gap: 6 }}>
        <button className="btn sm" onClick={() => onChange([...variables, newVariable('query')])}><Plus />From a query</button>
        <button className="btn sm" onClick={() => onChange([...variables, newVariable('custom')])}><Plus />Fixed list</button>
      </span>}>
      {variables.length === 0 && <span className="subtle small">No variables yet.</span>}
      {variables.map((v, i) => (
        <div key={i} className="grid g3" style={{ alignItems: 'end', borderTop: i ? '1px solid var(--border)' : 0, paddingTop: i ? 12 : 0, marginBottom: 12 }}>
          <Field label="Name"><input className="input mono" placeholder="service" value={v.name} onChange={(e) => set(i, { name: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })} /></Field>
          <Field label="Label"><input className="input" placeholder="Service" value={v.label || ''} onChange={(e) => set(i, { label: e.target.value })} /></Field>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <label className="row small" style={{ gap: 4 }}><input type="checkbox" checked={!!v.include_all} onChange={(e) => set(i, { include_all: e.target.checked, default: e.target.checked ? ALL : '' })} />Offer All</label>
            <button className="btn icon sm" title="Remove variable" onClick={() => onChange(variables.filter((_, j) => j !== i))}><Trash2 /></button>
          </div>
          {v.kind === 'custom' ? (
            <div style={{ gridColumn: '1 / -1' }}>
              <Field label="Values" hint="Separated by commas"><input className="input" value={(v.values || []).join(', ')}
                onChange={(e) => set(i, { values: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>
            </div>
          ) : (
            <>
              <Field label="Source"><Segmented value={v.source} onChange={(source) => set(i, {
                source,
                query: source === 'metrics' ? 'count by (service_name) (oop_red_calls_total)' : `count() FROM ${source} BY ${source === 'events' ? 'country' : 'service'} LIMIT 100`,
                field: source === 'metrics' ? 'service_name' : '',
              })} options={[['metrics', 'Metrics'], ['logs', 'Logs'], ['events', 'Events']]} /></Field>
              <div style={{ gridColumn: v.source === 'metrics' ? 'span 1' : 'span 2' }}>
                <Field label="Query" hint={v.source === 'metrics' ? 'PromQL; its series give the values' : 'Grouped BY one field: its values are offered'}>
                  <input className="input mono" value={v.query || ''} onChange={(e) => set(i, { query: e.target.value })} />
                </Field>
              </div>
              {v.source === 'metrics' && <Field label="Label"><input className="input mono" placeholder="service_name" value={v.field || ''} onChange={(e) => set(i, { field: e.target.value })} /></Field>}
            </>
          )}
        </div>
      ))}
    </Card>
  );
}
