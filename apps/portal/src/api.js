// Thin client for the BFF. Every mutating call is JSON (the API rejects
// anything else as a CSRF guard). Session is an HttpOnly cookie.

export class ApiError extends Error {
  constructor(status, message, body = null) {
    super(message);
    this.status = status;
    // The parsed JSON error body, for answers that carry more than a
    // message (e.g. {pending: true} on a trace still being stored).
    this.body = body;
  }
}

// Expensive queries over the tenant's stores: the API runs at most a few per
// session at once and answers 429 above that (limitQueries). A dashboard
// fires a dozen panels together, so this tab queues them, at most
// HEAVY_SLOTS in flight, and retries a 429 (another tab used the slots).
const HEAVY = /^\/api\/(query\/(metrics|logs|oql)(\?|$)|funnels$|anomalies|dashboard-tools\/variable-values|traces\/search|events\/(search|facets|histogram|sql)|red\/services\/[^/]+\/logs)/;
export const HEAVY_SLOTS = 4;
let heavyRunning = 0;
const heavyQueue = [];

/** Whether a path is one of the API's concurrency-limited queries. */
export function isHeavy(path) {
  return HEAVY.test(path);
}

async function heavySlot(fn) {
  if (heavyRunning >= HEAVY_SLOTS) await new Promise((resolve) => heavyQueue.push(resolve));
  heavyRunning += 1;
  try {
    return await fn();
  } finally {
    heavyRunning -= 1;
    heavyQueue.shift()?.();
  }
}

// Faster screens without stale numbers:
// - the same GET already in flight is shared, not sent twice;
// - the last answer of each GET is kept for RECENT_MS, so a screen opened
//   again draws it at once while the real request runs (useAsync marks it
//   stale and replaces it when the answer comes);
// - any change (POST, PUT, PATCH, DELETE) forgets every kept answer, so a
//   screen never shows data from before a change the user just made.
export const RECENT_MS = 60000;
const RECENT_MAX = 60;
const RECENT_MAX_BYTES = 256 * 1024; // larger answers are not kept
const recent = new Map(); // path -> { data, at }
const inflight = new Map(); // path -> { p, gen }
// Every change bumps the generation: a GET that started before a change is
// neither shared with a later caller nor kept.
let generation = 0;
const sizes = new Map(); // path -> bytes of its last answer
let capture = null;
let active = 0;

function netChanged(delta) {
  active = Math.max(0, active + delta);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('oop-net', { detail: active }));
}

/** Collects the GET paths requested while fn runs (synchronously). */
export function captureRequests(fn) {
  const paths = [];
  const prev = capture;
  capture = paths;
  let out;
  try { out = fn(); } finally { capture = prev; }
  return { result: out, paths };
}

/** The kept answer of a GET path, when younger than maxAge. */
export function recentData(path, maxAge = RECENT_MS) {
  const r = recent.get(path);
  return r && Date.now() - r.at <= maxAge ? r : null;
}

/** Forgets every kept answer (after a change, at logout). */
export function forgetRecent() {
  recent.clear();
  generation += 1;
}

/** A JSON call to the API (extensions define their own endpoints with it). */
export async function request(method, path, body) {
  if (method === 'GET') {
    capture?.push(path);
    const running = inflight.get(path);
    if (running && running.gen === generation) return running.p;
    const gen = generation;
    const p = tracked(method, path, body).then((data) => {
      if (gen === generation && (sizes.get(path) || 0) <= RECENT_MAX_BYTES) {
        recent.delete(path);
        recent.set(path, { data, at: Date.now() });
        if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value);
      }
      return data;
    }).finally(() => { if (inflight.get(path)?.p === p) inflight.delete(path); });
    inflight.set(path, { p, gen });
    return p;
  }
  try {
    return await tracked(method, path, body);
  } finally {
    forgetRecent();
  }
}

async function tracked(method, path, body) {
  netChanged(1);
  try {
    return await routed(method, path, body);
  } finally {
    netChanged(-1);
  }
}

async function routed(method, path, body) {
  if (!isHeavy(path)) return send(method, path, body);
  for (let attempt = 0; ; attempt++) {
    try {
      return await heavySlot(() => send(method, path, body));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 429 || attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
}

async function send(method, path, body) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body ?? {});
  }
  const res = await fetch(path, opts);
  if (res.status === 204) return null;
  const text = await res.text();
  if (method === 'GET') sizes.set(path, text.length);
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || `HTTP ${res.status}`, data);
  return data;
}

/** GET that answers text (a YAML or JSON document), errors still as JSON. */
export async function requestText(path) {
  const res = await fetch(path, { method: 'GET', credentials: 'same-origin' });
  const text = await res.text();
  if (!res.ok) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    throw new ApiError(res.status, data?.error || `HTTP ${res.status}`, data);
  }
  return text;
}

/** Query string from an object, skipping empty values. */
export function qs(q = {}) {
  return new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
}

export const api = {
  // The edition and whether the first run is pending (before any session).
  setupStatus: () => request('GET', '/api/setup'),
  // Community first run: the organization and its first admin.
  setupCreate: (b) => request('POST', '/api/setup', b),
  // While the stack starts: each component ok or starting (community only).
  boot: () => request('GET', '/api/boot'),
  // Fake data (community): state, turn on { rate, minutes, environment }, turn off.
  fakeData: () => request('GET', '/api/fake-data'),
  fakeDataStart: (b) => request('PUT', '/api/fake-data', b),
  fakeDataStop: () => request('DELETE', '/api/fake-data'),
  // The signed-in user's password: { current_password, new_password }.
  changePassword: (b) => request('POST', '/api/auth/password', b),
  login: (b) => request('POST', '/api/auth/login', b),
  // Second step of a sign-in with two-factor on: { mfa_token, code } or { mfa_token, recovery_code }.
  loginMfa: (b) => request('POST', '/api/auth/login/mfa', b),
  mfaStatus: () => request('GET', '/api/auth/mfa'),
  mfaEnrol: (password) => request('POST', '/api/auth/mfa/enrol', { password }),
  mfaConfirm: (code) => request('POST', '/api/auth/mfa/confirm', { code }),
  mfaRecoveryCodes: (b) => request('POST', '/api/auth/mfa/recovery-codes', b),
  mfaDisable: (b) => request('POST', '/api/auth/mfa/disable', b),
  accountSecurity: () => request('GET', '/api/account/security'),
  setAccountSecurity: (b) => request('PUT', '/api/account/security', b),
  logout: () => request('POST', '/api/auth/logout'),
  verify: (token) => request('POST', '/api/auth/verify', { token }),
  resendVerification: () => request('POST', '/api/auth/verify/resend'),
  forgot: (email) => request('POST', '/api/auth/forgot', { email }),
  reset: (token, password) => request('POST', '/api/auth/reset', { token, password }),
  me: () => request('GET', '/api/me'),
  tokens: () => request('GET', '/api/tokens'),
  createToken: (environment) => request('POST', '/api/tokens', { environment }),
  environments: () => request('GET', '/api/environments'),
  createEnvironment: (name) => request('POST', '/api/environments', { name }),
  deleteEnvironment: (name) => request('DELETE', `/api/environments/${encodeURIComponent(name)}`),
  revokeToken: (id) => request('DELETE', `/api/tokens/${encodeURIComponent(id)}`),
  channels: () => request('GET', '/api/notification-channels'),
  createChannel: (b) => request('POST', '/api/notification-channels', b),
  updateChannel: (id, b) => request('PUT', `/api/notification-channels/${encodeURIComponent(id)}`, b),
  deleteChannel: (id) => request('DELETE', `/api/notification-channels/${encodeURIComponent(id)}`),
  testChannel: (id) => request('POST', `/api/notification-channels/${encodeURIComponent(id)}/test`),
  mcpTokens: () => request('GET', '/api/mcp/tokens'),
  createMcpToken: ({ name, environment, expires_in_days }) => request('POST', '/api/mcp/tokens', { name, environment, expires_in_days }),
  mcpAudit: (limit = 50) => request('GET', `/api/mcp/audit?limit=${limit}`),
  revokeMcpToken: (id) => request('DELETE', `/api/mcp/tokens/${encodeURIComponent(id)}`),
  auditEvents: (q = {}) => request('GET', `/api/audit?${qs(q)}`),
  auditExportUrl: (q = {}) => `/api/audit/export?${qs(q)}`,
  // Configuration as code (docs/config-as-code.md): export answers text.
  configExport: (path) => requestText(path),
  configSchema: () => request('GET', '/api/config/schema'),
  configPlan: (b) => request('POST', '/api/config/plan', b),
  configApply: (b) => request('POST', '/api/config/apply', b),
  configKeys: () => request('GET', '/api/config/keys'),
  createConfigKey: ({ name, write, expires_in_days }) => request('POST', '/api/config/keys', { name, write, expires_in_days }),
  revokeConfigKey: (id) => request('DELETE', `/api/config/keys/${encodeURIComponent(id)}`),
  usage: () => request('GET', '/api/usage'),
  usageHistory: (days = 30) => request('GET', `/api/usage/history?days=${days}`),
  insights: () => request('GET', '/api/insights'),
  health: () => request('GET', '/api/health'),
  setEvents: (enabled) => request('POST', '/api/events', { enabled }),
  eventsSearch: (q) => request('GET', `/api/events/search?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`),
  eventsFacets: (q) => request('GET', `/api/events/facets?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`),
  eventsHistogram: (q) => request('GET', `/api/events/histogram?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`),
  eventsSql: (query) => request('POST', '/api/events/sql', { query }),
  serviceMap: (range, env) => request('GET', `/api/servicemap?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
  errors: (range, env) => request('GET', `/api/errors?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
  errorGroup: (fp) => request('GET', `/api/errors/${encodeURIComponent(fp)}`),
  traceServices: () => request('GET', '/api/traces/services'),
  traceOperations: (service) => request('GET', `/api/traces/operations?service=${encodeURIComponent(service)}`),
  traceSearch: (q) => request('GET', `/api/traces/search?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`),
  // startUs (the search row's start_us) lets the API tell a trace still
  // being stored from one past retention.
  trace: (id, startUs) => request('GET', `/api/traces/${encodeURIComponent(id)}${startUs ? `?${qs({ start_us: startUs })}` : ''}`),
  traceLogs: (id) => request('GET', `/api/traces/${encodeURIComponent(id)}/logs`),
  traceMetrics: (id) => request('GET', `/api/traces/${encodeURIComponent(id)}/metrics`),
  serviceLogs: (name, q) => request('GET', `/api/red/services/${encodeURIComponent(name)}/logs?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`),
  alerts: () => request('GET', '/api/alerts'),
  heartbeats: () => request('GET', '/api/heartbeats'),
  probes: () => request('GET', '/api/probes'),
  probe: (id, q = {}) => request('GET', `/api/probes/${encodeURIComponent(id)}?${qs(q)}`),
  probeResults: (id, q = {}) => request('GET', `/api/probes/${encodeURIComponent(id)}/results?${qs(q)}`),
  createProbe: (b) => request('POST', '/api/probes', b),
  updateProbe: (id, b) => request('PUT', `/api/probes/${encodeURIComponent(id)}`, b),
  deleteProbe: (id) => request('DELETE', `/api/probes/${encodeURIComponent(id)}`),
  setProbeEnabled: (id, enabled) => request('POST', `/api/probes/${encodeURIComponent(id)}/enabled`, { enabled }),
  runProbe: (id) => request('POST', `/api/probes/${encodeURIComponent(id)}/run`),
  testProbe: (b) => request('POST', '/api/probes/test', b),
  llmOverview: (q = {}) => request('GET', `/api/llm/overview?${qs(q)}`),
  // Phone explorers (components/MobileExplore.jsx): the stores through the BFF, dashboards from Grafana.
  queryLogs: (q = {}) => request('GET', `/api/query/logs?${qs(q)}`),
  // Field names, or with field= the frequent values of one field (autocomplete).
  logFields: (q = {}) => request('GET', `/api/query/logs/fields?${qs(q)}`),
  queryMetrics: (q = {}) => request('GET', `/api/query/metrics?${qs(q)}`),
  metricLabels: (q = {}) => request('GET', `/api/query/metrics/labels?${qs(q)}`),
  dashboards: (q = '') => request('GET', `/api/dashboards${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  dashboard: (id) => request('GET', `/api/dashboards/${encodeURIComponent(id)}`),
  createDashboard: (b) => request('POST', '/api/dashboards', b),
  updateDashboard: (id, b) => request('PUT', `/api/dashboards/${encodeURIComponent(id)}`, b),
  deleteDashboard: (id) => request('DELETE', `/api/dashboards/${encodeURIComponent(id)}`),
  oql: ({ query, range, env, from, to }) => request('POST', '/api/query/oql', { query, range, env, ...(from && to ? { from, to } : {}) }),
  starDashboard: (id, on) => request(on ? 'PUT' : 'DELETE', `/api/dashboards/${encodeURIComponent(id)}/star`),
  dashboardVersions: (id) => request('GET', `/api/dashboards/${encodeURIComponent(id)}/versions`),
  restoreDashboardVersion: (id, v) => request('POST', `/api/dashboards/${encodeURIComponent(id)}/versions/${encodeURIComponent(v)}/restore`),
  // Modules of docs/gaps.md: templates, analytics, anomalies, incidents, catalog, notebooks.
  dashboardTemplates: () => request('GET', '/api/dashboard-tools/templates'),
  installTemplate: (id, title) => request('POST', `/api/dashboard-tools/templates/${encodeURIComponent(id)}/install`, { title }),
  exportDashboard: (id) => request('GET', `/api/dashboard-tools/export/${encodeURIComponent(id)}`),
  importDashboard: (body) => request('POST', '/api/dashboard-tools/import', body),
  variableValues: ({ variable, range, env }) => request('POST', '/api/dashboard-tools/variable-values', { variable, range, env }),
  funnel: (body) => request('POST', '/api/funnels', body),
  anomalies: (q = {}) => request('GET', `/api/anomalies?${qs(q)}`),
  incidents: (status = 'all') => request('GET', `/api/incidents?status=${encodeURIComponent(status)}`),
  incident: (id) => request('GET', `/api/incidents/${encodeURIComponent(id)}`),
  createIncident: (b) => request('POST', '/api/incidents', b),
  updateIncident: (id, b) => request('PUT', `/api/incidents/${encodeURIComponent(id)}`, b),
  deleteIncident: (id) => request('DELETE', `/api/incidents/${encodeURIComponent(id)}`),
  incidentNote: (id, body) => request('POST', `/api/incidents/${encodeURIComponent(id)}/notes`, { body }),
  catalog: () => request('GET', '/api/catalog'),
  catalogEntry: (service) => request('GET', `/api/catalog/${encodeURIComponent(service)}`),
  saveCatalogEntry: (service, b) => request('PUT', `/api/catalog/${encodeURIComponent(service)}`, b),
  deleteCatalogEntry: (service) => request('DELETE', `/api/catalog/${encodeURIComponent(service)}`),
  notebooks: (q = '') => request('GET', `/api/notebooks${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  notebook: (id) => request('GET', `/api/notebooks/${encodeURIComponent(id)}`),
  createNotebook: (b) => request('POST', '/api/notebooks', b),
  updateNotebook: (id, b) => request('PUT', `/api/notebooks/${encodeURIComponent(id)}`, b),
  deleteNotebook: (id) => request('DELETE', `/api/notebooks/${encodeURIComponent(id)}`),
  grafanaDashboards: () => request('GET', '/grafana/api/search?type=dash-db'),
  grafanaDashboard: (uid) => request('GET', `/grafana/api/dashboards/uid/${encodeURIComponent(uid)}`),
  llmTimeline: (q = {}) => request('GET', `/api/llm/timeline?${qs(q)}`),
  llmRuns: (q = {}) => request('GET', `/api/llm/runs?${qs(q)}`),
  llmSettings: () => request('GET', '/api/llm/settings'),
  saveLlmSettings: (b) => request('PUT', '/api/llm/settings', b),
  saveLlmPrice: (b) => request('PUT', '/api/llm/prices', b),
  deleteLlmPrice: (model) => request('DELETE', `/api/llm/prices/${encodeURIComponent(model)}`),
  probeModules: () => request('GET', '/api/probe-modules'),
  createProbeModule: (b) => request('POST', '/api/probe-modules', b),
  updateProbeModule: (id, b) => request('PUT', `/api/probe-modules/${encodeURIComponent(id)}`, b),
  deleteProbeModule: (id) => request('DELETE', `/api/probe-modules/${encodeURIComponent(id)}`),
  alert: (id) => request('GET', `/api/alerts/${encodeURIComponent(id)}`),
  alertSummary: () => request('GET', '/api/alerts/summary'),
  alertHistory: (id, limit = 0) => request('GET', `/api/alerts/${encodeURIComponent(id)}/history${limit ? `?limit=${limit}` : ''}`),
  createAlert: (rule) => request('POST', '/api/alerts', rule),
  updateAlert: (id, rule) => request('PUT', `/api/alerts/${encodeURIComponent(id)}`, rule),
  deleteAlert: (id) => request('DELETE', `/api/alerts/${encodeURIComponent(id)}`),
  muteAlert: (id, minutes) => request('POST', `/api/alerts/${encodeURIComponent(id)}/mute`, { minutes }),
  unmuteAlert: (id) => request('DELETE', `/api/alerts/${encodeURIComponent(id)}/mute`),
  previewAlert: (rule) => request('POST', '/api/alerts/preview', rule),
  privacy: () => request('GET', '/api/privacy'),
  savePrivacy: (policy) => request('PUT', '/api/privacy', policy),
  privacyTest: (policy, text) => request('POST', '/api/privacy/test', { policy, text }),
  erase: (value) => request('POST', '/api/privacy/erase', { value }),
  erasures: () => request('GET', '/api/privacy/erasures'),
  dataExport: () => request('GET', '/api/data-export'),
  saveDataExport: (dest) => request('PUT', '/api/data-export', dest),
  deleteDataExport: () => request('DELETE', '/api/data-export'),
  testDataExport: (dest) => request('POST', '/api/data-export/test', dest),
  members: () => request('GET', '/api/members'),
  invitations: () => request('GET', '/api/members/invitations'),
  invite: (email, role) => request('POST', '/api/members/invitations', { email, role }),
  revokeInvitation: (id) => request('DELETE', `/api/members/invitations/${encodeURIComponent(id)}`),
  setMemberRole: (user, role) => request('PUT', `/api/members/${encodeURIComponent(user)}`, { role }),
  removeMember: (user) => request('DELETE', `/api/members/${encodeURIComponent(user)}`),
  profiles: () => request('GET', '/api/profiles'),
  internetStatus: (history = false) => request('GET', `/api/internet-status${history ? '?history=1' : ''}`),
  createProfile: (b) => request('POST', '/api/profiles', b),
  updateProfile: (id, b) => request('PUT', `/api/profiles/${encodeURIComponent(id)}`, b),
  deleteProfile: (id) => request('DELETE', `/api/profiles/${encodeURIComponent(id)}`),
  setMemberProfile: (user, profileId) => request('PUT', `/api/members/${encodeURIComponent(user)}/profile`, { profile_id: profileId || '' }),
  invitation: (token) => request('GET', `/api/invitations/${encodeURIComponent(token)}`),
  acceptInvitation: (b) => request('POST', '/api/invitations/accept', b),
  joinInvitation: (token) => request('POST', '/api/invitations/join', { token }),
  switchAccount: (tenant) => request('POST', '/api/account/switch', { tenant }),
  hosts: (range, env) => request('GET', `/api/infra/hosts?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
  host: (name, range, env) => request('GET', `/api/infra/hosts/${encodeURIComponent(name)}?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
  kubernetes: (range, env, cluster) => request('GET', `/api/infra/kubernetes?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}${cluster ? `&cluster=${encodeURIComponent(cluster)}` : ''}`),
  redOverview: (range, env) => request('GET', `/api/red/overview?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
  redServices: (range, env) => request('GET', `/api/red/services?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
  // Stream analytics (Flink): service graph, deployments, failure patterns, log patterns, SLOs, schema changes.
  serviceGraph: (q) => request('GET', `/api/servicegraph?${qs(q)}`),
  serviceGraphEdge: (q) => request('GET', `/api/servicegraph/edge?${qs(q)}`),
  deployments: (q) => request('GET', `/api/deployments?${qs(q)}`),
  deployment: (id) => request('GET', `/api/deployments/${encodeURIComponent(id)}`),
  failurePatterns: (q) => request('GET', `/api/failure-patterns?${qs(q)}`),
  failurePattern: (id) => request('GET', `/api/failure-patterns/${encodeURIComponent(id)}`),
  logPatterns: (q) => request('GET', `/api/logs/patterns?${qs(q)}`),
  logPattern: (id, q = {}) => request('GET', `/api/logs/patterns/${encodeURIComponent(id)}?${qs(q)}`),
  slos: (q = {}) => request('GET', `/api/slos?${qs(q)}`),
  slo: (id, q = {}) => request('GET', `/api/slos/${encodeURIComponent(id)}?${qs(q)}`),
  createSlo: (slo) => request('POST', '/api/slos', slo),
  updateSlo: (id, slo) => request('PUT', `/api/slos/${encodeURIComponent(id)}`, slo),
  deleteSlo: (id) => request('DELETE', `/api/slos/${encodeURIComponent(id)}`),
  previewSlo: (slo, q = {}) => request('POST', `/api/slos/preview?${qs(q)}`, slo),
  schemaChanges: (q) => request('GET', `/api/schema/changes?${qs(q)}`),
  schemaAttributes: (q) => request('GET', `/api/schema/attributes?${qs(q)}`),
  ackSchemaChange: (id) => request('POST', `/api/schema/changes/${encodeURIComponent(id)}/ack`),
  // Real user monitoring and session replay.
  rumOverview: (range, env) => request('GET', `/api/rum/overview?${qs({ range, env })}`),
  rumVitals: (range, env, attrs = {}) => request('GET', `/api/rum/vitals?${qs({ range, env, ...attrs })}`),
  rumPages: (range, env, attrs = {}) => request('GET', `/api/rum/pages?${qs({ range, env, limit: 50, ...attrs })}`),
  rumTop: (dimension, range, env) => request('GET', `/api/rum/top?${qs({ dimension, range, env, limit: 8 })}`),
  rumAttributes: (range, env) => request('GET', `/api/rum/attributes?${qs({ range, env })}`),
  sessions: (query) => request('GET', `/api/sessions?${query}`),
  session: (id) => request('GET', `/api/sessions/${encodeURIComponent(id)}`),
  sessionShares: (id) => request('GET', `/api/sessions/${encodeURIComponent(id)}/share`),
  shareSession: (id, expiresIn) => request('POST', `/api/sessions/${encodeURIComponent(id)}/share`, { expires_in: expiresIn }),
  revokeShare: (id, linkId) => request('DELETE', `/api/sessions/${encodeURIComponent(id)}/share/${encodeURIComponent(linkId)}`),
  publicSession: (token) => request('GET', `/api/public/sessions/${encodeURIComponent(token)}`),
  redService: (name, range, env) =>
    request('GET', `/api/red/services/${encodeURIComponent(name)}?range=${range}${env ? `&env=${encodeURIComponent(env)}` : ''}`),
};
