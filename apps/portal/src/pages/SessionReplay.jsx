import { ArrowRight, Bug, ChevronRight, Copy, ExternalLink, Flame, Gauge, Info, Maximize, PanelLeftClose, PanelLeftOpen, Play, Timer, X } from '../components/icons.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Banner, Empty, ErrorText, Loading, useModuleOn } from '../components/ui.jsx';
import { bytes, count, date } from '../format.js';
import { useLinkWithFilters, useMe } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { SPEEDS, useReplayer } from '../lib/replayer.js';
import {
  RATING_KIND, activityBuckets, adjacentMarker, clock, clusterMarkers, consoleEntries, describeEvent, duration, fmtVital, markerLabel, networkEntries, rateVital, sessionTitle, worstMarkerSeverity,
} from '../lib/rum.js';
import { can } from '../lib/roles.js';
import { Avatar } from './Sessions.jsx';

const SEV_COLOR = { error: 'var(--error)', warn: 'var(--warn)', info: 'var(--info)', neutral: 'var(--text-3)' };
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function Timeline({ duration: total, time, markers, events, startTs, complete, disabled, onSeek }) {
  const track = useRef(null);
  const [width, setWidth] = useState(0);
  const [scrub, setScrub] = useState(null);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const el = track.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // The strip refreshes a bounded number of times during the download, and exactly once it is complete.
  const bucketKey = complete ? events.length : Math.floor(events.length / 200);
  const buckets = useMemo(() => activityBuckets(events, startTs, total, Math.max(40, Math.min(240, Math.round(width / 5) || 120))), [bucketKey, startTs, total, width]); // eslint-disable-line react-hooks/exhaustive-deps
  const clusters = useMemo(() => clusterMarkers(markers, total, width), [markers, total, width]);
  const offsetAt = useCallback((clientX) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * total);
  }, [total]);
  // The playhead follows the pointer; rrweb is repositioned once, on release.
  useEffect(() => {
    if (scrub === null) return undefined;
    const move = (e) => setScrub(offsetAt(e.clientX));
    const up = (e) => { setScrub(null); onSeek(offsetAt(e.clientX)); };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    return () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
  }, [scrub !== null, offsetAt, onSeek]); // eslint-disable-line react-hooks/exhaustive-deps
  const progress = total > 0 ? Math.min(1, (scrub ?? time) / total) : 0;
  return (
    <div className="rp-timeline">
      <div className="rp-activity" aria-hidden="true" title="Event activity: flat bands are dead air">
        {buckets.map((b, i) => <i key={i} style={{ height: b.intensity === 0 ? 2 : `${Math.max(18, b.intensity * 100)}%`, opacity: b.intensity === 0 ? 0.15 : 0.35 + b.intensity * 0.65 }} />)}
      </div>
      <div ref={track} role="slider" tabIndex={disabled ? -1 : 0} aria-label="Playback position" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(time)}
        className={`rp-track ${disabled ? 'disabled' : ''}`}
        onMouseDown={(e) => !disabled && setScrub(offsetAt(e.clientX))}
        onMouseMove={(e) => !disabled && setHover({ offset: offsetAt(e.clientX) })}
        onMouseLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (disabled) return;
          const step = e.shiftKey ? 30000 : 5000;
          if (e.key === 'ArrowRight') { e.preventDefault(); onSeek(time + step); } else if (e.key === 'ArrowLeft') { e.preventDefault(); onSeek(time - step); } else if (e.key === 'Home') onSeek(0); else if (e.key === 'End') onSeek(total);
        }}>
        <div className="rp-rail"><div className="rp-played" style={{ width: `${progress * 100}%` }} /></div>
        <div className="rp-head" style={{ left: `${progress * 100}%` }} />
        {hover && <div className="rp-hover mono" style={{ left: `${(total > 0 ? hover.offset / total : 0) * 100}%` }}>{clock(hover.offset)}</div>}
      </div>
      <div className="rp-pips">
        {clusters.map((c, i) => (
          <button key={i} type="button" className="rp-pip" style={{ left: `${c.fraction * 100}%`, background: SEV_COLOR[c.severity] }} disabled={disabled} onClick={() => onSeek(c.offset)}
            title={`${clock(c.offset)}, ${c.markers.map((m) => `${markerLabel(m.type)}${m.label ? `: ${m.label}` : ''}`).slice(0, 4).join(', ')}${c.markers.length > 4 ? ` +${c.markers.length - 4}` : ''}`} aria-label={`${c.markers.length} marker(s) at ${clock(c.offset)}`} />
        ))}
      </div>
    </div>
  );
}

function Controls({ state, controls, markers, onFullscreen, onShare, shareable, inspector, onInspector }) {
  const disabled = state.phase !== 'ready';
  const goto = (dir) => { const m = adjacentMarker(markers, state.time, dir); if (m) controls.seek(m.t); };
  return (
    <div className="rp-controls">
      <button type="button" className="btn icon primary" disabled={disabled} onClick={controls.toggle} aria-label={state.playing ? 'Pause (space)' : 'Play (space)'}>{state.playing ? <span className="rp-pause" /> : <Play />}</button>
      <button type="button" className="btn sm ghost" disabled={disabled} onClick={() => controls.seekBy(-5000)} title="Back 5 s (←)">−5s</button>
      <button type="button" className="btn sm ghost" disabled={disabled} onClick={() => controls.seekBy(5000)} title="Forward 5 s (→)">+5s</button>
      <span className="mono num rp-clock">{clock(state.time)} <span className="subtle">/ {clock(state.duration)}</span></span>
      <span className="vsep" />
      <button type="button" className="btn sm ghost" disabled={disabled || markers.length === 0} onClick={() => goto('prev')} title="Previous marker (shift+←)">‹ marker</button>
      <button type="button" className="btn sm ghost" disabled={disabled || markers.length === 0} onClick={() => goto('next')} title="Next marker (shift+→)">marker ›</button>
      <span className="grow" />
      <div className="segmented" role="group" aria-label="Speed">
        {SPEEDS.map((s) => <button key={s} type="button" className={state.speed === s ? 'on' : ''} disabled={disabled} onClick={() => controls.setSpeed(s)}>{s}×</button>)}
      </div>
      <label className="row small" title="Fast-forward through idle time"><input type="checkbox" checked={state.skipInactive} disabled={disabled} onChange={(e) => controls.setSkipInactive(e.target.checked)} />skip idle</label>
      {shareable && <button type="button" className="btn sm" onClick={onShare}><ExternalLink />Share</button>}
      <button type="button" className="btn sm icon" onClick={onFullscreen} title="Fullscreen (f)"><Maximize /></button>
      <button type="button" className="btn sm icon rp-toggle" onClick={onInspector} title={inspector ? 'Hide inspector (i)' : 'Show inspector (i)'}>{inspector ? <PanelLeftOpen /> : <PanelLeftClose />}</button>
    </div>
  );
}

const TABS = [['markers', 'Markers'], ['console', 'Console'], ['network', 'Network'], ['pages', 'Pages'], ['events', 'Events'], ['info', 'Info']];

function Inspector({ session, events, eventCount, startTs, time, onSeek, publicView }) {
  const [tab, setTab] = useState('markers');
  // events grows in place while streaming: the count is what changes.
  const cons = useMemo(() => consoleEntries(events, startTs), [events, eventCount, startTs]); // eslint-disable-line react-hooks/exhaustive-deps
  const net = useMemo(() => networkEntries(events, startTs), [events, eventCount, startTs]); // eslint-disable-line react-hooks/exhaustive-deps
  const markers = session.markers || [];
  const row = (t, cls, children, key) => (
    <button key={key} type="button" className={`rp-row ${cls || ''} ${t <= time && time - t < 1500 ? 'now' : ''}`} onClick={() => onSeek(t)}><span className="mono subtle">{clock(t)}</span>{children}</button>
  );
  return (
    <aside className="rp-inspector">
      <div className="tabs rp-tabs">{TABS.filter(([id]) => !(publicView && id === 'info')).map(([id, l]) => <button key={id} type="button" className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{l}{id === 'console' && cons.length > 0 && <span className="nav-count">{cons.length}</span>}{id === 'markers' && markers.length > 0 && <span className={`nav-count ${worstMarkerSeverity(markers)}`}>{markers.length}</span>}</button>)}</div>
      <div className="rp-list">
        {tab === 'markers' && (markers.length === 0 ? <p className="muted small">No markers: no errors, rage clicks, dead clicks or slow pages in this session.</p> : markers.map((m, i) => row(m.t, `sev-${m.type}`, <><span className="badge" style={{ borderColor: SEV_COLOR[{ error: 'error', console_error: 'error', network_error: 'error', rage_click: 'warn', dead_click: 'warn', slow_page: 'warn', navigation: 'info' }[m.type] || 'neutral'] }}>{markerLabel(m.type)}</span><span className="ellipsis grow" title={m.label}>{m.label}</span></>, i)))}
        {tab === 'console' && (cons.length === 0 ? <p className="muted small">No console output was recorded.</p> : cons.map((c) => row(c.t, c.level, <><span className={`tag ${c.level === 'error' ? 'error' : ''}`} style={c.level === 'error' ? { color: 'var(--error)' } : c.level === 'warn' ? { color: 'var(--warn)' } : undefined}>{c.level}</span><span className="mono small ellipsis grow" title={c.text}>{c.text}</span></>, c.id)))}
        {tab === 'network' && (net.length === 0 ? <p className="muted small">No requests were recorded.</p> : net.map((n) => row(n.t, n.error ? 'error' : '', <><span className="tag">{n.method}</span><span className="num mono small" style={{ color: n.error ? 'var(--error)' : 'var(--ok)', minWidth: 28 }}>{n.status ?? '—'}</span><span className="mono small ellipsis grow" title={n.url}>{n.url.replace(/^https?:\/\/[^/]+/, '')}</span><span className="subtle small num">{n.duration_ms != null ? `${Math.round(n.duration_ms)} ms` : ''}</span></>, n.id)))}
        {tab === 'pages' && ((session.page_views || []).length === 0 ? <p className="muted small">No Web Vitals were reported for this session.</p> : session.page_views.map((p) => (
          <div key={p.url} className="rp-page">
            <div className="mono small ellipsis" title={p.url}>{p.url.replace(/^https?:\/\/[^/]+/, '') || '/'}</div>
            <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
              {[['LCP', p.vitals.lcp_ms], ['INP', p.vitals.inp_ms], ['CLS', p.vitals.cls], ['FCP', p.vitals.fcp_ms], ['TTFB', p.vitals.ttfb_ms]].filter(([, v]) => v != null).map(([n, v]) => <span key={n} className={`badge ${RATING_KIND[rateVital(n, v)]}`}>{n} {fmtVital(n, v)}</span>)}
              {p.load_ms != null && <span className="tag">load {fmtVital('LCP', p.load_ms)}</span>}
              {p.transfer_bytes > 0 && <span className="tag">{bytes(p.transfer_bytes)}</span>}
            </div>
          </div>
        )))}
        {tab === 'events' && events.slice(0, 2000).map((e, i) => row(e.timestamp - startTs, '', <><span className="tag">{e.type}</span><span className="small ellipsis grow">{describeEvent(e)}</span></>, i))}
        {tab === 'events' && events.length > 2000 && <p className="subtle small">Showing the first 2 000 of {count(events.length)} events.</p>}
        {tab === 'info' && (
          <dl className="kv small" style={{ padding: '8px 0' }}>
            <dt>Session</dt><dd className="mono">{session.session_id}</dd>
            <dt>Visitor</dt><dd>{sessionTitle(session)}{session.user?.id && <span className="subtle">, {session.user.id}</span>}</dd>
            <dt>Started</dt><dd>{date(session.started_at)}</dd>
            <dt>Status</dt><dd>{session.status}{session.ended_at && `, ended ${date(session.ended_at)}`}</dd>
            <dt>Environment</dt><dd className="mono">{session.environment}</dd>
            <dt>Browser</dt><dd>{session.client.browser} {session.client.browser_version}, {session.client.os} {session.client.os_version}</dd>
            <dt>Device</dt><dd style={{ textTransform: 'capitalize' }}>{session.client.device_type}, {session.client.screen.width}×{session.client.screen.height}{session.country && `, ${session.country}`}</dd>
            <dt>Locale</dt><dd>{session.client.language}, {session.client.timezone}</dd>
            <dt>SDK</dt><dd className="mono">{session.client.sdk} {session.client.sdk_version}</dd>
            <dt>Recording</dt><dd className="num">{count(session.event_count)} events, {session.chunk_count} chunks, {bytes(session.size_bytes)}{session.has_gaps && <span className="badge warn" style={{ marginLeft: 6 }}>lossy</span>}</dd>
            <dt>Entry</dt><dd className="mono ellipsis">{session.entry_url}</dd>
            <dt>Exit</dt><dd className="mono ellipsis">{session.exit_url || '—'}</dd>
            {Object.entries(session.attributes || {}).map(([k, v]) => <Link key={k} to={`/sessions?attr.${encodeURIComponent(k)}=${encodeURIComponent(v)}`} style={{ display: 'contents' }}><dt>{k}</dt><dd className="mono">{v}</dd></Link>)}
          </dl>
        )}
      </div>
    </aside>
  );
}

function ShareDialog({ sessionId, onClose }) {
  const [link, setLink] = useState(null);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState(false);
  const links = useAsync(() => api.sessionShares(sessionId), [sessionId]);
  const create = async (ttl) => {
    try { const r = await api.shareSession(sessionId, ttl); setLink(r); links.reload(); } catch (e) { setErr(e); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(link.url); setCopied(true); } catch { /* selectable */ } };
  return (
    <div className="palette-backdrop" onClick={onClose} role="presentation">
      <div className="card rp-share" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Share replay">
        <div className="card-header"><h2>Share this replay</h2><button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close"><X /></button></div>
        <div className="card-body stack-sm">
          <p className="muted small">Anyone with the link can watch the recording without signing in. The visitor's identity and attributes are stripped. Links expire.</p>
          <ErrorText error={err} />
          <div className="row">{[['24h', '1 day'], ['168h', '7 days'], ['720h', '30 days']].map(([ttl, l]) => <button key={ttl} type="button" className="btn sm" onClick={() => create(ttl)}>Create {l} link</button>)}</div>
          {link && <div className="row"><input className="input mono small grow" readOnly value={link.url} onFocus={(e) => e.target.select()} /><button type="button" className="btn sm" onClick={copy}><Copy />{copied ? 'Copied' : 'Copy'}</button></div>}
          {(links.data || []).filter((l) => !l.revoked_at).length > 0 && (
            <table className="table small"><tbody>
              {links.data.filter((l) => !l.revoked_at).map((l) => <tr key={l.id}><td className="first muted">expires {date(l.expires_at)}</td><td className="last right"><button type="button" className="btn sm ghost danger" onClick={async () => { await api.revokeShare(sessionId, l.id); links.reload(); }}>Revoke</button></td></tr>)}
            </tbody></table>
          )}
        </div>
      </div>
    </div>
  );
}

/** The player. In public mode (a share link) it reads the public endpoints and shows no identity. */
export function Replay({ session, eventsUrl, publicView = false }) {
  const { me } = useMe() || {};
  const [params] = useSearchParams();
  const host = useRef(null);
  const stage = useRef(null);
  const { state, events, startTs, controls } = useReplayer(session, session?.replay ? eventsUrl : null, host);
  const [inspector, setInspector] = useState(true);
  const [share, setShare] = useState(false);
  const markers = session?.markers || [];
  const t0 = startTs || (session ? Date.parse(session.started_at) : 0);
  const seeked = useRef(false);
  useEffect(() => {
    if (seeked.current || state.phase !== 'ready') return;
    const t = Number(params.get('t'));
    if (Number.isFinite(t) && t > 0) controls.seek(t);
    seeked.current = true;
  }, [state.phase, params, controls]);
  const fullscreen = useCallback(() => { if (document.fullscreenElement) document.exitFullscreen(); else stage.current?.requestFullscreen?.().catch(() => {}); }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(document.activeElement)) return;
      const goto = (dir) => { const m = adjacentMarker(markers, state.time, dir); if (m) controls.seek(m.t); };
      if (e.key === ' ') { e.preventDefault(); controls.toggle(); } else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? goto('prev') : controls.seekBy(-5000); } else if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? goto('next') : controls.seekBy(5000); } else if (e.key === 'f') fullscreen(); else if (e.key === 'i') setInspector((v) => !v); else if (/^[1-5]$/.test(e.key)) controls.setSpeed(SPEEDS[Number(e.key) - 1]);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [controls, markers, state.time, fullscreen]);

  if (!session) return <Loading rows={6} />;
  return (
    <div className="rp">
      {session.has_gaps && <Banner kind="warn">Lossy replay: some batches never reached the platform (the page was closed mid-flush or the network dropped). Playback skips the missing spans.</Banner>}
      {!session.replay && (session.replay_off
        ? <Banner kind="info">Session replay is not turned on for this account: the signals, pages and Web Vitals of this session are here, the recording is not.</Banner>
        : <Banner kind="info">This session has no recording: it was captured before session replay was turned on, or by an SDK that sends signals only. Its signals, pages and Web Vitals are here; new sessions from the browser SDK are recorded.</Banner>)}
      <div className="rp-body">
        <div ref={stage} className="rp-stage">
          <div className="rp-canvas">
            <div ref={host} className="rr-host" />
            {session.replay && state.phase === 'buffering' && <div className="rp-overlay"><span className="spinner" /><p className="muted">Buffering the first snapshot…</p><p className="mono subtle small">{count(state.eventCount)} events received</p></div>}
            {session.replay && state.phase === 'error' && <div className="rp-overlay"><Empty icon={Play} title="This replay cannot be played">{state.error}</Empty></div>}
            {!session.replay && <div className="rp-overlay"><Empty icon={Gauge} title="No recording" /></div>}
          </div>
          <Timeline duration={state.duration} time={state.time} markers={markers} events={events} startTs={t0} complete={state.complete} disabled={state.phase !== 'ready'} onSeek={controls.seek} />
          <Controls state={state} controls={controls} markers={markers} onFullscreen={fullscreen} onShare={() => setShare(true)} shareable={!publicView && session.replay && can(me, 'member')} inspector={inspector} onInspector={() => setInspector((v) => !v)} />
        </div>
        {inspector && <Inspector session={session} events={events} eventCount={state.eventCount} startTs={t0} time={state.time} onSeek={controls.seek} publicView={publicView} />}
      </div>
      {share && <ShareDialog sessionId={session.session_id} onClose={() => setShare(false)} />}
    </div>
  );
}

export function SessionHeader({ session, backTo }) {
  return (
    <div className="rp-header">
      {backTo && <Link className="btn sm ghost" to={backTo}><ChevronRight style={{ transform: 'rotate(180deg)' }} />Sessions</Link>}
      <Avatar s={session} size={30} />
      <div className="stack-sm" style={{ gap: 0, minWidth: 0 }}>
        <span className="strong ellipsis">{sessionTitle(session)}</span>
        <span className="subtle small">{date(session.started_at)}, {duration(session.duration_ms)}, {session.client.browser} on {session.client.os}, <span style={{ textTransform: 'capitalize' }}>{session.client.device_type}</span></span>
      </div>
      <span className="grow" />
      <span className={`badge ${session.status === 'active' ? 'ok' : ''}`}>{session.status === 'active' ? 'live' : session.status}</span>
      {session.counters.errors > 0 && <span className="badge error"><Bug />{session.counters.errors} errors</span>}
      {session.counters.rage_clicks > 0 && <span className="badge warn"><Flame />{session.counters.rage_clicks} rage</span>}
      {session.counters.dead_clicks > 0 && <span className="badge warn">{session.counters.dead_clicks} dead clicks</span>}
      {session.vitals?.lcp_ms != null && <span className={`badge ${RATING_KIND[rateVital('LCP', session.vitals.lcp_ms)]}`}><Timer />LCP {fmtVital('LCP', session.vitals.lcp_ms)}</span>}
      {session.counters.navigations > 0 && <span className="tag"><ArrowRight size={12} />{session.counters.navigations} pages</span>}
    </div>
  );
}

export default function SessionReplay() {
  const { id } = useParams();
  const link = useLinkWithFilters();
  const { data: raw, error, loading } = useAsync(() => api.session(id), [id]);
  // The page belongs to rum; the recording to replay. With replay off the
  // signals stay and the player is not asked for events (the API answers 404).
  const replayOn = useModuleOn('replay');
  const session = raw && !replayOn ? { ...raw, replay: false, replay_off: true } : raw;
  return (
    <Page crumbs={[['Frontend'], ['Sessions', '/sessions'], [session ? sessionTitle(session) : id]]} flush>
      {error ? <div style={{ padding: 24 }}><ErrorText error={error} /><Link className="btn" to={link('/sessions')}>Back to sessions</Link></div> : loading && !session ? <Loading rows={6} /> : (
        <>
          <SessionHeader session={session} backTo={link('/sessions')} />
          <Replay session={session} eventsUrl={`/api/sessions/${encodeURIComponent(id)}/events`} />
        </>
      )}
    </Page>
  );
}

/** Public replay from a share link: no shell, no session, the token is the credential. */
export function SharedReplay() {
  const { token } = useParams();
  const { data: session, error, loading } = useAsync(() => api.publicSession(token), [token]);
  return (
    <div className="app rp-public">
      <header className="rp-header">
        <Info /><b>Shared session replay</b><span className="subtle small">The visitor's identity was removed. This link expires.</span>
        <span className="grow" /><a className="btn sm" href="/">nochaos</a>
      </header>
      {error ? <div style={{ padding: 24 }}><Empty icon={X} title="This link is invalid or has expired" /></div> : loading && !session ? <Loading rows={6} /> : (
        <>
          <SessionHeader session={session} />
          <Replay session={session} eventsUrl={`/api/public/sessions/${encodeURIComponent(token)}/events`} publicView />
        </>
      )}
    </div>
  );
}
