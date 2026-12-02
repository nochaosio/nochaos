import { Boxes, Info, RefreshCw, Rocket, Search, TriangleAlert, Undo2, Waypoints } from '../components/icons.jsx';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Banner, Card, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago, count, date, ms, pct } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import {
  RULES, checkpointText, comparisonLabel, controlOf, delta, filterDeployments, formatDelta, serviceLink, statusKind, statusLabel,
  summarize, timelineSeries, tracesLink, verdictKind, verdictLabel, versionTransition,
} from '../lib/deployments.js';
import { useAsync, useOutside, useParamState, usePoll } from '../lib/hooks.js';

const VERDICT_FILTERS = [['', 'All'], ['regression', 'Regression'], ['improvement', 'Improvement'], ['neutral', 'Neutral'], ['inconclusive', 'Inconclusive'], ['pending', 'Pending']];

export function VerdictBadge({ verdict }) {
  return <span className={`badge ${verdictKind(verdict)}`}>{verdictLabel(verdict)}</span>;
}

function StatusTag({ status }) {
  return <span className={`badge ${statusKind(status)}`}>{statusLabel(status)}</span>;
}

function Transition({ d }) {
  return (
    <span className="mono" style={{ whiteSpace: 'nowrap' }}>
      {d.previous_version ? <><span className="muted">{d.previous_version}</span><span className="subtle"> → </span></> : null}
      <span style={{ fontWeight: 600 }}>{d.version}</span>
    </span>
  );
}

function ShareBar({ value }) {
  const p = Math.max(0, Math.min(1, value || 0));
  return (
    <div className="row" style={{ gap: 8 }} title={`${pct(p)} of the service's requests on the new version (last full minute)`}>
      <div className="meter" style={{ width: 80 }}><i style={{ width: `${p * 100}%` }} /></div>
      <span className="num small muted" style={{ minWidth: 34, textAlign: 'right' }}>{pct(p)}</span>
    </div>
  );
}

/** The verdict rules, in an "About verdicts" popover. */
function VerdictRules() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOutside(ref, useCallback(() => setOpen(false), []));
  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="btn" onClick={() => setOpen((o) => !o)}><Info />How verdicts work</button>
      {open && (
        <div className="menu" style={{ width: 420, padding: '12px 14px', fontSize: 13, lineHeight: 1.5, color: 'var(--text-2)' }}>
          <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>Deployment verdicts</div>
          <p style={{ margin: '0 0 8px' }}>
            A deployment is the first span of a <code>service.version</code> not seen before for the service (server and consumer spans,
            per <code>deployment.environment.name</code>). Each operation of the new version is compared with the previous version, judged
            at {RULES.checkpointsMin.join(', ')} minutes after the start; the {RULES.checkpointsMin[2]}-minute verdict is final.
          </p>
          <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
            <li><b>Control</b>: the previous version serving at the same time (<i>concurrent</i>, a canary) when both sides have at least {RULES.minSamples} requests, else the previous version in the 30 minutes before the deploy (<i>baseline</i>). They are never mixed.</li>
            <li><b>Errors</b>: two-proportion z-test, |z| ≥ {RULES.zCritical} and at least {RULES.minErrorDelta * 100} percentage point of change.</li>
            <li><b>Latency</b>: p50 and p95 judged independently (a tail-only slowdown is a regression), with ≥ {RULES.minLatencyChange * 100}% and ≥ {RULES.minLatencyDeltaMs} ms of change.</li>
            <li><b>Inconclusive</b>: fewer than {RULES.minSamples} requests on a side, or an error rise that is not significant yet.</li>
          </ul>
          <p style={{ margin: 0 }}>The deployment takes its most severe operation: regression, then improvement, then inconclusive, then neutral. Advisory only: latency precision is bounded by the histogram buckets (5, 10, 25, 50, 100, 250, 500 ms…).</p>
        </div>
      )}
    </div>
  );
}

export default function Deployments() {
  const { range, env } = useFilters();
  const [params, setParams] = useSearchParams();
  const verdict = params.get('verdict') || '';
  const service = params.get('service') || '';
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const [q, setQ] = useParamState('q');
  const { data, error, loading, reload } = usePoll(() => api.deployments({ range, env, service, verdict }), 30000, [range, env, service, verdict]);
  const rows = useMemo(() => filterDeployments(data || [], q), [data, q]);
  const k = summarize(rows);
  const setVerdict = (v) => {
    const next = new URLSearchParams(params);
    if (v) next.set('verdict', v);
    else next.delete('verdict');
    setParams(next, { replace: true });
  };

  return (
    <Page crumbs={[['APM'], ['Deployments']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Deployments" subtitle="Every new service.version, its rollout and whether it made any operation slower or more error-prone than the previous version."
        actions={<VerdictRules />} />
      <ErrorText error={error} />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Rocket} label="Deployments" value={count(k.total)} loading={loading && !data} />
        <Kpi icon={Rocket} label="Rolling out" value={count(k.rollingOut)} loading={loading && !data} />
        <Kpi icon={TriangleAlert} label="With regressions" value={<span style={{ color: k.regressions ? 'var(--error)' : undefined }}>{count(k.regressions)}</span>} loading={loading && !data} />
        <Kpi icon={Undo2} label="Rolled back" value={count(k.rolledBack)} loading={loading && !data} />
      </div>
      <Card tight title="Deployments" hint={service ? `service ${service}` : 'newest first'}
        actions={<>
          <Segmented options={VERDICT_FILTERS} value={verdict} onChange={setVerdict} />
          <div className="input-icon" style={{ width: 240 }}><Search /><input className="input" placeholder="Filter by service or version" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </>}>
        {loading && !data ? <Loading rows={8} /> : rows.length === 0 && q && (data || []).length > 0 ? (
          <Empty icon={Search} title="No deployment matches the filter">There are deployments in this range; clear or change the filter to see them.</Empty>
        ) : rows.length === 0 ? (
          <Empty icon={Rocket} title="No deployments in this range">
            Deployments are detected by the <span className="mono">trace-analytics</span> Flink job when a service starts sending a new{' '}
            <code>service.version</code> resource attribute on its server spans. Set <code>service.version</code> (and{' '}
            <code>deployment.environment.name</code>) in your OpenTelemetry SDK resource and ship a new version; the first verdict shows up 5 minutes later.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first">Service</th><th>Version</th><th>Started</th><th>Status</th><th>Rollout</th><th>Verdict</th>
                  <th className="right">Regressions</th><th className="right">Requests (new)</th><th className="right">Error rate</th><th className="right last">p95</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const ctl = controlOf(d).stats;
                  const p95 = delta(ctl, d.candidate, 'p95_ms');
                  const err = delta(ctl, d.candidate, 'error_rate');
                  return (
                    <tr key={d.id} {...rowAction(() => navigate(link(`/deployments/${d.id}`)))}>
                      <td className="first">
                        <span className="row" style={{ gap: 6 }}>
                          <span style={{ fontWeight: 600 }}>{d.service}</span>
                          {d.environment && <span className="tag">{d.environment}</span>}
                        </span>
                      </td>
                      <td><Transition d={d} /></td>
                      <td className="muted" title={date(d.started_at)}>{ago(d.started_at)}</td>
                      <td><StatusTag status={d.status} /></td>
                      <td><ShareBar value={d.new_share} /></td>
                      <td>
                        <span className="row" style={{ gap: 6 }}><VerdictBadge verdict={d.verdict} /><span className="subtle small">{checkpointText(d)}</span></span>
                      </td>
                      <td className="right num" style={{ fontWeight: d.regressions ? 600 : 400, color: d.regressions ? 'var(--error)' : undefined }}>
                        {d.regressions}<span className="subtle" style={{ fontWeight: 400 }}> / {d.operations}</span>
                      </td>
                      <td className="right num">{count(d.candidate?.count || 0)}</td>
                      <td className="right num">{pct(d.candidate?.error_rate || 0)} <span className={`delta ${err.kind}`}>{formatDelta(err, 'error_rate')}</span></td>
                      <td className="right last num">{ms(d.candidate?.p95_ms)} <span className={`delta ${p95.kind}`}>{formatDelta(p95, 'p95_ms')}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}

/** One metric cell: previous → new with the colored delta. */
function Compare({ control, candidate, metric, format }) {
  const d = delta(control, candidate, metric);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
      <span className="num" style={{ whiteSpace: 'nowrap' }}>
        <span className="muted">{control?.count ? format(control[metric]) : '—'}</span>
        <span className="subtle"> → </span>
        <span style={{ fontWeight: 600 }}>{candidate?.count ? format(candidate[metric]) : '—'}</span>
      </span>
      <span className={`delta ${d.kind}`}>{control?.count && candidate?.count ? formatDelta(d, metric) : ''}</span>
    </div>
  );
}

function SideRow({ label, hint, s }) {
  return (
    <tr>
      <td className="first"><span style={{ fontWeight: 500 }}>{label}</span> <span className="subtle small">{hint}</span></td>
      <td className="right num">{count(s?.count || 0)}</td>
      <td className="right num">{count(s?.errors || 0)}</td>
      <td className="right num">{s?.count ? pct(s.error_rate) : '—'}</td>
      <td className="right num">{s?.count ? ms(s.p50_ms) : '—'}</td>
      <td className="right last num">{s?.count ? ms(s.p95_ms) : '—'}</td>
    </tr>
  );
}

export function DeploymentDetail() {
  const { id } = useParams();
  const link = useLinkWithFilters();
  const { data: d, error, loading, reload } = useAsync(() => api.deployment(id), [id]);
  const series = useMemo(() => timelineSeries(d?.timeline || []), [d]);
  const ops = d?.ops || [];
  const ctl = d ? controlOf(d) : null;
  const pending = d?.verdict === 'pending';

  return (
    <Page crumbs={[['APM'], ['Deployments', '/deployments'], [d ? `${d.service} ${d.version}` : id]]}
      actions={<button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>}>
      <ErrorText error={error} />
      {loading && !d ? <Loading rows={10} /> : d && (
        <div className="stack">
          <PageHeader
            title={<span>{d.service} <span className="mono" style={{ fontWeight: 500 }}><Transition d={d} /></span></span>}
            subtitle={<>Started {date(d.started_at)}, last span of the new version {ago(d.last_seen)}</>}
            badge={<span className="row" style={{ gap: 6 }}><VerdictBadge verdict={d.verdict} /><StatusTag status={d.status} />{d.environment && <span className="tag">{d.environment}</span>}</span>}
            actions={<>
              <VerdictRules />
              <Link className="btn" to={link(serviceLink(d.service, d.environment))}><Boxes />Service {d.service}</Link>
              <Link className="btn" to={link(tracesLink(d.service, '', d.environment))}><Waypoints />Traces</Link>
            </>} />

          {pending && <Banner kind="info">Collecting data: the first verdict is taken {RULES.checkpointsMin[0]} minutes after the first span of {d.version}.</Banner>}
          {d.verdict === 'regression' && (
            <Banner kind="error">{d.regressions} of {d.operations} operations regressed against the {d.comparison === 'concurrent' ? 'previous version serving at the same time' : 'previous version before the deploy'} ({checkpointText(d)}).</Banner>
          )}
          {d.ops_overflow > 0 && <Banner kind="warn">{count(d.ops_overflow)} requests belong to operations beyond the 100 tracked per service and are not compared.</Banner>}

          <div className="grid g4">
            <Kpi label="Verdict" value={<span style={{ fontSize: 18 }}><VerdictBadge verdict={d.verdict} /> <span className="subtle small">{checkpointText(d)}</span></span>} />
            <Kpi label="Compared with" value={<span style={{ fontSize: 16 }}>{comparisonLabel(d.comparison)}</span>} />
            <Kpi label="Requests, previous → new" value={<span className="num" style={{ fontSize: 18 }}>{count(ctl.stats.count || 0)} → {count(d.candidate?.count || 0)}</span>} />
            <Kpi label="Traffic on the new version" value={<span className="num">{pct(d.new_share)}</span>} />
          </div>

          <div className="grid g3">
            <Card title="Rollout" hint="share of requests on the new version, per minute">
              <TimeChart step={60} series={[{ name: d.version, points: series.share, color: '--c1' }]} format={(v) => pct(v)} yMax={1} height={200} />
            </Card>
            <Card title="Error rate" hint="per version">
              <TimeChart step={60} fill={false} format={(v) => pct(v)} height={200} series={[
                { name: d.previous_version || 'previous', points: series.errPrev, color: '--c3' },
                { name: d.version, points: series.errNew, color: '--error' },
              ]} />
            </Card>
            <Card title="Latency p95" hint="per version">
              <TimeChart step={60} fill={false} format={ms} height={200} series={[
                { name: d.previous_version || 'previous', points: series.p95Prev, color: '--c3' },
                { name: d.version, points: series.p95New, color: '--c2' },
              ]} />
            </Card>
          </div>

          <Card tight title="Operations" hint={`${ops.length} operations, most severe first`}>
            {ops.length === 0 ? (
              <Empty icon={Rocket} title="No operations yet">Operations show up after the next flush of the stream job (every minute).</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="first">Operation</th><th>Verdict</th><th>Compared with</th>
                      <th className="right">Requests</th><th className="right">Error rate</th><th className="right">p50</th><th className="right">p95</th>
                      <th>Reasons</th><th className="right last" />
                    </tr>
                  </thead>
                  <tbody>
                    {ops.map((o) => {
                      const c = controlOf(o).stats;
                      return (
                        <tr key={o.operation}>
                          <td className="first"><span className="mono ellipsis" style={{ maxWidth: 300, display: 'inline-block' }} title={o.operation}>{o.operation}</span></td>
                          <td><VerdictBadge verdict={o.verdict} /></td>
                          <td className="muted small">{o.comparison === 'none' ? '—' : o.comparison}</td>
                          <td className="right num" style={{ whiteSpace: 'nowrap' }}><span className="muted">{count(c.count || 0)}</span><span className="subtle"> → </span>{count(o.candidate?.count || 0)}</td>
                          <td className="right"><Compare control={c} candidate={o.candidate} metric="error_rate" format={pct} /></td>
                          <td className="right"><Compare control={c} candidate={o.candidate} metric="p50_ms" format={ms} /></td>
                          <td className="right"><Compare control={c} candidate={o.candidate} metric="p95_ms" format={ms} /></td>
                          <td className="small" style={{ maxWidth: 340 }}>
                            {o.reasons.length ? o.reasons.map((r) => <div key={r} className={o.verdict === 'regression' ? '' : 'muted'}>{r}</div>) : <span className="subtle">—</span>}
                          </td>
                          <td className="right last"><Link className="btn sm ghost" to={link(tracesLink(d.service, o.operation, d.environment))}><Waypoints />Traces</Link></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card tight title="Comparison summaries" hint="all operations; baseline and concurrent are kept separate">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th className="first">Side</th><th className="right">Requests</th><th className="right">Errors</th><th className="right">Error rate</th><th className="right">p50</th><th className="right last">p95</th></tr></thead>
                <tbody>
                  <SideRow label={`Baseline (${d.previous_version || 'previous'})`} hint="30 min before the deploy" s={d.baseline} />
                  <SideRow label={`Concurrent (${d.previous_version || 'previous'})`} hint="same minutes as the new version" s={d.concurrent} />
                  <SideRow label={`New (${d.version})`} hint="first 30 min" s={d.candidate} />
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </Page>
  );
}
