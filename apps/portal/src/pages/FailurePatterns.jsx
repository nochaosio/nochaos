import { Activity, ArrowRight, Boxes, CircleCheck, Info, Network, RefreshCw, Repeat, Search, ShieldOff, TriangleAlert, Waypoints, Zap } from '../components/icons.jsx';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Banner, Card, CodeBlock, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago, count, date, pct } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import {
  KINDS, STATUSES, attemptBars, breakerFacts, chainHops, confidenceExplain, confidenceKind, confidenceLabel, durationText, edgeLabel,
  filterPatterns, kindColor, kindLabel, kpis, mapLink, minuteSeries, rangeMs, serviceLink, severityKind, statusKind, statusOf,
  timelineLanes, timelineTicks, tracesLink,
} from '../lib/failurepatterns.js';
import { useAsync, useOutside, usePoll } from '../lib/hooks.js';

const KIND_ICON = { retry_storm: Repeat, circuit_breaker: ShieldOff, cascade: Zap };

function KindTag({ kind }) {
  const Icon = KIND_ICON[kind] || Activity;
  return (
    <span className="row" style={{ gap: 6, whiteSpace: 'nowrap' }}>
      <Icon style={{ width: 14, height: 14, color: kindColor(kind) }} />
      <span style={{ fontWeight: 600 }}>{kindLabel(kind)}</span>
    </span>
  );
}

export function ConfidenceBadge({ kind, confidence }) {
  return (
    <span className={`badge ${confidenceKind(confidence)}`} title={confidenceExplain(kind, confidence)} style={{ cursor: 'help' }}>
      {confidenceLabel(confidence)}
    </span>
  );
}

function StatusBadge({ p }) {
  const s = statusOf(p);
  const title = s === 'stale' ? `No update since ${date(p.last_seen)}: the stream job stopped reporting on it.` : undefined;
  return <span className={`badge ${statusKind(s)}`} title={title}>{s}</span>;
}

/** How detection works, in a popover next to the title. */
function About() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOutside(ref, useCallback(() => setOpen(false), []));
  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="btn" onClick={() => setOpen((o) => !o)}><Info />How detection works</button>
      {open && (
        <div className="menu" style={{ width: 460, padding: '12px 14px', fontSize: 13, lineHeight: 1.5, color: 'var(--text-2)', right: 0 }}>
          <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>Failure patterns</div>
          <p style={{ margin: '0 0 8px' }}>
            The <span className="mono">trace-analytics</span> Flink job reads every CLIENT and SERVER span, counts them per minute and 10-second slot,
            and looks for shapes no single span shows. Each occurrence is reported once and resolved after 3 quiet minutes.
          </p>
          <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
            <li><b>Retry storm</b>: at least 10 requests in a minute retried (sibling CLIENT spans under one parent, to the same callee and operation, all failing but the last, or <code>http.request.resend_count</code>), and retries at least 20% of the calls. Works with any retry policy.</li>
            <li><b>Circuit breaker</b>: <i>confirmed</i> when the spans carry the breaker state (<code>resilience4j.circuitbreaker.state</code>, <code>circuit_breaker.state</code>). Otherwise inferred from an error burst followed by calls dropping below 20% of their usual rate for 20 s, then coming back.</li>
            <li><b>Cascade</b>: a callee’s error rate jumps against its own baseline, then within 2 minutes its caller’s calls to it and its caller’s own requests do too; followed down to 3 hops to name the root suspect.</li>
          </ul>
          <p style={{ margin: 0 }}>Series with fewer than 20 calls a minute are not judged (low traffic). Patterns are advisory: the confidence badge says what each one rests on.</p>
        </div>
      )}
    </div>
  );
}

/** Episodes as bars over the selected range, one lane per caller → callee. */
function Timeline({ rows, range, onOpen }) {
  const to = Date.now();
  const from = to - rangeMs(range);
  const { lanes, hidden } = useMemo(() => timelineLanes(rows, from, to), [rows, from, to]);
  const ticks = timelineTicks(from, to, 6);
  const fmt = (t) => new Date(t).toLocaleString(undefined, rangeMs(range) > 86400e3 ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
  if (lanes.length === 0) return <div className="muted small" style={{ padding: 16 }}>No episodes in this range.</div>;
  return (
    <div style={{ padding: '8px 16px 12px' }}>
      {lanes.map((l) => (
        <div key={l.key} className="fp-lane" style={{ alignItems: 'center', minHeight: 26, padding: '3px 0' }}>
          <div className="ellipsis small" title={l.key}>
            <span style={{ fontWeight: 500 }}>{l.caller}</span><span className="subtle"> → </span><span className="muted">{l.callee}</span>
          </div>
          <div style={{ position: 'relative', height: l.tracks * 12 + 2, background: 'var(--surface-2)', borderRadius: 3 }}>
            {l.bars.map((b) => (
              <button key={b.id} type="button" onClick={() => onOpen(b.id)}
                title={`${kindLabel(b.kind)}, ${b.status}\n${b.p.summary}\n${date(b.p.started_at)}, ${durationText(b.p.duration_s)}`}
                style={{
                  position: 'absolute', left: `${b.left}%`, width: `${b.width}%`, top: 1 + b.track * 12, height: 10, minWidth: 4, padding: 0, border: 0, cursor: 'pointer',
                  borderRadius: 3, background: kindColor(b.kind), opacity: b.status === 'resolved' ? 0.55 : 1,
                  outline: b.status === 'active' ? '1px solid var(--text)' : 'none',
                }} />
            ))}
          </div>
        </div>
      ))}
      <div className="fp-lane fp-axis" style={{ marginTop: 4 }}>
        <div className="subtle small">{hidden ? `+${hidden} more edges` : ''}</div>
        {/* Each label sits on its own instant (centred; the first and last are anchored to the edges), not spread with space-between. */}
        <div style={{ position: 'relative', height: 18, borderTop: '1px solid var(--border)' }}>
          {ticks.map((t, i) => (
            <span key={t} className="subtle num" style={{
              position: 'absolute', top: 4, fontSize: 11, whiteSpace: 'nowrap', left: `${(i / (ticks.length - 1)) * 100}%`,
              transform: i === 0 ? 'none' : i === ticks.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)',
            }}>{fmt(t)}</span>
          ))}
        </div>
      </div>
      <div className="chart-legend" style={{ marginTop: 8 }}>
        {KINDS.slice(1).map(([k, label]) => <span key={k}><i style={{ background: kindColor(k) }} />{label}</span>)}
        <span className="subtle">Outlined: active, faded: resolved</span>
      </div>
    </div>
  );
}

function Links({ p, small }) {
  const link = useLinkWithFilters();
  const stop = (e) => e.stopPropagation();
  const cls = small ? 'btn sm ghost' : 'btn';
  return (
    <>
      <Link className={cls} onClick={stop} to={link(tracesLink(p.caller))} title={`Error traces of ${p.caller}`}><Waypoints />Traces</Link>
      <Link className={cls} onClick={stop} to={link(mapLink(p.callee))} title={`${p.callee} on the service map`}><Network />{small ? 'Map' : 'Service map'}</Link>
    </>
  );
}

export default function FailurePatterns() {
  const { range, env } = useFilters();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || '';
  const status = params.get('status') || '';
  const service = params.get('service') || '';
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = usePoll(() => api.failurePatterns({ range, env, kind, status, service }), 30000, [range, env, kind, status, service]);
  const rows = useMemo(() => filterPatterns(data?.patterns || [], q), [data, q]);
  const k = kpis(data);
  const setParam = (key, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(key, v);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const open = (id) => navigate(link(`/failure-patterns/${id}`));
  const busy = loading && !data;

  return (
    <Page crumbs={[['APM'], ['Failure patterns']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Failure patterns" subtitle="Retry storms, circuit breakers and cascading failures found in your traces, with the evidence each one rests on."
        actions={<About />} />
      <ErrorText error={error} />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={TriangleAlert} label="Active now" value={<span style={{ color: k.active ? 'var(--error)' : undefined }}>{count(k.active)}</span>} loading={busy} />
        <Kpi icon={Repeat} label="Retry storms" value={count(k.storms)} loading={busy} />
        <Kpi icon={ShieldOff} label="Circuit breakers" value={count(k.breakers)} loading={busy} />
        <Kpi icon={Zap} label="Cascades" value={count(k.cascades)} loading={busy} />
      </div>
      <Card tight title="Timeline" hint={service ? `involving ${service}` : 'episodes per caller → callee'} style={{ marginBottom: 16 }}>
        {busy ? <Loading rows={4} /> : <Timeline rows={rows} range={range} onOpen={open} />}
      </Card>
      <Card tight title="Episodes" hint={data?.truncated ? 'newest 200 shown' : 'newest first'}
        actions={<>
          <Segmented options={KINDS} value={kind} onChange={(v) => setParam('kind', v)} />
          <Segmented options={STATUSES} value={status} onChange={(v) => setParam('status', v)} />
          <div className="input-icon" style={{ width: 220 }}><Search /><input className="input" placeholder="Filter by service or text" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </>}>
        {service && (
          <div className="row" style={{ padding: '8px 16px', gap: 8 }}>
            <span className="muted small">Service</span><span className="tag">{service}</span>
            <button type="button" className="btn sm ghost" onClick={() => setParam('service', '')}>Clear</button>
          </div>
        )}
        {busy ? <Loading rows={8} /> : rows.length === 0 ? (
          k.total === 0 && !kind && !status && !q ? (
            <Empty icon={CircleCheck} title="No failure patterns in this range">
              Patterns are found by the <span className="mono">trace-analytics</span> Flink job from CLIENT spans (with <code>server.address</code> or{' '}
              <code>peer.service</code> naming the callee) and SERVER spans. Instrument both sides of your calls with OpenTelemetry; retries are
              recognized from sibling attempts or <code>http.request.resend_count</code>, breakers from <code>circuit_breaker.state</code> when your
              library reports it. Each series needs at least 20 calls a minute to be judged.
            </Empty>
          ) : <Empty icon={Search} title="Nothing matches these filters" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first">Pattern</th><th>Caller → callee</th><th>What happened</th><th>Confidence</th><th>Severity</th>
                  <th>Started</th><th className="right">Duration</th><th>Status</th><th className="last" />
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} {...rowAction(() => open(p.id))}>
                    <td className="first"><KindTag kind={p.kind} /></td>
                    <td style={{ maxWidth: 260 }}>
                      <div className="ellipsis"><span style={{ fontWeight: 500 }}>{p.caller}</span><span className="subtle"> → </span>{p.callee}</div>
                      <div className="row" style={{ gap: 6 }}>
                        {p.operation && <span className="subtle small mono ellipsis" style={{ maxWidth: 200 }}>{p.operation}</span>}
                        {env === '' && p.environment && <span className="tag">{p.environment}</span>}
                      </div>
                    </td>
                    <td style={{ maxWidth: 460 }}><div className="ellipsis" title={p.summary}>{p.summary}</div></td>
                    <td><ConfidenceBadge kind={p.kind} confidence={p.confidence} /></td>
                    <td><span className={`badge ${severityKind(p.severity)}`}>{p.severity}</span></td>
                    <td className="muted" title={date(p.started_at)}>{ago(p.started_at)}</td>
                    <td className="right num">{durationText(p.duration_s)}</td>
                    <td><StatusBadge p={p} /></td>
                    <td className="last right"><span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}><Links p={p} small /></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}

/** Bars of requests per attempt count (1, 2, 3 … 6+). */
function AttemptHistogram({ evidence }) {
  const bars = attemptBars(evidence);
  const max = Math.max(1, ...bars.map((b) => b.count));
  if (!bars.some((b) => b.count)) return <div className="chart" style={{ height: 150 }}><div className="chart-empty">No attempt data</div></div>;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 150, borderBottom: '1px solid var(--border)' }}>
        {bars.map((b) => (
          <div key={b.label} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}
            title={`${b.label} attempt${b.label === '1' ? '' : 's'}: ${b.count.toLocaleString()} requests (${pct(b.share)})`}>
            <span className="subtle num" style={{ fontSize: 11, marginBottom: 2 }}>{b.count ? count(b.count) : ''}</span>
            <div style={{ width: '100%', height: `${Math.max(b.count ? 2 : 0, (b.count / max) * 100)}%`, background: b.retried ? 'var(--c7)' : 'var(--c1)', borderRadius: '3px 3px 0 0', opacity: 0.9 }} />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
        {bars.map((b) => <div key={b.label} className="subtle num" style={{ flex: 1, fontSize: 11, textAlign: 'center' }}>{b.label}</div>)}
      </div>
      <div className="chart-legend">
        <span><i style={{ background: 'var(--c1)' }} />Single attempt</span>
        <span><i style={{ background: 'var(--c7)' }} />Retried request</span>
        <span className="subtle">attempts per request (CLIENT spans under one parent span)</span>
      </div>
    </div>
  );
}

function Facts({ items }) {
  return (
    <table className="table">
      <tbody>
        {items.filter(Boolean).map(([label, value, attr]) => (
          <tr key={label}>
            <td className="first muted">{label}{attr && <div className="subtle small mono">{attr}</div>}</td>
            <td className="last right num" style={{ fontWeight: 600 }}>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Two horizontal bars on one scale: before vs during. */
function Compare({ label, before, during, format }) {
  const max = Math.max(before, during, 1e-9);
  const bar = (v, color) => (
    <div style={{ height: 10, background: 'var(--surface-2)', borderRadius: 3 }}>
      <div style={{ height: '100%', width: `${(v / max) * 100}%`, background: color, borderRadius: 3 }} />
    </div>
  );
  return (
    <div className="stack-sm" style={{ marginBottom: 14 }}>
      <div className="small" style={{ fontWeight: 600 }}>{label}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr 72px', gap: 8, alignItems: 'center' }}>
        <span className="muted small">Before</span>{bar(before, 'var(--c1)')}<span className="num right small">{format(before)}</span>
        <span className="muted small">During</span>{bar(during, 'var(--c4)')}<span className="num right small">{format(during)}</span>
      </div>
    </div>
  );
}

function BreakerEvidence({ p, e }) {
  const f = breakerFacts(e);
  return (
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <Card title="Before and during" hint={f.inferred ? 'calls from the caller to the callee' : 'explicit breaker state'}>
        {f.inferred ? (
          <>
            <Compare label="Calls per minute" before={f.before} during={f.during} format={(v) => count(v)} />
            <Facts items={[
              ['Error rate of the burst', pct(f.errorBefore)],
              ['Call rate drop', pct(f.drop)],
              ['Error burst lasted', durationText(f.burstS)],
              ['Calls stayed low for', durationText(f.openS)],
              ['Caller’s own requests during the drop', f.callerTraffic == null ? 'unknown (no SERVER spans or history)' : `${pct(f.callerTraffic)} of usual`],
              f.explicitOpenCalls ? ['Calls reporting the breaker open', count(f.explicitOpenCalls), 'circuit_breaker.state'] : null,
            ]} />
          </>
        ) : (
          <Facts items={[['Calls reporting the breaker open or half open', count(f.explicitOpenCalls), 'resilience4j.circuitbreaker.state, circuit_breaker.state']]} />
        )}
      </Card>
      <Card title="Sequence" hint={f.recovered ? 'recovered' : 'no recovery seen'} tip={<>A drop of calls right after errors is what a breaker does, but a caller that stops calling for any other reason looks the same; the confidence badge says whether {p.caller}’s own traffic went on and whether the calls came back.</>}>
        {f.phases.length === 0 ? <span className="muted">Reported by the spans, no inferred sequence.</span> : (
          <ol className="stack-sm" style={{ margin: 0, paddingLeft: 18 }}>
            {f.phases.map(([label, t]) => <li key={label}><span style={{ fontWeight: 600 }}>{label}</span> <span className="muted num">{new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}</span></li>)}
          </ol>
        )}
      </Card>
    </div>
  );
}

function StormEvidence({ e }) {
  return (
    <div className="grid g3" style={{ alignItems: 'start' }}>
      <Card title="Attempts per request" className="span2"><AttemptHistogram evidence={e} /></Card>
      <Card title="Retry figures" tight>
        <Facts items={[
          ['Peak retry ratio (one minute)', pct(Number(e.retry_ratio) || 0)],
          ['Retry ratio over the episode', pct(Number(e.retry_ratio_overall) || 0)],
          ['Attempts per retried request', (Number(e.attempts_per_retried_request) || 0).toFixed(1) + '×'],
          ['Retried requests', count(Number(e.retried_requests) || 0)],
          ['Retry calls', count(Number(e.retry_calls) || 0)],
          ['Calls', count(Number(e.calls) || 0)],
          ['Error rate of the calls', pct(Number(e.error_rate) || 0)],
          e.explicit_resends ? ['Explicit resends', count(e.explicit_resends), 'http.request.resend_count'] : null,
        ]} />
        <div className="muted small" style={{ padding: '8px 16px' }}>Retries seen from: {e.retry_detection || '—'}</div>
      </Card>
    </div>
  );
}

/** The cascade as a left-to-right chain: root suspect first, each hop with its delay and error rate. */
function CascadeChain({ e }) {
  const link = useLinkWithFilters();
  const hops = chainHops(e);
  if (!hops.length) return <span className="muted">No chain recorded.</span>;
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 0, overflowX: 'auto', paddingBottom: 4 }}>
      {hops.map((h, i) => (
        <div key={h.service} style={{ display: 'flex', alignItems: 'center' }}>
          {i > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 10px', minWidth: 90 }}>
              <span className="subtle num" style={{ fontSize: 11 }}>+{durationText(h.offsetS - hops[i - 1].offsetS)}</span>
              <ArrowRight style={{ color: 'var(--text-3)' }} />
              <span className="subtle" style={{ fontSize: 11 }}>spread to</span>
            </div>
          )}
          <Link to={link(serviceLink(h.service))} className="card" style={{
            padding: '10px 14px', minWidth: 170, textDecoration: 'none', color: 'inherit',
            borderColor: h.root ? 'var(--error)' : 'var(--border-strong)',
          }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontWeight: 600 }}>{h.service}</span>
              {h.root && <span className="badge error">root suspect</span>}
            </div>
            <div className="num" style={{ fontSize: 20, fontWeight: 600, color: 'var(--error)', marginTop: 4 }}>{pct(h.errorRate)}</div>
            <div className="subtle small">errors, {pct(h.baselineRate)} before</div>
            <div className="subtle small" style={{ marginTop: 4 }}>
              {new Date(h.startedAt).toLocaleTimeString()}, {h.source === 'server' ? 'own SERVER spans' : 'calls made to it'}
            </div>
          </Link>
        </div>
      ))}
    </div>
  );
}

export function FailurePatternDetail() {
  const { id } = useParams();
  const link = useLinkWithFilters();
  const { data: p, error, loading } = useAsync(() => api.failurePattern(id), [id]);
  const e = p?.evidence || {};
  const series = useMemo(() => (p ? minuteSeries(p.evidence, p.kind) : []), [p]);
  const hasSeries = series.some((s) => s.points.length > 0);
  return (
    <Page crumbs={[['APM'], ['Failure patterns', '/failure-patterns'], [p ? `${kindLabel(p.kind)} ${edgeLabel(p)}` : id]]}>
      <ErrorText error={error} />
      {loading && !p ? <Loading rows={8} /> : p && (
        <div className="stack">
          <PageHeader
            title={<span className="row" style={{ gap: 10 }}><KindTag kind={p.kind} /><span>{p.caller}<span className="subtle"> → </span>{p.callee}</span></span>}
            meta={p.summary}
            badge={<span className="row" style={{ gap: 6 }}><StatusBadge p={p} /><ConfidenceBadge kind={p.kind} confidence={p.confidence} />{p.environment && <span className="tag">{p.environment}</span>}</span>}
            actions={<>
              <Link className="btn" to={link(tracesLink(p.caller))}><Waypoints />Error traces of {p.caller}</Link>
              <Link className="btn" to={link(mapLink(p.callee))}><Network />Service map</Link>
              <Link className="btn" to={link(serviceLink(p.caller))}><Boxes />Service {p.caller}</Link>
            </>} />
          <div className="grid g4">
            <Kpi label="Started" value={<span style={{ fontSize: 16 }} title={date(p.started_at)}>{ago(p.started_at)}</span>} />
            <Kpi label="Duration" value={<span style={{ fontSize: 16 }}>{durationText(p.duration_s)}{statusOf(p) === 'active' ? ' so far' : ''}</span>} />
            <Kpi label={p.kind === 'retry_storm' ? 'Operation' : 'Severity'} value={p.kind === 'retry_storm'
              ? <span className="mono" style={{ fontSize: 14 }}>{p.operation}</span>
              : <span className={`badge ${severityKind(p.severity)}`}>{p.severity}</span>} />
            <Kpi label={statusOf(p) === 'resolved' ? 'Ended' : 'Last evidence'} value={<span style={{ fontSize: 16 }}>{ago(p.ended_at || p.last_seen)}</span>} />
          </div>
          <Banner kind={p.confidence === 'suspected' ? 'warn' : 'info'}>
            <b>{confidenceLabel(p.confidence)}.</b> {confidenceExplain(p.kind, p.confidence)}
          </Banner>
          {p.kind === 'retry_storm' && <StormEvidence e={e} />}
          {p.kind === 'circuit_breaker' && <BreakerEvidence p={p} e={e} />}
          {p.kind === 'cascade' && (
            <Card title="Cascade chain" hint={`root suspect ${e.root_suspect || p.callee}, errors spread left to right`}>
              <CascadeChain e={e} />
            </Card>
          )}
          {hasSeries && (
            <Card title={p.kind === 'cascade' ? `${p.caller} requests during the episode` : `${edgeLabel(p)} calls during the episode`} hint="per minute">
              <TimeChart series={series} format={(v) => count(v)} height={180} step={60} />
            </Card>
          )}
          <div className="grid g3" style={{ alignItems: 'start' }}>
            <Card title="Sample traces" tight>
              {(p.sample_traces || []).length === 0 ? <div className="muted small" style={{ padding: 16 }}>No sample traces kept for this episode.</div> : (
                <table className="table">
                  <tbody>
                    {p.sample_traces.map((t) => (
                      <tr key={t}><td className="first mono small"><Link to={`/traces/${t}`}>{t.slice(0, 20)}…</Link></td><td className="right last"><Link className="btn sm ghost" to={`/traces/${t}`}><Waypoints />Open</Link></td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Evidence" hint="as stored, failure_patterns.evidence" className="span2">
              <CodeBlock>{JSON.stringify({ ...e, minutes: undefined }, null, 2)}</CodeBlock>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
