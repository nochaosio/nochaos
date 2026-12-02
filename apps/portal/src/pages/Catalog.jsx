import { Books, Check, ExternalLink, Pencil, Save, Search, Trash2, X } from '../components/icons.jsx';
import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Field, Kpi, Loading, ModuleLink, PageHeader } from '../components/ui.jsx';
import { useLinkWithFilters, useMe } from '../lib/context.jsx';
import { filterCatalog, scoreKind } from '../lib/gaps.js';
import { useAsync } from '../lib/hooks.js';
import { can } from '../lib/roles.js';

const FIELDS = [
  ['team', 'Team', 'payments'], ['owner', 'Owner', 'ana@company.com'], ['oncall', 'On-call', 'PagerDuty: payments-primary'],
  ['chat', 'Chat channel', '#payments'], ['runbook_url', 'Runbook', 'https://wiki/runbooks/checkout'], ['repo_url', 'Repository', 'https://github.com/org/checkout'],
  ['language', 'Language', 'Go'],
];

/**
 * Service catalog (module catalog): every service seen in APM plus the ones
 * typed in, with owner, team, tier and links, graded by a production
 * readiness scorecard.
 */
export default function Catalog() {
  const { me } = useMe();
  const ro = !can(me, 'member');
  const res = useAsync(() => api.catalog(), []);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const rows = useMemo(() => filterCatalog(res.data?.services || [], q), [res.data, q]);
  const d = res.data;
  const undocumented = (d?.services || []).filter((r) => !r.documented).length;
  return (
    <Page crumbs={[['APM', '/services'], ['Service catalog']]} actions={!ro && <button className="btn primary" onClick={() => setEditing({ service: '', tags: [] })}>Add service</button>}>
      <PageHeader title="Service catalog"
        subtitle="Who owns each service, how critical it is and where its runbook, code and on-call live. Services sending traces show up by themselves; the scorecard grades how ready each one is for production." />
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Kpi icon={Books} label="Services" value={d ? String(d.services.length) : '—'} loading={!d} />
        <Kpi label="Average score" value={d ? `${d.average_score}%` : '—'} loading={!d} />
        <Kpi label="Without an owner on record" value={d ? String(undocumented) : '—'} loading={!d} />
      </div>
      {editing && <EntryEditor key={editing.service || "new"} initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); res.reload(); }} />}
      <div className="input-icon" style={{ marginBottom: 12, maxWidth: 520 }}>
        <Search /><input className="input" placeholder="Search by service, team, owner, tier or tag" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorText error={res.error} />
      <Card tight>
        {res.loading && !d ? <Loading rows={5} /> : rows.length === 0 ? (
          <Empty icon={Books} title={d?.services.length ? 'No service matches the search' : 'No services yet'}>Send traces or add a service by hand.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Service</th><th>Team</th><th>Tier</th><th>Links</th><th>Score</th><th className="last" /></tr></thead>
              <tbody>{rows.map(({ entry: e, score, checks, seen }) => (
                <tr key={e.service}>
                  <td className="first" style={{ maxWidth: 360 }}>
                    <ModuleLink className="strong" to={`/services/${encodeURIComponent(e.service)}`}>{e.service}</ModuleLink>
                    {!seen && <span className="badge" style={{ marginLeft: 6 }} title="No traces in the last 24 hours">no traces</span>}
                    {e.description && <div className="muted small ellipsis">{e.description}</div>}
                    {e.tags.length > 0 && <div className="row" style={{ gap: 4, marginTop: 4 }}>{e.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>}
                  </td>
                  <td>{e.team || <span className="subtle">unowned</span>}{e.owner && <div className="subtle small">{e.owner}</div>}</td>
                  <td>{e.tier ? <span className={`badge ${e.tier === 'tier1' ? 'error' : e.tier === 'tier2' ? 'warn' : 'info'}`}>{e.tier}</span> : <span className="subtle">none</span>}</td>
                  <td className="small">
                    {e.runbook_url && <a href={e.runbook_url} target="_blank" rel="noreferrer noopener">runbook <ExternalLink /></a>}{' '}
                    {e.repo_url && <a href={e.repo_url} target="_blank" rel="noreferrer noopener">code <ExternalLink /></a>}
                    {e.oncall && <div className="subtle">{e.oncall}</div>}
                  </td>
                  <td title={checks.map((c) => `${c.pass ? 'yes' : 'no'}: ${c.label}`).join('\n')}><span className={`badge ${scoreKind(score)}`}>{score}%</span>
                    <div className="subtle small">{checks.filter((c) => c.pass).length} of {checks.length}</div></td>
                  <td className="last right">{!ro && <button className="btn icon sm" title="Edit" onClick={() => setEditing(e)}><Pencil /></button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      {editing === null && rows.length > 0 && <Scorecard rows={rows} />}
    </Page>
  );
}

function Scorecard({ rows }) {
  const keys = rows[0].checks.map((c) => [c.key, c.label]);
  return (
    <Card title="Scorecard" hint="services passing each rule" style={{ marginTop: 16 }}>
      <ul className="scorecard">
        {keys.map(([k, l]) => {
          const n = rows.filter((r) => r.checks.find((c) => c.key === k)?.pass).length;
          return <li key={k}><span className={`badge ${scoreKind((n / rows.length) * 100)}`} style={{ minWidth: 64, justifyContent: 'center' }}>{n} / {rows.length}</span>{l}</li>;
        })}
      </ul>
    </Card>
  );
}

function EntryEditor({ initial, onClose, onSaved }) {
  const link = useLinkWithFilters();
  const [e, setE] = useState({ description: '', tier: '', lifecycle: '', ...initial, tags: initial.tags || [] });
  const [err, setErr] = useState(null);
  const isNew = !initial.service;
  const save = async () => {
    setErr(null);
    try { await api.saveCatalogEntry(e.service.trim(), e); onSaved(); } catch (x) { setErr(x); }
  };
  const remove = async () => {
    if (!window.confirm(`Remove what the catalog knows about ${e.service}? Its telemetry stays.`)) return;
    try { await api.deleteCatalogEntry(e.service); onSaved(); } catch (x) { setErr(x); }
  };
  return (
    <Card title={isNew ? 'Add a service' : `Edit ${e.service}`} style={{ marginBottom: 16 }}
      actions={<span className="row" style={{ gap: 6 }}>
        {!isNew && initial.updated_at && !initial.updated_at.startsWith('0001') && <button className="btn sm danger" onClick={remove}><Trash2 />Remove</button>}
        <button className="btn icon" title="Close" onClick={onClose}><X /></button>
      </span>}>
      <div className="grid g3">
        {isNew && <Field label="Service name"><input className="input mono" autoFocus value={e.service} onChange={(x) => setE({ ...e, service: x.target.value })} /></Field>}
        {FIELDS.map(([k, l, ph]) => <Field key={k} label={l}><input className="input" placeholder={ph} value={e[k] || ''} onChange={(x) => setE({ ...e, [k]: x.target.value })} /></Field>)}
        <Field label="Tier"><select className="input" value={e.tier} onChange={(x) => setE({ ...e, tier: x.target.value })}>
          <option value="">None</option><option value="tier1">Tier 1 (critical)</option><option value="tier2">Tier 2</option><option value="tier3">Tier 3</option></select></Field>
        <Field label="Lifecycle"><select className="input" value={e.lifecycle} onChange={(x) => setE({ ...e, lifecycle: x.target.value })}>
          <option value="">None</option><option value="experimental">Experimental</option><option value="production">Production</option><option value="deprecated">Deprecated</option></select></Field>
        <Field label="Tags" hint="Separated by commas"><input className="input" defaultValue={e.tags.join(', ')} onChange={(x) => setE({ ...e, tags: x.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} /></Field>
      </div>
      <Field label="Description"><textarea className="input" rows={2} maxLength={2000} value={e.description} onChange={(x) => setE({ ...e, description: x.target.value })} /></Field>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={!e.service?.trim()} onClick={save}><Save />Save</button>
        {!isNew && <ModuleLink className="btn" to={link(`/services/${encodeURIComponent(e.service)}`)}><Check />Open service</ModuleLink>}
      </div>
      <ErrorText error={err} />
    </Card>
  );
}
