import { Bell, FlaskConical, Save } from '../components/icons.jsx';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, CodeBlock, ErrorText, Field, Loading, PageHeader, Segmented } from '../components/ui.jsx';
import { ALERT_TEMPLATE, AlertsCodeEditor } from '../components/AlertsCode.jsx';
import {
  APM_METRICS, blankRule, describe, describeNotify, formatValue, FORS, HEARTBEAT_INTERVALS, heartbeatURL, inputToThreshold, KINDS, kindsFor, LLM_METRICS, LLM_WINDOWS, NOTIFY_STATES, OPS, PROBE_METRICS, RENOTIFY, RUM_METRICS, SEVERITIES, SLO_METRICS, switchKind, thresholdToInput, toggleNotify, unitOf, validate, WINDOWS,
} from '../lib/alerts.js';
import { moduleOn } from '../lib/features.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync } from '../lib/hooks.js';
import ViewAsCode from '../components/ViewAsCode.jsx';

const PLACEHOLDER = {
  metrics: 'sum(sum_over_time(oop_red_calls_total{service_name="checkout"}[5m])) / 300',
  logs: 'severity_text:ERROR AND service.name:="checkout"',
};


export default function AlertEditor() {
  // New alert: the form, or the rule written as YAML (?mode=code).
  const [mode, setModeState] = useState(() => (new URLSearchParams(window.location.search).get('mode') === 'code' ? 'code' : 'form'));
  const setMode = (m) => { setModeState(m); const u = new URL(window.location.href); if (m === 'code') u.searchParams.set('mode', 'code'); else u.searchParams.delete('mode'); window.history.replaceState(window.history.state, '', u); };
  const { id } = useParams();
  const { me } = useMe();
  const navigate = useNavigate();
  const existing = useAsync(() => (id ? api.alert(id) : Promise.resolve(null)), [id]);
  const envs = useAsync(() => api.environments(), []);
  // Suggestions read other modules: asked only while those are on.
  const apm = moduleOn(me, 'apm');
  const eventsOn = moduleOn(me, 'events');
  const services = useAsync(() => (apm ? api.traceServices().catch(() => []) : Promise.resolve([])), [apm]);
  const eventTypes = useAsync(() => (eventsOn ? api.eventsFacets({ range: '24h' }).then((f) => (f.type || []).map((t) => t.value)).catch(() => []) : Promise.resolve([])), [eventsOn]);
  const [rule, setRule] = useState(blankRule);
  const [threshold, setThreshold] = useState(thresholdToInput(blankRule(), blankRule().threshold));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!existing.data) return;
    const r = { ...blankRule(), ...existing.data, config: { ...blankRule().config, ...existing.data.config } };
    setRule(r);
    setThreshold(thresholdToInput(r, r.threshold));
  }, [existing.data]);

  // The ping URL of an existing heartbeat rule (its token is minted server-side).
  const hbList = useAsync(() => (id && rule.kind === 'heartbeat' ? api.heartbeats().catch(() => []) : Promise.resolve([])), [id, rule.kind]);
  const hbToken = (hbList.data || []).find((h) => h.id === id)?.token;
  // Probes, for probe rules (the synthetics module).
  const probes = useAsync(() => (rule.kind === 'probe' ? api.probes().then((r) => r.probes).catch(() => []) : Promise.resolve([])), [rule.kind]);
  // Services and models seen in the last day, for AI rules (the llm module).
  const llmSeen = useAsync(() => (rule.kind === 'llm' ? api.llmOverview({ range: '24h' }).then((r) => r.overview).catch(() => null) : Promise.resolve(null)), [rule.kind]);
  // SLOs, for slo rules (the slo module).
  const slos = useAsync(() => (rule.kind === 'slo' ? api.slos({ range: '1h' }).catch(() => []) : Promise.resolve([])), [rule.kind]);
  // The account's notification channels, for routing.
  const channels = useAsync(() => api.channels().catch(() => []), []);
  const kinds = kindsFor(me, id ? rule.kind : undefined);
  // A new rule starts on the first kind the account has (APM may be off).
  useEffect(() => {
    if (!id && kinds.length && !kinds.some((k) => k.id === rule.kind)) {
      const next = switchKind(rule, kinds[0].id);
      setRule(next);
      setThreshold(thresholdToInput(next, next.threshold));
    }
  }, [id, kinds, rule]);

  const set = (patch) => { setRule((r) => ({ ...r, ...patch })); setPreview(null); };
  const setCfg = (patch) => { setRule((r) => ({ ...r, config: { ...r.config, ...patch } })); setPreview(null); };
  const operations = useAsync(() => (rule.config.service && apm ? api.traceOperations(rule.config.service).catch(() => []) : Promise.resolve([])), [rule.config.service, apm]);

  // The threshold input is kept as text so the unit conversion never fights
  // the user's typing. Heartbeats have no threshold of their own: the API
  // derives it from the expected interval (the window).
  const full = { ...rule, threshold: rule.kind === 'heartbeat' ? rule.window_s : rule.kind === 'slo' ? 1 : inputToThreshold(rule, threshold) };
  const sloName = Object.fromEntries((slos.data || []).map((s) => [s.id, s.name]));
  const routed = new Set(rule.channel_ids || []);
  const toggleChannel = (cid, on) => set({ channel_ids: (channels.data || []).map((ch) => ch.id).filter((x) => (x === cid ? on : routed.has(x))) });
  const problem = validate(full);
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');

  const changeMetric = (metric) => {
    const next = { ...rule, config: { ...rule.config, metric } };
    const defaults = { error_rate: ['>', 0.05], latency_p95: ['>', 1000], latency_p99: ['>', 2000], throughput: ['<', 1], apdex: ['<', 0.85] };
    const [op, th] = defaults[metric];
    setRule({ ...next, op, threshold: th });
    setThreshold(thresholdToInput(next, th));
    setPreview(null);
  };
  const changeRumMetric = (metric) => {
    const defaults = { lcp_p75: 4000, inp_p75: 500, cls_p75: 0.25, fcp_p75: 3000, ttfb_p75: 1800, error_rate: 0.1, rage_rate: 0.05 };
    const next = { ...rule, config: { ...rule.config, metric, url: /_rate$/.test(metric) ? '' : rule.config.url }, op: '>', threshold: defaults[metric] };
    setRule(next);
    setThreshold(thresholdToInput(next, defaults[metric]));
    setPreview(null);
  };
  const changeProbeMetric = (metric) => {
    const defaults = { failures: ['>=', 2], uptime: ['<', 99], latency_p95: ['>', 1000] };
    const [op, th] = defaults[metric];
    const next = { ...rule, config: { ...rule.config, metric }, op, threshold: th, window_s: metric === 'failures' ? 300 : 3600 };
    setRule(next);
    setThreshold(thresholdToInput(next, th));
    setPreview(null);
  };
  const changeLlmMetric = (metric) => {
    const defaults = { cost: ['>', 50, 3600], tokens: ['>', 5000000, 3600], calls: ['>', 10000, 3600], error_rate: ['>', 0.05, 900], latency_p95: ['>', 10000, 900] };
    const [op, th, win] = defaults[metric];
    const next = { ...rule, config: { ...rule.config, metric }, op, threshold: th, window_s: win };
    setRule(next);
    setThreshold(thresholdToInput(next, th));
    setPreview(null);
  };
  const changeKind = (kind) => {
    if (kind === rule.kind) return;
    const next = switchKind(rule, kind);
    setRule(next);
    setThreshold(thresholdToInput(next, next.threshold));
    setPreview(null);
  };

  const runPreview = async () => {
    setErr(null);
    try {
      setPreview(await api.previewAlert(full));
    } catch (x) { setErr(x); }
  };
  const save = async (e) => {
    e.preventDefault();
    if (problem) return;
    setBusy(true);
    setErr(null);
    try {
      const saved = id ? await api.updateAlert(id, full) : await api.createAlert(full);
      navigate(`/alerts/${saved.id || id}`);
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  if (id && existing.loading && !existing.data) return <Page crumbs={[['Alerting'], ['Alerts', '/alerts'], ['Edit']]}><Loading rows={8} /></Page>;
  const c = rule.config;
  return (
    <Page crumbs={[['Alerting'], ['Alerts', '/alerts'], [id ? rule.name || 'Edit' : 'New alert']]}>
      <PageHeader title={id ? 'Edit alert' : 'New alert'} actions={id ? <ViewAsCode kind={rule.kind === 'heartbeat' ? 'Heartbeat' : 'AlertRule'} id={id} label="As code" />
        : <Segmented value={mode} onChange={setMode} options={[['form', 'Form'], ['code', 'YAML']]} />} subtitle="Alerts show up in the platform: on this page, in the sidebar and on the overview. Rules are evaluated every minute." />
      <ErrorText error={existing.error || err} />
      {!id && mode === 'code' ? (
        <Card title="Alert rule as code" hint="YAML or JSON, one or more rules separated by ---">
          <AlertsCodeEditor initial={ALERT_TEMPLATE} onApplied={() => navigate('/alerts')} />
        </Card>
      ) : (
      <form className="grid g3" style={{ alignItems: 'start' }} onSubmit={save}>
        <div className="span2 stack">
          <Card title="1. What to watch">
            <div className="stack">
              <Segmented value={rule.kind} onChange={changeKind} options={kinds.map((k) => [k.id, k.label])} />
              <span className="subtle small">{KINDS.find((k) => k.id === rule.kind)?.hint}</span>
              {rule.kind === 'apm' && (
                <div className="grid g3" style={{ alignItems: 'start' }}>
                  <Field label="Service">
                    <select className="input" value={c.service} onChange={(e) => setCfg({ service: e.target.value, operation: '' })} required>
                      <option value="">Select a service…</option>
                      {[...new Set([...(services.data || []), c.service].filter(Boolean))].map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </Field>
                  <Field label="Operation (optional)">
                    <select className="input" value={c.operation} onChange={(e) => setCfg({ operation: e.target.value })} disabled={!c.service}>
                      <option value="">All operations</option>
                      {[...new Set([...(operations.data || []), c.operation].filter(Boolean))].map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </Field>
                  <Field label="Metric">
                    <select className="input" value={c.metric} onChange={(e) => changeMetric(e.target.value)}>
                      {APM_METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </Field>
                </div>
              )}
              {(rule.kind === 'metrics' || rule.kind === 'logs') && (
                <Field label={rule.kind === 'metrics' ? 'PromQL query' : 'LogsQL filter'}
                  hint={rule.kind === 'metrics'
                    ? 'The worst series is compared with the threshold (highest for > and >=, lowest for < and <=).'
                    : 'Counts the matching log lines over the window. Use filters only (no pipes).'}>
                  <textarea className="input" rows={3} maxLength={2000} spellCheck={false} placeholder={PLACEHOLDER[rule.kind]} value={c.query} onChange={(e) => setCfg({ query: e.target.value })} />
                </Field>
              )}
              {rule.kind === 'rum' && (
                <div className="grid g2">
                  <Field label="Metric" hint="Vitals are the p75 of the page views in the window (at least 5); rates are over the sessions.">
                    <select className="input" value={RUM_METRICS.some((m) => m.id === c.metric) ? c.metric : 'lcp_p75'} onChange={(e) => changeRumMetric(e.target.value)}>
                      {RUM_METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Page url prefix (optional)" hint="Only for vitals: pages whose url starts with this.">
                    <input className="input mono" maxLength={512} placeholder="https://shop.example.com/checkout" value={c.url || ''} disabled={/_rate$/.test(c.metric)} onChange={(e) => setCfg({ url: e.target.value })} />
                  </Field>
                </div>
              )}
              {rule.kind === 'heartbeat' && (
                <div className="stack">
                  <Field label="Slug" hint="Identifies the heartbeat; unique in your account.">
                    <input className="input mono" maxLength={64} placeholder="e.g. nightly-backup" value={c.heartbeat || ''}
                      onChange={(e) => setCfg({ heartbeat: e.target.value.toLowerCase().trim() })} style={{ maxWidth: 280 }} required />
                  </Field>
                  <Field label="Ping it from your job or cron" hint="The token in the URL is the whole credential (minted on creation). A missing ping fires the alert; the first ping arms it.">
                    {hbToken
                      ? <CodeBlock>{`curl -fsS -X POST ${heartbeatURL(hbToken)}`}</CodeBlock>
                      : <span className="subtle small">The ping URL (with its own token) appears on the Heartbeats page after you create the rule.</span>}
                  </Field>
                </div>
              )}
              {rule.kind === 'probe' && (
                <div className="grid g2">
                  <Field label="Probe" hint="Probes are on the Synthetics, Probes page.">
                    <select className="input" value={c.probe || ''} onChange={(e) => setCfg({ probe: e.target.value })} required>
                      <option value="">Pick a probe</option>
                      {(probes.data || []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.target})</option>)}
                    </select>
                  </Field>
                  <Field label="Watch" hint="Failures counts the current streak: it clears on the first passed check. Uptime and latency look at the window.">
                    <select className="input" value={PROBE_METRICS.some((m) => m.id === c.metric) ? c.metric : 'failures'} onChange={(e) => changeProbeMetric(e.target.value)}>
                      {PROBE_METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </Field>
                </div>
              )}
              {rule.kind === 'llm' && (
                <div className="stack">
                  <Field label="Watch" hint="Read from the GenAI spans your services send. Cost is priced with your catalog (AI, Prices and budget).">
                    <select className="input" value={LLM_METRICS.some((m) => m.id === c.metric) ? c.metric : 'cost'} onChange={(e) => changeLlmMetric(e.target.value)} style={{ maxWidth: 280 }}>
                      {LLM_METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </Field>
                  <div className="grid g2">
                    <Field label="Service (optional)" hint="Empty: every service.">
                      <input className="input" list="llm-services" maxLength={200} placeholder="e.g. support-agent" value={c.service || ''} onChange={(e) => setCfg({ service: e.target.value.trim() })} />
                      <datalist id="llm-services">{(llmSeen.data?.services || []).map((g) => <option key={g.key} value={g.key} />)}</datalist>
                    </Field>
                    <Field label="Model (optional)" hint="Request or response model. Empty: every model.">
                      <input className="input mono" list="llm-models" maxLength={200} placeholder="e.g. claude-sonnet-5-5" value={c.model || ''} onChange={(e) => setCfg({ model: e.target.value.trim() })} />
                      <datalist id="llm-models">{(llmSeen.data?.models || []).map((g) => <option key={g.key} value={g.key} />)}</datalist>
                    </Field>
                  </div>
                </div>
              )}
              {rule.kind === 'slo' && (
                <div className="grid g2">
                  <Field label="SLO" hint="SLOs are on the Reliability, SLOs page.">
                    <select className="input" value={c.slo || ''} onChange={(e) => setCfg({ slo: e.target.value })} required>
                      <option value="">Pick an SLO</option>
                      {[...(slos.data || []), ...(c.slo && !sloName[c.slo] ? [{ id: c.slo, name: 'Current SLO' }] : [])].map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Watch" hint="The same burn-rate alerts the SLO page shows.">
                    <select className="input" value={SLO_METRICS.some((m) => m.id === c.metric) ? c.metric : 'page'} onChange={(e) => setCfg({ metric: e.target.value })}>
                      {SLO_METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </Field>
                </div>
              )}
              {rule.kind === 'events' && (
                <div className="grid g2">
                  <Field label="Event type (empty: all events)">
                    <input className="input" list="event-types" maxLength={128} placeholder="e.g. payment.failed" value={c.event_type} onChange={(e) => setCfg({ event_type: e.target.value.trim() })} />
                    <datalist id="event-types">{(eventTypes.data || []).map((t) => <option key={t} value={t} />)}</datalist>
                  </Field>
                  <Field label="Containing text (optional)">
                    <input className="input" maxLength={200} placeholder="e.g. BR" value={c.search} onChange={(e) => setCfg({ search: e.target.value })} />
                  </Field>
                </div>
              )}
              <Field label="Environment">
                <select className="input" value={rule.environment} onChange={(e) => set({ environment: e.target.value })} style={{ maxWidth: 280 }}>
                  <option value="">All environments</option>
                  {(envs.data || []).map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
                </select>
              </Field>
            </div>
          </Card>
          <Card title="2. Condition">
            {rule.kind === 'slo' ? (
              <div className="grid g2" style={{ alignItems: 'start' }}>
                <span className="subtle small">Fires when both windows of one of the SLO's burn-rate alerts burn at or above its threshold, and resolves when the burn stops. The value is the burn over the threshold: 1 or more fires.</span>
                <Field label="Fire after (breach lasts)">
                  <select className="input" value={rule.for_s} onChange={(e) => set({ for_s: Number(e.target.value) })}>
                    {FORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
              </div>
            ) : rule.kind === 'heartbeat' ? (
              <div className="grid g2" style={{ alignItems: 'start' }}>
                <Field label="Expected at least every" hint="The alert fires when no ping arrives within this interval.">
                  <select className="input" value={rule.window_s} onChange={(e) => set({ window_s: Number(e.target.value) })}>
                    {HEARTBEAT_INTERVALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Grace (fire after)">
                  <select className="input" value={rule.for_s} onChange={(e) => set({ for_s: Number(e.target.value) })}>
                    {FORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
              </div>
            ) : (
              <div className="grid g4" style={{ alignItems: 'start' }}>
                <Field label="Is">
                  <select className="input" value={rule.op} onChange={(e) => set({ op: e.target.value })}>
                    {OPS.map((o) => <option key={o} value={o}>{{ '>': 'above', '>=': 'at or above', '<': 'below', '<=': 'at or below' }[o]}</option>)}
                  </select>
                </Field>
                <Field label={`Threshold${unitOf(rule) ? ` (${unitOf(rule)})` : ''}`}>
                  <input className="input" inputMode="decimal" value={threshold} onChange={(e) => { setThreshold(e.target.value); setPreview(null); }} required />
                </Field>
                <Field label="Over the last">
                  <select className="input" value={rule.window_s} disabled={rule.kind === 'probe' && c.metric === 'failures'} onChange={(e) => set({ window_s: Number(e.target.value) })}>
                    {!(rule.kind === 'llm' ? LLM_WINDOWS : WINDOWS).some(([v]) => v === rule.window_s) && <option value={rule.window_s}>{Math.round(rule.window_s / 60)} min</option>}
                    {(rule.kind === 'llm' ? LLM_WINDOWS : WINDOWS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Fire after (breach lasts)">
                  <select className="input" value={rule.for_s} onChange={(e) => set({ for_s: Number(e.target.value) })}>
                    {FORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
              </div>
            )}
          </Card>
          <Card title="3. Name and severity">
            <div className="grid g2" style={{ alignItems: 'start' }}>
              <Field label="Name">
                <input className="input" maxLength={100} placeholder="e.g. Checkout error rate" value={rule.name} onChange={(e) => set({ name: e.target.value })} required />
              </Field>
              <Field label="Severity">
                <Segmented value={rule.severity} onChange={(severity) => set({ severity })} options={SEVERITIES.map((s) => [s, s[0].toUpperCase() + s.slice(1)])} />
              </Field>
            </div>
            <label className="row" style={{ marginTop: 14, gap: 8 }}>
              <input type="checkbox" checked={rule.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
              <span>Enabled</span>
            </label>
          </Card>
          <Card title="4. Notifications">
            <div className="stack">
              <Field label="Notify when the alert is" hint="Firing also sends a message when it resolves. No data is sent only when data that was coming in stops.">
                <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
                  {NOTIFY_STATES.map((s) => (
                    <label key={s.id} className="row small" style={{ gap: 6 }} title={s.hint}>
                      <input type="checkbox" checked={(rule.notify_on || []).includes(s.id)} onChange={(e) => set({ notify_on: toggleNotify(rule, s.id, e.target.checked) })} />
                      {s.label}
                    </label>
                  ))}
                </div>
              </Field>
              <Field label="Remind while firing">
                <select className="input" value={rule.renotify_every_s || 0} disabled={!(rule.notify_on || []).includes('firing')} onChange={(e) => set({ renotify_every_s: Number(e.target.value) })} style={{ maxWidth: 280 }}>
                  {RENOTIFY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Channels" hint="None picked: every channel of the account. Each channel's own severity and environment filters still apply.">
                {(channels.data || []).length === 0
                  ? <span className="subtle small">No channels yet. Add them in <Link to="/notifications">Settings, Notifications</Link>.</span>
                  : (
                    <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
                      {channels.data.map((ch) => (
                        <label key={ch.id} className="row small" style={{ gap: 6 }}>
                          <input type="checkbox" checked={routed.has(ch.id)} onChange={(e) => toggleChannel(ch.id, e.target.checked)} />
                          {ch.name} <span className="subtle">({ch.kind}{ch.enabled ? '' : ', disabled'})</span>
                        </label>
                      ))}
                    </div>
                  )}
              </Field>
            </div>
          </Card>
        </div>
        <div className="stack" style={{ position: 'sticky', top: 16 }}>
          <Card title="Summary">
            <div className="stack">
              <div className="row" style={{ gap: 8 }}><Bell size={15} color="var(--text-3)" /><span className="strong">{rule.name || 'Untitled alert'}</span><span className={`sev ${rule.severity}`}>{rule.severity}</span></div>
              <div className="cond">{problem ? <span className="subtle">{problem}</span> : <>Alert when {describe(full, sloName)}.</>}</div>
              {!problem && <span className="subtle small">{describeNotify(rule, channels.data || [])}</span>}
              <button type="button" className="btn" disabled={!!problem} onClick={runPreview}><FlaskConical />Test against current data</button>
              {preview && (
                preview.error ? <Banner kind="error"><span className="small">{preview.error}</span></Banner>
                  : !preview.has_data ? <Banner kind="info">No data right now for this query: the alert would be <b>No data</b>.</Banner>
                    : <Banner kind={preview.breached ? 'warn' : 'ok'}>Current value <b>{formatValue(full, preview.value)}</b>: the alert would be <b>{preview.breached ? (rule.for_s > 0 ? 'pending' : 'firing') : 'OK'}</b>.</Banner>
              )}
              <button type="submit" className="btn primary" disabled={!!problem || busy || ro} title={roReason || undefined}>{busy ? <span className="spinner" /> : <Save />}{id ? 'Save changes' : 'Create alert'}</button>
              <Link className="btn ghost" to={id ? `/alerts/${id}` : '/alerts'}>Cancel</Link>
              {ro && <span className="subtle small">{roReason} You can still test rules.</span>}
            </div>
          </Card>
        </div>
      </form>
      )}
    </Page>
  );
}
