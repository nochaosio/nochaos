import { Download, ListTree, Lock, RefreshCw, Search } from '../components/icons.jsx';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { ago, date } from '../format.js';
import { ACTION_FILTERS, actionLabel, actorBadge, actorName, auditQuery, detailsText, isWarning } from '../lib/audit.js';
import { useMe } from '../lib/context.jsx';
import { can } from '../lib/roles.js';

/** Filters live in the query string, so a filtered view can be shared. */
function useAuditFilters() {
  const [params, setParams] = useSearchParams();
  const filters = { from: params.get('from') || '', to: params.get('to') || '', actor: params.get('actor') || '', action: params.get('action') || '' };
  const set = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  return [filters, set];
}

export default function AuditLog() {
  const { me } = useMe();
  if (!can(me, 'admin')) {
    return (
      <Page crumbs={[['Settings'], ['Audit log']]}>
        <PageHeader title="Audit log" />
        <Empty icon={Lock} title="Only owners and admins see the audit log">Ask an admin of the account if you need to know who changed something.</Empty>
      </Page>
    );
  }
  return <AuditTable />;
}

function AuditTable() {
  const [filters, set] = useAuditFilters();
  const [actor, setActor] = useState(filters.actor);
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);
  const key = JSON.stringify(filters);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api.auditEvents({ ...auditQuery(filters), limit: 50 })
      .then((d) => {
        if (!live) return;
        setRows(d.events || []);
        setNext(d.next_cursor || '');
      })
      .catch((e) => live && setError(e))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [key, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const more = async () => {
    setLoading(true);
    try {
      const d = await api.auditEvents({ ...auditQuery(filters, next), limit: 50 });
      setRows((r) => [...r, ...(d.events || [])]);
      setNext(d.next_cursor || '');
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };

  const filtered = Boolean(filters.from || filters.to || filters.actor || filters.action);
  return (
    <Page crumbs={[['Settings'], ['Audit log']]}>
      <PageHeader title="Audit log"
        subtitle="Who changed what in this account, when and from where: sign-ins, members, keys, data privacy, alerts, notification channels and dashboards. Kept for 400 days. Secrets, passwords and channel addresses are never recorded." />
      <ErrorText error={error} />
      <Card tight title="Events" hint={rows.length ? `${rows.length} shown, newest first` : undefined}
        tip={<>Each change is recorded with the person (or the platform) that made it, the address it came from and what it changed. The export downloads every event that matches the filters as a CSV file.</>}
        actions={<>
          <label className="row small" style={{ gap: 6 }}><span className="subtle">From</span>
            <input className="input" type="date" style={{ width: 150 }} value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} aria-label="From date" />
          </label>
          <label className="row small" style={{ gap: 6 }}><span className="subtle">To</span>
            <input className="input" type="date" style={{ width: 150 }} value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} aria-label="To date" />
          </label>
          <form onSubmit={(e) => { e.preventDefault(); set({ actor: actor.trim() }); }}>
            <input className="input" style={{ width: 190 }} placeholder="Actor email or kind" value={actor} maxLength={200}
              onChange={(e) => setActor(e.target.value)} onBlur={() => actor.trim() !== filters.actor && set({ actor: actor.trim() })} aria-label="Actor" />
          </form>
          <select className="input" style={{ width: 200 }} value={filters.action} onChange={(e) => set({ action: e.target.value })} aria-label="Action">
            {ACTION_FILTERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <a className="btn" href={api.auditExportUrl(auditQuery(filters))} download title="Download the events that match the filters as CSV"><Download />Export CSV</a>
          <button type="button" className="btn icon" title="Refresh" onClick={() => setNonce((n) => n + 1)}><RefreshCw /></button>
        </>}>
        {loading && rows.length === 0 ? <Loading rows={8} /> : rows.length === 0 ? (
          filtered
            ? <Empty icon={Search} title="No event matches the filters">Try a wider date range or another action.</Empty>
            : <Empty icon={ListTree} title="No events yet">Changes to keys, members, privacy rules and alerts show up here as they happen.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="first" style={{ width: 120 }}>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Details</th>
                  <th className="last" style={{ width: 130 }}>Address</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="first muted" title={date(e.at)}>{ago(e.at)}</td>
                    <td style={{ maxWidth: 240 }}>
                      <div className="ellipsis" title={e.actor_email || undefined}>{actorName(e)}</div>
                      {e.actor_kind !== 'user' && <span className={`badge ${actorBadge(e.actor_kind)}`}>{e.actor_kind.replace('_', ' ')}</span>}
                    </td>
                    <td>
                      <div className={isWarning(e.action) ? 'strong' : ''} style={isWarning(e.action) ? { color: 'var(--warn)' } : undefined}>{actionLabel(e.action)}</div>
                      <div className="mono subtle small">{e.action}</div>
                    </td>
                    <td style={{ maxWidth: 260 }}>
                      {e.target_label && <div className="ellipsis" title={e.target_label}>{e.target_label}</div>}
                      {e.target_id && <div className="mono subtle small ellipsis" title={`${e.target_type} ${e.target_id}`}>{e.target_type} {e.target_id}</div>}
                    </td>
                    <td className="small muted" style={{ maxWidth: 360, whiteSpace: 'normal' }}>{detailsText(e.details)}</td>
                    <td className="last mono small muted" title={e.user_agent || undefined}>{e.ip || <span className="subtle">none</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
            <button type="button" className="btn" disabled={loading} onClick={more}>{loading ? 'Loading' : 'Load older events'}</button>
          </div>
        )}
      </Card>
    </Page>
  );
}
