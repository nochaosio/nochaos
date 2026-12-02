import { Note, Plus, Save, Siren, Trash2, X } from '../components/icons.jsx';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Field, Kpi, Loading, ModuleLink, PageHeader, Segmented, rowAction } from '../components/ui.jsx';
import { useLinkWithFilters, useMe } from '../lib/context.jsx';
import { duration, incidentDuration, incidentKind, INCIDENT_STATUSES, SEVERITIES } from '../lib/gaps.js';
import { ago } from '../format.js';
import { useAsync } from '../lib/hooks.js';
import { can } from '../lib/roles.js';

const label = (list, v) => list.find(([k]) => k === v)?.[1] || v;

/**
 * Incidents (module incidents): declare one, run it through investigating,
 * identified, monitoring and resolved, with a commander, the services and
 * alerts involved, and a timeline of everything that happened.
 */
export default function Incidents() {
  const { me } = useMe();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const [status, setStatus] = useState('open');
  const [creating, setCreating] = useState(false);
  const res = useAsync(() => api.incidents(status), [status]);
  const d = res.data;
  return (
    <Page crumbs={[['Incidents']]} actions={!ro && <button className="btn primary" onClick={() => setCreating(true)}><Plus />Declare incident</button>}>
      <PageHeader title="Incidents"
        subtitle="Declare an incident when something is broken for users: give it a severity and a commander, link the alerts and services involved, and write what happens in its timeline until it is resolved." />
      {creating && <NewIncident onClose={() => setCreating(false)} onCreated={(i) => navigate(link(`/incidents/${i.id}`))} />}
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Kpi icon={Siren} label="Open" value={d ? String(d.open) : '—'} loading={!d} />
        <Kpi label="Resolved in 30 days" value={d ? String(d.resolved_30d) : '—'} loading={!d} />
        <Kpi label="Mean time to resolve (30 days)" value={d ? duration(d.mttr_seconds_30d) : '—'} loading={!d} />
      </div>
      <div style={{ marginBottom: 12 }}><Segmented value={status} onChange={setStatus} options={[['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']]} /></div>
      <ErrorText error={res.error} />
      <Card tight>
        {res.loading && !d ? <Loading rows={4} /> : d.incidents.length === 0 ? (
          <Empty icon={Siren} title={status === 'open' ? 'No open incidents' : 'No incidents'} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Incident</th><th>Severity</th><th>Status</th><th>Commander</th><th className="right">Duration</th><th className="right last">Started</th></tr></thead>
              <tbody>{d.incidents.map((i) => (
                <tr key={i.id} {...rowAction(() => navigate(link(`/incidents/${i.id}`)))}>
                  <td className="first"><Link className="strong" to={link(`/incidents/${i.id}`)}>#{i.number} {i.title}</Link>
                    {i.services.length > 0 && <div className="row" style={{ gap: 4, marginTop: 4 }}>{i.services.map((s) => <span key={s} className="tag">{s}</span>)}</div>}</td>
                  <td><span className={`badge ${incidentKind(i.severity)}`}>{i.severity.toUpperCase()}</span></td>
                  <td><span className={`badge ${incidentKind(i.status)}`}>{i.status}</span></td>
                  <td>{i.commander || <span className="subtle">none</span>}</td>
                  <td className="right num">{incidentDuration(i)}</td>
                  <td className="right last subtle small">{ago(i.started_at)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}

function NewIncident({ onClose, onCreated }) {
  const [f, setF] = useState({ title: '', severity: 'sev2', commander: '', services: '' });
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api.createIncident({ ...f, services: f.services.split(',').map((s) => s.trim()).filter(Boolean) });
      onCreated(r.incident);
    } catch (x) { setErr(x); }
  };
  return (
    <Card title="Declare an incident" style={{ marginBottom: 16 }} actions={<button className="btn icon" title="Close" onClick={onClose}><X /></button>}>
      <form onSubmit={submit}>
        <div className="grid g2 form-grid">
          <Field label="What is broken"><input className="input" autoFocus required maxLength={200} placeholder="Checkout returns 500 for card payments" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Severity"><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{SEVERITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Commander"><input className="input" maxLength={100} placeholder="Who leads it" value={f.commander} onChange={(e) => setF({ ...f, commander: e.target.value })} /></Field>
          <Field label="Services"><input className="input" placeholder="checkout, payment (comma separated)" value={f.services} onChange={(e) => setF({ ...f, services: e.target.value })} /></Field>
        </div>
        <ErrorText error={err} />
        <div className="form-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!f.title.trim()}><Siren />Declare</button>
        </div>
      </form>
    </Card>
  );
}

/** One incident: its fields, linked alerts and the timeline. */
export function IncidentDetail() {
  const { id } = useParams();
  const { me } = useMe();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const res = useAsync(() => api.incident(id), [id]);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState(null);
  const alertsRes = useAsync(() => (edit ? api.alerts().catch(() => []) : Promise.resolve(null)), [edit !== null]);
  if (res.loading && !res.data) return <Page crumbs={[['Incidents', '/incidents'], ['…']]}><Loading rows={6} /></Page>;
  if (res.error) return <Page crumbs={[['Incidents', '/incidents'], ['Not found']]}><ErrorText error={res.error} /></Page>;
  const { incident: inc, timeline, alerts } = res.data;
  const patch = async (body) => {
    setErr(null);
    try { await api.updateIncident(id, body); res.reload(); } catch (x) { setErr(x); }
  };
  const addNote = async (e) => {
    e.preventDefault();
    setErr(null);
    try { await api.incidentNote(id, note); setNote(''); res.reload(); } catch (x) { setErr(x); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete incident #${inc.number} and its timeline?`)) return;
    try { await api.deleteIncident(id); navigate(link('/incidents')); } catch (x) { setErr(x); }
  };
  const alertList = Array.isArray(alertsRes.data) ? alertsRes.data : alertsRes.data?.rules || [];
  return (
    <Page crumbs={[['Incidents', '/incidents'], [`#${inc.number}`]]} actions={!ro && <>
      {edit === null && <button className="btn" onClick={() => setEdit({ title: inc.title, commander: inc.commander, summary: inc.summary, services: inc.services.join(', '), alert_ids: inc.alert_ids })}>Edit</button>}
      <button className="btn icon danger" title="Delete incident" onClick={remove}><Trash2 /></button>
    </>}>
      <PageHeader title={`#${inc.number} ${inc.title}`} meta={`Started ${ago(inc.started_at)} by ${inc.created_by || 'someone'}, ${inc.status === 'resolved' ? `lasted ${incidentDuration(inc)}` : `open for ${incidentDuration(inc)}`}`}
        badge={<span className={`badge ${incidentKind(inc.severity)}`}>{inc.severity.toUpperCase()}</span>} />
      <ErrorText error={err} />
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <Segmented value={inc.status} onChange={(status) => !ro && patch({ status })} options={INCIDENT_STATUSES} disabled={() => ro} />
        <select className="input" style={{ width: 'auto' }} disabled={ro} value={inc.severity} onChange={(e) => patch({ severity: e.target.value })}>
          {SEVERITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {edit !== null && (
        <Card title="Edit incident" style={{ marginBottom: 16 }} actions={<button className="btn icon" title="Close" onClick={() => setEdit(null)}><X /></button>}>
          <div className="grid g2">
            <Field label="Title"><input className="input" maxLength={200} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
            <Field label="Commander"><input className="input" maxLength={100} value={edit.commander} onChange={(e) => setEdit({ ...edit, commander: e.target.value })} /></Field>
            <Field label="Services" hint="Separated by commas"><input className="input" value={edit.services} onChange={(e) => setEdit({ ...edit, services: e.target.value })} /></Field>
            <Field label="Linked alerts">
              <select className="input" multiple size={4} value={edit.alert_ids} onChange={(e) => setEdit({ ...edit, alert_ids: [...e.target.selectedOptions].map((o) => o.value) })}>
                {alertList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Summary" hint="Impact, cause and fix, once known"><textarea className="input" rows={4} maxLength={5000} value={edit.summary} onChange={(e) => setEdit({ ...edit, summary: e.target.value })} /></Field>
          <button className="btn primary" onClick={async () => { await patch({ ...edit, services: edit.services.split(',').map((s) => s.trim()).filter(Boolean) }); setEdit(null); }}><Save />Save</button>
        </Card>
      )}
      <div className="grid g2">
        <Card title="Timeline">
          <ul className="timeline">
            {timeline.map((e, i) => (
              <li key={i}>
                <span className="subtle small">{new Date(e.at).toLocaleString()}<br />{e.author}</span>
                <span className={e.kind === 'note' ? '' : 'subtle'} style={{ whiteSpace: 'pre-wrap' }}>{e.body}</span>
              </li>
            ))}
          </ul>
          {!ro && (
            <form onSubmit={addNote} className="row" style={{ gap: 8, marginTop: 12 }}>
              <input className="input grow" maxLength={5000} placeholder="What did you find or do?" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="btn" disabled={!note.trim()}><Note />Add note</button>
            </form>
          )}
        </Card>
        <div>
          <Card title="Details" style={{ marginBottom: 16 }}>
            <dl className="kv">
              <dt>Commander</dt><dd>{inc.commander || <span className="subtle">none</span>}</dd>
              <dt>Services</dt><dd>{inc.services.length ? inc.services.map((s) => <ModuleLink key={s} className="tag" to={link(`/services/${encodeURIComponent(s)}`)} style={{ marginRight: 4 }}>{s}</ModuleLink>) : <span className="subtle">none</span>}</dd>
              <dt>Resolved</dt><dd>{inc.resolved_at ? new Date(inc.resolved_at).toLocaleString() : <span className="subtle">not yet</span>}</dd>
            </dl>
            {inc.summary && <p style={{ whiteSpace: 'pre-wrap' }}>{inc.summary}</p>}
          </Card>
          <Card title="Linked alerts" tight>
            {alerts.length === 0 ? <div className="subtle small" style={{ padding: 12 }}>No alert linked. Edit the incident to link the alerts that fired.</div> : (
              <ul className="mx-list">{alerts.map((a) => (
                <li key={a.id}><ModuleLink to={link(`/alerts/${a.id}`)}><span className="grow">{a.name}</span><span className={`badge ${a.state === 'firing' ? 'error' : a.state === 'ok' ? 'ok' : 'warn'}`}>{a.state}</span></ModuleLink></li>
              ))}</ul>
            )}
          </Card>
        </div>
      </div>
    </Page>
  );
}
