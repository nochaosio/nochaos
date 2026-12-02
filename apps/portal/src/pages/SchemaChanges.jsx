import { ArrowRight, Check, ChevronDown, ChevronRight, FileWarning, GitCompareArrows, Layers3, RefreshCw, Search, Shapes, TrendingUp, Waypoints } from '../components/icons.jsx';
import { Fragment, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Kpi, Loading, ModuleLink, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago, count, date } from '../format.js';
import { useFilters, useLinkWithFilters, useMe } from '../lib/context.jsx';
import { useAsync, usePoll } from '../lib/hooks.js';
import { can, readOnlyReason } from '../lib/roles.js';
import { describeChange, filterSubjects, KIND_OPTIONS, kindOf, kpis, semconvBadge, SIGNALS, signalLabel, STATUSES, subjectNoun, tracesLink } from '../lib/schema.js';

/** Query-string state of this page (tab and filters), next to the global range/env. */
function usePageParams() {
  const [params, setParams] = useSearchParams();
  const get = (k, d = '') => params.get(k) || d;
  const set = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  return { get, set };
}

function FlinkHint() {
  return (
    <>
      The <span className="mono">schema-drift</span> Flink stream job reads every span, metric data point and log record, learns the attribute
      keys, OTLP value types and cardinality of each span operation, metric and log scope for 10 minutes, and then reports what changes.
      Attribute values are never stored. Send telemetry with an API key and make sure the job is running.
    </>
  );
}

export default function SchemaChanges() {
  const { get, set } = usePageParams();
  const tab = get('tab', 'changes');
  return (
    <Page crumbs={[['Telemetry'], ['Schema changes']]} actions={<><EnvPicker /><TimePicker /></>}>
      <PageHeader title="Schema changes"
        subtitle="Attribute keys, value types and cardinality of every span operation, metric and log scope, learned continuously from your telemetry. Values are never stored."
        actions={<Segmented value={tab} onChange={(t) => set({ tab: t === 'changes' ? '' : t })} options={[['changes', 'Changes'], ['schema', 'Current schema']]} />} />
      {tab === 'schema' ? <CurrentSchema /> : <Changes />}
    </Page>
  );
}

function Transition({ c }) {
  const d = describeChange(c);
  return (
    <div style={{ minWidth: 0 }}>
      {d.attribute && <div className="mono strong ellipsis" style={{ fontWeight: 600 }} title={d.attribute}>{d.attribute}</div>}
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        {d.before && <span className={d.attribute ? 'tag' : 'mono'} title={d.before}>{d.before}</span>}
        {d.before && d.after && <ArrowRight size={12} style={{ color: 'var(--text-3)' }} />}
        {d.after && <span className={d.attribute ? 'tag' : 'mono strong'} title={d.after}>{d.after}</span>}
        {d.note && <span className="subtle">{d.note}</span>}
      </div>
    </div>
  );
}

function Changes() {
  const { range, env } = useFilters();
  const link = useLinkWithFilters();
  const { get, set } = usePageParams();
  const { me } = useMe();
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');
  const service = get('service'), signal = get('signal'), kind = get('kind'), status = get('status', 'open');
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const { data, error, loading, reload } = usePoll(
    () => api.schemaChanges({ range, env, service, signal, kind, status, limit: 500 }), 30000, [range, env, service, signal, kind, status]);
  const k = kpis(data?.summary);
  const rows = data?.changes || [];
  const services = [...new Set([...(data?.services || []), ...(service ? [service] : [])])];

  const ack = async (c) => {
    setErr(null);
    setBusy(c.id);
    try {
      await api.ackSchemaChange(c.id);
      reload();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(null);
    }
  };

  const noData = !loading && data && data.summary.total === 0 && !service && !signal;
  return (
    <>
      <ErrorText error={error || err} />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={GitCompareArrows} label="Open changes" value={count(k.open)} loading={loading && !data} />
        <Kpi icon={Shapes} label="Semconv renames" value={count(k.renames)} loading={loading && !data} />
        <Kpi icon={TrendingUp} label="Cardinality jumps" value={count(k.jumps)} loading={loading && !data} />
        <Kpi icon={FileWarning} label="Deprecated attributes" value={count(k.deprecated)} loading={loading && !data} />
      </div>
      <Card tight title="Changes" hint={`${rows.length} shown, newest first`} tip={<>The baseline is the current learned schema: once reported, an added key, a new type or a new cardinality level becomes part of it, and removed keys leave it. Acknowledging records who accepted the change and when.</>}
        actions={<>
          <select className="input" style={{ width: 160 }} value={service} onChange={(e) => set({ service: e.target.value })} aria-label="Service">
            <option value="">All services</option>
            {services.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="input" style={{ width: 120 }} value={signal} onChange={(e) => set({ signal: e.target.value })} aria-label="Signal">
            <option value="">All signals</option>
            {SIGNALS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <select className="input" style={{ width: 170 }} value={kind} onChange={(e) => set({ kind: e.target.value })} aria-label="Kind">
            <option value="">All kinds</option>
            {KIND_OPTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <Segmented value={status} onChange={(s) => set({ status: s === 'open' ? '' : s })} options={STATUSES} />
          <button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
        </>}>
        {loading && !data ? <Loading rows={8} /> : noData ? (
          <Empty icon={GitCompareArrows} title="No schema changes in this range"><FlinkHint /></Empty>
        ) : rows.length === 0 ? (
          <Empty icon={Search} title="No change matches the filters">
            {status === 'open' && data?.summary.acked > 0 ? 'Every change in this range has been acknowledged.' : 'Try a wider time range or other filters.'}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first" style={{ width: 150 }}>Change</th>
                  <th>Where</th>
                  <th>Attribute</th>
                  <th style={{ width: 110 }}>Detected</th>
                  <th className="right last" style={{ width: 210 }} title={ro ? roReason : undefined}>Review</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const kd = kindOf(c.kind);
                  const traces = tracesLink(c);
                  return (
                    <tr key={c.id}>
                      <td className="first"><span className={`badge ${kd.badge}`} title={kd.help}>{kd.label}</span></td>
                      <td style={{ maxWidth: 380 }}>
                        <div className="row" style={{ gap: 6, minWidth: 0 }}>
                          {c.service ? <ModuleLink className="strong" style={{ fontWeight: 500 }} to={link(`/services/${encodeURIComponent(c.service)}`)}>{c.service}</ModuleLink> : <span className="subtle">—</span>}
                          {c.signal && <span className="muted">{signalLabel(c.signal)}</span>}
                          {c.environment && !env && <span className="tag">{c.environment}</span>}
                        </div>
                        {c.subject && (
                          <div className="row small" style={{ gap: 6, minWidth: 0 }}>
                            <span className="mono muted ellipsis" title={`${subjectNoun(c.signal)}: ${c.subject}`}>{c.subject}</span>
                            {traces && <ModuleLink className="subtle" title="Traces of this operation" to={link(traces)} fallback={null}><Waypoints size={12} /></ModuleLink>}
                          </div>
                        )}
                      </td>
                      <td style={{ maxWidth: 420 }}><Transition c={c} /></td>
                      <td className="muted" title={date(c.detected_at)}>{ago(c.detected_at)}</td>
                      <td className="right last">
                        {c.acked_at ? (
                          <span className="row small muted" style={{ justifyContent: 'flex-end', gap: 4 }} title={date(c.acked_at)}>
                            <Check size={13} style={{ color: 'var(--ok)' }} />{c.acked_by}, {ago(c.acked_at)}
                          </span>
                        ) : ro ? <span className="subtle small">Open</span> : (
                          <button type="button" className="btn sm" disabled={busy === c.id} onClick={() => ack(c)}
                            title="Accept this change as the expected schema (recorded with your name)">
                            <Check />Acknowledge
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function CurrentSchema() {
  const { env } = useFilters();
  const link = useLinkWithFilters();
  const { get, set } = usePageParams();
  const service = get('service'), signal = get('signal');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(() => new Set());
  const { data, error, loading, reload } = useAsync(() => api.schemaAttributes({ env, service, signal }), [env, service, signal]);
  const services = data?.services || [];
  const subjects = useMemo(() => filterSubjects(data?.subjects, q), [data, q]);
  const toggle = (key) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
  const keyOf = (s) => `${s.environment}\u0000${s.signal}\u0000${s.subject}`;

  if (loading && !data) return <Card><Loading rows={8} /></Card>;
  if (!loading && services.length === 0) {
    return (
      <>
        <ErrorText error={error} />
        <Card><Empty icon={Layers3} title="No learned schema yet"><FlinkHint /></Empty></Card>
      </>
    );
  }
  return (
    <>
      <ErrorText error={error} />
      <Card tight title={service ? <>Schema of <span className="mono">{service}</span></> : 'Current schema'} tip={<>Cardinality is an estimate of distinct values per 10 minutes (HyperLogLog, about 9% error). Resource attributes describe the process sending the telemetry; attributes are the record's own. Semantic convention status follows OpenTelemetry: prefer stable names.</>}
        hint={service ? `${subjects.length} ${subjects.length === 1 ? 'subject' : 'subjects'}${data?.truncated ? ', truncated' : ''}` : 'pick a service'}
        actions={<>
          <select className="input" style={{ width: 180 }} value={service} onChange={(e) => { setOpen(new Set()); set({ service: e.target.value }); }} aria-label="Service">
            <option value="">Select a service…</option>
            {services.map((s) => <option key={s.service} value={s.service}>{s.service} ({s.subjects})</option>)}
          </select>
          <Segmented value={signal || 'all'} onChange={(s) => set({ signal: s === 'all' ? '' : s })} options={[['all', 'All'], ...SIGNALS]} />
          <div className="input-icon" style={{ width: 220 }}><Search /><input className="input" placeholder="Filter subjects or attributes" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
        </>}>
        {!service ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Service</th><th className="right">Signals</th><th className="right last">Subjects</th></tr></thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.service} {...rowAction(() => set({ service: s.service }))}>
                    <td className="first strong" style={{ fontWeight: 500 }}>{s.service}</td>
                    <td className="right num">{s.signals}</td>
                    <td className="right num last">{count(s.subjects)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : subjects.length === 0 ? (
          <Empty icon={Search} title={q ? 'Nothing matches the filter' : 'No learned schema for this selection'} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first" style={{ width: 28 }} />
                  <th>Subject</th>
                  <th>Signal</th>
                  <th className="right">Attributes</th>
                  <th className="right">Deprecated</th>
                  <th className="last">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {subjects.map((s) => {
                  const key = keyOf(s);
                  const expanded = open.has(key) || subjects.length === 1;
                  const traces = tracesLink(s);
                  return (
                    <Fragment key={key}>
                      <tr {...rowAction(() => toggle(key))} aria-expanded={expanded}>
                        <td className="first subtle">{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                        <td style={{ maxWidth: 480 }}>
                          <div className="row" style={{ gap: 6, minWidth: 0 }}>
                            <span className="mono strong ellipsis" style={{ fontWeight: 500 }} title={s.subject}>{s.subject}</span>
                            {s.environment && !env && <span className="tag">{s.environment}</span>}
                            {traces && <ModuleLink className="subtle" title="Traces of this operation" onClick={(e) => e.stopPropagation()} to={link(traces)} fallback={null}><Waypoints size={12} /></ModuleLink>}
                          </div>
                        </td>
                        <td className="muted">{signalLabel(s.signal)} <span className="subtle small">({subjectNoun(s.signal).toLowerCase()})</span></td>
                        <td className="right num">{s.attributes.length}</td>
                        <td className="right">{s.deprecated > 0 ? <span className="badge warn">{s.deprecated}</span> : <span className="subtle">—</span>}</td>
                        <td className="last muted" title={date(s.last_seen)}>{ago(s.last_seen)}</td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td className="first" />
                          <td colSpan={5} className="last" style={{ paddingTop: 0 }}>
                            <AttributeTable attributes={s.attributes} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function AttributeTable({ attributes }) {
  return (
    <table className="table" style={{ background: 'var(--surface-2)', borderRadius: 6 }}>
      <thead>
        <tr>
          <th className="first">Attribute</th>
          <th>Scope</th>
          <th>Type</th>
          <th className="right">Cardinality</th>
          <th>Semantic conventions</th>
          <th className="last">First seen</th>
        </tr>
      </thead>
      <tbody>
        {attributes.map((a) => {
          const b = semconvBadge(a.semconv);
          return (
            <tr key={`${a.scope}/${a.attribute}`}>
              <td className="first mono" style={{ maxWidth: 320 }}><span className="ellipsis" style={{ display: 'block' }} title={a.attribute}>{a.attribute}</span></td>
              <td className="muted small">{a.scope}</td>
              <td><span className="tag">{a.value_type}</span></td>
              <td className="right num">{count(a.cardinality_estimate)}</td>
              <td><span className={`badge ${b.kind}`} title={b.title}>{b.label}</span></td>
              <td className="last muted" title={date(a.first_seen)}>{ago(a.first_seen)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
