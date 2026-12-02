import { ModuleLink } from './ui.jsx';
import { pct, rate } from '../format.js';
import { useLinkWithFilters } from '../lib/context.jsx';
import { KIND_LABEL, egoGraph, errorLevel } from '../lib/graph.js';
import { Box, Database, Globe, MessagesSquare, Network, Users } from './icons.jsx';

const KIND_ICON = { service: Box, database: Database, messaging: MessagesSquare, external: Globe, user: Users };
const MAX = 6;

function Peer({ item, side }) {
  const link = useLinkWithFilters();
  const { node, edge } = item;
  const Icon = KIND_ICON[node.kind] || Box;
  const level = errorLevel(edge.error_rate || 0);
  const body = (
    <>
      <Icon size={15} />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="ellipsis" style={{ display: 'block' }}>{node.name || node.id}</span>
        <span className="l1-meta">{KIND_LABEL[node.kind] || 'Service'}{node.kind === 'service' && node.p95_ms ? `, p95 ${Math.round(node.p95_ms)} ms` : ''}</span>
      </span>
    </>
  );
  const cls = `l1-node ${node.kind === 'service' ? node.health || '' : ''}`;
  const edgeLabel = (
    <span className={`l1-edge ${level === 'ok' ? '' : level}`} title={`${rate(edge.rps)} req/s, ${pct(edge.error_rate || 0)} errors`}>
      {side === 'callee' && <i />}{rate(edge.rps)}/s{edge.error_rate >= 0.01 ? `, ${pct(edge.error_rate)}` : ''}{side === 'caller' && <i />}
    </span>
  );
  return (
    <div className="row" style={{ gap: 6, width: '100%', justifyContent: side === 'caller' ? 'flex-end' : 'flex-start' }}>
      {side === 'callee' && edgeLabel}
      {node.kind === 'service'
        ? <ModuleLink className={cls} to={link(`/services/${encodeURIComponent(node.id)}`)}>{body}</ModuleLink>
        : <div className={cls}>{body}</div>}
      {side === 'caller' && edgeLabel}
    </div>
  );
}

function Column({ title, items, side, empty }) {
  return (
    <div className={`l1-col ${side === 'caller' ? 'callers' : ''}`}>
      <div className="l1-head">{title} ({items.length})</div>
      {items.length === 0 && <div className="l1-empty">{empty}</div>}
      {items.slice(0, MAX).map((it) => <Peer key={it.node.id} item={it} side={side} />)}
      {items.length > MAX && <div className="l1-empty">+{items.length - MAX} more on the service map</div>}
    </div>
  );
}

/**
 * Level-1 service map: who calls the service (left) and what it calls
 * (right), from the trace-analytics service graph. Only direct calls.
 */
export default function L1Map({ name, data }) {
  const g = egoGraph(data?.nodes, data?.edges, name);
  if (!data) return null;
  if (!g.self && g.callers.length === 0 && g.callees.length === 0) {
    return <div className="empty"><Network /><h3>No dependencies seen in this range</h3><div>Calls appear once client and server spans of this service are paired.</div></div>;
  }
  const s = g.self;
  return (
    <div className="l1-map">
      <Column title="Callers" items={g.callers} side="caller" empty="No callers seen (entry point)." />
      <div className="l1-center">
        <div className="l1-self">{name}</div>
        {s && <div className="subtle small num">{rate(s.rps)} req/s, {pct(s.error_rate || 0)} err</div>}
      </div>
      <Column title="Calls" items={g.callees} side="callee" empty="Calls nothing downstream." />
    </div>
  );
}
