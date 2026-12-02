import { ArrowDown, ArrowUp, Notebook, Pencil, Plus, Save, Search, Trash2, X } from '../components/icons.jsx';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Field, Loading, PageHeader, Segmented, rowAction, useModuleOn } from '../components/ui.jsx';
import { RANGES, useFilters, useLinkWithFilters, useMe } from '../lib/context.jsx';
import { ago } from '../format.js';
import { SOURCES, UNITS, vizFor } from '../lib/boards.js';
import { move, newCell } from '../lib/gaps.js';
import Markdown from '../components/Markdown.jsx';
import { useAsync } from '../lib/hooks.js';
import { can } from '../lib/roles.js';
import { PanelView } from './Dashboards.jsx';

/** Notebooks (module notebooks): investigations as text between live queries. */
export default function Notebooks() {
  const { me } = useMe();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const [q, setQ] = useState('');
  const res = useAsync(() => api.notebooks(q), [q]);
  const [err, setErr] = useState(null);
  const create = async () => {
    setErr(null);
    try {
      const n = await api.createNotebook({ title: `Investigation ${new Date().toLocaleDateString()}`, range: '1h',
        cells: [{ kind: 'markdown', text: '## What we see\nDescribe the symptom, then add queries below.' }, newCell('query', 'logs')] });
      navigate(link(`/notebooks/${n.id}?edit=1`));
    } catch (x) { setErr(x); }
  };
  return (
    <Page crumbs={[['Dashboards', '/dashboards'], ['Notebooks']]} actions={!ro && <button className="btn primary" onClick={create}><Plus />New notebook</button>}>
      <PageHeader title="Notebooks"
        subtitle="Write an investigation as it happens: notes in markdown between live queries over metrics, logs and events, all over the notebook's own time range. Good for postmortems and runbooks." />
      <ErrorText error={err} />
      <div className="input-icon" style={{ marginBottom: 12, maxWidth: 520 }}>
        <Search /><input className="input" placeholder="Search notebooks by title or text" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorText error={res.error} />
      <Card tight>
        {res.loading && !res.data ? <Loading rows={4} /> : (res.data || []).length === 0 ? (
          <Empty icon={Notebook} title={q ? 'No notebook matches the search' : 'No notebooks yet'} action={!ro && !q && <button className="btn primary" onClick={create}><Plus />Start one</button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th className="first">Notebook</th><th className="right">Cells</th><th className="right">Queries</th><th>Range</th><th className="right last">Updated</th></tr></thead>
              <tbody>{res.data.map((n) => (
                <tr key={n.id} {...rowAction(() => navigate(link(`/notebooks/${n.id}`)))}>
                  <td className="first"><Link className="strong" to={link(`/notebooks/${n.id}`)}>{n.title}</Link><div className="subtle small">by {n.created_by}</div></td>
                  <td className="right num">{n.cells}</td>
                  <td className="right num">{n.queries}</td>
                  <td><span className="tag">{n.range}</span></td>
                  <td className="right last subtle small">{ago(n.updated_at)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}

/** One notebook, read or edited in place. */
export function NotebookView() {
  const { id } = useParams();
  const { me } = useMe();
  const { env } = useFilters();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const analyticsOn = useModuleOn('analytics');
  const res = useAsync(() => api.notebook(id), [id]);
  const [draft, setDraft] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const startEdit = new URLSearchParams(window.location.search).get('edit') === '1';
  if (res.data && startEdit && draft === null && !ro) {
    setDraft(structuredClone(res.data));
    window.history.replaceState(null, '', window.location.pathname);
  }
  if (res.loading && !res.data) return <Page crumbs={[['Notebooks', '/notebooks'], ['…']]}><Loading rows={6} /></Page>;
  if (res.error) return <Page crumbs={[['Notebooks', '/notebooks'], ['Not found']]}><ErrorText error={res.error} /></Page>;
  const nb = draft || res.data;
  const edit = draft !== null;
  const setCells = (cells) => setDraft({ ...draft, cells });
  const setCell = (i, patch) => setCells(draft.cells.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try { await api.updateNotebook(id, draft); setDraft(null); res.reload(); } catch (x) { setErr(x); }
    setBusy(false);
  };
  const remove = async () => {
    if (!window.confirm(`Delete notebook "${nb.title}"?`)) return;
    try { await api.deleteNotebook(id); navigate(link('/notebooks')); } catch (x) { setErr(x); }
  };
  const insert = (i, cell) => setCells([...draft.cells.slice(0, i + 1), cell, ...draft.cells.slice(i + 1)]);
  const rangeOpts = RANGES.filter((r) => ['15m', '1h', '6h', '24h', '3d', '7d', '15d', '30d'].includes(r.id)).map((r) => [r.id, r.label]);
  return (
    <Page crumbs={[['Notebooks', '/notebooks'], [nb.title]]} actions={<>
      <EnvPicker />
      {edit ? (
        <select className="input" style={{ width: 'auto' }} value={draft.range} onChange={(e) => setDraft({ ...draft, range: e.target.value })}>
          {rangeOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      ) : <span className="tag" title="The notebook's time range">{nb.range}</span>}
      {!edit && <button className="btn" onClick={() => setTick((n) => n + 1)}>Run all</button>}
      {!edit && !ro && <button className="btn" onClick={() => setDraft(structuredClone(res.data))}><Pencil />Edit</button>}
      {edit && <>
        <button className="btn" onClick={() => setDraft(null)}><X />Cancel</button>
        <button className="btn primary" disabled={busy || !draft.title.trim()} onClick={save}><Save />Save</button>
      </>}
    </>}>
      {edit ? (
        <Card style={{ marginBottom: 12 }} actions={<button className="btn sm danger" onClick={remove}><Trash2 />Delete notebook</button>}>
          <Field label="Title"><input className="input" maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
        </Card>
      ) : <PageHeader title={nb.title} meta={`By ${nb.created_by}, updated ${ago(nb.updated_at)}`} />}
      <ErrorText error={err} />
      {nb.cells.length === 0 && !edit && <Empty icon={Notebook} title="This notebook is empty" />}
      {nb.cells.map((c, i) => (
        <div key={c.id} className="nb-cell">
          {edit && (
            <div className="nb-tools">
              <button className="btn icon sm" title="Move up" disabled={i === 0} onClick={() => setCells(move(draft.cells, i, -1))}><ArrowUp /></button>
              <button className="btn icon sm" title="Move down" disabled={i === draft.cells.length - 1} onClick={() => setCells(move(draft.cells, i, 1))}><ArrowDown /></button>
              <button className="btn icon sm" title="Remove cell" onClick={() => setCells(draft.cells.filter((_, j) => j !== i))}><Trash2 /></button>
            </div>
          )}
          {c.kind === 'markdown' ? (
            edit ? <textarea className="input" rows={Math.max(3, c.text.split('\n').length + 1)} placeholder="Markdown: # heading, - list, **bold**, `code`, [link](https://...)"
              value={c.text} onChange={(e) => setCell(i, { text: e.target.value })} />
              : <Markdown text={c.text} />
          ) : (
            <>
              {edit && (
                <Card style={{ marginBottom: 6 }}>
                  <div className="grid g3">
                    <Field label="Title"><input className="input" value={c.title} onChange={(e) => setCell(i, { title: e.target.value })} /></Field>
                    <Field label="Source"><Segmented value={c.source} onChange={(source) => setCell(i, { ...newCell('query', source), id: c.id, title: c.title })} options={SOURCES} /></Field>
                    <div className="grid g2">
                      <Field label="Chart"><select className="input" value={c.viz} onChange={(e) => setCell(i, { viz: e.target.value })}>{vizFor(analyticsOn).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                      <Field label="Unit"><select className="input" value={c.unit || ''} onChange={(e) => setCell(i, { unit: e.target.value })}>{UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                    </div>
                  </div>
                  <textarea className="input mono" rows={2} spellCheck={false} value={c.query} onChange={(e) => setCell(i, { query: e.target.value })} />
                </Card>
              )}
              <PanelView panel={{ ...c, title: c.title || 'Query' }} range={nb.range} env={env} tick={tick} chartHeight={200} />
            </>
          )}
          {edit && (
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <button className="btn sm" onClick={() => insert(i, newCell('markdown'))}><Plus />Text</button>
              <button className="btn sm" onClick={() => insert(i, newCell('query', 'logs'))}><Plus />Query</button>
            </div>
          )}
        </div>
      ))}
      {edit && draft.cells.length === 0 && (
        <div className="row" style={{ gap: 6 }}>
          <button className="btn" onClick={() => setCells([newCell('markdown')])}><Plus />Text</button>
          <button className="btn" onClick={() => setCells([newCell('query', 'logs')])}><Plus />Query</button>
        </div>
      )}
    </Page>
  );
}
