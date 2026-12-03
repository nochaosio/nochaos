import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { lazyPage } from './lib/lazyPage.js';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api.js';
import { isSignedOut, retryDelay } from './lib/session.js';
import Shell, { Page } from './components/Shell.jsx';
import { Empty } from './components/ui.jsx';
import { Lock } from './components/icons.jsx';
import { MeContext } from './lib/context.jsx';
import { pathOn } from './lib/features.js';
import { accountReadOnly, extRoutes, extSignedOutRoutes, gateFor, label, publicRouteFor, routeOn } from './lib/extensions.js';
import Auth, { Invite, Reset, Verify } from './pages/Auth.jsx';
import Starting, { FIRST_BOOT_ANSWER_MS, bootState } from './components/Starting.jsx';

// Screens load on demand: the first paint only needs the shell and the page in view.
const AlertDetail = lazyPage(() => import('./pages/AlertDetail.jsx'));
const AlertEditor = lazyPage(() => import('./pages/AlertEditor.jsx'));
const Alerts = lazyPage(() => import('./pages/Alerts.jsx'));
const ApiKeys = lazyPage(() => import('./pages/ApiKeys.jsx'));
const AuditLog = lazyPage(() => import('./pages/AuditLog.jsx'));
const ConfigAsCode = lazyPage(() => import('./pages/ConfigAsCode.jsx'));
const AiMcp = lazyPage(() => import('./pages/AiMcp.jsx'));
const Members = lazyPage(() => import('./pages/Members.jsx'));
const Appearance = lazyPage(() => import('./pages/Appearance.jsx'));
const Security = lazyPage(() => import('./pages/Security.jsx'));
const ChangePassword = lazyPage(() => import('./pages/ChangePassword.jsx'));
const MfaRequired = lazyPage(() => import('./pages/Security.jsx').then((m) => ({ default: m.MfaRequired })));
const HostDetail = lazyPage(() => import('./pages/Infrastructure.jsx').then((m) => ({ default: m.HostDetail })));
const Hosts = lazyPage(() => import('./pages/Infrastructure.jsx').then((m) => ({ default: m.Hosts })));
const Kubernetes = lazyPage(() => import('./pages/Infrastructure.jsx').then((m) => ({ default: m.Kubernetes })));
const DashboardsPage = lazyPage(() => import('./pages/Dashboards.jsx'));
const DashboardView = lazyPage(() => import('./pages/Dashboards.jsx').then((m) => ({ default: m.DashboardView })));
const FlowPage = lazyPage(() => import('./pages/Embedded.jsx').then((m) => ({ default: m.FlowPage })));
const LogsPage = lazyPage(() => import('./pages/Embedded.jsx').then((m) => ({ default: m.LogsPage })));
const MetricsPage = lazyPage(() => import('./pages/Embedded.jsx').then((m) => ({ default: m.MetricsPage })));
const EventsPage = lazyPage(() => import('./pages/Events.jsx'));
const Heartbeats = lazyPage(() => import('./pages/Heartbeats.jsx'));
const Notifications = lazyPage(() => import('./pages/Notifications.jsx'));
const Probes = lazyPage(() => import('./pages/Probes.jsx'));
const ProbeDetail = lazyPage(() => import('./pages/ProbeDetail.jsx'));
const ProbeModules = lazyPage(() => import('./pages/ProbeModules.jsx'));
const LlmOverview = lazyPage(() => import('./pages/LlmOverview.jsx'));
const LlmRuns = lazyPage(() => import('./pages/LlmRuns.jsx'));
const LlmPrices = lazyPage(() => import('./pages/LlmPrices.jsx'));
const TraceDetail = lazyPage(() => import('./pages/TraceDetail.jsx'));
const TracesPage = lazyPage(() => import('./pages/Traces.jsx'));
const Overview = lazyPage(() => import('./pages/Overview.jsx'));
const ServiceDetail = lazyPage(() => import('./pages/ServiceDetail.jsx'));
const Services = lazyPage(() => import('./pages/Services.jsx'));
const Environments = lazyPage(() => import('./pages/Environments.jsx'));
const Errors = lazyPage(() => import('./pages/Errors.jsx'));
const ErrorDetail = lazyPage(() => import('./pages/Errors.jsx').then((m) => ({ default: m.ErrorDetail })));
const ServiceMap = lazyPage(() => import('./pages/ServiceMap.jsx'));
const Privacy = lazyPage(() => import('./pages/Privacy.jsx'));
const DataExport = lazyPage(() => import('./pages/DataExport.jsx'));
const Setup = lazyPage(() => import('./pages/Setup.jsx'));
const Deployments = lazyPage(() => import('./pages/Deployments.jsx'));
const DeploymentDetail = lazyPage(() => import('./pages/Deployments.jsx').then((m) => ({ default: m.DeploymentDetail })));
const FailurePatterns = lazyPage(() => import('./pages/FailurePatterns.jsx'));
const FailurePatternDetail = lazyPage(() => import('./pages/FailurePatterns.jsx').then((m) => ({ default: m.FailurePatternDetail })));
const LogPatterns = lazyPage(() => import('./pages/LogPatterns.jsx'));
const LogPatternDetail = lazyPage(() => import('./pages/LogPatterns.jsx').then((m) => ({ default: m.LogPatternDetail })));
const Slos = lazyPage(() => import('./pages/Slos.jsx'));
const SloDetail = lazyPage(() => import('./pages/Slos.jsx').then((m) => ({ default: m.SloDetail })));
const SloEditor = lazyPage(() => import('./pages/Slos.jsx').then((m) => ({ default: m.SloEditor })));
const SchemaChanges = lazyPage(() => import('./pages/SchemaChanges.jsx'));
const WebVitals = lazyPage(() => import('./pages/WebVitals.jsx'));
const Sessions = lazyPage(() => import('./pages/Sessions.jsx'));
const SessionReplay = lazyPage(() => import('./pages/SessionReplay.jsx'));
const FirstRun = lazyPage(() => import('./pages/FirstRun.jsx'));
const DashboardTemplates = lazyPage(() => import('./pages/DashboardTemplates.jsx'));
const Funnels = lazyPage(() => import('./pages/Funnels.jsx'));
const Anomalies = lazyPage(() => import('./pages/Anomalies.jsx'));
const Incidents = lazyPage(() => import('./pages/Incidents.jsx'));
const IncidentDetail = lazyPage(() => import('./pages/Incidents.jsx').then((m) => ({ default: m.IncidentDetail })));
const Catalog = lazyPage(() => import('./pages/Catalog.jsx'));
const Notebooks = lazyPage(() => import('./pages/Notebooks.jsx'));
const NotebookView = lazyPage(() => import('./pages/Notebooks.jsx').then((m) => ({ default: m.NotebookView })));
const SharedReplay = lazyPage(() => import('./pages/SessionReplay.jsx').then((m) => ({ default: m.SharedReplay })));

// Every page chunk, fetched once the browser is idle after the first screen,
// so moving between pages does not wait for code (skipped on Save-Data or
// 2G). The chunks are the same ones lazy() loads; nothing runs early.
const PAGE_CHUNKS = [
  () => import('./pages/AiMcp.jsx'),
  () => import('./pages/AlertDetail.jsx'),
  () => import('./pages/AlertEditor.jsx'),
  () => import('./pages/Alerts.jsx'),
  () => import('./pages/Anomalies.jsx'),
  () => import('./pages/ApiKeys.jsx'),
  () => import('./pages/Appearance.jsx'),
  () => import('./pages/AuditLog.jsx'),
  () => import('./pages/Catalog.jsx'),
  () => import('./pages/ConfigAsCode.jsx'),
  () => import('./pages/DashboardTemplates.jsx'),
  () => import('./pages/Dashboards.jsx'),
  () => import('./pages/Deployments.jsx'),
  () => import('./pages/Environments.jsx'),
  () => import('./pages/Errors.jsx'),
  () => import('./pages/Events.jsx'),
  () => import('./pages/FailurePatterns.jsx'),
  () => import('./pages/Funnels.jsx'),
  () => import('./pages/Heartbeats.jsx'),
  () => import('./pages/Incidents.jsx'),
  () => import('./pages/LlmOverview.jsx'),
  () => import('./pages/LlmPrices.jsx'),
  () => import('./pages/LlmRuns.jsx'),
  () => import('./pages/LogPatterns.jsx'),
  () => import('./pages/Members.jsx'),
  () => import('./pages/Notebooks.jsx'),
  () => import('./pages/Notifications.jsx'),
  () => import('./pages/Overview.jsx'),
  () => import('./pages/Privacy.jsx'),
  () => import('./pages/DataExport.jsx'),
  () => import('./pages/ProbeDetail.jsx'),
  () => import('./pages/ProbeModules.jsx'),
  () => import('./pages/Probes.jsx'),
  () => import('./pages/SchemaChanges.jsx'),
  () => import('./pages/Security.jsx'),
  () => import('./pages/ServiceDetail.jsx'),
  () => import('./pages/ServiceMap.jsx'),
  () => import('./pages/Services.jsx'),
  () => import('./pages/SessionReplay.jsx'),
  () => import('./pages/Sessions.jsx'),
  () => import('./pages/Setup.jsx'),
  () => import('./pages/Slos.jsx'),
  () => import('./pages/TraceDetail.jsx'),
  () => import('./pages/Traces.jsx'),
  () => import('./pages/WebVitals.jsx'),
];
function prefetchPages() {
  const c = navigator.connection;
  if (c && (c.saveData || /2g/.test(c.effectiveType || ''))) return;
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
  let i = 0;
  const next = () => { if (i < PAGE_CHUNKS.length) PAGE_CHUNKS[i++]().catch(() => {}).finally(() => idle(next)); };
  idle(next);
}
if (typeof window !== 'undefined') window.addEventListener('load', () => setTimeout(prefetchPages, 2000), { once: true });


/**
 * Renders a module screen only when its module is on. Otherwise it says so
 * (a link someone shared, a bookmark): silently landing on the overview left
 * people wondering where the page went.
 */
function Gate({ me, path, children }) {
  if (pathOn(me, path)) return children;
  const off = label('notAvailable', { text: 'An admin of this installation turns modules on and off.' }, me);
  return (
    <Page crumbs={[['Not available']]}>
      <Empty icon={Lock} title="This feature is not turned on for this account"
        action={<Link className="btn primary" to={off.to || '/'}>{off.action || 'Back to the overview'}</Link>}>
        {off.text}
      </Empty>
    </Page>
  );
}

function Boot({ unreachable = false }) {
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
        <span className="spinner" />
        {unreachable && <span className="subtle small" role="status">The service is not answering right now. Retrying…</span>}
      </div>
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState(undefined);
  // Set while /api/me fails with something other than 401 (deploy, blip):
  // the session is kept and the call is retried (lib/session.js, #56).
  const [unreachable, setUnreachable] = useState(false);
  const location = useLocation();
  const refresh = useCallback(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const m = await api.me();
        setUnreachable(false);
        setMe(m);
        return m;
      } catch (err) {
        if (isSignedOut(err)) {
          setUnreachable(false);
          setMe(null);
          return null;
        }
        setUnreachable(true);
        await new Promise((r) => setTimeout(r, retryDelay(attempt)));
      }
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  // The edition and the first run, known before anyone signs in (/api/setup).
  const [site, setSite] = useState(undefined);
  const loadSite = useCallback(() => api.setupStatus().then(setSite).catch(() => setSite(null)), []);
  useEffect(() => { if (me === null && site === undefined) loadSite(); }, [me, site, loadSite]);
  // While the installation starts (community): the startup screen until
  // every component answers. true once ready, else the last state.
  const [boot, setBoot] = useState(undefined);
  useEffect(() => { bootState(FIRST_BOOT_ANSWER_MS).then((s) => setBoot(s.ready ? true : s)); }, []);
  const booted = useCallback(() => {
    setBoot(true);
    setSite(undefined); // asked again now that the API answers
    refresh();
  }, [refresh]);
  // Stable across App renders (every navigation): a fresh object here would
  // re-render every useMe() consumer on each route change.
  const meValue = useMemo(() => ({ me, refresh }), [me, refresh]);

  if (location.pathname === '/verify') return <Verify />;
  if (location.pathname === '/reset') return <Reset />;
  // A share link opens a replay without a session; the token is the credential.
  if (location.pathname.startsWith('/share/')) {
    return (
      <Suspense fallback={<Boot />}>
        <Routes><Route path="/share/:token" element={<SharedReplay />} /></Routes>
      </Suspense>
    );
  }
  if (boot === undefined) return <Boot />;
  if (boot !== true) return <Starting initial={boot} onReady={booted} />;
  if (me === undefined || (me === null && site === undefined)) return <Boot unreachable={unreachable} />;
  // What exists in this edition: the session's, or the installation's before sign-in.
  const edition = me || site;
  // Community first run: no organization yet, every path asks for it.
  if (me === null && site?.required) {
    return <Suspense fallback={<Boot />}><FirstRun onDone={async () => { await loadSite(); await refresh(); }} /></Suspense>;
  }
  // Full-screen pages of an extension, the same with or without a session.
  const open = publicRouteFor(location.pathname, edition);
  if (open) {
    const OpenPage = open.page;
    return <Suspense fallback={<Boot />}><OpenPage me={me} /></Suspense>;
  }
  if (location.pathname === '/invite') return <Invite me={me} onAuthed={refresh} />;
  if (me === null) {
    return (
      <Suspense fallback={<Boot />}>
        <Routes>
          <Route path="/login" element={<Auth onAuthed={refresh} site={site} />} />
          {extSignedOutRoutes.filter((r) => routeOn(r, site)).map(({ path, page: P }) => <Route key={path} path={path} element={<P />} />)}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Suspense>
    );
  }
  // The default admin (admin / admin) chooses its own password before
  // anything else (the API refuses every other call).
  if (me.user?.must_change_password) {
    return <Suspense fallback={<Boot />}><ChangePassword me={me} refresh={refresh} /></Suspense>;
  }
  // An account that requires two-factor authentication: a member without it
  // sets it up before anything else (the API refuses every other call).
  if (me.mfa?.enrolment_required && !accountReadOnly(me)) {
    return <Suspense fallback={<Boot />}><MfaRequired me={me} refresh={refresh} /></Suspense>;
  }
  // An extension may hold the portal behind a full screen for some accounts.
  const Held = gateFor(me);
  if (Held) return <Suspense fallback={<Boot />}><Held me={me} refresh={refresh} /></Suspense>;
  // The environment just became ready: open the setup guide with the first key once.
  const firstKey = (() => { try { return sessionStorage.getItem('oop-first-key'); } catch { return null; } })();
  if (firstKey && me.tenant.status === 'active') {
    try { sessionStorage.removeItem('oop-first-key'); } catch { /* ignore */ }
    return <Navigate to="/setup" state={{ token: firstKey }} replace />;
  }
  return (
    <MeContext.Provider value={meValue}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Overview />} />
          <Route path="alerts" element={<Gate me={me} path="/alerts"><Alerts /></Gate>} />
          <Route path="alerts/new" element={<Gate me={me} path="/alerts/new"><AlertEditor /></Gate>} />
          <Route path="alerts/:id" element={<Gate me={me} path="/alerts/:id"><AlertDetail /></Gate>} />
          <Route path="alerts/:id/edit" element={<Gate me={me} path="/alerts/:id/edit"><AlertEditor /></Gate>} />
          <Route path="services" element={<Gate me={me} path="/services"><Services /></Gate>} />
          <Route path="services/:name" element={<Gate me={me} path="/services/:name"><ServiceDetail /></Gate>} />
          <Route path="service-map" element={<Gate me={me} path="/service-map"><ServiceMap /></Gate>} />
          <Route path="errors" element={<Gate me={me} path="/errors"><Errors /></Gate>} />
          <Route path="errors/:fp" element={<Gate me={me} path="/errors/:fp"><ErrorDetail /></Gate>} />
          <Route path="deployments" element={<Gate me={me} path="/deployments"><Deployments /></Gate>} />
          <Route path="deployments/:id" element={<Gate me={me} path="/deployments/:id"><DeploymentDetail /></Gate>} />
          <Route path="failure-patterns" element={<Gate me={me} path="/failure-patterns"><FailurePatterns /></Gate>} />
          <Route path="failure-patterns/:id" element={<Gate me={me} path="/failure-patterns/:id"><FailurePatternDetail /></Gate>} />
          <Route path="log-patterns" element={<Gate me={me} path="/log-patterns"><LogPatterns /></Gate>} />
          <Route path="log-patterns/:id" element={<Gate me={me} path="/log-patterns/:id"><LogPatternDetail /></Gate>} />
          <Route path="slos" element={<Gate me={me} path="/slos"><Slos /></Gate>} />
          <Route path="slos/new" element={<Gate me={me} path="/slos/new"><SloEditor /></Gate>} />
          <Route path="slos/:id" element={<Gate me={me} path="/slos/:id"><SloDetail /></Gate>} />
          <Route path="slos/:id/edit" element={<Gate me={me} path="/slos/:id/edit"><SloEditor /></Gate>} />
          <Route path="schema" element={<Gate me={me} path="/schema"><SchemaChanges /></Gate>} />
          <Route path="traces" element={<Gate me={me} path="/traces"><TracesPage /></Gate>} />
          <Route path="traces/:id" element={<Gate me={me} path="/traces/:id"><TraceDetail /></Gate>} />
          <Route path="infrastructure/hosts" element={<Gate me={me} path="/infrastructure/hosts"><Hosts /></Gate>} />
          <Route path="infrastructure/hosts/:host" element={<Gate me={me} path="/infrastructure/hosts/:host"><HostDetail /></Gate>} />
          <Route path="infrastructure/kubernetes" element={<Gate me={me} path="/infrastructure/kubernetes"><Kubernetes /></Gate>} />
          <Route path="logs" element={<Gate me={me} path="/logs"><LogsPage /></Gate>} />
          <Route path="metrics" element={<Gate me={me} path="/metrics"><MetricsPage /></Gate>} />
          <Route path="dashboards" element={<DashboardsPage />} />
          <Route path="dashboards/:id" element={<DashboardView />} />
          <Route path="flow" element={<Gate me={me} path="/flow"><FlowPage /></Gate>} />
          <Route path="events" element={<Gate me={me} path="/events"><EventsPage /></Gate>} />
          <Route path="heartbeats" element={<Gate me={me} path="/heartbeats"><Heartbeats /></Gate>} />
          <Route path="notifications" element={<Gate me={me} path="/notifications"><Notifications /></Gate>} />
          <Route path="probes" element={<Gate me={me} path="/probes"><Probes /></Gate>} />
          <Route path="probes/:id" element={<Gate me={me} path="/probes/:id"><ProbeDetail /></Gate>} />
          <Route path="probe-modules" element={<Gate me={me} path="/probe-modules"><ProbeModules /></Gate>} />
          <Route path="llm" element={<Gate me={me} path="/llm"><LlmOverview /></Gate>} />
          <Route path="llm-runs" element={<Gate me={me} path="/llm-runs"><LlmRuns /></Gate>} />
          <Route path="llm-prices" element={<Gate me={me} path="/llm-prices"><LlmPrices /></Gate>} />
          <Route path="rum" element={<Gate me={me} path="/rum"><WebVitals /></Gate>} />
          <Route path="sessions" element={<Gate me={me} path="/sessions"><Sessions /></Gate>} />
          <Route path="sessions/:id" element={<Gate me={me} path="/sessions/:id"><SessionReplay /></Gate>} />
          <Route path="setup" element={<Setup />} />
          <Route path="environments" element={<Environments />} />
          <Route path="api-keys" element={<ApiKeys />} />
          <Route path="ai" element={<Gate me={me} path="/ai"><AiMcp /></Gate>} />
          <Route path="dashboard-templates" element={<Gate me={me} path="/dashboard-templates"><DashboardTemplates /></Gate>} />
          <Route path="funnels" element={<Gate me={me} path="/funnels"><Funnels /></Gate>} />
          <Route path="anomalies" element={<Gate me={me} path="/anomalies"><Anomalies /></Gate>} />
          <Route path="incidents" element={<Gate me={me} path="/incidents"><Incidents /></Gate>} />
          <Route path="incidents/:id" element={<Gate me={me} path="/incidents/:id"><IncidentDetail /></Gate>} />
          <Route path="catalog" element={<Gate me={me} path="/catalog"><Catalog /></Gate>} />
          <Route path="notebooks" element={<Gate me={me} path="/notebooks"><Notebooks /></Gate>} />
          <Route path="notebooks/:id" element={<Gate me={me} path="/notebooks/:id"><NotebookView /></Gate>} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="data-export" element={<DataExport />} />
          <Route path="members" element={<Members />} />
          <Route path="audit-log" element={<AuditLog />} />
          <Route path="config-as-code" element={<ConfigAsCode />} />
          <Route path="appearance" element={<Appearance />} />
          <Route path="security" element={<Security />} />
          {extRoutes.filter((r) => routeOn(r, me)).map(({ path, page: P, redirect }) => (
            <Route key={path} path={path.replace(/^\//, '')} element={redirect
              ? <Navigate to={typeof redirect === 'function' ? redirect(me) : redirect} replace />
              : <Gate me={me} path={path}><P /></Gate>} />
          ))}
          {/* Old paths from the first portal version. */}
          <Route path="explore" element={<Navigate to="/metrics" replace />} />
          <Route path="tokens" element={<Navigate to="/api-keys" replace />} />
        </Route>
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </MeContext.Provider>
  );
}
