import { retentionDays, rumLimits } from '../lib/edition.js';
import { label } from '../lib/extensions.js';
import { Bug, Flame, Gauge, Globe, Play, RefreshCw, Timer, Users } from '../components/icons.jsx';
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Card, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, useModuleOn } from '../components/ui.jsx';
import { count, ms, pct } from '../format.js';
import { useFilters, useLinkWithFilters, useMe } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import { RATING_KIND, RATING_LABEL, VITAL_LABELS, duration, fmtVital } from '../lib/rum.js';

const delta = (cur, prev) => (prev > 0 ? (cur - prev) / prev : null);
const sec = (iso) => Math.floor(new Date(iso).getTime() / 1000);

/** One Core Web Vital: p75 with its rating band and the good/needs/poor split. */
function VitalCard({ m }) {
  const total = m.good + m.needs_improvement + m.poor || 1;
  return (
    <div className="card kpi">
      <div className="kpi-label" title={VITAL_LABELS[m.name]}><Gauge />{m.name}</div>
      <div className="kpi-value">{fmtVital(m.name, m.p75)}<span className="unit">p75</span><span className={`badge ${RATING_KIND[m.rating]}`} style={{ marginLeft: 10, verticalAlign: 'middle' }}>{RATING_LABEL[m.rating]}</span></div>
      <div className="vital-dist" title={`good ${m.good}, needs improvement ${m.needs_improvement}, poor ${m.poor}`}>
        <i style={{ width: `${(m.good / total) * 100}%`, background: 'var(--ok)' }} />
        <i style={{ width: `${(m.needs_improvement / total) * 100}%`, background: 'var(--warn)' }} />
        <i style={{ width: `${(m.poor / total) * 100}%`, background: 'var(--error)' }} />
      </div>
      <div className="subtle small ellipsis">{VITAL_LABELS[m.name]}</div>
      <div className="row-between subtle small num"><span>p50 {fmtVital(m.name, m.p50)}, p95 {fmtVital(m.name, m.p95)}</span><span>{count(m.samples)} views</span></div>
    </div>
  );
}

// Metric columns of the Pages table: equal widths, centered under their header.
const PAGE_METRICS = ['lcp', 'inp', 'cls', 'ttfb', 'load', 'views', 'sessions', 'errors'];

export default function WebVitals() {
  const { me } = useMe();
  const replayOn = useModuleOn('replay');
  const { range, env } = useFilters();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const ov = usePoll(() => api.rumOverview(range, env), 30000, [range, env]);
  const vitals = usePoll(() => api.rumVitals(range, env), 30000, [range, env]);
  const pages = usePoll(() => api.rumPages(range, env), 30000, [range, env]);
  const browsers = usePoll(() => api.rumTop('browser', range, env), 60000, [range, env]);
  const devices = usePoll(() => api.rumTop('device_type', range, env), 60000, [range, env]);
  const reload = () => { ov.reload(); vitals.reload(); pages.reload(); browsers.reload(); devices.reload(); };
  const o = ov.data;
  const v = vitals.data;
  const step = v?.step_seconds || 60;
  const trend = useMemo(() => {
    const s = v?.series || [];
    const pick = (k) => s.filter((p) => p[k] != null).map((p) => [sec(p.t), p[k]]);
    return { ms: [['LCP', pick('lcp'), '--c1'], ['FCP', pick('fcp'), '--c2'], ['TTFB', pick('ttfb'), '--c3'], ['INP', pick('inp'), '--c4']].map(([name, points, color]) => ({ name, points, color })), cls: [{ name: 'CLS', points: pick('cls'), color: '--c5' }] };
  }, [v]);
  const sessions = useMemo(() => (o?.series || []).map((p) => [sec(p.t), p.sessions]), [o]);
  const errors = useMemo(() => (o?.series || []).map((p) => [sec(p.t), p.errors]), [o]);
  const empty = o && o.sessions === 0 && (!v || v.page_views === 0);

  return (
    <Page crumbs={[['Frontend'], ['Web vitals']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Web vitals" subtitle="What your visitors experience: Core Web Vitals at p75, errors and rage clicks, measured by the browser SDK and rated against Google's thresholds." />
      <ErrorText error={ov.error || vitals.error || pages.error} />
      {empty ? (
        <Empty icon={Gauge} title="No sessions in this range" action={<Link className="btn primary" to="/setup?method=browser">Install the browser SDK</Link>}>
          Add the SDK to your site and sessions, page views and Web Vitals show up here within a minute.
        </Empty>
      ) : (
        <div className="stack">
          <div className="grid g4">
            <Kpi icon={Users} label="Sessions" value={count(o?.sessions ?? 0)} delta={o ? delta(o.sessions, o.previous?.sessions) : undefined} spark={sessions} loading={!o} />
            <Kpi icon={Globe} label="Page views" value={count(o?.page_views ?? 0)} delta={o ? delta(o.page_views, o.previous?.page_views) : undefined} loading={!o} />
            <Kpi icon={Bug} label="Sessions with errors" value={pct(o?.error_rate ?? 0)} delta={o ? delta(o.error_rate, o.previous?.error_rate) : undefined} better="down" spark={errors} sparkColor="var(--error)" loading={!o} />
            <Kpi icon={Flame} label="Rage clicks" value={count(o?.rage_sessions ?? 0)} unit="sessions" delta={o ? delta(o.rage_sessions, o.previous?.rage_sessions) : undefined} better="down" loading={!o} />
          </div>
          {v && v.metrics.length > 0 ? (
            <div className="grid g5 vitals-grid">{v.metrics.map((m) => <VitalCard key={m.name} m={m} />)}</div>
          ) : vitals.loading ? <Loading rows={2} /> : <div className="muted small">No Web Vitals were reported yet (the SDK sends them as the page loads and when it is hidden).</div>}
          <div className="grid g3">
            <Card title="Loading and interaction" hint="p75 per bucket, ms" className="span2">
              <TimeChart series={trend.ms} format={(x) => ms(x)} height={200} step={step} fill={false} />
            </Card>
            <Card title="Layout shift" hint="CLS p75">
              <TimeChart series={trend.cls} format={(x) => Number(x).toFixed(3)} height={200} step={step} fill={false} yMax={0.5} />
            </Card>
          </div>
          <Card tight title="Pages" hint="slowest first, rated by their worst vital"
            actions={<Link className="btn sm" to={link('/sessions')}><Play />Sessions</Link>}>
            {pages.loading && !pages.data ? <Loading rows={6} /> : (pages.data?.pages || []).length === 0 ? (
              <Empty icon={Timer} title="No page views in this range">Page views appear once the SDK reports Core Web Vitals for a url.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table grid-metrics">
                  <colgroup><col /><col style={{ width: 120 }} />{PAGE_METRICS.map((m) => <col key={m} style={{ width: 96 }} />)}</colgroup>
                  <thead><tr><th className="first">Page</th><th className="center">Rating</th><th className="center">LCP</th><th className="center">INP</th><th className="center">CLS</th><th className="center">TTFB</th><th className="center">Load</th><th className="center">Views</th><th className="center">Sessions</th><th className="center last">Errors</th></tr></thead>
                  <tbody>
                    {pages.data.pages.map((p) => (
                      <tr key={p.url} {...rowAction(() => navigate(link(`/sessions?url=${encodeURIComponent(p.url)}`)))}>
                        <td className="first mono small ellipsis" title={p.url}>{p.url.replace(/^https?:\/\/[^/]+/, '') || '/'}<span className="subtle"> {p.url.match(/^https?:\/\/[^/]+/)?.[0]}</span></td>
                        <td className="center"><span className={`badge ${RATING_KIND[p.rating]}`}>{RATING_LABEL[p.rating]}</span></td>
                        <td className={`center num ${p.lcp_p75 > 4000 ? 'strong' : ''}`} style={p.lcp_p75 > 4000 ? { color: 'var(--error)' } : undefined}>{fmtVital('LCP', p.lcp_p75)}</td>
                        <td className="center num">{fmtVital('INP', p.inp_p75)}</td>
                        <td className="center num">{fmtVital('CLS', p.cls_p75)}</td>
                        <td className="center num">{fmtVital('TTFB', p.ttfb_p75)}</td>
                        <td className="center num muted">{fmtVital('LCP', p.load_p75)}</td>
                        <td className="center num">{count(p.views)}</td>
                        <td className="center num">{count(p.sessions)}</td>
                        <td className="center last num" style={p.error_rate >= 0.05 ? { color: 'var(--error)' } : undefined}>{pct(p.error_rate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <div className="grid g3">
            {[['Browsers', browsers, 'browser'], ['Devices', devices, 'device_type']].map(([title, res, dim]) => (
              <Card key={dim} tight title={title} hint="sessions in range">
                <table className="table">
                  <tbody>
                    {(res.data?.rows || []).map((r) => (
                      <tr key={r.value} {...rowAction(() => navigate(link(`/sessions?${dim}=${encodeURIComponent(r.value)}`)))}>
                        <td className="first" style={{ textTransform: dim === 'device_type' ? 'capitalize' : 'none' }}>{r.value}</td>
                        <td className="right num"><span className="bar-cell"><span className="minibar"><i style={{ width: `${r.share * 100}%`, background: 'var(--c1)' }} /></span>{count(r.sessions)}</span></td>
                        <td className="right num muted">{pct(r.error_sessions / (r.sessions || 1))} err</td>
                        <td className="right last num muted">{duration(r.avg_duration_ms)}</td>
                      </tr>
                    ))}
                    {(res.data?.rows || []).length === 0 && <tr><td className="first last muted">No data</td></tr>}
                  </tbody>
                </table>
              </Card>
            ))}
            <Card title={label('limitsTitle', 'Limits', me)} hint="real user monitoring">
              <dl className="kv">
                <dt>Session replay</dt><dd>{!replayOn ? <span className="subtle">not turned on</span> : rumLimits(me).replay ? <span className="badge ok">included</span> : <span className="subtle">{label('replayMissing', 'not available', me)}</span>}</dd>
                <dt>Retention</dt><dd>{retentionDays(me, 'sessions') ? `${retentionDays(me, 'sessions')} days` : 'set by the installation'}</dd>
                <dt>Recording cap</dt><dd>{Math.round(rumLimits(me).maxSessionBytes / 1048576)} MB per session, {rumLimits(me).maxSessionHours} h</dd>
                <dt>Storage used</dt><dd className="num">{o ? `${(o.storage_bytes / 1048576).toFixed(1)} MB in range` : '—'}</dd>
              </dl>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
