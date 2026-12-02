import { Bell, CircleAlert, CircleCheck, CircleDashed, Flame, Gauge, Hourglass, Pencil, Plus, RefreshCw, Save, Search, Target, Trash2, TriangleAlert, Waypoints } from '../components/icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import SloChart from '../components/SloChart.jsx';
import TimeChart, { Sparkline } from '../components/TimeChart.jsx';
import { Banner, Card, Empty, ErrorText, Field, Kpi, Loading, ModuleLink, PageHeader, rowAction, Segmented, useModuleOn } from '../components/ui.jsx';
import { ago, count, date } from '../format.js';
import { useFilters, useLinkWithFilters, useMe } from '../lib/context.jsx';
import { useAsync, useDebounced, usePoll } from '../lib/hooks.js';
import { sloAlertRule } from '../lib/alerts.js';
import { can, readOnlyReason } from '../lib/roles.js';
import {
  ALERT_LABEL, BURN_WINDOWS, LATENCY_BOUNDS, OBJECTIVE_PRESETS, STATE_HINT, STATE_KIND, STATE_LABEL, WINDOW_DAYS, WINDOW_LABEL,
  blankForm, budgetAllowance, budgetRange, budgetText, burnKind, burnText, countByState, describe, durationText, filterSlos, goodEventText,
  msText, operationLabel, percent, sliLabel, sliRange, sliText, sortSlos, thresholdsOf, toForm, toPayload, validateForm,
} from '../lib/slos.js';

export function SloStateBadge({ status }) {
  if (!status) return <span className="badge">—</span>;
  return <span className={`badge ${STATE_KIND[status.state] ?? ''}`} title={STATE_HINT[status.state]}>{STATE_LABEL[status.state] || status.state}</span>;
}

const pctAxis = (v) => `${+(v * 100).toFixed(3)}%`;
const burnAxis = (v) => `${+v.toFixed(2)}×`;

function BudgetCell({ status }) {
  if (!status || status.state === 'no_data') return <span className="subtle">—</span>;
  const remaining = status.error_budget_remaining;
  return (
    <div style={{ minWidth: 120 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <span className="num strong" style={{ color: remaining <= 0 ? 'var(--error)' : remaining < 0.2 ? 'var(--warn)' : undefined }}>{budgetText(remaining)}</span>
        <span className="subtle small">left</span>
      </div>
      <div className="meter" title={`${budgetText(status.budget_consumed)} of the error budget consumed`}>
        <i style={{ width: `${Math.max(0, Math.min(1, remaining)) * 100}%`, background: `var(--${remaining < 0.2 ? (remaining <= 0 ? 'error' : 'warn') : 'ok'})` }} />
      </div>
    </div>
  );
}

function BurnCell({ status, win }) {
  if (!status || status.state === 'no_data') return <span className="subtle">—</span>;
  const t = thresholdsOf(status);
  const v = status.burn_rates?.[win];
  const kind = burnKind(v, win === '6h' ? t.page_slow : t.page_fast, 1);
  return <span className="num" style={{ color: kind ? `var(--${kind})` : undefined, fontWeight: kind ? 600 : 400 }}>{burnText(v)}</span>;
}

/** Explains where SLO data comes from; shown when there is nothing to show. */
function DataHint() {
  return (
    <>
      SLIs are computed in the stream by the Flink <span className="mono">trace-analytics</span> job from the <b>SERVER</b> and <b>CONSUMER</b> spans
      (the entry points of each service) your services send over OTLP. A request is bad when its span status is ERROR or, for servers,
      <span className="mono"> http.response.status_code</span> is 5xx; latency comes from the span duration.
    </>
  );
}

export default function Slos() {
  const { me } = useMe();
  const { range, env } = useFilters();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const [q, setQ] = useState('');
  const [state, setState] = useState('all');
  const [err, setErr] = useState(null);
  const { data, error, loading, reload } = usePoll(() => api.slos({ range, env }), 30000, [range, env]);
  const all = useMemo(() => data || [], [data]);
  const rows = useMemo(() => sortSlos(filterSlos(all, { state, q })), [all, state, q]);
  const by = countByState(all);

  const remove = async (s) => {
    if (!window.confirm(`Delete SLO "${s.name}"? Its definition is removed; the SLI history of the service stays.`)) return;
    setErr(null);
    try {
      await api.deleteSlo(s.id);
      reload();
    } catch (x) { setErr(x); }
  };

  return (
    <Page crumbs={[['Reliability'], ['SLOs']]} actions={<>
      <EnvPicker /><TimePicker />
      <button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
      {!ro && <Link className="btn primary" to={link('/slos/new')}><Plus />New SLO</Link>}
    </>}>
      <PageHeader title="Service level objectives"
        subtitle="Availability and latency objectives over 7 to 30 days, with error budgets and multiwindow burn-rate alerts (Google SRE workbook). Evaluated live over the SLIs the stream computes every minute." />
      <ErrorText error={error || err} />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={CircleAlert} label="Breaching or budget exhausted" value={by.breaching + by.exhausted} loading={loading && !data} />
        <Kpi icon={TriangleAlert} label="Warning (ticket alert)" value={by.warning} loading={loading && !data} />
        <Kpi icon={CircleCheck} label="OK" value={by.ok} loading={loading && !data} />
        <Kpi icon={CircleDashed} label="No data" value={by.no_data} loading={loading && !data} />
      </div>
      <Card tight title="SLOs" hint={data ? `${rows.length} of ${all.length}` : undefined}
        actions={<>
          <Segmented value={state} onChange={setState} options={[['all', 'All'], ['breaching', 'Breaching'], ['warning', 'Warning'], ['ok', 'OK'], ['no_data', 'No data']]} />
          <div className="input-icon" style={{ width: 240 }}><Search /><input className="input" placeholder="Filter by name, service or operation" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </>}>
        {loading && !data ? <Loading rows={6} /> : all.length === 0 ? (
          <Empty icon={Target} title="No SLOs yet" action={!ro && <Link className="btn primary" to={link('/slos/new')}><Plus />Create your first SLO</Link>}>
            Pick a service (and optionally one operation), an objective such as 99.9% and a window. The error budget, burn rates and alerts are computed at once
            over the history already collected. <DataHint />
          </Empty>
        ) : rows.length === 0 ? <Empty icon={Search} title="No SLO matches the filter" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first">Status</th><th>SLO</th><th>Service</th><th className="right">Objective</th><th className="right">SLI</th>
                  <th style={{ width: 150 }}>Error budget</th><th className="right" title="Burn rate over the last hour (1× spends the budget exactly in the window)">Burn 1h</th>
                  <th className="right" title="Burn rate over the last 6 hours">Burn 6h</th><th style={{ width: 110 }} title="Burn rate over the selected time range">Burn trend</th><th className="right last" />
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} {...rowAction(() => navigate(link(`/slos/${s.id}`)))}>
                    <td className="first"><SloStateBadge status={s.status} /></td>
                    <td style={{ maxWidth: 360 }}>
                      <div className="strong ellipsis">{s.name}</div>
                      <div className="muted small ellipsis">{sliLabel(s)}, {operationLabel(s.operation)}</div>
                    </td>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <span style={{ fontWeight: 500 }}>{s.service}</span>
                        <span className="tag">{s.environment}</span>
                      </span>
                    </td>
                    <td className="right num">{percent(s.objective)}<span className="subtle small"> / {s.window_days}d</span></td>
                    <td className="right num strong" style={{ color: s.status?.sli != null && s.status.sli < s.objective ? 'var(--error)' : undefined }}>{sliText(s.status?.sli, s.objective)}</td>
                    <td><BudgetCell status={s.status} /></td>
                    <td className="right"><BurnCell status={s.status} win="1h" /></td>
                    <td className="right"><BurnCell status={s.status} win="6h" /></td>
                    <td><Sparkline points={s.spark} width={100} height={22} color={s.status?.state === 'ok' ? 'var(--c1)' : `var(--${STATE_KIND[s.status?.state] || 'c1'})`} /></td>
                    <td className="right last" onClick={(e) => e.stopPropagation()}>
                      {!ro && (
                        <span className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                          <Link className="btn sm ghost icon" title="Edit" to={link(`/slos/${s.id}/edit`)}><Pencil /></Link>
                          <button type="button" className="btn sm ghost icon danger" title="Delete" onClick={() => remove(s)}><Trash2 /></button>
                        </span>
                      )}
                    </td>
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

/** KPI row, charts and alert table shared by the detail page and the editor preview. */
function SloEvaluation({ slo, compact = false }) {
  const st = slo.status;
  const series = slo.series;
  const t = thresholdsOf(st);
  const allowance = budgetAllowance(slo.objective, slo.window_days);
  if (!st) return null;
  const sliPoints = series?.sli || [];
  const step = series?.step_s || 0;
  return (
    <div className="stack">
      {st.state === 'no_data' && (
        <Banner kind="warn">
          No traffic for <b>{slo.service}</b> ({operationLabel(slo.operation)}) in <span className="mono">{slo.environment}</span> over the last {slo.window_days} days,
          so the SLO cannot be evaluated (it is never reported healthy without traffic). <DataHint />
        </Banner>
      )}
      {st.state !== 'no_data' && st.coverage < 0.999 && (
        <Banner kind="info">
          History covers {percent(st.coverage, 1)} of the {slo.window_days}-day window (data since {date(st.data_since)}). Burn rates over windows longer than the
          history use the data available, so alerts marked <i>partial</i> fire sooner than they would with full history, and the budget is over a shorter period.
        </Banner>
      )}
      <div className={`grid ${compact ? 'g2' : 'g4'}`}>
        <Kpi icon={Target} label={`SLI (${slo.window_days} days)`} value={sliText(st.sli, slo.objective)} unit={` / ${percent(slo.objective)}`} />
        <Kpi icon={Gauge} label={allowance ? `Error budget remaining (${durationText(allowance.downtime)} of outage)` : 'Error budget remaining'} value={budgetText(st.error_budget_remaining)} />
        <Kpi icon={Flame} label="Burn rate (1 hour)" value={burnText(st.burn_rates?.['1h'])} />
        <Kpi icon={Hourglass} label="Budget exhausted in" value={durationText(st.time_to_exhaustion_s)} unit={st.time_to_exhaustion_s == null && st.state !== 'no_data' ? ' (not burning)' : undefined} />
      </div>
      <div className={`grid ${compact ? '' : 'g2'}`}>
        <Card title="Error budget remaining" hint={`over the trailing ${slo.window_days} days at each point`}>
          <SloChart height={compact ? 160 : 200} step={step} format={pctAxis} range={budgetRange(series?.budget_remaining)}
            series={[{ name: 'Budget remaining', points: series?.budget_remaining || [], color: '--c1' }]}
            lines={[{ name: 'Exhausted (0%)', value: 0, color: '--error' }]} />
        </Card>
        <Card title="SLI" hint={step ? `per ${durationText(step)} bucket` : undefined}>
          <SloChart height={compact ? 160 : 200} step={step} format={pctAxis} range={sliRange(sliPoints, slo.objective)}
            series={[{ name: 'SLI', points: sliPoints, color: '--c2' }]}
            lines={[{ name: `Objective ${percent(slo.objective)}`, value: slo.objective, color: '--warn' }]} />
        </Card>
        {!compact && (
          <>
            <Card title="Burn rate" hint={series ? `over the trailing ${durationText(series.burn_window_s)}` : undefined}>
              <SloChart height={200} step={step} format={burnAxis} fill={false} range={[0, 1]}
                series={[{ name: 'Burn rate', points: series?.burn_rate || [], color: '--c3' }]}
                lines={[
                  { name: `Page ${burnText(t.page_fast)}`, value: t.page_fast ?? 14.4, color: '--error' },
                  { name: `Page ${burnText(t.page_slow)}`, value: t.page_slow ?? 6, color: '--warn' },
                  { name: 'Sustainable 1×', value: 1, color: '--text-3' },
                ]} />
            </Card>
            <Card title="Events" hint="good and bad per bucket">
              <TimeChart height={200} step={step} stacked format={(v) => count(v)}
                series={[
                  { name: 'Good', points: (series?.total || []).map(([x, n], i) => [x, n - (series.bad[i]?.[1] || 0)]), color: '--ok' },
                  { name: 'Bad', points: series?.bad || [], color: '--error' },
                ]} />
            </Card>
          </>
        )}
      </div>
      {st.state !== 'no_data' && (
        <div className={`grid ${compact ? '' : 'g3'}`} style={{ alignItems: 'start' }}>
          <Card tight title="Multiwindow burn-rate alerts" className={compact ? '' : 'span2'}
            hint={slo.window_days === 30 ? 'SRE workbook thresholds' : `SRE workbook thresholds scaled to ${slo.window_days} days`}>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th className="first">Alert</th><th>Severity</th><th>Windows</th><th className="right">Long burn</th><th className="right">Short burn</th><th className="right">Threshold</th><th className="last">State</th></tr></thead>
                <tbody>
                  {st.alerts.map((a) => (
                    <tr key={a.name}>
                      <td className="first"><span className="strong">{ALERT_LABEL[a.name] || a.name}</span> <span className="subtle small mono">{a.name}</span></td>
                      <td><span className={`badge ${a.severity === 'page' ? 'error' : 'warn'}`}>{a.severity}</span></td>
                      <td className="muted">{WINDOW_LABEL[a.long_window]} &amp; {WINDOW_LABEL[a.short_window]}</td>
                      <td className="right num" style={{ fontWeight: a.long_burn >= a.threshold ? 600 : 400 }}>{burnText(a.long_burn)}</td>
                      <td className="right num" style={{ fontWeight: a.short_burn >= a.threshold ? 600 : 400 }}>{burnText(a.short_burn)}</td>
                      <td className="right num muted">{burnText(a.threshold)}</td>
                      <td className="last">
                        <span className="row" style={{ gap: 6 }}>
                          {a.firing ? <span className={`badge ${a.severity === 'page' ? 'error' : 'warn'}`}>Firing</span> : <span className="badge ok">OK</span>}
                          {a.partial && <span className="tag" title="The long window reaches before the first data: computed over less history than it assumes">partial</span>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card tight title="Burn rate by window">
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {BURN_WINDOWS.map((w) => (
                    <tr key={w}>
                      <td className="first muted">{w === 'window' ? `${slo.window_days} days (SLO window)` : WINDOW_LABEL[w]}</td>
                      <td className="right last num" style={{ color: burnKind(st.burn_rates?.[w], t.page_fast, 1) ? `var(--${burnKind(st.burn_rates?.[w], t.page_fast, 1)})` : undefined }}>{burnText(st.burn_rates?.[w])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

export function SloDetail() {
  const { id } = useParams();
  const { me } = useMe();
  const { range } = useFilters();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const [err, setErr] = useState(null);
  const { data: slo, error, loading, reload } = usePoll(() => api.slo(id, { range }), 30000, [id, range]);
  const alertsOn = useModuleOn('alerts');
  const [notifying, setNotifying] = useState(false);

  // "Notify when it breaches": an slo alert rule on the page (fast burn)
  // alerts, critical, then its page so the channels can be adjusted.
  const notify = async () => {
    setErr(null);
    setNotifying(true);
    try {
      const envs = await api.environments().catch(() => []);
      const rule = await api.createAlert(sloAlertRule(slo, 'page', (envs || []).map((e) => e.name)));
      navigate(`/alerts/${rule.id}`); // module-checked: the button shows only while alerts is on
    } catch (x) {
      setErr(x);
    } finally {
      setNotifying(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete SLO "${slo.name}"?`)) return;
    setErr(null);
    try {
      await api.deleteSlo(id);
      navigate(link('/slos'));
    } catch (x) { setErr(x); }
  };

  const svc = slo ? `/services/${encodeURIComponent(slo.service)}?env=${encodeURIComponent(slo.environment)}` : '';
  const traces = slo ? `/traces?service=${encodeURIComponent(slo.service)}${slo.operation !== '*' ? `&operation=${encodeURIComponent(slo.operation)}` : ''}${slo.sli === 'availability' ? '&errors=true' : ''}` : '';
  return (
    <Page crumbs={[['Reliability'], ['SLOs', '/slos'], [slo?.name || id]]} actions={<>
      <TimePicker />
      <button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
    </>}>
      <ErrorText error={error || err} />
      {loading && !slo ? <Loading rows={10} /> : slo && (
        <div className="stack">
          <PageHeader title={slo.name} badge={<SloStateBadge status={slo.status} />} meta={describe(slo)}
            actions={<>
              <ModuleLink className="btn" to={link(svc)}>Service {slo.service}</ModuleLink>
              <ModuleLink className="btn" to={link(traces)}><Waypoints />{slo.sli === 'availability' ? 'Error traces' : 'Traces'}</ModuleLink>
              {!ro && alertsOn && <button type="button" className="btn" disabled={notifying} onClick={notify} title="Creates a critical alert on the fast burn-rate alerts of this SLO"><Bell />Notify when it breaches</button>}
              {!ro && <Link className="btn" to={link(`/slos/${id}/edit`)}><Pencil />Edit</Link>}
              {!ro && <button type="button" className="btn danger" onClick={remove}><Trash2 />Delete</button>}
            </>} />
          <SloEvaluation slo={slo} />
          <Card title="Definition" hint={`version ${slo.version}`} tip={<>Counts come from the spans received. With head sampling they are a sample of the traffic (unbiased only if sampling does not depend on the outcome), and requests refused before reaching the service (load balancer, gateway) are not in the population.</>}>
            <dl className="kv">
              <dt>SLI</dt><dd>{sliLabel(slo)}</dd>
              <dt>Population</dt><dd><span className="mono">SERVER</span> and <span className="mono">CONSUMER</span> spans of <b>{slo.service}</b> (<span className="mono">service.name</span>), {operationLabel(slo.operation)}, in <span className="tag">{slo.environment}</span> (<span className="mono">deployment.environment.name</span>)</dd>
              <dt>Good event</dt><dd>{goodEventText(slo)}</dd>
              <dt>Objective</dt><dd>{percent(slo.objective)} over a rolling {slo.window_days} days (error budget {percent(1 - slo.objective)} of requests)</dd>
              {slo.description && <><dt>Description</dt><dd>{slo.description}</dd></>}
              <dt>Created</dt><dd>{date(slo.created_at)}{slo.created_by && <> by <b>{slo.created_by}</b></>}</dd>
              <dt>Last change</dt><dd title={date(slo.updated_at)}>{ago(slo.updated_at)}</dd>
              <dt>Evaluated</dt><dd>windows end {date(slo.status.window_end)} (the last complete minute)</dd>
            </dl>
          </Card>
        </div>
      )}
    </Page>
  );
}


export function SloEditor() {
  const { id } = useParams();
  const { me } = useMe();
  const { env: envFilter } = useFilters();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');
  const existing = useAsync(() => (id ? api.slo(id) : Promise.resolve(null)), [id]);
  const envs = useAsync(() => api.environments(), []);
  const [form, setForm] = useState(blankForm);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState({ data: null, error: null, loading: false });
  const loaded = useRef(false);

  useEffect(() => {
    if (existing.data && !loaded.current) {
      loaded.current = true;
      setForm(toForm(existing.data));
    }
  }, [existing.data]);
  // New SLO: default to the environment filter, else the first environment.
  useEffect(() => {
    if (!id && !form.environment && envs.data?.length) {
      setForm((f) => ({ ...f, environment: envs.data.some((e) => e.name === envFilter) ? envFilter : envs.data[0].name }));
    }
  }, [id, envs.data, envFilter, form.environment]);

  // Suggestions come from APM; without it the service and operation are typed.
  const apm = useModuleOn('apm');
  const services = useAsync(() => (form.environment && apm
    ? api.redServices('24h', form.environment).then((r) => (r.services || []).map((s) => s.service)).catch(() => [])
    : Promise.resolve([])), [form.environment, apm]);
  const operations = useAsync(() => (form.service && apm ? api.traceOperations(form.service).catch(() => []) : Promise.resolve([])), [form.service, apm]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const previewProblem = validateForm(form, true);
  const problem = validateForm(form);
  const payload = useMemo(() => JSON.stringify(toPayload(form)), [form]);
  const debounced = useDebounced(previewProblem ? null : payload, 600);

  // Live preview: evaluates the unsaved definition over the data already collected.
  useEffect(() => {
    if (!debounced) return undefined;
    let live = true;
    setPreview((p) => ({ ...p, loading: true }));
    api.previewSlo(JSON.parse(debounced))
      .then((data) => live && setPreview({ data, error: null, loading: false }))
      .catch((error) => live && setPreview({ data: null, error, loading: false }));
    return () => { live = false; };
  }, [debounced]);

  const save = async (e) => {
    e.preventDefault();
    if (problem || ro) return;
    setBusy(true);
    setErr(null);
    try {
      const body = toPayload(form);
      const saved = id ? await api.updateSlo(id, body) : await api.createSlo(body);
      navigate(link(`/slos/${saved.id}`));
    } catch (x) {
      setErr(x);
      setBusy(false);
    }
  };

  const objective = toPayload(form).objective;
  const allowance = budgetAllowance(objective, Number(form.window_days));
  const serviceOptions = [...new Set([...(services.data || []), form.service].filter(Boolean))].sort();
  const operationOptions = [...new Set([...(operations.data || []), form.operation].filter((o) => o && o !== '*'))].sort();
  const title = id ? `Edit ${existing.data?.name || 'SLO'}` : 'New SLO';

  return (
    <Page crumbs={[['Reliability'], ['SLOs', '/slos'], ...(id ? [[existing.data?.name || id, `/slos/${id}`]] : []), [id ? 'Edit' : 'New SLO']]}>
      <PageHeader title={title} subtitle="Define what good means for a service. The preview evaluates the definition over the history already collected, before you save." />
      {ro && <Banner kind="info">{roReason} You can still try definitions: the preview does not save anything.</Banner>}
      <ErrorText error={existing.error || err} />
      {id && existing.loading && !existing.data ? <Loading rows={8} /> : (
        <form className="grid g3" style={{ alignItems: 'start', marginTop: 12 }} onSubmit={save}>
          <div className="stack">
            <Card title="1. Scope">
              <div className="stack">
                <Field label="Environment" hint="deployment.environment.name">
                  <select className="input" value={form.environment} onChange={(e) => set({ environment: e.target.value })} required>
                    {!form.environment && <option value="">Select…</option>}
                    {(envs.data || []).map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
                  </select>
                </Field>
                <Field label="Service" hint={services.data && services.data.length === 0 ? 'No services with server spans in the last 24 hours: type the service.name.' : 'service.name'}>
                  <input className="input" list="slo-services" maxLength={128} placeholder="e.g. checkout" value={form.service}
                    onChange={(e) => set({ service: e.target.value, operation: '*' })} required />
                  <datalist id="slo-services">{serviceOptions.map((s) => <option key={s} value={s} />)}</datalist>
                </Field>
                <Field label="Operation" hint="All operations, or one route / RPC method / span name">
                  <select className="input" value={form.operation} onChange={(e) => set({ operation: e.target.value })} disabled={!form.service}>
                    <option value="*">All operations</option>
                    {operationOptions.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                </Field>
              </div>
            </Card>
            <Card title="2. Indicator and objective">
              <div className="stack">
                <Field label="SLI">
                  <Segmented value={form.sli} onChange={(sli) => set({ sli })} options={[['availability', 'Availability'], ['latency', 'Latency']]} />
                </Field>
                <span className="subtle small">{goodEventText({ ...form, latency_threshold_ms: Number(form.latency_threshold_ms) })}</span>
                {form.sli === 'latency' && (
                  <Field label="Good when faster than or equal to" hint="Thresholds are the latency histogram bounds, so the SLI is exact (no interpolation).">
                    <select className="input" value={form.latency_threshold_ms} onChange={(e) => set({ latency_threshold_ms: Number(e.target.value) })}>
                      {LATENCY_BOUNDS.map((b) => <option key={b} value={b}>{msText(b)}</option>)}
                    </select>
                  </Field>
                )}
                <div className="grid g2" style={{ alignItems: 'start' }}>
                  <Field label="Objective (%)" hint={allowance ? `Budget: ${percent(allowance.ratio)} of requests, ≈ ${durationText(allowance.downtime)} of full outage` : 'Above 50 and below 100'}>
                    <input className="input num" inputMode="decimal" list="slo-objectives" value={form.objective} onChange={(e) => set({ objective: e.target.value })} required />
                    <datalist id="slo-objectives">{OBJECTIVE_PRESETS.map((o) => <option key={o} value={o} />)}</datalist>
                  </Field>
                  <Field label="Window">
                    <select className="input" value={form.window_days} onChange={(e) => set({ window_days: Number(e.target.value) })}>
                      {WINDOW_DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}
                    </select>
                  </Field>
                </div>
              </div>
            </Card>
            <Card title="3. Name">
              <div className="stack">
                <Field label="Name">
                  <input className="input" maxLength={100} placeholder="e.g. Checkout availability" value={form.name} onChange={(e) => set({ name: e.target.value })} required />
                </Field>
                <Field label="Description (optional)">
                  <textarea className="input" rows={2} maxLength={500} value={form.description} onChange={(e) => set({ description: e.target.value })} />
                </Field>
                {id && existing.data && <span className="subtle small">Saving creates version {existing.data.version + 1} of this definition. The history is shared, so the change applies to it at once.</span>}
                <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  <Link className="btn" to={link(id ? `/slos/${id}` : '/slos')}>Cancel</Link>
                  <button type="submit" className="btn primary" disabled={!!problem || busy || ro} title={ro ? roReason : problem || undefined}><Save />{id ? 'Save' : 'Create SLO'}</button>
                </div>
                {problem && <span className="subtle small">{problem}</span>}
              </div>
            </Card>
          </div>
          <div className="span2 stack">
            <Card title="Preview" hint={preview.loading ? 'evaluating…' : 'past hour of charts, full window for the numbers'}>
              {previewProblem ? (
                <Empty icon={Target} title="Pick a service and an objective">{previewProblem}</Empty>
              ) : preview.error ? <ErrorText error={preview.error} /> : !preview.data ? <Loading rows={6} /> : (
                <div className="stack">
                  <div className="row" style={{ gap: 8 }}>
                    <SloStateBadge status={preview.data.status} />
                    <span className="muted">{describe(preview.data)}</span>
                  </div>
                  <SloEvaluation slo={preview.data} compact />
                </div>
              )}
            </Card>
          </div>
        </form>
      )}
    </Page>
  );
}
