import { limitOf, usedOf } from '../lib/edition.js';
import { Bell, BellOff, CircleAlert, CircleCheck, CircleDashed as CircleSlash, Clock, MoreVertical as DotsThree, Pencil, Plus, RefreshCw, Search, Trash2 } from '../components/icons.jsx';
import Popover from '../components/Popover.jsx';
import { alertSummary, groupOf, groupRules, tabOf } from '../lib/alertgroups.js';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Loading, PageHeader, rowAction } from '../components/ui.jsx';
import { AlertsFileActions } from '../components/AlertsCode.jsx';
import { ago, date } from '../format.js';
import { describe, formatValue, KINDS, probeNames, sloNames, STATE_KIND, STATE_LABEL } from '../lib/alerts.js';
import { useMe } from '../lib/context.jsx';
import { can, readOnlyReason } from '../lib/roles.js';
import { useAsync, usePoll } from '../lib/hooks.js';
import { useAlertSummary } from '../lib/alertsummary.js';

/** Whether the rule's notifications are held back right now (POST /api/alerts/{id}/mute). */
export const isMuted = (v) => !!v?.muted_until && new Date(v.muted_until) > new Date();

export function StateBadge({ status, enabled = true }) {
  if (!enabled) return <span className="badge">Off</span>;
  if (!status) return <span className="badge" title="Waiting for the first evaluation (every 30 s)">Waiting</span>;
  return <span className={`badge ${STATE_KIND[status.state]}`} title={status.message || undefined}>{STATE_LABEL[status.state] || status.state}</span>;
}


const TONE_ICON = { error: CircleAlert, warn: Clock, ok: CircleCheck, idle: BellOff };
const STATE_WORD = { firing: 'Firing', pending: 'Pending', problem: 'No data', new: 'Waiting', ok: 'OK', off: 'Off' };

/** How long a rule has been in its state, in a few characters. */
function forHow(v) {
  if (!v.enabled || !v.status?.since) return '';
  return `for ${ago(v.status.since).replace(/ ago$/, '')}`;
}

export default function Alerts() {
  const { me } = useMe();
  const ro = !can(me, 'member');
  const roReason = readOnlyReason(me, 'member');
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState(null); // null = pick for me
  const [err, setErr] = useState(null);
  const list = usePoll(() => api.alerts(), 15000, []);
  const summary = useAlertSummary(15000);
  const rules = list.data || [];
  const hasProbe = rules.some((r) => r.kind === 'probe');
  const hasSlo = rules.some((r) => r.kind === 'slo');
  const probeNamesById = useAsync(() => probeNames(rules, api.probes), [hasProbe]).data || {};
  const sloNamesById = useAsync(() => sloNames(rules, () => api.slos({ range: '1h' })), [hasSlo]).data || {};
  const names = { ...probeNamesById, ...sloNamesById };

  const byTab = { attention: 0, watching: 0, off: 0 };
  for (const v of rules) byTab[tabOf(v)] += 1;
  // Open on what needs you; otherwise on everything.
  const current = tab || (byTab.attention ? 'attention' : 'all');
  const visible = useMemo(() => rules
    .filter((v) => current === 'all' || tabOf(v) === current)
    .filter((v) => `${v.name} ${describe(v, names)}`.toLowerCase().includes(q.toLowerCase())), [rules, current, q, names]);
  const groups = useMemo(() => groupRules(visible), [visible]);
  const sum = alertSummary(rules);
  const ToneIcon = TONE_ICON[sum.tone];

  const reload = () => { list.reload(); summary.reload(); };
  const act = (fn) => async () => {
    setErr(null);
    try { await fn(); reload(); } catch (x) { setErr(x); }
  };
  // On or off: an off rule is not evaluated at all. Muting is different:
  // the rule keeps being evaluated and only its notifications wait.
  const setEnabled = (v, enabled) => act(() => api.updateAlert(v.id, { ...v, enabled }))();
  const mute = (v, minutes) => act(() => api.muteAlert(v.id, minutes))();
  const unmute = (v) => act(() => api.unmuteAlert(v.id))();
  const remove = async (v) => {
    if (!window.confirm(`Delete alert "${v.name}" and its history?`)) return;
    act(() => api.deleteAlert(v.id))();
  };

  // The one obvious action for the rule's situation.
  const primary = (v) => {
    if (ro) return null;
    const g = groupOf(v);
    if (g === 'off') return <button type="button" className="btn sm" onClick={() => setEnabled(v, true)}>Turn on</button>;
    if (isMuted(v)) return <button type="button" className="btn sm" onClick={() => unmute(v)} title={`Muted until ${new Date(v.muted_until).toLocaleString()}`}><Bell />Unmute</button>;
    if (g === 'firing' || g === 'pending') return <button type="button" className="btn sm" onClick={() => mute(v, 60)} title="Hold notifications for 1 hour; the rule keeps being evaluated"><BellOff />Mute 1 h</button>;
    if (g === 'problem') return <Link className="btn sm" to={`/alerts/${v.id}/edit`} title="Open the rule: check the service, query and window"><Pencil />Fix</Link>;
    return null;
  };

  return (
    <Page crumbs={[['Alerting'], ['Alerts']]} actions={<>
      <button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
      <AlertsFileActions ro={ro} onImported={reload} />
      {!ro && <Link className="btn primary" to="/alerts/new"><Plus />New alert</Link>}
    </>}>
      <PageHeader title="Alerts" subtitle={`Rules over your traces, metrics, logs and events, evaluated every minute. ${limitOf(me, 'max_alert_rules') ? `${usedOf(me, rules.length, 'max_alert_rules')} rules.` : ''}`} />
      <ErrorText error={list.error || err} />
      {list.data && (
        <div className={`al-summary ${sum.tone}`} role="status">
          <ToneIcon size={22} />
          <div><b>{sum.title}</b><span>{sum.detail}</span></div>
        </div>
      )}
      <Card tight className="al-card"
        title={<div className="al-tabs" role="tablist" aria-label="Which rules">
          {[['attention', 'Needs attention', byTab.attention], ['watching', 'OK', byTab.watching], ['off', 'Off', byTab.off], ['all', 'All', rules.length]].map(([id, label, n]) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} className={current === id ? 'on' : ''} onClick={() => setTab(id)}>
              {label}<span className={`al-count ${id === 'attention' && n ? 'hot' : ''}`}>{n}</span>
            </button>
          ))}
        </div>}
        actions={<div className="input-icon al-search"><Search /><input className="input" placeholder="Find a rule" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
        {list.loading && !list.data ? <Loading rows={6} /> : rules.length === 0 ? (
          <Empty icon={Bell} title="No alerts yet" action={!ro && <Link className="btn primary" to="/alerts/new"><Plus />Create your first alert</Link>}>
            Get notified when a service's error rate or latency degrades, a metric crosses a threshold, or logs and events spike.
          </Empty>
        ) : visible.length === 0 ? (
          <Empty icon={current === 'attention' ? CircleCheck : Search} title={current === 'attention' && !q ? 'Nothing needs attention' : 'No rule here'}>
            {current === 'attention' && !q ? 'No rule is firing, about to fire or without data.' : 'Try another tab or search.'}
          </Empty>
        ) : (
          <ul className="al-list">
            {groups.map((g) => g.rows.map((v, i) => {
              const k = groupOf(v);
              const muted = v.enabled && isMuted(v);
              return (
                <li key={v.id} className={`al-rule s-${k}`}>
                  {current === 'all' && i === 0 && <div className="al-group">{g.label}<span>{g.hint}</span></div>}
                  <div {...rowAction(() => navigate(`/alerts/${v.id}`))} className="al-row clickable">
                    <span className="al-state">
                      <b>{STATE_WORD[k]}</b>
                      <span>{muted ? 'muted' : forHow(v)}</span>
                    </span>
                    <span className="al-main">
                      <span className="al-name">{v.name}</span>
                      <span className="al-cond">
                        <span className={`sev ${v.severity}`}>{v.severity}</span>
                        <span className="al-kind">{KINDS.find((x) => x.id === v.kind)?.label}</span>
                        <span className="ellipsis" title={describe(v, names)}>Fires when {describe(v, names)}</span>
                      </span>
                    </span>
                    <span className="al-value">
                      {v.enabled && v.status?.value != null ? <>
                        <b className="num">{formatValue(v, v.status.value).replace(/ threshold$/, '')}</b>
                        <span>{v.kind === 'slo' ? 'burn rate' : v.threshold != null ? `limit ${v.op} ${formatValue(v, v.threshold)}` : ''}</span>
                      </> : k === 'problem' ? <span className="al-why">{v.status?.state === 'error' ? 'query failed' : 'no data in the window'}</span> : null}
                    </span>
                    <span className="al-actions" onClick={(e) => e.stopPropagation()}>
                      {primary(v)}
                      {!ro && (
                        <Popover label={`Actions for ${v.name}`} width={210} trigger={(p) => <button {...p} type="button" className="btn sm ghost icon" title="More actions"><DotsThree /></button>}>
                          <Link role="menuitem" to={`/alerts/${v.id}/edit`}><Pencil size={14} />Edit</Link>
                          {v.enabled && !muted && [[60, '1 hour'], [480, '8 hours'], [1440, '24 hours']].map(([m, l]) => (
                            <button key={m} type="button" role="menuitem" onClick={() => mute(v, m)}><BellOff size={14} />Mute for {l}</button>
                          ))}
                          {muted && <button type="button" role="menuitem" onClick={() => unmute(v)}><Bell size={14} />Unmute now</button>}
                          {v.enabled
                            ? <button type="button" role="menuitem" onClick={() => setEnabled(v, false)}><CircleSlash size={14} />Turn off</button>
                            : <button type="button" role="menuitem" onClick={() => setEnabled(v, true)}><CircleCheck size={14} />Turn on</button>}
                          <div className="sep" />
                          <button type="button" role="menuitem" className="danger" onClick={() => remove(v)}><Trash2 size={14} />Delete</button>
                        </Popover>
                      )}
                      {ro && <span className="subtle small" title={roReason}>read only</span>}
                    </span>
                  </div>
                </li>
              );
            }))}
          </ul>
        )}
      </Card>
      <Card tight title="Recent activity" hint="state changes" style={{ marginTop: 16 }}>
        <Timeline items={summary.data?.recent} showRule rules={rules} />
      </Card>
    </Page>
  );
}

export function Timeline({ items, showRule = false, rule, rules = [] }) {
  if (!items) return <Loading rows={4} />;
  if (items.length === 0) return <Empty icon={Clock} title="No state changes yet" />;
  const byId = new Map(rules.map((r) => [r.id, r]));
  return (
    <div className="timeline">
      {items.map((t, i) => {
        const r = rule || byId.get(t.rule_id);
        return (
          <div key={`${t.rule_id}-${t.at}-${i}`}>
            <span className="muted small" title={date(t.at)}>{ago(t.at)}</span>
            <span style={{ minWidth: 0 }}>
              {showRule && <Link to={`/alerts/${t.rule_id}`} className="strong ellipsis" style={{ display: 'block' }}>{t.rule_name}</Link>}
              <span className="row" style={{ gap: 6 }}>
                <span className="subtle small">{STATE_LABEL[t.from] || t.from} →</span>
                <span className={`badge ${STATE_KIND[t.to]}`}>{STATE_LABEL[t.to] || t.to}</span>
              </span>
            </span>
            <span className="num small muted">{r ? formatValue(r, t.value) : t.value != null ? +t.value.toPrecision(3) : ''}</span>
          </div>
        );
      })}
    </div>
  );
}
