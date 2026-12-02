import { useState } from 'react';
import { ModuleLink } from './ui.jsx';
import { ChevronDown, ChevronRight, Waypoints } from './icons.jsx';

// Log lines linked to their trace and span (GET /api/traces/{id}/logs and
// GET /api/red/services/{name}/logs). Every value is customer telemetry:
// rendered as text only.

const SEVERITY = { ERROR: 'error', FATAL: 'error', CRITICAL: 'error', WARN: 'warn', WARNING: 'warn' };

export function severityKind(sev) {
  return SEVERITY[(sev || '').toUpperCase()] || '';
}

function when(iso, withDate) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || '';
  const t = d.toLocaleTimeString(undefined, { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
  return withDate ? `${d.toLocaleDateString()} ${t}` : t;
}

/**
 * rows: CorrelatedLog[] ({time, severity, service, trace_id, span_id, message, fields})
 * showTrace: a link to the line's trace on each row (service logs)
 * onSpan(spanId): called when a row's span is clicked (trace logs); spanName(spanId) labels it
 * selectedSpan: highlights the rows of that span
 */
export default function CorrelatedLogs({ rows, showTrace = false, onSpan, spanName, selectedSpan, withDate = false, empty }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (i) => {
    const next = new Set(open);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setOpen(next);
  };
  if (!rows.length) return <div className="muted small" style={{ padding: 24, textAlign: 'center' }}>{empty}</div>;
  return (
    <div className="table-wrap">
      <table className="table" style={{ fontSize: 12 }}>
        <thead>
          <tr>
            <th className="first" style={{ width: withDate ? 190 : 110 }}>Time</th>
            <th style={{ width: 70 }}>Level</th>
            <th style={{ width: 140 }}>Service</th>
            <th>Message</th>
            <th className="right last" style={{ width: 150 }}>{showTrace ? 'Trace' : 'Span'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((l, i) => {
            const fields = Object.entries(l.fields || {}).sort(([a], [b]) => a.localeCompare(b));
            const on = selectedSpan && l.span_id === selectedSpan;
            return [
              <tr key={i} style={on ? { background: 'var(--brand-soft)' } : undefined} data-testid="correlated-log">
                <td className="first mono muted" style={{ whiteSpace: 'nowrap' }}>
                  {fields.length > 0 && (
                    <button type="button" className="btn ghost icon" style={{ width: 18, height: 18, marginRight: 4 }} onClick={() => toggle(i)} title="Attributes">
                      {open.has(i) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    </button>
                  )}
                  {when(l.time, withDate)}
                </td>
                <td>{l.severity && <span className={`badge ${severityKind(l.severity)}`}>{l.severity}</span>}</td>
                <td className="ellipsis" style={{ maxWidth: 140 }}>{l.service}</td>
                <td className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{l.message}</td>
                <td className="right last">
                  {showTrace ? (
                    l.trace_id ? <ModuleLink className="btn sm ghost" to={`/traces/${l.trace_id}`} title={l.trace_id} fallback={<span className="mono subtle" title={l.trace_id}>{l.trace_id.slice(0, 8)}</span>}><Waypoints />{l.trace_id.slice(0, 8)}</ModuleLink> : <span className="subtle">no trace id</span>
                  ) : l.span_id ? (
                    <button type="button" className="btn sm ghost mono" onClick={() => onSpan?.(l.span_id)} title={l.span_id}>{spanName?.(l.span_id) || l.span_id.slice(0, 8)}</button>
                  ) : <span className="subtle">no span id</span>}
                </td>
              </tr>,
              open.has(i) && (
                <tr key={`${i}a`}>
                  <td colSpan={5} className="first last" style={{ background: 'var(--surface-2)' }}>
                    <dl className="kv small" style={{ margin: '6px 0' }}>
                      {fields.map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}v`} className="mono" style={{ wordBreak: 'break-all' }}>{v}</dd>])}
                    </dl>
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
