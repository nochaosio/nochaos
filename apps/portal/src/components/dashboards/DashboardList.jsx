import './dashboards.css';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api.js';
import { ago } from '../../format.js';
import { filterBoards } from '../../lib/boards.js';
import { useLinkWithFilters, useMe } from '../../lib/context.jsx';
import { useAsync } from '../../lib/hooks.js';
import { can } from '../../lib/roles.js';
import { ChevronRight, LayoutDashboard, Plus, RefreshCw, Search, Star, Templates, Upload } from '../icons.jsx';
import { Page } from '../Shell.jsx';
import { Empty, ErrorText, Loading, ModuleLink, PageHeader, useModuleOn } from '../ui.jsx';
import { isStarred, toggleStar } from './stars.js';

const SORTS = [['updated', 'Recently updated'], ['name', 'Name'], ['panels', 'Most panels']];
const SRC = { metrics: 'metrics', logs: 'logs', events: 'events', spans: 'spans' };


/**
 * The dashboards of the account: favorites first, search, tag filter,
 * sort, cards with a mini map (or a list), and the Grafana boards below.
 */
export default function DashboardList() {
  const { me } = useMe();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  const ro = !can(me, 'member');
  const templatesOn = useModuleOn('templates');
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [sort, setSort] = useState(() => { try { return localStorage.getItem('oop.dashboards.sort') || 'updated'; } catch { return 'updated'; } });
  const [stars, setStars] = useState({});
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const native = useAsync(() => api.dashboards(), []);
  const grafana = useAsync(() => api.grafanaDashboards().catch(() => []), []);
  const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

  const list = native.data || [];
  const starOf = (d) => stars[d.id] ?? isStarred(d);
  const tags = useMemo(() => [...new Set(list.flatMap((d) => d.tags || []))].sort(), [list]);
  const boards = useMemo(() => {
    const out = filterBoards(list, q).filter((d) => !tag || (d.tags || []).includes(tag));
    const by = {
      updated: (a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0),
      name: (a, b) => a.title.localeCompare(b.title),
      panels: (a, b) => (b.panels || 0) - (a.panels || 0),
    }[sort];
    return out.sort((a, b) => (starOf(b) ? 1 : 0) - (starOf(a) ? 1 : 0) || by(a, b));
  }, [list, q, tag, sort, stars]); // eslint-disable-line react-hooks/exhaustive-deps
  const graf = useMemo(() => filterBoards((grafana.data || []).map((d) => ({ ...d, sources: ['grafana'] })), q), [grafana.data, q]);

  const create = async () => {
    setBusy(true);
    setErr(null);
    const taken = new Set(list.map((d) => d.title.toLowerCase()));
    let title = 'New dashboard';
    for (let i = 2; taken.has(title.toLowerCase()); i += 1) title = `New dashboard ${i}`;
    try {
      const d = await api.createDashboard({ title, panels: [] });
      navigate(link(`/dashboards/${d.id}?edit=1`));
    } catch (x) { setErr(x); setBusy(false); }
  };
  const importFile = async (file) => {
    setErr(null);
    try {
      const d = await api.importDashboard(JSON.parse(await file.text()));
      navigate(link(`/dashboards/${d.id}`));
    } catch (x) { setErr(x instanceof SyntaxError ? new Error('This file is not JSON') : x); }
  };
  const star = (d) => async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const on = !starOf(d);
    setStars((s) => ({ ...s, [d.id]: on }));
    await toggleStar(d.id, on).catch((x) => { setStars((s) => ({ ...s, [d.id]: !on })); setErr(x); });
  };

  return (
    <Page crumbs={[['Dashboards']]} actions={<>
      <button className="btn icon" title="Refresh" onClick={() => { native.reload(); grafana.reload(); }}><RefreshCw /></button>
      {templatesOn && !ro && <>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; }} />
        <button className="btn" title="Import a dashboard exported as JSON" onClick={() => fileRef.current?.click()}><Upload />Import</button>
        <ModuleLink className="btn" to={link('/dashboard-templates')}><Templates />Templates</ModuleLink>
      </>}
      {!ro && <button className="btn primary" disabled={busy} onClick={create}><Plus />New dashboard</button>}
    </>}>
      <PageHeader title="Dashboards"
        subtitle="Panels over your metrics (PromQL), logs, spans and business events (a simple query language: count() FROM logs WHERE level = 'error' BY service TIMESERIES), on a grid you arrange by dragging. Star the ones you open most: they stay on top." />
      <ErrorText error={native.error || err} />
      <div className="dl-bar">
        <div className="input-icon dl-search">
          <Search />
          <input className="input" placeholder="Search by name, tag or source" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search dashboards" />
        </div>
        <select className="input dl-sort" value={sort} aria-label="Sort" onChange={(e) => { setSort(e.target.value); remember('oop.dashboards.sort', e.target.value); }}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {tags.length > 0 && (
        <div className="dl-tags" role="group" aria-label="Filter by tag">
          <button type="button" className={`chip${!tag ? ' on' : ''}`} onClick={() => setTag('')}>All</button>
          {tags.map((t) => <button key={t} type="button" className={`chip${tag === t ? ' on' : ''}`} onClick={() => setTag(tag === t ? '' : t)}>{t}</button>)}
        </div>
      )}
      {native.loading && !native.data ? <Loading rows={4} /> : list.length === 0 ? (
        <Empty icon={LayoutDashboard} title="No dashboards yet"
          action={!ro && <span className="row" style={{ gap: 8 }}><button className="btn primary" onClick={create}><Plus />Create a dashboard</button>{templatesOn && <ModuleLink className="btn" to={link('/dashboard-templates')}><Templates />Start from a template</ModuleLink>}</span>} />
      ) : boards.length === 0 ? <Empty icon={Search} title="No dashboard matches" /> : (
        <div className="table-wrap card">
          <table className="table">
            <thead><tr><th className="first" style={{ width: 36 }} /><th>Dashboard</th><th>Tags</th><th className="right">Panels</th><th>Created by</th><th className="right last">Updated</th></tr></thead>
            <tbody>
              {boards.map((d) => (
                <tr key={d.id} className="clickable" onClick={() => navigate(link(`/dashboards/${d.id}`))}>
                  <td className="first"><button type="button" className={`dl-star${starOf(d) ? ' on' : ''}`} aria-pressed={starOf(d)} title="Favorite" onClick={star(d)}><Star /></button></td>
                  <td style={{ maxWidth: 420 }}><Link className="strong" to={link(`/dashboards/${d.id}`)}>{d.title}</Link>{d.description && <div className="muted small ellipsis">{d.description}</div>}</td>
                  <td><span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{(d.tags || []).map((t) => <span key={t} className="tag">{t}</span>)}</span></td>
                  <td className="right num">{d.panels}</td>
                  <td className="subtle small">{d.created_by}</td>
                  <td className="right last subtle small">{d.updated_at ? ago(d.updated_at) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(grafana.data || []).length > 0 && (
        <section className="dl-grafana">
          <h2 className="dl-h2">Grafana dashboards</h2>
          {graf.length === 0 ? <Empty icon={Search} title="No Grafana dashboard matches" /> : (
            <ul className="mx-list card">
              {graf.map((d) => (
                <li key={d.uid}>
                  <Link to={link(`/dashboards?d=${encodeURIComponent(d.uid)}`)}>
                    <span className="grow"><span className="strong">{d.title}</span>
                      {d.tags?.length > 0 && <span className="row" style={{ gap: 4, marginTop: 4 }}>{d.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span>}
                    </span>
                    <ChevronRight />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Page>
  );
}
