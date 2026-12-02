import {
  Activity, ArrowRight, Box, Bug, Database, Globe, HeartPulse, Map as MapIcon, Maximize, MessagesSquare, Network, RefreshCw,
  Table, Timer, Users, Waypoints, X, ZoomIn, ZoomOut,
} from '../components/icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Banner, Card, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { count, ms, pct, rate } from '../format.js';
import {
  KIND_LABEL, NODE_H, NODE_W, TYPE_LABEL, adjacency, edgeColor, edgeKey, edgePath, edgeSeries, edgeWidth, errorLevel,
  filterGraph, fitScale, focusOptions, healthColor, isDashed, layout, neighbors, sortRows, summarize, truncate, NAME_CHARS, LINE_CHARS, TEXT_X, TEXT_RIGHT, wheelFactor, zoomAt, pinchView,
} from '../lib/graph.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { useAsync, usePoll } from '../lib/hooks.js';
import StaleNote from '../components/StaleNote.jsx';
import { SortHeader } from './Services.jsx';

const RANGE_SEC = { '15m': 900, '1h': 3600, '6h': 21600, '24h': 86400, '3d': 259200, '7d': 604800, '15d': 1296000, '30d': 2592000 };
const KIND_ICON = { service: Box, database: Database, messaging: MessagesSquare, external: Globe, user: Users };
const MAP_H = 580;
const LEVELS = ['ok', 'warn', 'error'];

const TABLE_COLUMNS = [
  { key: 'source', label: 'Caller', align: 'left' },
  { key: 'target', label: 'Callee', align: 'left' },
  { key: 'connection_type', label: 'Type', align: 'left' },
  { key: 'calls', label: 'Calls', align: 'right' },
  { key: 'rps', label: 'Req/s', align: 'right' },
  { key: 'errors', label: 'Errors', align: 'right' },
  { key: 'error_rate', label: 'Error rate', align: 'right' },
  { key: 'client_p95_ms', label: 'Client p95', align: 'right' },
  { key: 'server_p95_ms', label: 'Server p95', align: 'right' },
  { key: 'client_avg_ms', label: 'Client avg', align: 'right' },
  { key: 'server_avg_ms', label: 'Server avg', align: 'right' },
];

export default function ServiceMap() {
  const { range, env } = useFilters();
  const [params, setParams] = useSearchParams();
  const link = useLinkWithFilters();
  const focus = params.get('service') || '';
  const depth = Math.min(5, Math.max(1, Number(params.get('depth')) || 2));
  const direction = ['upstream', 'downstream'].includes(params.get('direction')) ? params.get('direction') : 'both';
  // A phone opens on the table: a map of a dozen services fitted to 390 px is
  // unreadable. The map stays one tap away (pinch and drag work on it).
  const phone = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches;
  const view = params.get('view') === 'table' || (phone && params.get('view') !== 'map') ? 'table' : 'map';
  const setParam = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null) next.delete(k);
      else next.set(k, String(v));
    }
    setParams(next, { replace: true });
  };

  const [hideExternal, setHideExternal] = useState(false);
  const [hideDatabases, setHideDatabases] = useState(false);
  const [selected, setSelected] = useState(null); // { type: 'node', id } | { type: 'edge', key }
  const [services, setServices] = useState([]);

  const graphRes = usePoll(
    () => api.serviceGraph({ range, env, service: focus, depth: focus ? depth : '', direction: focus ? direction : '' }),
    30000,
    [range, env, focus, depth, direction],
    { keep: true },
  );
  const { data, error, loading, reload } = graphRes;
  const rangeSec = RANGE_SEC[range] || 3600;
  const fallback = data?.source === 'traces';

  // The focus list comes from the whole graph, so it stays complete while focused.
  useEffect(() => {
    if (data && !focus) setServices(focusOptions(data.nodes || []));
  }, [data, focus]);
  const options = useMemo(() => (focus && !services.includes(focus) ? [focus, ...services] : services), [services, focus]);

  const { nodes, edges } = useMemo(
    () => filterGraph(data?.nodes || [], data?.edges || [], { hideExternal, hideDatabases, keep: focus }),
    [data, hideExternal, hideDatabases, focus],
  );
  const kpi = summarize(data?.nodes || [], data?.stats, rangeSec);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const sel = useMemo(() => {
    if (selected?.type === 'node' && nodeById.has(selected.id)) return { type: 'node', node: nodeById.get(selected.id) };
    if (selected?.type === 'edge') {
      const e = edges.find((x) => edgeKey(x) === selected.key);
      if (e) return { type: 'edge', edge: e };
    }
    return null;
  }, [selected, nodeById, edges]);

  const empty = !loading && data && (data.nodes || []).length === 0;

  return (
    <Page crumbs={[['APM'], ['Service map']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Service map"
        subtitle="Calls between services, databases and external peers, paired from client and server spans. Callers on the left, callees on the right." />
      <ErrorText error={error} />
      <StaleNote res={graphRes} />
      {fallback && (
        <div style={{ marginBottom: 16 }}>
          <Banner kind="info">
            Showing dependencies computed from stored traces: the trace-analytics stream job has not written service graph data for this range yet.
            Call counts are available; per-edge latency (client vs server side) and error rates appear once the job is running.
          </Banner>
        </div>
      )}
      {data?.note && <div style={{ marginBottom: 16 }}><Banner kind="warn">{data.note}</Banner></div>}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Box} label="Services" value={count(kpi.services)} loading={loading && !data} />
        <Kpi icon={Activity} label="Requests" value={rate(kpi.rps)} unit="req/s" loading={loading && !data} />
        <Kpi icon={Bug} label="Error rate" value={fallback && !data?.stats?.calls ? '—' : pct(kpi.errorRate)} loading={loading && !data} />
        <Kpi icon={HeartPulse} label="Unhealthy services" value={count(kpi.unhealthy)} loading={loading && !data} />
      </div>

      <Card tight
        title={`${count(nodes.length)} nodes, ${count(edges.length)} dependencies`}
        hint={data?.stats?.truncated ? 'busiest nodes only: narrow with a focus service or an environment' : undefined}
        actions={<Segmented options={[['map', <span key="m" className="row" style={{ gap: 6 }}><MapIcon size={14} />Map</span>], ['table', <span key="t" className="row" style={{ gap: 6 }}><Table size={14} />Table</span>]]}
          value={view} onChange={(v) => setParam({ view: v === 'map' && !phone ? '' : v })} />}>
        <Toolbar
          options={options} focus={focus} depth={depth} direction={direction}
          onFocus={(s) => setParam({ service: s, depth: s ? depth : '', direction: s ? direction : '' })}
          onDepth={(d) => setParam({ depth: d })} onDirection={(d) => setParam({ direction: d === 'both' ? '' : d })}
          hideExternal={hideExternal} setHideExternal={setHideExternal} hideDatabases={hideDatabases} setHideDatabases={setHideDatabases}
        />
        {loading && !data ? <Loading rows={8} /> : empty ? (
          <Empty icon={Network} title="No service dependencies in this range">
            The map is built by the <b>trace-analytics</b> Flink job: it pairs each CLIENT span with the SERVER span that answers it
            (and PRODUCER with CONSUMER spans, through span links), adds database calls (<span className="mono">db.system.name</span>) and
            uninstrumented peers (<span className="mono">peer.service</span>, <span className="mono">server.address</span>), and writes calls,
            errors and client/server latency per minute. Send traces with span kinds set from at least two services; the map refreshes every 30 seconds.
          </Empty>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', borderTop: '1px solid var(--border)' }}>
            <div style={{ flex: '1 1 560px', minWidth: 0 }}>
              {view === 'map' ? (
                <GraphCanvas nodes={nodes} edges={edges} focus={focus} rangeSec={rangeSec} selected={sel}
                  onSelect={setSelected} />
              ) : (
                <DependencyTable edges={edges} selected={sel} onSelect={setSelected} />
              )}
            </div>
            {sel && (
              <aside style={{ flex: '0 1 400px', minWidth: 300, borderLeft: '1px solid var(--border)', background: 'var(--surface)', maxHeight: view === 'map' ? MAP_H : undefined, overflow: 'auto' }}>
                {sel.type === 'node' ? (
                  <NodePanel node={sel.node} edges={data?.edges || []} fallback={fallback} link={link}
                    onClose={() => setSelected(null)} onFocus={(s) => { setParam({ service: s }); }} onEdge={(e) => setSelected({ type: 'edge', key: edgeKey(e) })} />
                ) : (
                  <EdgePanel edge={sel.edge} range={range} env={env} fallback={fallback} link={link} onClose={() => setSelected(null)}
                    onNode={(id) => setSelected({ type: 'node', id })} />
                )}
              </aside>
            )}
          </div>
        )}
      </Card>
    </Page>
  );
}

function Toolbar({ options, focus, depth, direction, onFocus, onDepth, onDirection, hideExternal, setHideExternal, hideDatabases, setHideDatabases }) {
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 12, padding: '10px 16px' }}>
      <label className="row small muted" style={{ gap: 6 }}>
        Focus
        <select className="input" style={{ width: 220, height: 30 }} value={focus} onChange={(e) => onFocus(e.target.value)}>
          <option value="">All services</option>
          {options.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <span className="row small muted" style={{ gap: 6 }} title={focus ? 'Hops from the focus service' : 'Pick a focus service first'}>
        Depth
        <Segmented options={[1, 2, 3, 4, 5].map((d) => [d, String(d)])} value={depth} onChange={onDepth} disabled={() => !focus} />
      </span>
      <Segmented options={[['both', 'Both'], ['upstream', 'Upstream'], ['downstream', 'Downstream']]} value={direction} onChange={onDirection} disabled={() => !focus} />
      <span className="grow" />
      <Toggle on={!hideDatabases} onClick={() => setHideDatabases(!hideDatabases)} icon={Database} label="Databases" />
      <Toggle on={!hideExternal} onClick={() => setHideExternal(!hideExternal)} icon={Globe} label="External" />
    </div>
  );
}

function Toggle({ on, onClick, icon: Icon, label }) {
  return (
    <button type="button" className="btn sm" aria-pressed={on} onClick={onClick}
      style={on ? { borderColor: 'var(--border-strong)', color: 'var(--text)' } : { color: 'var(--text-3)', textDecoration: 'line-through' }}>
      <Icon />{label}
    </button>
  );
}

/** Second and third line of a node box. */
function nodeLines(n, rangeSec) {
  if (n.kind === 'user') return ['entry point', `${rate(n.calls_out / rangeSec)} req/s in`];
  const traffic = `${rate(n.rps)} req/s, ${pct(n.error_rate)} err`;
  if (n.kind === 'service') return [traffic, `p95 ${ms(n.p95_ms)}, ${n.in_degree} in, ${n.out_degree} out`];
  return [traffic, `${KIND_LABEL[n.kind] || n.kind}, p95 ${ms(n.p95_ms)}`];
}

function GraphCanvas({ nodes, edges, focus, rangeSec, selected, onSelect }) {
  const box = useRef(null);
  const drag = useRef(null);
  const panned = useRef(false);
  // Touch: every finger on the map, and the pinch in progress when two are.
  const touches = useRef(new Map());
  const pinch = useRef(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const [hover, setHover] = useState(null); // { node } | { edge }, with x, y
  const { pos, width, height } = useMemo(() => layout(nodes, edges), [nodes, edges]);
  const maxRps = Math.max(0, ...edges.map((e) => e.rps));
  const shape = `${nodes.map((n) => n.id).join('\n')}|${width}x${height}`;

  // The smallest zoom is the one that fits the whole map: a large map's fit can
  // be below the default 0.2, and zooming out from it must not jump in.
  const minK = useRef(0.2);
  const fit = () => {
    const el = box.current;
    if (!el) return;
    const k = fitScale(width, height, el.clientWidth, MAP_H);
    minK.current = Math.min(0.2, k);
    setView({ k, x: Math.max(0, (el.clientWidth - width * k) / 2), y: Math.max(0, (MAP_H - height * k) / 2) });
  };
  // Refit when the set of nodes changes, not on every poll.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(fit, [shape]);

  const zoom = (f) => {
    const el = box.current;
    setView((v) => zoomAt(v, f, (el?.clientWidth || 0) / 2, MAP_H / 2, minK.current));
  };

  // Wheel and trackpad zoom around the cursor. React registers wheel
  // listeners as passive, so preventDefault (keeping the page from scrolling
  // under the map) needs a native listener.
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const onWheel = (ev) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      setView((v) => zoomAt(v, wheelFactor(ev.deltaY, ev.deltaMode), ev.clientX - r.left, ev.clientY - r.top, minK.current));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const focusId = hover?.node?.id || (selected?.type === 'node' ? selected.node.id : null);
  const lit = useMemo(() => (focusId ? adjacency(edges, focusId) : null), [edges, focusId]);
  const selEdge = selected?.type === 'edge' ? edgeKey(selected.edge) : null;

  const fingers = () => {
    const r = box.current.getBoundingClientRect();
    const [a, b] = [...touches.current.values()];
    return { mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  const at = (ev) => {
    const r = box.current.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  return (
    <div ref={box} style={{ position: 'relative', height: MAP_H, overflow: 'hidden', background: 'var(--surface-2)', cursor: drag.current?.moved ? 'grabbing' : 'grab', touchAction: 'none', overscrollBehavior: 'contain' }}
      // Panning starts anywhere on the canvas, nodes and edges included (on a
      // dense map they cover most of it). The pointer is captured only once it
      // really moves, so a plain click still reaches the node, the edge or a
      // control; a click that ends a pan is swallowed.
      onPointerDown={(ev) => {
        if (ev.button !== 0 || ev.target.closest('button, [data-controls]')) return;
        if (ev.pointerType === 'touch') {
          touches.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          if (touches.current.size === 2) {
            // Second finger: the pan becomes a pinch.
            const f = fingers();
            pinch.current = { view, mid: f.mid, dist: f.dist };
            drag.current = null;
            panned.current = true;
            setHover(null);
            for (const id of touches.current.keys()) {
              try { ev.currentTarget.setPointerCapture(id); } catch { /* finger already gone */ }
            }
            return;
          }
          if (touches.current.size > 2) return;
        }
        drag.current = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, x: view.x, y: view.y, moved: false };
      }}
      onPointerMove={(ev) => {
        if (touches.current.has(ev.pointerId)) touches.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        const p = pinch.current;
        if (p && touches.current.size >= 2) {
          const f = fingers();
          setView(pinchView(p.view, p.mid, p.dist, f.mid, f.dist, minK.current));
          return;
        }
        const d = drag.current;
        if (!d || d.id !== ev.pointerId) return;
        const dx = ev.clientX - d.sx;
        const dy = ev.clientY - d.sy;
        if (!d.moved) {
          if (Math.abs(dx) + Math.abs(dy) <= 3) return;
          d.moved = true;
          setHover(null);
          ev.currentTarget.setPointerCapture(ev.pointerId);
        }
        setView((v) => ({ ...v, x: d.x + dx, y: d.y + dy }));
      }}
      onPointerUp={(ev) => {
        touches.current.delete(ev.pointerId);
        if (pinch.current) {
          // Lifting a finger ends the pinch; the other one does not pan.
          if (touches.current.size < 2) pinch.current = null;
          drag.current = null;
          return;
        }
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) {
          panned.current = true;
          return;
        }
        if (!ev.target.closest('[data-hit]')) onSelect(null);
      }}
      onPointerCancel={(ev) => {
        touches.current.delete(ev.pointerId);
        if (touches.current.size < 2) pinch.current = null;
        drag.current = null;
      }}
      onClickCapture={(ev) => {
        if (panned.current) {
          panned.current = false;
          ev.stopPropagation();
        }
      }}>
      <svg width="100%" height={MAP_H} role="img" aria-label="Service map" style={{ display: 'block' }}>
        <defs>
          {/* Node text never spills out of its box: names are shortened to fit, and this clips what is left. */}
          <clipPath id="sg-node-text"><rect x={TEXT_X} y={0} width={NODE_W - TEXT_X - TEXT_RIGHT} height={NODE_H} /></clipPath>
          {LEVELS.map((l) => (
            <marker key={l} id={`sg-arrow-${l}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={edgeColor(l === 'ok' ? 0 : l === 'warn' ? 0.01 : 1)} />
            </marker>
          ))}
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {edges.map((e) => {
            const a = pos.get(e.source);
            const b = pos.get(e.target);
            if (!a || !b) return null;
            const key = edgeKey(e);
            const d = edgePath(a, b, { self: e.source === e.target });
            const dim = lit && !lit.edges.has(key);
            const on = key === selEdge || hover?.edge === e;
            const level = errorLevel(e.error_rate);
            return (
              <g key={key} data-hit style={{ cursor: 'pointer' }} opacity={dim ? 0.15 : 1}
                onMouseEnter={(ev) => setHover({ edge: e, ...at(ev) })} onMouseMove={(ev) => setHover({ edge: e, ...at(ev) })} onMouseLeave={() => setHover(null)}
                onClick={() => onSelect({ type: 'edge', key })}>
                <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                <path d={d} fill="none" stroke={on ? 'var(--text)' : edgeColor(e.error_rate)} strokeOpacity={level === 'ok' && !on ? 0.75 : 1}
                  strokeWidth={edgeWidth(e.rps, maxRps)} strokeDasharray={isDashed(e.connection_type) ? '6 4' : undefined}
                  markerEnd={`url(#sg-arrow-${level})`} />
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = pos.get(n.id);
            if (!p) return null;
            const Icon = KIND_ICON[n.kind] || Box;
            const [l2, l3] = nodeLines(n, rangeSec);
            const isSel = selected?.type === 'node' && selected.node.id === n.id;
            const dim = lit && !lit.nodes.has(n.id);
            const rx = n.kind === 'user' ? NODE_H / 2 : n.kind === 'database' ? 2 : 6;
            return (
              <g key={n.id} data-hit transform={`translate(${p.x},${p.y})`} style={{ cursor: 'pointer' }} opacity={dim ? 0.3 : 1}
                onMouseEnter={(ev) => setHover({ node: n, ...at(ev) })} onMouseMove={(ev) => setHover({ node: n, ...at(ev) })} onMouseLeave={() => setHover(null)}
                onClick={() => onSelect({ type: 'node', id: n.id })}>
                <rect width={NODE_W} height={NODE_H} rx={rx} fill="var(--surface)"
                  stroke={isSel || n.id === focus ? 'var(--text)' : 'var(--border-strong)'} strokeWidth={isSel ? 2 : 1}
                  strokeDasharray={n.kind === 'external' ? '4 3' : undefined} />
                <circle cx={26} cy={NODE_H / 2} r={15} fill="var(--surface-2)" stroke={healthColor(n.health)} strokeWidth={3} />
                <Icon x={18} y={NODE_H / 2 - 8} width={16} height={16} color="var(--text-2)" />
                <g clipPath="url(#sg-node-text)">
                  <text x={TEXT_X} y={24} fontSize="13" fontWeight="600" fill="var(--text)">{truncate(n.name, NAME_CHARS)}<title>{n.name}</title></text>
                  <text x={TEXT_X} y={42} fontSize="11" fill="var(--text-2)" style={{ fontVariantNumeric: 'tabular-nums' }}>{truncate(l2, LINE_CHARS)}</text>
                  <text x={TEXT_X} y={58} fontSize="11" fill="var(--text-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>{truncate(l3, LINE_CHARS)}</text>
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      <div className="row" data-controls style={{ position: 'absolute', top: 10, right: 10, gap: 4 }}>
        <span className="subtle small num" style={{ alignSelf: 'center', marginRight: 4 }} title="Scroll to zoom, drag to pan">{Math.round(view.k * 100)}%</span>
        <button type="button" className="btn icon sm" title="Zoom in" onClick={() => zoom(1.25)}><ZoomIn /></button>
        <button type="button" className="btn icon sm" title="Zoom out" onClick={() => zoom(0.8)}><ZoomOut /></button>
        <button type="button" className="btn icon sm" title="Fit to view" onClick={fit}><Maximize /></button>
      </div>
      <Legend />
      {hover && <Tooltip hover={hover} rangeSec={rangeSec} boxWidth={box.current?.clientWidth || 0} />}
    </div>
  );
}

function Legend() {
  return (
    <div className="row small muted" style={{ position: 'absolute', left: 10, bottom: 10, gap: 14, flexWrap: 'wrap', padding: '6px 10px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
      {[['ok', 'healthy'], ['warn', 'degraded'], ['error', 'critical']].map(([k, l]) => <span key={k} className="row" style={{ gap: 5 }}><span className={`dot ${k}`} />{l}</span>)}
      <span className="row" style={{ gap: 5 }}><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="var(--text-3)" strokeWidth="2" /></svg>request</span>
      <span className="row" style={{ gap: 5 }}><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="var(--text-3)" strokeWidth="2" strokeDasharray="5 3" /></svg>messaging / external / entry</span>
      <span className="subtle">width = req/s, color = error rate</span>
    </div>
  );
}

function Row({ k, v }) {
  return <div className="row-between small"><span className="muted">{k}</span><span className="num">{v}</span></div>;
}

function Tooltip({ hover, rangeSec, boxWidth }) {
  const left = Math.min(hover.x + 14, Math.max(0, boxWidth - 280));
  const style = { position: 'absolute', left, top: hover.y + 14, width: 264, pointerEvents: 'none', padding: '10px 12px', background: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)', zIndex: 2 };
  if (hover.node) {
    const n = hover.node;
    return (
      <div style={style}>
        <div className="row" style={{ gap: 6, marginBottom: 6 }}><span className={`dot ${n.health === 'unknown' ? '' : n.health}`} /><span className="strong ellipsis">{n.name}</span><span className="tag">{KIND_LABEL[n.kind] || n.kind}</span></div>
        {n.kind === 'user' ? <Row k="Requests" v={`${rate(n.calls_out / rangeSec)} req/s`} /> : <>
          <Row k="Requests in" v={`${rate(n.rps)} req/s`} />
          <Row k="Error rate" v={pct(n.error_rate)} />
          <Row k="Latency p50 / p95 / p99" v={`${ms(n.p50_ms)} / ${ms(n.p95_ms)} / ${ms(n.p99_ms)}`} />
          <Row k="Callers / callees" v={`${n.in_degree} / ${n.out_degree}`} />
        </>}
      </div>
    );
  }
  const e = hover.edge;
  return (
    <div style={style}>
      <div className="row" style={{ gap: 6, marginBottom: 6 }}><span className="strong ellipsis">{e.source}</span><ArrowRight size={12} /><span className="strong ellipsis">{e.target}</span></div>
      <Row k="Type" v={TYPE_LABEL[e.connection_type] || e.connection_type} />
      <Row k="Throughput" v={`${rate(e.rps)} req/s, ${count(e.calls)} calls`} />
      <Row k="Error rate" v={pct(e.error_rate)} />
      <Row k="p95 client / server" v={`${ms(e.client_p95_ms)} / ${ms(e.server_p95_ms)}`} />
    </div>
  );
}

function DependencyTable({ edges, selected, onSelect }) {
  const [sort, setSort] = useState(['calls', -1]);
  const rows = useMemo(() => sortRows(edges, sort), [edges, sort]);
  const selKey = selected?.type === 'edge' ? edgeKey(selected.edge) : null;
  if (rows.length === 0) return <Empty icon={Network} title="No dependencies match these filters" />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>{TABLE_COLUMNS.map((c, i) => <SortHeader key={c.key} col={c} sort={sort} setSort={setSort} className={i === 0 ? 'first' : i === TABLE_COLUMNS.length - 1 ? 'last' : ''} />)}</tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const key = edgeKey(e);
            return (
              <tr key={key} {...rowAction(() => onSelect({ type: 'edge', key }))} style={key === selKey ? { background: 'var(--surface-3)' } : undefined}>
                <td className="first strong ellipsis" style={{ maxWidth: 200 }}>{e.source}</td>
                <td className="strong ellipsis" style={{ maxWidth: 200 }}>{e.target}</td>
                <td><span className="tag">{TYPE_LABEL[e.connection_type] || e.connection_type}</span></td>
                <td className="right num">{count(e.calls)}</td>
                <td className="right num">{rate(e.rps)}</td>
                <td className="right num">{count(e.errors)}</td>
                <td className="right num" style={{ color: e.error_rate >= 0.01 ? `var(--${errorLevel(e.error_rate)})` : undefined }}>{pct(e.error_rate)}</td>
                <td className="right num">{ms(e.client_p95_ms)}</td>
                <td className="right num">{ms(e.server_p95_ms)}</td>
                <td className="right num">{ms(e.client_avg_ms)}</td>
                <td className="right num last">{ms(e.server_avg_ms)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PanelHeader({ title, sub, onClose }) {
  return (
    <div className="row-between" style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
      <div style={{ minWidth: 0 }}>
        <div className="strong ellipsis" style={{ fontSize: 14 }}>{title}</div>
        {sub && <div className="small muted row" style={{ gap: 6, marginTop: 2 }}>{sub}</div>}
      </div>
      <button type="button" className="btn icon sm ghost" title="Close" onClick={onClose}><X /></button>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div style={{ padding: '8px 10px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
      <div className="small muted">{label}</div>
      <div className="num strong" style={{ fontSize: 16 }}>{value}</div>
    </div>
  );
}

function DepTable({ title, rows, side, onEdge, fallback }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <div className="small strong" style={{ padding: '12px 16px 6px' }}>{title} <span className="subtle">({rows.length})</span></div>
      <table className="table">
        <thead>
          <tr>
            <th className="first">{side === 'in' ? 'Caller' : 'Callee'}</th>
            <th className="right">Req/s</th>
            <th className="right">Err</th>
            {!fallback && <th className="right" title="p95 measured by the caller (includes network and queueing)">Client p95</th>}
            {!fallback && <th className="right last" title="p95 measured by the callee itself">Server p95</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={edgeKey(e)} {...rowAction(() => onEdge(e))}>
              <td className="first ellipsis" style={{ maxWidth: 140 }} title={e.connection_type}>
                {isDashed(e.connection_type) && <span className="subtle small">{TYPE_LABEL[e.connection_type]}, </span>}{side === 'in' ? e.source : e.target}
              </td>
              <td className="right num">{rate(e.rps)}</td>
              <td className="right num" style={{ color: e.error_rate >= 0.01 ? `var(--${errorLevel(e.error_rate)})` : undefined }}>{fallback ? '—' : pct(e.error_rate)}</td>
              {!fallback && <td className="right num">{ms(e.client_p95_ms)}</td>}
              {!fallback && <td className="right num last">{ms(e.server_p95_ms)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NodePanel({ node: n, edges, fallback, link, onClose, onFocus, onEdge }) {
  const { inbound, outbound } = useMemo(() => neighbors(edges, n.id), [edges, n.id]);
  const isService = n.kind === 'service';
  return (
    <div>
      <PanelHeader title={n.name} onClose={onClose}
        sub={<><span className={`dot ${n.health === 'unknown' ? '' : n.health}`} /><span>{KIND_LABEL[n.kind] || n.kind}</span><span className="subtle">{n.in_degree} callers, {n.out_degree} callees</span></>} />
      {n.kind !== 'user' && (
        <div className="grid g2" style={{ gap: 8, padding: 16 }}>
          <Stat label="Requests" value={`${rate(n.rps)} req/s`} />
          <Stat label="Error rate" value={pct(n.error_rate)} />
          <Stat label={isService ? 'Latency p95' : 'Latency p95 (client side)'} value={ms(n.p95_ms)} />
          <Stat label="p50 / p99" value={`${ms(n.p50_ms)} / ${ms(n.p99_ms)}`} />
        </div>
      )}
      {isService && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', padding: '0 16px 8px' }}>
          <Link className="btn sm" to={link(`/services/${encodeURIComponent(n.name)}`)}><Box />Service</Link>
          <Link className="btn sm" to={link(`/traces?service=${encodeURIComponent(n.name)}`)}><Waypoints />Traces</Link>
          <Link className="btn sm" to={link(`/errors?service=${encodeURIComponent(n.name)}`)}><Bug />Errors</Link>
          <button type="button" className="btn sm" onClick={() => onFocus(n.name)}><Network />Focus</button>
        </div>
      )}
      <DepTable title="Inbound" rows={inbound} side="in" onEdge={onEdge} fallback={fallback} />
      <DepTable title="Outbound" rows={outbound} side="out" onEdge={onEdge} fallback={fallback} />
    </div>
  );
}

function EdgePanel({ edge: e, range, env, fallback, link, onClose, onNode }) {
  const { data, error, loading } = useAsync(
    () => (fallback ? Promise.resolve(null) : api.serviceGraphEdge({ source: e.source, target: e.target, type: e.connection_type, range, env })),
    [e.source, e.target, e.connection_type, range, env, fallback],
  );
  const s = edgeSeries(data?.points);
  const t = data?.totals;
  const step = data?.step || 60;
  return (
    <div>
      <PanelHeader onClose={onClose}
        title={<span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn ghost sm" style={{ padding: 0, height: 'auto', fontWeight: 600 }} onClick={() => onNode(e.source)}>{e.source}</button>
          <ArrowRight size={14} />
          <button type="button" className="btn ghost sm" style={{ padding: 0, height: 'auto', fontWeight: 600 }} onClick={() => onNode(e.target)}>{e.target}</button>
        </span>}
        sub={<span className="tag">{TYPE_LABEL[e.connection_type] || e.connection_type}</span>} />
      <div className="grid g2" style={{ gap: 8, padding: 16 }}>
        <Stat label="Throughput" value={`${rate(e.rps)} req/s`} />
        <Stat label="Error rate" value={fallback ? '—' : pct(e.error_rate)} />
        <Stat label="p95 client side" value={ms(t?.client_p95_ms ?? e.client_p95_ms)} />
        <Stat label="p95 server side" value={ms(t?.server_p95_ms ?? e.server_p95_ms)} />
      </div>
      {fallback ? (
        <div className="small muted" style={{ padding: '0 16px 16px' }}>Time series and latency per edge need the trace-analytics stream job (this graph comes from stored traces).</div>
      ) : (
        <div className="stack-sm" style={{ padding: '0 16px 16px' }}>
          <ErrorText error={error} />
          {loading && !data ? <Loading rows={4} /> : data && <>
            <div className="small strong"><Timer size={12} /> Latency p95: client vs server</div>
            <TimeChart height={140} step={step} format={(v) => ms(v)}
              series={[{ name: 'client p95', points: s.clientP95, color: '--c1' }, { name: 'server p95', points: s.serverP95, color: '--c2' }]} />
            <div className="small strong"><Activity size={12} /> Throughput</div>
            <TimeChart height={110} step={step} format={(v) => `${rate(v)} req/s`} series={[{ name: 'req/s', points: s.rps, color: '--c3' }]} />
            <div className="small strong"><Bug size={12} /> Errors</div>
            <TimeChart height={110} step={step} format={(v) => count(v)} series={[{ name: 'errors', points: s.errors, color: '--error' }]} />
            <div className="small muted">
              Client side is what <span className="mono">{e.source}</span> measured (network and queueing included); server side is what
              {' '}<span className="mono">{e.target}</span> measured. Averages: {ms(t?.client_avg_ms)} / {ms(t?.server_avg_ms)}.
            </div>
          </>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Link className="btn sm" to={link(`/traces?service=${encodeURIComponent(e.connection_type === 'user' ? e.target : e.source)}`)}><Waypoints />Traces</Link>
            {e.connection_type !== 'user' && <Link className="btn sm" to={link(`/services/${encodeURIComponent(e.source)}`)}><Box />{truncate(e.source, 18)}</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
