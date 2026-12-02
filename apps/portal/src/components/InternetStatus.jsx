import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { usePoll } from '../lib/hooks.js';
import { ExternalLink, Globe, Search, X } from './icons.jsx';
import { ago } from '../format.js';
import { CATEGORY_ORDER, historyBars, STATUS_LABEL, statusCounts, worstOf } from '../lib/netstatus.js';

/**
 * Internet status: the official status of the services most teams depend
 * on (AWS, Cloudflare, GitHub, OpenAI...), read by the API every 2 minutes
 * (internal/netstatus). A globe in the top bar, grey when every service is
 * operational, amber or red when one is not; a click opens a navigation
 * modal: categories on the left, services with their incidents and a day of
 * history on the right.
 */
export default function InternetStatus() {
  const [open, setOpen] = useState(false);
  const now = usePoll(() => api.internetStatus(false).catch(() => null), 60000, []);
  const d = now.data;
  const worst = d ? worstOf(d.providers) : null;
  const bad = d ? d.providers.filter((p) => p.status !== 'operational' && p.status !== 'unknown').length : 0;
  const tone = !d ? 'quiet' : worst === 'major_outage' || worst === 'partial_outage' ? 'down' : worst === 'degraded' ? 'warn' : 'quiet';
  return (
    <>
      <button type="button" className={`wb-item wb-world ${tone}`} onClick={() => setOpen(true)}
        aria-label={bad ? `Internet status: ${bad} services with problems` : 'Internet status: every service operational'}
        title={bad ? `${bad} internet services with problems` : 'Internet status: every service operational'}>
        <Globe />{bad > 0 && <span className="num">{bad}</span>}
      </button>
      {open && <InternetModal onClose={() => setOpen(false)} />}
    </>
  );
}

function InternetModal({ onClose }) {
  const res = usePoll(() => api.internetStatus(true), 60000, []);
  const [cat, setCat] = useState('problems');
  const [q, setQ] = useState('');
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const d = res.data;
  const providers = d?.providers || [];
  const cats = useMemo(() => {
    const seen = [...new Set(providers.map((p) => p.category))];
    return seen.sort((a, b) => CATEGORY_ORDER.indexOf(a) - CATEGORY_ORDER.indexOf(b));
  }, [providers]);
  const problems = providers.filter((p) => p.status !== 'operational');
  const shown = providers
    .filter((p) => (cat === 'all' ? true : cat === 'problems' ? p.status !== 'operational' : p.category === cat))
    .filter((p) => !q || `${p.name} ${p.category} ${p.summary}`.toLowerCase().includes(q.toLowerCase()));
  const counts = statusCounts(providers);
  return createPortal(
    <div className="palette-backdrop" onClick={onClose} role="presentation">
      <div className="card ns-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Internet status">
        <header className="ns-head">
          <div>
            <h2><Globe size={18} />Internet status</h2>
            <span className="subtle small">
              {d ? <>{counts.operational} of {providers.length} operational{counts.problems ? `, ${counts.problems} with problems` : ''}. Official status pages, checked {d.checked_at ? ago(d.checked_at) : 'now'}, every {Math.round((d.every_seconds || 120) / 60)} min.</> : 'Loading'}
            </span>
          </div>
          <div className="input-icon ns-search"><Search /><input className="input" autoFocus placeholder="Find a service" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close"><X /></button>
        </header>
        <div className="ns-body">
          <nav className="ns-nav" aria-label="Categories">
            {[['problems', 'With problems', problems.length], ['all', 'All services', providers.length], ...cats.map((c) => [c, c, providers.filter((p) => p.category === c).length])].map(([id, label, n]) => {
              const w = id === 'problems' ? worstOf(problems) : id === 'all' ? worstOf(providers) : worstOf(providers.filter((p) => p.category === id));
              return (
                <button key={id} type="button" className={cat === id ? 'on' : ''} onClick={() => setCat(id)} aria-current={cat === id ? 'true' : undefined}>
                  <i className={`ns-dot ${w}`} /><span className="grow">{label}</span><span className="num subtle">{n}</span>
                </button>
              );
            })}
          </nav>
          <div className="ns-list">
            {!d ? <div className="skeleton" style={{ height: 200 }} /> : shown.length === 0 ? (
              <div className="ns-empty">{cat === 'problems' && !q ? 'Every watched service is operational.' : 'No service matches.'}</div>
            ) : shown.map((p) => (
              <article key={p.id} className={`ns-item s-${p.status}`}>
                <div className="ns-row">
                  <i className={`ns-dot ${p.status}`} />
                  <div className="ns-main">
                    <b>{p.name}</b>
                    <span className="subtle small">{p.category}</span>
                  </div>
                  <span className={`ns-state ${p.status}`}>{STATUS_LABEL[p.status] || p.status}</span>
                  <a className="btn sm ghost" href={p.page} target="_blank" rel="noreferrer noopener" title="Official status page">Status page<ExternalLink size={13} /></a>
                </div>
                <div className="ns-summary small">{p.summary}{p.error && <span className="subtle"> ({p.error})</span>}</div>
                {p.incidents?.length > 0 && (
                  <ul className="ns-incidents">
                    {p.incidents.slice(0, 4).map((i, k) => (
                      <li key={k}>
                        <span className={`ns-impact ${i.impact}`}>{i.impact || 'incident'}</span>
                        {i.url ? <a href={i.url} target="_blank" rel="noreferrer noopener">{i.title}</a> : <span>{i.title}</span>}
                        {i.started && !i.started.startsWith('0001') && <span className="subtle"> since {ago(i.started)}</span>}
                      </li>
                    ))}
                    {p.incidents.length > 4 && <li className="subtle">and {p.incidents.length - 4} more on the status page</li>}
                  </ul>
                )}
                <div className="ns-history" role="img" aria-label={`${p.name}: last 24 hours`}>
                  {historyBars(p.history, 48).map((b, k) => <i key={k} className={`ns-bar ${b.status || 'none'}`} title={b.status ? `${new Date(b.from).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: ${STATUS_LABEL[b.status]}` : 'not checked'} />)}
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
