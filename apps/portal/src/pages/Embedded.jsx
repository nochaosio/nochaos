import { ExternalLink, Flow, Plus, RotateCw } from '../components/icons.jsx';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExplorerSwitch, NativeDashboard, NativeDashboards, NativeLogs, NativeMetrics, useExplorerUi } from '../components/NativeExplore.jsx';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Empty, PageHeader, Tip } from '../components/ui.jsx';
import { useFilters, useTheme } from '../lib/context.jsx';
import { logsInEnv } from '../lib/explore.js';
import { FLOW_HEALTH, flowFrameSrc, flowUnavailable } from '../lib/flow.js';
import { flowThemeMessage } from '../lib/flowTheme.js';

// The BFF proxies /grafana/ and /jaeger/ to the session tenant's own instances
// (docs/architecture.md#embedded-grafana-and-traces-without-per-tenant-dns), so
// these iframes are same-origin and need no per-customer DNS. Grafana runs in
// kiosk mode so it reads as part of the portal.

const lookback = { '15m': '15m', '1h': '1h', '6h': '6h', '24h': '1d', '3d': '2d', '7d': '7d', '15d': '7d', '30d': '7d' };

export function jaegerSearch({ service, operation, tags, range }) {
  const q = new URLSearchParams();
  if (service) q.set('service', service);
  if (operation) q.set('operation', operation);
  if (tags) q.set('tags', tags);
  if (service) q.set('lookback', lookback[range] || '1h');
  const s = q.toString();
  return `/jaeger/search${s ? `?${s}` : ''}`;
}

const DS = {
  logs: { uid: 'logs', type: 'victoriametrics-logs-datasource' },
  metrics: { uid: 'metrics', type: 'prometheus' },
  traces: { uid: 'traces', type: 'jaeger' },
  events: { uid: 'events', type: 'grafana-clickhouse-datasource' },
};

/** LogsQL for one service (VictoriaLogs stores OTLP resource attributes as fields). */
export const logsQueryFor = (service) => `service.name:="${service.replace(/"/g, '\\"')}"`;

export function grafanaExplore(kind, expr = '', range = '1h') {
  const ds = DS[kind];
  const query = { refId: 'A', datasource: ds };
  if (kind === 'logs') query.expr = expr || '*';
  if (kind === 'metrics') query.expr = expr;
  if (kind === 'events') {
    query.editorType = 'sql';
    query.format = 1;
    query.rawSql = expr || 'SELECT timestamp, environment, event_type, body FROM oop.events ORDER BY timestamp DESC LIMIT 100';
  }
  const panes = { a: { datasource: ds.uid, queries: [query], range: { from: `now-${range}`, to: 'now' } } };
  return `/grafana/explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(panes))}`;
}

function withTheme(src, theme) {
  return `${src}${src.includes('?') ? '&' : '?'}theme=${theme}&kiosk`;
}

function Frame({ src, title, themed = false }) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef(null);
  useEffect(() => setLoaded(false), [src]);
  // themed: the framed page (Telemetry Flow) takes the portal's theme and
  // font, now and whenever they change, and when it asks for them.
  useEffect(() => {
    if (!themed) return undefined;
    const send = () => { try { ref.current?.contentWindow?.postMessage(flowThemeMessage(), window.location.origin); } catch { /* frame gone */ } };
    const onMsg = (e) => { if (e.origin === window.location.origin && e.data?.type === 'oop-theme-request') send(); };
    window.addEventListener('message', onMsg);
    const mo = new MutationObserver(() => requestAnimationFrame(send));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'data-style', 'data-font', 'class'] });
    const head = new MutationObserver(() => requestAnimationFrame(send));
    head.observe(document.head, { childList: true, subtree: true, characterData: true });
    send();
    return () => { window.removeEventListener('message', onMsg); mo.disconnect(); head.disconnect(); };
  }, [themed, src]);
  return (
    <div className="embed-frame">
      {!loaded && <div className="embed-loading"><div className="row"><span className="spinner" />Loading {title}…</div></div>}
      <iframe ref={ref} key={src} src={src} title={title} onLoad={() => { if (themed) { try { ref.current?.contentWindow?.postMessage(flowThemeMessage(), window.location.origin); } catch { /* ignore */ } } setTimeout(() => setLoaded(true), 400); }} />
    </div>
  );
}

// Grafana Explore's content outline takes half of a phone's width. The
// iframe is same-origin, so its localStorage is ours: hide the outline on
// phones, and give it back on larger screens if we were the ones who hid it.
const OUTLINE = 'grafana.explore.contentOutline.visible';
const OUTLINE_HIDDEN_BY_US = 'oop-ui:grafana-outline-hidden';
function fitGrafanaOutline() {
  try {
    if (window.matchMedia('(max-width: 760px)').matches) {
      localStorage.setItem(OUTLINE, 'false');
      localStorage.setItem(OUTLINE_HIDDEN_BY_US, '1');
    } else if (localStorage.getItem(OUTLINE_HIDDEN_BY_US)) {
      localStorage.removeItem(OUTLINE);
      localStorage.removeItem(OUTLINE_HIDDEN_BY_US);
    }
  } catch { /* storage blocked: Grafana keeps its default */ }
}

export function EmbeddedGrafana({ src, mobile }) {
  const [theme] = useTheme();
  const [ui] = useExplorerUi();
  if (ui === 'native' && mobile) return mobile;
  fitGrafanaOutline();
  return <Frame src={withTheme(src, theme)} title="explorer" />;
}

export function EmbeddedJaeger({ src }) {
  return <Frame src={src} title="traces" />;
}

function EmbedPage({ crumbs, title, subtitle, src, kind, extra, envPicker = false, timePicker = true, mobile, body }) {
  const [theme] = useTheme();
  const [ui] = useExplorerUi();
  const full = kind === 'grafana' ? withTheme(src, theme).replace('&kiosk', '') : src;
  const toGrafana = <a className="btn icon" href={full} target="_blank" rel="noreferrer" title="Open in Grafana" aria-label="Open in Grafana"><ExternalLink /></a>;
  // The portal's own explorer (components/NativeExplore.jsx) on a normal,
  // scrolling page: always on phones, by choice on larger screens, where
  // Grafana stays one click away (the Native / Grafana switch).
  if (ui === 'native' && mobile) {
    return (
      <Page crumbs={crumbs}>
        <PageHeader title={title} subtitle={subtitle}
          actions={<>{extra}<ExplorerSwitch />{envPicker && <EnvPicker />}{timePicker && <TimePicker />}{toGrafana}</>} />
        {mobile}
      </Page>
    );
  }
  return (
    <Page flush crumbs={crumbs}>
      {/* One compact bar: title on the left, filters and links on the right. */}
      <div className="embed-bar">
        <div className="row" style={{ gap: 12, minWidth: 0 }}>
          <h1 className="embed-title">{title}</h1>
          {subtitle && <Tip label={`About ${title}`}>{subtitle}</Tip>}
        </div>
        <div className="row embed-actions">
          {extra}
          {mobile && <ExplorerSwitch />}
          {envPicker && <EnvPicker />}
          {timePicker && <TimePicker />}
          <a className="btn" href={full} target="_blank" rel="noreferrer" title="Open in new tab"><ExternalLink /><span className="embed-open-label">Open in new tab</span></a>
        </div>
      </div>
      {body || (kind === 'grafana' ? <Frame src={withTheme(src, theme)} title="explorer" /> : kind === 'flow' ? <Frame src={src} title="telemetry flow" themed /> : <EmbeddedJaeger src={src} />)}
    </Page>
  );
}

/**
 * Telemetry Flow (flow module): the debugger lab proxied by the BFF at /flow-lab/
 * (apps/flow, docs/flow.md). Canvas view by default; ?view=panels opens the
 * tabbed view. Both are the same lab, so a shared link from one opens in the
 * other. The lab's health is asked first: a lab that is starting or down
 * shows what to do instead of an error inside the frame.
 */
export function FlowPage() {
  const { params } = useFilters();
  const panels = params.get('view') === 'panels';
  const src = flowFrameSrc(params.get('view'));
  const [health, setHealth] = useState({ status: null, attempt: 0 });
  useEffect(() => {
    let live = true;
    fetch(FLOW_HEALTH, { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.status, () => 0)
      .then((status) => { if (live) setHealth((h) => ({ ...h, status })); });
    return () => { live = false; };
  }, [health.attempt]);
  const retry = () => setHealth((h) => ({ status: null, attempt: h.attempt + 1 }));
  const problem = health.status === null ? null : flowUnavailable(health.status);
  let body;
  if (health.status === null) {
    body = <div className="embed-frame"><div className="embed-loading"><div className="row"><span className="spinner" />Starting telemetry flow…</div></div></div>;
  } else if (problem) {
    body = (
      <div className="embed-frame embed-message">
        <Empty icon={Flow} title={problem.title} action={problem.retry && <button className="btn primary" onClick={retry}><RotateCw />Try again</button>}>
          {problem.hint}
        </Empty>
      </div>
    );
  }
  return <EmbedPage kind="flow" timePicker={false} crumbs={[['Telemetry flow']]} title="Telemetry flow"
    subtitle="Capture a slice of a live stream, run Flink SQL on it and watch the output change. It runs on a shared lab fed by 20 synthetic services, not on your account's data."
    src={src} body={body}
    extra={<Link className="btn sm" to={panels ? '/flow' : '/flow?view=panels'}>{panels ? 'Canvas view' : 'Panel view'}</Link>} />;
}

export function LogsPage() {
  const { range, env, params } = useFilters();
  return <EmbedPage kind="grafana" envPicker crumbs={[['Logs'], ['Log explorer']]} title="Log explorer" subtitle="LogsQL over your VictoriaLogs, e.g. service.name:=&quot;checkout&quot; AND error"
    src={grafanaExplore('logs', logsInEnv(params.get('q'), env), range)} mobile={<NativeLogs />} />;
}

const DEFAULT_METRICS = 'sum by (service_name) (sum_over_time(oop_red_calls_total[1m])) / 60';

export function MetricsPage() {
  const { range, params } = useFilters();
  return <EmbedPage kind="grafana" envPicker crumbs={[['Metrics'], ['Metrics explorer']]} title="Metrics explorer" subtitle="PromQL / MetricsQL over your VictoriaMetrics"
    src={grafanaExplore('metrics', params.get('q') || DEFAULT_METRICS, range)} mobile={<NativeMetrics defaultQuery={DEFAULT_METRICS} />} />;
}

export function DashboardsPage() {
  const { range, params } = useFilters();
  const d = params.get('d');
  const q = new URLSearchParams({ orgId: '1', from: `now-${range}`, to: 'now' });
  if (params.get('service')) q.set('var-service', params.get('service'));
  const src = d ? `/grafana/d/${encodeURIComponent(d)}/?${q}` : '/grafana/dashboards?orgId=1';
  return <EmbedPage kind="grafana" crumbs={d ? [['Metrics'], ['Dashboards', '/dashboards'], [d === 'oop-red' ? 'RED by service' : d]] : [['Metrics'], ['Dashboards']]}
    title={d === 'oop-red' ? 'RED by service' : 'Dashboards'} subtitle={d ? 'Provisioned dashboard' : 'Provisioned dashboards and the ones you create'} src={src}
    extra={!d && <a className="btn sm" href="/grafana/dashboard/new?orgId=1" target="_blank" rel="noreferrer"><Plus />New dashboard</a>}
    mobile={d ? <NativeDashboard uid={d} vars={params.get('service') ? { service: params.get('service') } : undefined} grafanaUrl={src.replace('&kiosk', '')} /> : <NativeDashboards />} />;
}
