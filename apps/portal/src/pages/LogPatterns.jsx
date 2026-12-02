import { Activity, ExternalLink, FileText, Flame, HardDrive, Layers, RefreshCw, ScrollText, Search, Sparkles } from '../components/icons.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart, { Sparkline } from '../components/TimeChart.jsx';
import { Card, CodeBlock, Empty, ErrorText, Kpi, Loading, ModuleLink, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago, bytes, count, date, pct } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { useAsync, useDebounced, useParamState, usePoll } from '../lib/hooks.js';
import { PLACEHOLDERS, SEVERITIES, SORTS, barWidth, eventText, explorerLink, patternBadges, seriesPoints, severityMeta, templateParts } from '../lib/logpatterns.js';

const chip = {
  wild: { background: 'var(--surface-3)', color: 'var(--text-2)', border: '1px solid var(--border-strong)' },
  ph: { background: 'var(--info-soft)', color: 'var(--info)', border: '1px solid transparent' },
};

/** A template in mono, with wildcards and masked values as chips. */
export function Template({ template, wrap = false }) {
  const parts = templateParts(template);
  return (
    <span className={`mono${wrap ? '' : ' ellipsis'}`} style={{ display: 'block', whiteSpace: wrap ? 'pre-wrap' : undefined, wordBreak: wrap ? 'break-word' : undefined, lineHeight: wrap ? 1.9 : undefined }}>
      {parts.length === 0 ? <span className="subtle">(empty body)</span> : parts.map((p, i) => (p.kind === 'lit' ? <span key={i}>{p.text}</span> : (
        <span key={i} title={PLACEHOLDERS[p.name]} style={{ ...chip[p.kind], borderRadius: 3, padding: '0 4px', margin: '0 1px', fontSize: 11 }}>{p.kind === 'wild' ? '*' : p.name}</span>
      )))}
    </span>
  );
}

function SeverityBadge({ severity }) {
  const m = severityMeta(severity);
  return <span className="row small" style={{ gap: 6 }}><span className="dot" style={{ background: m.color }} />{m.label}</span>;
}

function Badges({ p }) {
  const b = patternBadges(p);
  if (b.length === 0) return null;
  return <span className="row" style={{ gap: 4 }}>{b.map((x) => <span key={x.id} className={`badge ${x.kind}`} title={x.title}>{x.label}</span>)}</span>;
}

const NoData = () => (
  <Empty icon={FileText} title="No log patterns in this range">
    Patterns are mined continuously by the <b>log-patterns</b> Flink job from the logs you send over OTLP: each line is masked
    (emails, IPs, ids and numbers become placeholders), grouped into templates with streaming Drain per service and counted per minute.
    Send logs with <code>service.name</code> set, give the job a minute, or widen the time range.
  </Empty>
);

export default function LogPatterns() {
  const { range, env } = useFilters();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  // Filters live in the URL: a reload or a shared link keeps them.
  const [service, setService] = useParamState('service');
  const [severity, setSeverity] = useParamState('severity', '', ['', ...SEVERITIES.map((s) => s.id)]);
  const [sort, setSort] = useParamState('sort', 'count', SORTS.map(([id]) => id));
  const [search, setSearch] = useParamState('q');
  const q = useDebounced(search.trim());
  const { data, error, loading, reload } = usePoll(
    () => api.logPatterns({ range, env, service, severity, q, sort, limit: 200 }), 30000, [range, env, service, severity, q, sort]);
  const rows = data?.patterns || [];
  const s = data?.summary;
  const maxCount = Math.max(0, ...rows.map((p) => p.count));
  // Services seen so far, so the picker keeps its options while a filter is on.
  const [knownServices, setKnown] = useState([]);
  useEffect(() => {
    if (rows.length) setKnown((k) => [...new Set([...k, ...rows.map((p) => p.service)])].sort());
  }, [rows]);
  const envs = useMemo(() => [...new Set(rows.map((p) => p.environment).filter(Boolean))], [rows]);
  const filtered = service || severity || q;

  return (
    <Page crumbs={[['Logs'], ['Log patterns']]} actions={<><EnvPicker envs={envs} /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Log patterns" subtitle="Log lines grouped into templates per service, with new and surging templates and their cost." />
      <ErrorText error={error} />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Layers} label="Patterns" loading={loading && !data} value={count(s?.patterns ?? 0)} unit={s ? ` in ${count(s.services)} service${s.services === 1 ? '' : 's'}` : undefined} />
        <Kpi icon={ScrollText} label="Log lines" loading={loading && !data} value={count(s?.logs ?? 0)} unit={s ? ` (${bytes(s.bytes)})` : undefined} />
        <Kpi icon={Sparkles} label="New patterns" loading={loading && !data} value={<span style={{ color: s?.new ? 'var(--info)' : undefined }}>{count(s?.new ?? 0)}</span>} />
        <Kpi icon={Flame} label="Surging patterns" loading={loading && !data} value={<span style={{ color: s?.surging ? 'var(--warn)' : undefined }}>{count(s?.surging ?? 0)}</span>} />
      </div>
      <Card tight title="Patterns" hint={SORTS.find(([id]) => id === sort)?.[1].toLowerCase()}
        actions={<>
          <Segmented options={[['', 'All'], ...SEVERITIES.slice(0, 4).map((x) => [x.id, x.label])]} value={severity} onChange={setSeverity} />
          <select className="input" style={{ width: 160 }} value={service} onChange={(e) => setService(e.target.value)} aria-label="Service">
            <option value="">All services</option>
            {[...new Set([...knownServices, service].filter(Boolean))].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select className="input" style={{ width: 150 }} value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <div className="input-icon" style={{ width: 240 }}><Search /><input className="input" placeholder="Search templates or services" maxLength={200} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        </>}>
        {loading && !data ? <Loading rows={8} /> : rows.length === 0 ? (
          filtered ? <Empty icon={Search} title="No pattern matches these filters">Clear the service, severity or search filter to see every pattern.</Empty> : <NoData />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first">Pattern</th><th>Service</th><th style={{ width: 70 }}>Status</th>
                  <th className="right" style={{ width: 150 }}>Count</th><th className="right">Bytes</th><th style={{ width: 110 }}>Trend</th>
                  <th>Last seen</th><th className="last">First seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const sev = severityMeta(p.severity);
                  return (
                    <tr key={p.id} {...rowAction(() => navigate(link(`/log-patterns/${p.id}`)))}>
                      <td className="first" style={{ maxWidth: 560, boxShadow: `inset 3px 0 0 ${sev.color}` }}>
                        <div className="row" style={{ gap: 8, minWidth: 0 }}>
                          <span className="grow"><Template template={p.template} /></span>
                          <Badges p={p} />
                        </div>
                      </td>
                      <td>
                        <span className="row" style={{ gap: 6 }}>
                          <span style={{ fontWeight: 500 }}>{p.service}</span>
                          {p.environment && !env && <span className="tag">{p.environment}</span>}
                        </span>
                      </td>
                      <td><SeverityBadge severity={p.severity} /></td>
                      <td className="right">
                        <div className="bar-cell" title={`${pct(p.share)} of the log lines shown`}>
                          <span className="num strong">{count(p.count)}</span>
                          <span className="subtle small num" style={{ width: 38 }}>{pct(p.share)}</span>
                          <span className="minibar"><i style={{ width: `${barWidth(p.count, maxCount)}%`, background: sev.color }} /></span>
                        </div>
                      </td>
                      <td className="right num muted">{bytes(p.bytes)}</td>
                      <td><Sparkline points={p.spark} width={100} height={22} color={p.surging ? 'var(--warn)' : 'var(--c1)'} /></td>
                      <td className="muted" title={date(p.last_seen)}>{ago(p.last_seen)}</td>
                      <td className="last muted" title={date(p.first_seen)}>{ago(p.first_seen)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {rows.length > 0 && s && s.patterns > rows.length && (
        <p className="subtle small" style={{ marginTop: 8 }}>Showing {rows.length} of {count(s.patterns)} patterns; narrow the filters to see the rest.</p>
      )}
    </Page>
  );
}

export function LogPatternDetail() {
  const { id } = useParams();
  const { range } = useFilters();
  const link = useLinkWithFilters();
  const { data: p, error, loading, reload } = useAsync(() => api.logPattern(id, { range }), [id, range]);
  const step = p?.bucket || 60;
  const sev = severityMeta(p?.severity);

  return (
    <Page crumbs={[['Logs'], ['Log patterns', link('/log-patterns')], [p ? `${p.service}, ${id.slice(0, 8)}` : id]]}
      actions={<><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <ErrorText error={error} />
      {loading && !p ? <Loading rows={8} /> : p && (
        <div className="stack">
          <PageHeader
            title={<span className="row" style={{ gap: 10 }}><span className="dot" style={{ background: sev.color, width: 10, height: 10 }} />Log pattern<span className="subtle mono" style={{ fontSize: 13, fontWeight: 400 }}>{p.id}</span></span>}
            meta={<span className="row" style={{ gap: 8 }}><span>{p.service}</span>{p.environment && <span className="tag">{p.environment}</span>}<SeverityBadge severity={p.severity} /><Badges p={p} /></span>}
            actions={<>
              <ModuleLink className="btn" to={link(`/services/${encodeURIComponent(p.service)}${p.environment ? `?env=${encodeURIComponent(p.environment)}` : ''}`)}>Service {p.service}</ModuleLink>
              <Link className="btn primary" to={explorerLink(p, range)} title="Opens the tenant's Grafana Explore on VictoriaLogs, filtered by service.name and the template's fixed words"><ExternalLink />Open in Log explorer</Link>
            </>} />
          <div className="grid g4">
            <Kpi icon={ScrollText} label="Lines in range" value={count(p.count)} />
            <Kpi icon={Activity} label="Share of service logs" value={pct(p.share)} unit={` of ${count(p.service_count)}`} />
            <Kpi icon={HardDrive} label="Bytes in range" value={bytes(p.bytes)} unit={p.count > 0 ? ` (${bytes(p.bytes / p.count)}/line)` : undefined} />
            <Kpi icon={Layers} label="First seen" value={<span style={{ fontSize: 16 }} title={date(p.first_seen)}>{ago(p.first_seen)}</span>}
              unit={<span title={date(p.last_seen)}> (last {ago(p.last_seen)})</span>} />
          </div>
          <Card title="Template" hint="masked; chips are variable parts"
            actions={<span className="subtle small">Log explorer opens the tenant's Grafana Explore (VictoriaLogs) with <code>service.name</code> and the fixed words of this template.</span>}>
            <div style={{ fontSize: 13 }}><Template template={p.template} wrap /></div>
          </Card>
          <div className="grid g2">
            <Card title="Volume" hint={`lines per ${step >= 3600 ? `${step / 3600} h` : step >= 120 ? `${step / 60} min` : 'minute'}`}>
              {p.series.length === 0 ? <span className="muted">No lines of this pattern in the selected range.</span> : (
                <TimeChart series={[{ name: 'lines', points: seriesPoints(p.series, 1), color: p.severity === 'error' ? '--error' : p.severity === 'warn' ? '--warn' : '--c1' }]}
                  format={(v) => count(v)} height={200} step={step} />
              )}
            </Card>
            <Card title="Bytes" hint="serialized log record size">
              {p.series.length === 0 ? <span className="muted">No lines of this pattern in the selected range.</span> : (
                <TimeChart series={[{ name: 'bytes', points: seriesPoints(p.series, 2), color: '--c3' }]} format={(v) => bytes(v)} height={200} step={step} />
              )}
            </Card>
          </div>
          <div className="grid g3" style={{ alignItems: 'start' }}>
            <Card title="Example" hint="first line of the record that created the pattern, masked" className="span2">
              {p.example ? <CodeBlock>{p.example}</CodeBlock> : <span className="muted">No example.</span>}
              <dl className="kv" style={{ marginTop: 16 }}>
                <dt>service.name</dt><dd className="mono">{p.service}</dd>
                <dt>deployment.environment.name</dt><dd className="mono">{p.environment || '—'}</dd>
                <dt>Dominant severity</dt><dd><SeverityBadge severity={p.severity} /></dd>
                <dt>Lines per record</dt><dd>{p.max_lines > 1 ? `multiline, up to ${p.max_lines} lines (the template uses the first)` : 'single line'}</dd>
                <dt>All-time</dt><dd className="num">{count(p.total)} lines, {bytes(p.total_bytes)}</dd>
                {p.new_until && <><dt>Flagged new until</dt><dd>{date(p.new_until)}</dd></>}
              </dl>
            </Card>
            <Card title="Events" hint="in range" tight>
              {p.events.length === 0 ? <Empty icon={Sparkles} title="No events">New-pattern and surge events in this range show up here.</Empty> : (
                <div className="timeline">
                  {p.events.map((e) => (
                    <div key={`${e.kind}-${e.at}`} style={{ gridTemplateColumns: '84px minmax(0, 1fr)' }}>
                      <span className="muted small" title={date(e.at)}>{ago(e.at)}</span>
                      <span className="row" style={{ gap: 8, minWidth: 0, alignItems: 'flex-start' }}>
                        <span className={`badge ${e.kind === 'surge' ? 'warn' : 'info'}`}>{e.kind === 'surge' ? 'SURGE' : 'NEW'}</span>
                        <span className="small" style={{ whiteSpace: 'normal' }}>{eventText(e)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
