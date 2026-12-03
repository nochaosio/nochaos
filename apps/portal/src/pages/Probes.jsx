import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { CircleAlert, CircleCheck, Clock, Lock, Pencil, Play, Plus, RefreshCw, Search, Shapes, Target, Timer, Trash2 } from '../components/icons.jsx';
import { ProbeForm, StatusStrip } from '../components/ProbeParts.jsx';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago, ms } from '../format.js';
import { useMe } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import {
  certDays, certKind, every, filterProbes, PROBER_LABEL, PROBERS, probesAtLimit, probeState, STATE_KIND, STATE_LABEL, stateCounts, strip, uptimeKind, uptimeText,
} from '../lib/probes.js';
import { can, readOnlyReason } from '../lib/roles.js';

const STATES = [['all', 'All'], ['down', 'Down'], ['degraded', 'Flapping'], ['up', 'Up'], ['paused', 'Paused']];

/** Probes: targets checked from the outside on a schedule (blackbox style). */
export default function Probes() {
  const { me } = useMe();
  const navigate = useNavigate();
  const list = usePoll(() => api.probes(), 15000, []);
  const modules = usePoll(() => api.probeModules(), 60000, []);
  const [form, setForm] = useState(null); // null closed, {} new, probe = edit
  const [notice, setNotice] = useState(null);
  const [err, setErr] = useState(null);
  const [filters, setFilters] = useState({ q: '', state: 'all', prober: 'all' });
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');

  const all = list.data?.probes || [];
  const limits = list.data?.limits;
  const rows = useMemo(() => filterProbes(all, filters), [all, filters]);
  const counts = stateCounts(all);
  const withUptime = all.filter((p) => p.summary?.uptime_24h != null);
  const avgUptime = withUptime.length ? withUptime.reduce((n, p) => n + p.summary.uptime_24h, 0) / withUptime.length : null;
  const expiring = all.filter((p) => { const d = certDays(p.last_cert_expiry); return d != null && d < 21; });
  const atLimit = probesAtLimit(limits, all.length);

  const act = async (fn) => {
    setErr(null);
    try {
      await fn();
      list.reload();
    } catch (x) { setErr(x); }
  };
  const remove = (p) => {
    if (!window.confirm(`Delete the probe "${p.name}" and its history? Alerts on it stop having data.`)) return;
    act(() => api.deleteProbe(p.id));
  };
  const saved = (p, warning) => {
    setForm(null);
    setNotice(warning ? { kind: 'warn', text: warning } : { kind: 'ok', text: `"${p.name}" saved. Its first check runs within ${every(Math.min(p.interval_s, 30))}.` });
    list.reload();
  };

  return (
    <Page crumbs={[['Synthetics'], ['Probes']]}
      actions={<>
        <Link className="btn" to="/probe-modules"><Shapes />Modules</Link>
        <button className="btn icon" title="Refresh" onClick={list.reload}><RefreshCw /></button>
      </>}>
      <PageHeader title="Probes" subtitle={<><p>Check your endpoints from the outside on a schedule: HTTP, TCP, ping and DNS, the way blackbox_exporter does. Each check records whether it passed, how long each phase took and, for TLS, when the certificate expires.</p><p>Probes run from the nochaos network and reach only public addresses. Uptime counts passed checks; latency percentiles use passed checks only. Results are kept for 31 days.</p></>}
        actions={<button className="btn primary" disabled={ro || atLimit} title={roReason || (atLimit ? `This account allows ${limits.max_probes} probes` : undefined)} onClick={() => { setNotice(null); setForm({}); }}><Plus />New probe</button>} />
      <ErrorText error={list.error || modules.error || err} />
      {notice && <div style={{ marginBottom: 16 }}><Banner kind={notice.kind}>{notice.text}</Banner></div>}

      {form && modules.data && (
        <Card title={form.id ? `Edit ${form.name}` : 'New probe'} style={{ marginBottom: 16 }}>
          <ProbeForm initial={form} modules={modules.data} limits={limits} onSaved={saved} onCancel={() => setForm(null)} />
        </Card>
      )}

      {all.length > 0 && (
        <div className="grid g4" style={{ marginBottom: 16 }}>
          <Kpi icon={Target} label="Probes" value={all.length} unit={limits?.max_probes > 0 ? `of ${limits.max_probes}` : undefined} />
          <Kpi icon={counts.down ? CircleAlert : CircleCheck} label="Down now" value={counts.down} unit={counts.degraded ? `+${counts.degraded} flapping` : undefined} />
          <Kpi icon={Clock} label="Average uptime, 24 h" value={uptimeText(avgUptime)} />
          <Kpi icon={Lock} label="Certificates expiring" value={expiring.length} unit="within 21 days" />
        </div>
      )}

      {list.loading && !list.data ? <Loading rows={6} /> : all.length === 0 ? (
        <Empty icon={Target} title="No probes yet"
          action={!ro && !form && <button className="btn primary" onClick={() => setForm({})}><Plus />Create your first probe</button>}>
          Check a URL, port, host or DNS name every minute from outside.
        </Empty>
      ) : (
        <Card tight
          title={<span className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
            <span>{rows.length === all.length ? `${all.length} probes` : `${rows.length} of ${all.length} probes`}</span>
            <span className="row small muted" style={{ gap: 12, fontWeight: 400 }}>
              <span className="row" style={{ gap: 5 }}><span className="dot ok" />{counts.up} up</span>
              <span className="row" style={{ gap: 5 }}><span className="dot error" />{counts.down} down</span>
              {counts.degraded > 0 && <span className="row" style={{ gap: 5 }}><span className="dot warn" />{counts.degraded} flapping</span>}
              {counts.paused > 0 && <span className="row" style={{ gap: 5 }}><span className="dot" />{counts.paused} paused</span>}
            </span>
          </span>}
          actions={<div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Segmented value={filters.state} onChange={(state) => setFilters({ ...filters, state })} options={STATES} />
            <select className="input" style={{ height: 32, width: 130 }} value={filters.prober} onChange={(e) => setFilters({ ...filters, prober: e.target.value })} aria-label="Prober">
              <option value="all">Any prober</option>
              {PROBERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <div className="input-icon" style={{ width: 240 }}><Search /><input className="input" placeholder="Name, target or label" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} /></div>
          </div>}>
          {rows.length === 0 ? <Empty icon={Search} title="No probe matches the filters" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th className="first">Probe</th>
                    <th style={{ width: 230 }}>Last 30 checks</th>
                    <th className="right">Uptime 24 h</th>
                    <th className="right">Uptime 7 d</th>
                    <th className="right">p95 24 h</th>
                    <th className="right">Last check</th>
                    <th>Certificate</th>
                    <th className="right last">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const st = probeState(p);
                    const days = certDays(p.last_cert_expiry);
                    return (
                      <tr key={p.id} {...rowAction(() => navigate(`/probes/${p.id}`))}>
                        <td className="first">
                          <div className="stack-sm" style={{ gap: 3 }}>
                            <div className="row" style={{ gap: 8 }}>
                              <span className={`dot ${STATE_KIND[st] === 'neutral' ? '' : STATE_KIND[st]}`} title={STATE_LABEL[st]} />
                              <span className="strong ellipsis" style={{ maxWidth: 260 }}>{p.name}</span>
                              <span className="tag">{PROBER_LABEL[p.prober] || p.module}</span>
                              {p.environment && <span className="tag">{p.environment}</span>}
                            </div>
                            <span className="probe-target ellipsis" style={{ maxWidth: 380 }} title={p.target}>{p.target}</span>
                            {st === 'down' && p.last_error && <span className="small" style={{ color: 'var(--error)', maxWidth: 420 }}>{p.last_error}</span>}
                          </div>
                        </td>
                        <td><StatusStrip cells={strip(p.summary?.recent, 30)} /></td>
                        <td className="right num"><span className={uptimeKind(p.summary?.uptime_24h) ? `badge ${uptimeKind(p.summary?.uptime_24h)}` : ''}>{uptimeText(p.summary?.uptime_24h)}</span></td>
                        <td className="right num">{uptimeText(p.summary?.uptime_7d)}</td>
                        <td className="right num">{p.summary?.p95_ms_24h != null ? ms(p.summary.p95_ms_24h) : '—'}</td>
                        <td className="right">
                          <div className="stack-sm" style={{ gap: 2, justifyItems: 'end' }}>
                            <span className="num">{p.last_duration_ms != null ? ms(p.last_duration_ms) : '—'}</span>
                            <span className="subtle small">{p.last_run_at ? ago(p.last_run_at) : p.enabled ? 'soon' : 'paused'}, every {every(p.interval_s)}</span>
                          </div>
                        </td>
                        <td>{days == null ? <span className="subtle">—</span> : <span className={`badge ${certKind(days)}`}>{days < 0 ? 'expired' : `${days} days`}</span>}</td>
                        <td className="right last" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            <button className="btn sm icon" title="Run now" disabled={ro || !p.enabled} onClick={() => act(() => api.runProbe(p.id))}><Play /></button>
                            <button className="btn sm icon" title={p.enabled ? 'Pause' : 'Resume'} disabled={ro} onClick={() => act(() => api.setProbeEnabled(p.id, !p.enabled))}><Timer /></button>
                            <button className="btn sm icon" title="Edit" disabled={ro} onClick={() => { setNotice(null); setForm(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil /></button>
                            <button className="btn sm icon danger" title="Delete" disabled={ro} onClick={() => remove(p)}><Trash2 /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </Page>
  );
}
