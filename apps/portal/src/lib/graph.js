// Service map: layout math and the pure helpers the page uses (filters,
// colors, sorting, neighbor tables). No React here, so it is unit tested.

export const NODE_W = 240;
export const NODE_H = 72;
const COL_GAP = 120;
const ROW_GAP = 28;
const MARGIN = 24;

const idOf = (n) => n.id ?? n.service;
const ends = (e) => [e.source ?? e.from, e.target ?? e.to];

/**
 * Layered layout: callers on the left, callees on the right (column = the
 * longest path from a root, Kahn's algorithm; nodes left in cycles keep the
 * depth reached so far). Inside a column nodes are ordered by the average
 * row of their callers (barycenter), which removes most edge crossings.
 * Nodes are { id } (or { service }), edges { source, target } (or { from, to }).
 */
export function layout(nodes, edges, { nodeW = NODE_W, nodeH = NODE_H, colGap = COL_GAP, rowGap = ROW_GAP } = {}) {
  const names = nodes.map(idOf);
  const out = new Map(names.map((n) => [n, []]));
  const inc = new Map(names.map((n) => [n, []]));
  const indeg = new Map(names.map((n) => [n, 0]));
  for (const e of edges) {
    const [a, b] = ends(e);
    if (!out.has(a) || !out.has(b) || a === b) continue;
    out.get(a).push(b);
    inc.get(b).push(a);
    indeg.set(b, indeg.get(b) + 1);
  }
  const depth = new Map(names.map((n) => [n, 0]));
  const queue = names.filter((n) => indeg.get(n) === 0);
  const deg = new Map(indeg);
  while (queue.length) {
    const n = queue.shift();
    for (const m of out.get(n)) {
      depth.set(m, Math.max(depth.get(m), depth.get(n) + 1));
      deg.set(m, deg.get(m) - 1);
      if (deg.get(m) === 0) queue.push(m);
    }
  }
  const cols = [];
  for (const n of names) (cols[depth.get(n)] ||= []).push(n);
  for (let i = 0; i < cols.length; i++) cols[i] ||= [];

  const row = new Map();
  cols.forEach((col, ci) => {
    if (ci === 0) col.sort();
    else {
      const bary = (n) => {
        const ps = inc.get(n).filter((p) => row.has(p) && depth.get(p) < ci);
        return ps.length ? ps.reduce((s, p) => s + row.get(p), 0) / ps.length : Number.MAX_SAFE_INTEGER;
      };
      const b = new Map(col.map((n) => [n, bary(n)]));
      col.sort((x, y) => b.get(x) - b.get(y) || x.localeCompare(y));
    }
    col.forEach((n, ri) => row.set(n, ri));
  });

  const tallest = Math.max(1, ...cols.map((c) => c.length));
  const height = 2 * MARGIN + tallest * (nodeH + rowGap) - rowGap;
  const pos = new Map();
  cols.forEach((col, ci) => {
    // Center short columns vertically against the tallest one.
    const offset = ((tallest - col.length) * (nodeH + rowGap)) / 2;
    col.forEach((n, ri) => pos.set(n, { x: MARGIN + ci * (nodeW + colGap), y: MARGIN + offset + ri * (nodeH + rowGap), col: ci }));
  });
  const width = 2 * MARGIN + cols.length * nodeW + Math.max(0, cols.length - 1) * colGap;
  return { pos, width, height };
}

/**
 * SVG path of an edge from the right side of a to the left side of b. A back
 * edge (callee not to the right) loops around below both nodes instead of
 * cutting through them; a self call is a small loop on the node's right side.
 */
export function edgePath(a, b, { nodeW = NODE_W, nodeH = NODE_H, self = false } = {}) {
  const x1 = a.x + nodeW;
  const y1 = a.y + nodeH / 2;
  if (self) return `M${x1},${y1 - 10} C${x1 + 40},${y1 - 40} ${x1 + 40},${y1 + 40} ${x1},${y1 + 10}`;
  const x2 = b.x - 2;
  const y2 = b.y + nodeH / 2;
  if (x2 > x1) {
    const mx = (x1 + x2) / 2;
    return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
  }
  const low = Math.max(a.y, b.y) + nodeH + 24;
  return `M${x1},${y1} C${x1 + 60},${y1} ${x1 + 60},${low} ${(x1 + x2) / 2},${low} S${x2 - 60},${y2} ${x2},${y2}`;
}

/** Stroke width from throughput, square-root scaled to 1.25..6 px. */
export function edgeWidth(rps, maxRps) {
  if (!(maxRps > 0) || !(rps > 0)) return 1.25;
  return 1.25 + 4.75 * Math.sqrt(Math.min(1, rps / maxRps));
}

/** Same thresholds as healthOf (components/ui.jsx): 1% warn, 5% error. */
export function errorLevel(rate) {
  if (rate >= 0.05) return 'error';
  if (rate >= 0.01) return 'warn';
  return 'ok';
}

export function edgeColor(rate) {
  const l = errorLevel(rate);
  return l === 'ok' ? 'var(--text-3)' : `var(--${l})`;
}

export function healthColor(health) {
  return { ok: 'var(--ok)', warn: 'var(--warn)', error: 'var(--error)' }[health] || 'var(--border-strong)';
}

/** Messaging, virtual peers and entry calls are not direct observed RPCs: drawn dashed. */
export function isDashed(type) {
  return type === 'messaging_system' || type === 'virtual_node' || type === 'user';
}

export const KIND_LABEL = { service: 'Service', database: 'Database', messaging: 'Messaging', external: 'External', user: 'Users' };
export const TYPE_LABEL = { rpc: 'request', database: 'database', messaging_system: 'messaging', virtual_node: 'external', user: 'entry' };

export function truncate(s, max) {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

// Node text sits right of the health icon, from TEXT_X to TEXT_RIGHT pixels
// inside the node box; anything past it is clipped (ServiceMap clipPath).
export const TEXT_X = 50;
export const TEXT_RIGHT = 10;

/**
 * How many characters of a monospace font fit in `width` pixels. JetBrains
 * Mono advances 0.6 em per character (a little more in bold), so 0.62 em
 * keeps the ellipsis inside the box.
 */
export function fitChars(width, fontPx, em = 0.62) {
  return Math.max(1, Math.floor(width / (fontPx * em)));
}

/** Characters of a service name that fit on the first line of a node. */
export const NAME_CHARS = fitChars(NODE_W - TEXT_X - TEXT_RIGHT, 13);
/** Characters of the two metric lines (11 px) of a node. */
export const LINE_CHARS = fitChars(NODE_W - TEXT_X - TEXT_RIGHT, 11);

/** Drops external peers and/or databases (and the edges that touch them). The focus node is always kept. */
export function filterGraph(nodes, edges, { hideExternal = false, hideDatabases = false, keep = '' } = {}) {
  const hidden = new Set(
    nodes.filter((n) => n.id !== keep && ((hideExternal && n.kind === 'external') || (hideDatabases && n.kind === 'database'))).map((n) => n.id),
  );
  if (hidden.size === 0) return { nodes, edges };
  return { nodes: nodes.filter((n) => !hidden.has(n.id)), edges: edges.filter((e) => !hidden.has(e.source) && !hidden.has(e.target)) };
}

/** Inbound and outbound edges of a node, busiest first. */
export function neighbors(edges, id) {
  const by = (a, b) => b.calls - a.calls;
  return { inbound: edges.filter((e) => e.target === id).sort(by), outbound: edges.filter((e) => e.source === id).sort(by) };
}

/** Nodes and edges touching id (for hover highlighting). */
export function adjacency(edges, id) {
  const nodes = new Set([id]);
  const keys = new Set();
  for (const e of edges) {
    if (e.source === id || e.target === id) {
      nodes.add(e.source);
      nodes.add(e.target);
      keys.add(edgeKey(e));
    }
  }
  return { nodes, edges: keys };
}

export function edgeKey(e) {
  return JSON.stringify([e.source, e.target, e.connection_type]);
}

/** Sorts rows by [key, direction]; strings compare by locale, missing numbers sort as 0. */
export function sortRows(rows, [key, dir]) {
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (typeof x === 'string' || typeof y === 'string') return String(x ?? '').localeCompare(String(y ?? '')) * dir;
    return ((x ?? 0) - (y ?? 0)) * dir;
  });
}

/** Scale that fits a width x height drawing into a viewport (never zooms in past 1). */
export function fitScale(width, height, viewW, viewH) {
  if (!(width > 0) || !(height > 0) || !(viewW > 0) || !(viewH > 0)) return 1;
  return Math.min(1, viewW / width, viewH / height);
}

/** Zoom limits: 2x in, and out to 0.2x or to whatever fits the whole map, if that is smaller. */
export const clampZoom = (z, min = 0.2) => Math.min(2, Math.max(Math.min(0.2, min), z));

/**
 * Zooms the view by `factor` keeping the point (cx, cy) of the canvas still,
 * the way maps zoom around the cursor. Returns the same object when the zoom
 * is already at a limit, so React skips the render.
 */
export function zoomAt(view, factor, cx, cy, min = 0.2) {
  const k = clampZoom(view.k * factor, min);
  if (k === view.k) return view;
  return { k, x: cx - ((cx - view.x) * k) / view.k, y: cy - ((cy - view.y) * k) / view.k };
}

/**
 * Two-finger pinch: the view at the start of the pinch, zoomed by how much
 * the fingers spread around where they started, then moved with their
 * midpoint, so the map stays under the fingers.
 */
export function pinchView(start, m0, d0, m1, d1, min = 0.2) {
  if (!(d0 > 0) || !(d1 > 0)) return start;
  const k = clampZoom(start.k * (d1 / d0), min);
  return {
    k,
    x: m0.x - ((m0.x - start.x) * k) / start.k + (m1.x - m0.x),
    y: m0.y - ((m0.y - start.y) * k) / start.k + (m1.y - m0.y),
  };
}

/**
 * Zoom factor of one wheel event. Trackpads send many small deltas and mice
 * a few large ones (deltaMode 1 = lines, 2 = pages); the exponential keeps
 * both smooth, and one event never zooms more than 2x.
 */
export function wheelFactor(deltaY, deltaMode = 0) {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-460, Math.min(460, px)) * 0.0015);
}

/** Services a user can focus on, busiest first. */
export function focusOptions(nodes) {
  return nodes.filter((n) => n.kind === 'service').sort((a, b) => b.calls_in + b.calls_out - (a.calls_in + a.calls_out) || a.name.localeCompare(b.name)).map((n) => n.name);
}

/** KPI summary of the graph. */
export function summarize(nodes, stats, rangeSec) {
  const services = nodes.filter((n) => n.kind === 'service');
  return {
    services: services.length,
    unhealthy: services.filter((n) => n.health === 'error' || n.health === 'warn').length,
    calls: stats?.calls || 0,
    rps: rangeSec > 0 ? (stats?.calls || 0) / rangeSec : 0,
    errorRate: stats?.calls ? stats.errors / stats.calls : 0,
  };
}

/** Time series of one edge for TimeChart: [[t, v]] per metric. */
export function edgeSeries(points = []) {
  const pick = (k) => points.map((p) => [p.t, p[k]]);
  return { rps: pick('rps'), errors: pick('errors'), errorRate: pick('error_rate'), clientP95: pick('client_p95_ms'), serverP95: pick('server_p95_ms') };
}

/**
 * Level-1 (ego) view of one service: only the calls that touch it, split
 * into callers and callees, busiest first. Edges between two neighbours are
 * dropped, so the picture is exactly "who calls me, whom do I call". Several
 * edges to the same peer (e.g. RPC and messaging) merge into one: calls and
 * rates add up, the error rate is weighted by calls.
 */
export function egoGraph(nodes, edges, id) {
  const byId = new Map((nodes || []).map((n) => [n.id, n]));
  const node = (nid) => byId.get(nid) || { id: nid, name: nid, kind: 'service' };
  const merge = (map, peer, e) => {
    const cur = map.get(peer);
    if (!cur) {
      map.set(peer, { node: node(peer), edge: { ...e, types: [e.connection_type].filter(Boolean) } });
      return;
    }
    const a = cur.edge;
    const calls = (a.calls || 0) + (e.calls || 0);
    const errors = (a.errors ?? (a.error_rate || 0) * (a.calls || 0)) + (e.errors ?? (e.error_rate || 0) * (e.calls || 0));
    cur.edge = {
      ...a, calls, errors, rps: (a.rps || 0) + (e.rps || 0), error_rate: calls ? errors / calls : 0,
      types: [...new Set([...a.types, e.connection_type].filter(Boolean))],
    };
  };
  const callers = new Map();
  const callees = new Map();
  let selfCalls = null;
  for (const e of edges || []) {
    if (e.source === id && e.target === id) selfCalls = e;
    else if (e.target === id) merge(callers, e.source, e);
    else if (e.source === id) merge(callees, e.target, e);
  }
  const by = (a, b) => (b.edge.calls || 0) - (a.edge.calls || 0) || a.node.id.localeCompare(b.node.id);
  return { self: byId.get(id) || null, callers: [...callers.values()].sort(by), callees: [...callees.values()].sort(by), selfCalls };
}
