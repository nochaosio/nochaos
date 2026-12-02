import { Suspense } from 'react';
import { accountLabel } from '../lib/edition.js';
import { extOverview, label } from '../lib/extensions.js';
import { Activity, ArrowRight, Bell, Bot, Boxes, ChartLine, CircleAlert, CircleCheck, FileText, Gauge, LayoutGrid, Network, Percent, RefreshCw, ScrollText, Server, Ship, Target, Timer, TriangleAlert, Zap } from '../components/icons.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { ApdexBadge, Card, healthOf, Kpi, PageHeader, rowAction } from '../components/ui.jsx';
import { count, ms, pct, rate } from '../format.js';
import { RANGES, useFilters, useLinkWithFilters, useMe } from '../lib/context.jsx';
import { moduleOn } from '../lib/features.js';
import { usePoll, useUsageStream } from '../lib/hooks.js';
import StaleNote from '../components/StaleNote.jsx';
import { useAlertSummary } from '../lib/alertsummary.js';
import { serviceLink } from './Services.jsx';
import IngestionPanel from '../components/IngestionPanel.jsx';

const delta = (cur, prev) => (prev > 0 ? (cur - prev) / prev : null);
const sum = (series) => {
  const m = new Map();
  for (const s of series) for (const [t, v] of s.points) m.set(t, (m.get(t) || 0) + v);
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
};

function HealthSummary({ services, alertsOn, loading }) {
  const link = useLinkWithFilters();
  const alerts = useAlertSummary(30000, alertsOn);
  const firing = alerts.data?.firing || [];
  const counts = { ok: 0, warn: 0, error: 0 };
  for (const r of services) counts[healthOf(r)]++;
  const state = firing.length || counts.error ? 'error' : counts.warn ? 'warn' : 'ok';
  const Icon = { ok: CircleCheck, warn: TriangleAlert, error: CircleAlert }[state];
  let headline = 'All services healthy';
  if (counts.error) headline = `${counts.error} service${counts.error > 1 ? 's' : ''} critical`;
  else if (firing.length) headline = `${firing.length} alert${firing.length > 1 ? 's' : ''} firing`;
  else if (counts.warn) headline = `${counts.warn} service${counts.warn > 1 ? 's' : ''} degraded`;
  if (!loading && services.length === 0) headline = 'No services reporting in this range';
  return (
    <section className={`health-strip ${loading ? '' : state}`} aria-live="polite">
      <div className="health-state">
        {loading ? <span className="spinner" /> : <Icon />}
        <div>
          <div className="health-headline">{loading ? 'Checking services…' : headline}</div>
          <div className="subtle small">Health from error rate (≥ 1% degraded, ≥ 5% critical) and Apdex</div>
        </div>
      </div>
      <div className="health-stats">
        <Link to={link('/services')} className="health-stat"><span className="dot ok" /><b className="num">{counts.ok}</b> healthy</Link>
        <Link to={link('/services')} className="health-stat"><span className="dot warn" /><b className="num">{counts.warn}</b> degraded</Link>
        <Link to={link('/services')} className="health-stat"><span className="dot error" /><b className="num">{counts.error}</b> critical</Link>
        {alertsOn && (
          <Link to="/alerts" className={`health-stat ${firing.length ? 'alerting' : ''}`}><Bell /><b className="num">{firing.length}</b> firing</Link>
        )}
        <Link to={link('/service-map')} className="btn sm"><Network />Service map</Link>
      </div>
    </section>
  );
}

const MODULE_CARDS = [
  ['rum', '/rum', Gauge, 'Web vitals and sessions', 'What visitors experience: Core Web Vitals, errors, rage clicks and session replay.'],
  ['logs', '/logs', ScrollText, 'Log explorer', 'Search and filter logs with LogsQL.'],
  ['logs', '/log-patterns', FileText, 'Log patterns', 'Templates, new and surging patterns, and their cost.'],
  ['metrics', '/metrics', ChartLine, 'Metrics explorer', 'Query any metric with PromQL.'],
  ['metrics', '/dashboards', LayoutGrid, 'Dashboards', 'Ready-made and custom Grafana dashboards.'],
  ['infrastructure', '/infrastructure/hosts', Server, 'Hosts', 'CPU, memory, disk and network per host.'],
  ['infrastructure', '/infrastructure/kubernetes', Ship, 'Kubernetes', 'Nodes, pods and workloads.'],
  ['events', '/events', Zap, 'Events', 'Business and deployment events in ClickHouse.'],
  ['slo', '/slos', Target, 'SLOs', 'Objectives, error budgets and burn rates.'],
  ['alerts', '/alerts', Bell, 'Alerts', 'Rules on any signal, heartbeats and notification channels.'],
  ['synthetics', '/probes', Activity, 'Probes', 'HTTP, TCP, ICMP and DNS checks from outside, every minute.'],
  ['llm', '/llm', Bot, 'AI observability', 'Cost, tokens, latency and agent runs of your LLM calls.'],
];

/** Entry points to the enabled modules, for accounts without APM data on the overview. */
function ModuleCards() {
  const { me } = useMe();
  const link = useLinkWithFilters();
  const cards = MODULE_CARDS.filter(([m]) => moduleOn(me, m));
  if (!cards.length) return null;
  return (
    <section style={{ marginBottom: 16 }} aria-label="Explore your data">
      <h2 className="section-title">Explore your data</h2>
      <div className="module-grid">
        {cards.map(([, to, Icon, title, text]) => (
          <Link key={to} to={link(to)} className="card module-card">
            <span className="module-icon"><Icon /></span>
            <span className="grow">
              <b>{title}</b>
              <span className="muted small">{text}</span>
            </span>
            <ArrowRight className="go" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function Overview() {
  const { me } = useMe();
  const { range, env } = useFilters();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const { usage, live } = useUsageStream();
  const apm = moduleOn(me, 'apm');
  const ov = usePoll(() => (apm ? api.redOverview(range, env) : Promise.resolve(null)), 30000, [range, env, apm], { keep: true });
  const svc = usePoll(() => (apm ? api.redServices(range, env) : Promise.resolve(null)), 30000, [range, env, apm], { keep: true });
  const cur = ov.data?.current || {};
  const prev = ov.data?.previous || {};
  const reqs = ov.data?.requests_by_service || [];
  const errs = ov.data?.errors_by_service || [];
  const total = sum(reqs);
  const envs = [...new Set((svc.data?.services || []).map((s) => s.environment).filter(Boolean))];
  const top = [...(svc.data?.services || [])].sort((a, b) => b.error_rate - a.error_rate || b.rps - a.rps).slice(0, 6);
  const rangeLabel = RANGES.find((r) => r.id === range)?.label.toLowerCase();

  return (
    <Page crumbs={[['Overview']]} actions={<><EnvPicker envs={envs} /><TimePicker /><button className="btn icon" aria-label="Refresh" title="Refresh" onClick={() => { ov.reload(); svc.reload(); }}><RefreshCw /></button></>}>
      <PageHeader hero title="Overview" subtitle={`${accountLabel(me)}, ${env ? `environment ${env}` : 'all environments'}, ${rangeLabel}`} />
      <StaleNote res={ov.stale ? ov : svc} />
      {extOverview.length > 0 && <Suspense fallback={null}>{extOverview.map((Strip, i) => <Strip key={i} me={me} usage={usage} />)}</Suspense>}
      {apm && <HealthSummary services={svc.data?.services || []} alertsOn={moduleOn(me, 'alerts')} loading={!svc.data && !svc.error} />}
      {!apm && <ModuleCards />}
      {apm && (<>
      <div className="grid g5 ov-kpis" style={{ marginBottom: 16 }}>
        <Kpi icon={Activity} label="Throughput" value={rate(cur.rps)} unit="req/s" delta={delta(cur.rps, prev.rps)} spark={total} loading={!ov.data} />
        <Kpi icon={Percent} label="Error rate" value={pct(cur.error_rate)} delta={delta(cur.error_rate, prev.error_rate)} better="down" spark={sum(errs)} sparkColor="var(--error)" loading={!ov.data} />
        <Kpi icon={Timer} label="Latency p95" value={ms(cur.p95_ms)} delta={delta(cur.p95_ms, prev.p95_ms)} better="down" spark={(ov.data?.latency || []).find((s) => s.name === 'p95')?.points} sparkColor="var(--c2)" loading={!ov.data} />
        <Kpi icon={Gauge} label="Apdex (T = 500 ms)" value={cur.apdex ? cur.apdex.toFixed(2) : '—'} delta={delta(cur.apdex, prev.apdex)} loading={!ov.data} />
        <Kpi icon={Boxes} label="Active services" value={count(cur.services || 0)} delta={delta(cur.services, prev.services)} loading={!ov.data} />
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <Card title="Requests by service" hint="req/s, server and consumer spans">
          <TimeChart step={ov.data?.step_seconds} series={reqs} format={rate} stacked height={220} />
        </Card>
        <Card title="Errors by service" hint="errors/s">
          <TimeChart step={ov.data?.step_seconds} series={errs} format={rate} stacked height={220} />
        </Card>
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <Card title="Latency" hint="all services">
          <TimeChart step={ov.data?.step_seconds} series={(ov.data?.latency || []).map((s, i) => ({ ...s, color: i ? '--c2' : '--c3' }))} format={ms} fill={false} height={220} />
        </Card>
        <Card title="Service health" hint="highest error rate first" actions={<Link className="btn sm" to={link('/services')}>View all</Link>} tight>
          <table className="table">
            <thead><tr><th className="first">Service</th><th className="right">Req/s</th><th className="right">Error rate</th><th className="right">p95</th><th className="right last">Apdex</th></tr></thead>
            <tbody>
              {top.map((r) => (
                <tr key={r.service + r.environment} {...rowAction(() => navigate(serviceLink(r, range, env)))}>
                  <td className="first"><span className="row"><span className={`dot ${healthOf(r)}`} /><b className="ellipsis" style={{ fontWeight: 500 }}>{r.service}</b>{r.environment && <span className="tag">{r.environment}</span>}</span></td>
                  <td className="right num">{rate(r.rps)}</td>
                  <td className={`right num ${r.error_rate >= 0.05 ? 'strong' : ''}`} style={{ color: r.error_rate >= 0.05 ? 'var(--error)' : r.error_rate >= 0.01 ? 'var(--warn)' : undefined }}>{pct(r.error_rate)}</td>
                  <td className="right num">{ms(r.p95_ms)}</td>
                  <td className="right last"><ApdexBadge value={r.apdex} /></td>
                </tr>
              ))}
              {svc.data && top.length === 0 && <tr><td colSpan={5} className="first muted" style={{ height: 120, textAlign: 'center' }}>No services reporting in this range. <Link to="/setup">Instrument a service</Link></td></tr>}
            </tbody>
          </table>
        </Card>
      </div>
      </>)}
      <IngestionPanel usage={usage} live={live} link={label('ingestionLink', null, me)} />
    </Page>
  );
}
